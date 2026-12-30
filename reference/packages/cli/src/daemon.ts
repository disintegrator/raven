// The background process: it serves reviews in the browser between commands, so that
//   - language servers stay warm from one review to the next (on a large project, loading one takes
//     many seconds and several GiB);
//   - a review's page keeps its address for as long as the process runs, across questions;
//   - a review outlasts the command that asked for it: a command that is ended, or times out, comes
//     back to the same page, and gets an answer given meanwhile.
//
// `raven review` starts it when it is not running. It ends on its own when no review is open in a
// browser and no command has waited for `web.idle` (30 minutes), and stops its language servers
// with it.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { loadSettings, openRepo, ReviewEngine, targetFor, type EngineOptions } from '@raven/core';
import { connect, fingerprint, hear, runtimeDir, say, socketPath, type Request, type SessionInfo } from './background.ts';
import { HttpError, openFront } from './front.ts';
import { publishOnTailnet, type Published, type PublishOptions } from './publish.ts';
import { ReviewSession } from './session.ts';

export interface DaemonOptions {
  env?: Record<string, string | undefined>;
  /** For tests: the engine's settings, and how tailscale is found. */
  engine?: EngineOptions;
  publish?: PublishOptions;
  /** Where the process says what it does; standard error, which the command that starts it points at a log file. */
  log?(line: string): void;
}

const WHO = 'A command';
/** A review nobody has looked at or waited on for this long is closed. */
const SESSION_TTL_MS = 12 * 3_600_000;
/** How long a command has to say it has the answer it was sent, before the answer is kept for the next. */
const ACK_MS = 5000;

interface Entry {
  id: string;
  key: string;
  session: ReviewSession;
}

function listenAt(server: Server, path: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

/** Runs the background process. Resolves when it has shut down; 'taken' when another one already runs. */
export async function runDaemon(options: DaemonOptions = {}): Promise<'ended' | 'taken'> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => void process.stderr.write(`${new Date().toISOString()} ${line}\n`));
  const settings = options.engine?.settings ?? (await loadSettings());
  const started = new Date();
  const code = fingerprint();

  // The socket first: it is what says "one of these is already running".
  const path = socketPath(env);
  mkdirSync(runtimeDir(env), { recursive: true, mode: 0o700 });
  const control = createServer();
  try {
    await listenAt(control, path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
    const other = await connect(env);
    if (other) {
      other.destroy();
      return 'taken';
    }
    // Left behind by a process that did not get to tidy up.
    rmSync(path, { force: true });
    await listenAt(control, path);
  }
  chmodSync(path, 0o600);
  // A command may connect while the rest is still being set up: it is kept until then.
  const connections = new Set<Socket>();
  const early: Socket[] = [];
  let greet: (socket: Socket) => void = (socket) => void early.push(socket);
  control.on('connection', (socket) => {
    connections.add(socket);
    socket.once('close', () => connections.delete(socket));
    greet(socket);
  });

  const engine = new ReviewEngine(options.engine);
  const sessions = new Map<string, Entry>();
  const byId = new Map<string, Entry>();
  let lastActive = Date.now();

  const front = await openFront({ host: '127.0.0.1', port: settings.web.port, orAny: true }, async (req, res, url) => {
    lastActive = Date.now();
    const m = /^\/r\/([\w-]+)(\/.*)?$/.exec(url.pathname);
    const entry = m ? byId.get(m[1]!) : undefined;
    if (!entry) throw new HttpError(404, 'There is no review at this address any more. Ask for it again with raven review.');
    await entry.session.handle(req, res, m![2] ?? '/', url);
  });
  log(`serving reviews on port ${front.port}${front.moved ? ` (the usual port ${settings.web.port} is taken)` : ''}, pid ${process.pid}`);

  // The tailnet: published once, when a review first asks for it, and for as long as the process runs.
  let published: Published | undefined;
  let unpublished: string | undefined;
  let publishing: Promise<void> | undefined;
  const publish = () => (publishing ??= publishOnTailnet(front.port, options.publish).then((p) => {
    published = p;
    unpublished = undefined;
    front.allowHost(p.host);
    log(`published on the tailnet at ${p.origin}`);
  }, (err: unknown) => {
    unpublished = err instanceof Error ? err.message : String(err);
    publishing = undefined; // asked again by the next review
    log(unpublished);
  }));

  const info = (entry: Entry): SessionInfo => ({
    id: entry.id,
    title: entry.session.target.title ?? entry.session.target.dir,
    dir: entry.session.target.dir,
    url: `http://127.0.0.1:${front.port}/r/${entry.id}/${entry.session.key}`,
    ...(published ? { tailnet: `${published.origin}/r/${entry.id}/${entry.session.key}` } : {}),
    waiting: entry.session.waiting,
  });
  const drop = (entry: Entry) => {
    sessions.delete(entry.key);
    byId.delete(entry.id);
  };

  let ending: Promise<void> | undefined;
  let ended!: () => void;
  const done = new Promise<void>((resolve) => (ended = resolve));
  const shutdown = (why: string) => (ending ??= (async () => {
    log(`ending: ${why}`);
    clearInterval(timer);
    control.close();
    for (const socket of connections) socket.destroy();
    await published?.stop().catch(() => {});
    await front.close().catch(() => {});
    await engine.dispose().catch(() => {});
    rmSync(path, { force: true });
    ended();
  })());

  const serveCommand = (socket: Socket) => {
    let asked = false;
    /** Called with true when the command says it has the answer, false when its connection ends first. */
    let acknowledge: ((got: boolean) => void) | undefined;
    let detach: (() => void) | undefined;
    hear<Request>(socket, (message) => {
      lastActive = Date.now();
      if (message === undefined) {
        detach?.();
        acknowledge?.(false);
        return;
      }
      if (message.op === 'ack') return void acknowledge?.(true);
      if (asked) return;
      asked = true;
      if (message.op === 'status') {
        return say(socket, {
          event: 'status', pid: process.pid, port: front.port, fingerprint: code, startedAt: started.toISOString(),
          sessions: [...sessions.values()].map(info),
          ...(published ? { published: published.origin } : {}), ...(unpublished ? { unpublished } : {}),
        });
      }
      if (message.op === 'stop') {
        say(socket, { event: 'stopping' });
        return void shutdown('asked to stop');
      }
      /**
       * Starts waiting for a review's answer on this connection: the answer is sent when it is given,
       * and kept unless the command says it has it. So are follow-ups, for a command that takes them.
       */
      const waitOn = (entry: Entry, who: string | undefined, followups: boolean) => {
        detach = entry.session.attach((answer) => new Promise<boolean>((resolve) => {
          if (socket.destroyed) return resolve(false);
          const timer = setTimeout(() => resolve(false), ACK_MS);
          acknowledge = (got) => {
            clearTimeout(timer);
            resolve(got);
          };
          say(socket, { event: 'answer', ...answer });
        }), who, followups);
      };
      /** What the change holds, for the command to say: read again when the review was open already. */
      const summaryOf = async (entry: Entry, existing: boolean) => {
        const summary = await (existing ? entry.session.current() : entry.session.opened);
        return summary ? { summary: { files: summary.total.files, additions: summary.total.additions, deletions: summary.total.deletions, base: summary.baseRef, head: summary.worktree ? 'the working tree' : summary.head } } : {};
      };
      if (message.op === 'wait') {
        // A review that is open already, by the name its page has. Nothing is opened here.
        const entry = byId.get(message.id);
        if (!entry) return say(socket, { event: 'error', message: 'That review is not open any more: the background process has ended or closed it since. Ask for it again.' });
        entry.session.lastActive = Date.now();
        return void (async () => {
          const about = await summaryOf(entry, true);
          if (socket.destroyed) return;
          waitOn(entry, message.who, message.followups === true);
          say(socket, { event: 'session', ...info(entry), existing: true, ...(entry.session.target.pullRequest ? { pullRequest: entry.session.target.pullRequest } : {}), ...about, notes: [] });
        })();
      }
      if (message.op === 'describe') {
        const entry = byId.get(message.id);
        if (!entry) return say(socket, { event: 'error', message: 'That review is not open any more: the background process has ended or closed it since. Ask for it again.' });
        entry.session.lastActive = Date.now();
        return void entry.session.describe().then(
          (change) => say(socket, { event: 'described', change, ...info(entry) }),
          (err: unknown) => say(socket, { event: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      }
      if (message.op === 'focus' || message.op === 'view') {
        const entry = byId.get(message.id);
        if (!entry) return say(socket, { event: 'error', message: 'That review is not open any more: the background process has ended or closed it since. Ask for it again.' });
        entry.session.lastActive = Date.now();
        const fail = (err: unknown) => say(socket, { event: 'error', message: err instanceof Error ? err.message : String(err) });
        if (message.op === 'focus') return void entry.session.putFocus(message.focus).then((folds) => say(socket, { event: 'focused', folds, ...info(entry) }), fail);
        return void entry.session.setView(message.shown).then((shown) => say(socket, { event: 'shown', shown, ...info(entry) }), fail);
      }
      if (message.op === 'inquiries') {
        const entry = byId.get(message.id);
        if (!entry) return say(socket, { event: 'error', message: 'That review is not open any more: the background process has ended or closed it since. Ask for it again.' });
        entry.session.lastActive = Date.now();
        const done = message.remove ? entry.session.removeInquiries(message.remove) : entry.session.orderInquiries(message.order ?? []);
        return void done.then(
          (inquiries) => say(socket, { event: 'inquiries', inquiries, ...info(entry) }),
          (err: unknown) => say(socket, { event: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      }
      if (message.op === 'inquiry') {
        const entry = byId.get(message.id);
        if (!entry) return say(socket, { event: 'error', message: 'That review is not open any more: the background process has ended or closed it since. Ask for it again.' });
        entry.session.lastActive = Date.now();
        return void entry.session.putInquiry(message.inquiry).then(
          (inquiry) => say(socket, { event: 'inquiry', inquiry, ...info(entry) }),
          (err: unknown) => say(socket, { event: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      }
      if (message.op === 'reply') {
        const entry = byId.get(message.id);
        if (!entry) return say(socket, { event: 'error', message: 'That review is not open any more: the background process has ended or closed it since. Ask for it again.' });
        entry.session.lastActive = Date.now();
        return void entry.session.reply(message.replies, message.who ?? 'An agent').then(
          ({ replied, asked }) => say(socket, { event: 'replied', replied, asked, ...info(entry) }),
          (err: unknown) => say(socket, { event: 'error', message: err instanceof Error ? err.message : String(err) }),
        );
      }
      if (message.op !== 'review') return say(socket, { event: 'error', message: 'That is not something the background process does.' });
      void (async () => {
        const repo = await openRepo(message.dir);
        // The working tree is what a review is of unless a commit is named: naming it says nothing new.
        const head = message.head === 'WORKTREE' ? undefined : message.head;
        // One page for a checkout and what is asked of it: asking again comes back to the same page.
        const key = [repo.root, head ?? '', message.base ?? ''].join('\0');
        let entry = sessions.get(key);
        const existing = !!entry;
        if (!entry) {
          const target = await targetFor(repo.root, {
            ...(message.base ? { base: message.base, baseReason: 'the base given with --base' } : {}),
            ...(message.pullRequests === false ? { pullRequests: false } : {}),
            ...(options.engine?.gh ? { gh: options.engine.gh } : {}),
          });
          const id = randomBytes(9).toString('base64url');
          const session = new ReviewSession({
            target: { ...target, ...(head ? { head } : {}), title: message.title ?? target.title },
            engine, base: `/r/${id}`, answers: 'many', who: WHO,
          });
          entry = { id, key, session };
          sessions.set(key, entry);
          byId.set(id, entry);
          log(`review ${id} opened for ${repo.root}`);
        }
        if (message.tailscale ?? settings.web.tailscale) await publish();
        const about = await summaryOf(entry, existing);
        const notes = [
          ...(front.moved ? [`The usual port ${settings.web.port} is taken, so this address lasts only until the background process ends.`] : []),
          ...((message.tailscale ?? settings.web.tailscale) && unpublished ? [unpublished] : []),
        ];
        if (socket.destroyed) return;
        if (message.followups) entry.session.offerFollowups();
        // Waiting starts before the command is told where the page is: an answer given the moment the
        // link is opened still finds it. A command that only asks where the page is does not wait.
        if (message.wait !== false) waitOn(entry, message.who, message.followups === true);
        say(socket, {
          event: 'session', ...info(entry), existing,
          ...(entry.session.target.pullRequest ? { pullRequest: entry.session.target.pullRequest } : {}),
          ...about,
          notes,
        });
      })().catch((err: unknown) => {
        say(socket, { event: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    });
  };

  const idle = settings.web.idleMs;
  const timer = setInterval(() => {
    const now = Date.now();
    for (const entry of [...sessions.values()]) {
      if (!entry.session.waiting && now - entry.session.lastActive > SESSION_TTL_MS) {
        log(`review ${entry.id} closed: nobody has looked at it for a long while`);
        drop(entry);
      }
    }
    // A page open in a browser asks how its answer stands every few seconds, and that counts as use.
    const waited = [...sessions.values()].some((entry) => entry.session.waiting);
    if (!waited && now - lastActive > idle) void shutdown('nothing has needed it for a while');
  }, Math.max(250, Math.min(idle / 4, 15_000)));
  timer.unref();

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(signal, () => void shutdown(`received ${signal}`));
  greet = serveCommand;
  for (const socket of early.splice(0)) serveCommand(socket);
  await done;
  return 'ended';
}
