// Waiting for a review as a task: the MCP Tasks extension (io.modelcontextprotocol/tasks, protocol
// revision 2026-07-28). A host that declares the extension on a call is answered at once with a
// task, and from then on asks how the task stands. The agent's turn is free meanwhile, and the host
// brings it the answer when the reviewer gives it: the wait is a subscription, not a call that hangs.
//
// A task here is one wait on one open review:
//
//   - While it waits it holds a connection to the background process, as a waiting command does, so
//     the page says "An agent is waiting for your answer".
//   - An answer is handed over when the host next asks how the task stands, and only then counts as
//     sent: nothing else here says that an answer arrived. Until then it is held on the connection
//     it came on, unacknowledged. A host that does not ask in time loses nothing: the connection is
//     let go, the background process keeps the answer as it does for any command that went away,
//     and the task asks for it again when the host is back.
//   - A wait has no end of its own. It ends with an answer, when the host cancels it, after the
//     time the call asked for, or with this process.
//   - Its id starts with the review's, so a host that asks about a task this process does not know
//     (the host was restarted and resumed its session) is given the wait back, for as long as the
//     background process still has the review.
//
// Hosts are not told when a task changes: they ask (the extension's default). Notifying is optional
// in the extension, and the host this was built against, Claude Code, does not subscribe.
import { randomBytes } from 'node:crypto';
import type { Socket } from 'node:net';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { ENDED, GONE, WHO, type Answer, type Page } from './ask.ts';
import { connect, hear, say, type Event } from './background.ts';

/** The extension's name: what a server declares, and what a host's call carries when it can take a task. */
export const TASKS_EXTENSION = 'io.modelcontextprotocol/tasks';

/** A tool's result: what a task carries once it is done. */
export type ToolResult = CallToolResult;

/** What a host is told of a task: the extension's Task, with the tool's result once it has one. */
export interface TaskState {
  taskId: string;
  status: 'working' | 'completed' | 'cancelled';
  statusMessage: string;
  createdAt: string;
  lastUpdatedAt: string;
  /** A wait has no time after which it is forgotten. */
  ttlMs: null;
  /** How often the host is asked to ask. */
  pollIntervalMs: number;
  result?: ToolResult;
}

export interface TaskOptions {
  /** The environment the background process is found in. */
  env: Record<string, string | undefined>;
  /** The tool's result for an answer. */
  answered(page: Page | undefined, answer: Answer): ToolResult;
  /** The tool's result when the time a call asked for ran out with no answer. */
  unanswered(page: Page | undefined): ToolResult;
  /** The tool's result for a wait that cannot go on. */
  failed(err: unknown): ToolResult;
  /** How often hosts are asked to ask, in milliseconds. */
  pollMs?: number;
  /** How long an answer is held for the host to come and take it, in milliseconds. */
  holdMs?: number;
}

export interface WaitTasks {
  /**
   * Starts a wait on an open review. Throws when the review is not open: then there is no task.
   * `shape` makes what it ends with the result of the tool that started it, when that is not the wait.
   */
  start(review: string, timeoutMs?: number, shape?: (result: ToolResult) => ToolResult): Promise<TaskState>;
  /** Does a wait of this host's run on this review now: one that has not ended. */
  running(review: string): boolean;
  /** How a task stands now. An answer that has come is handed over here. Undefined for a task nobody knows. */
  get(taskId: string): Promise<TaskState | undefined>;
  /** How a task of this process stood when it was last asked about: nothing is handed over, and nothing taken up again. */
  peek(taskId: string): TaskState | undefined;
  /** Stops a wait. An answer given later is kept for the next call. Undefined for a task nobody knows. */
  cancel(taskId: string): Promise<TaskState | undefined>;
  /** Lets go of every wait: the host has gone. */
  close(): void;
}

/**
 * How often a host is asked to ask. The reviewer's "send" is answered when the host next asks, so
 * this is also how long the page waits to hear that its comments arrived: a second at most. A
 * question on a pipe costs next to nothing.
 */
const POLL_MS = 1000;
/**
 * How long an answer is held for the host. Less than the background process waits to hear that an
 * answer arrived (daemon.ts, ACK_MS), so the answer is either handed over or still its to keep.
 */
const HOLD_MS = 4000;

interface Task {
  id: string;
  /** The review's id: its page's. */
  review: string;
  /** What the background process last said of the review. */
  page?: Page;
  status: TaskState['status'];
  statusMessage: string;
  createdAt: string;
  lastUpdatedAt: string;
  result?: ToolResult;
  /** The connection this task waits on. While it is open, the page says an agent is waiting. */
  listener?: Socket;
  /** An answer that has arrived and is not yet with the host. */
  held?: { answer: Answer; socket: Socket; timer: NodeJS.Timeout };
  /** An answer is kept for this task in the background process: asked for again when the host next asks. */
  kept: boolean;
  deadline?: NodeJS.Timeout;
  /** Makes what the wait ends with the result of the tool that started it. */
  shape?: (result: ToolResult) => ToolResult;
}

export function waitTasks(options: TaskOptions): WaitTasks {
  const { env } = options;
  const pollMs = options.pollMs ?? POLL_MS;
  const holdMs = options.holdMs ?? HOLD_MS;
  const tasks = new Map<string, Task>();
  /** Tasks being taken up again, so that two questions about one of them start one wait. */
  const reviving = new Map<string, Promise<Task | undefined>>();
  let closed = false;

  const touch = (task: Task, message: string) => {
    task.statusMessage = message;
    task.lastUpdatedAt = new Date().toISOString();
  };
  const state = (task: Task): TaskState => ({
    taskId: task.id, status: task.status, statusMessage: task.statusMessage,
    createdAt: task.createdAt, lastUpdatedAt: task.lastUpdatedAt, ttlMs: null, pollIntervalMs: pollMs,
    ...(task.result ? { result: task.result } : {}),
  });
  const waiting = (page: Page) => `Waiting for the review of "${page.title}" to be answered at ${page.tailnet ?? page.url}`;

  /** Lets go of what a task holds open. An answer held is not acknowledged, so the background process keeps it. */
  const release = (task: Task) => {
    clearTimeout(task.deadline);
    if (task.held) {
      clearTimeout(task.held.timer);
      task.held.socket.destroy();
      task.held = undefined;
    }
    const socket = task.listener;
    task.listener = undefined;
    socket?.destroy();
  };
  const finish = (task: Task, result: ToolResult) => {
    release(task);
    task.status = 'completed';
    task.result = task.shape && !result.isError ? task.shape(result) : result;
    touch(task, result.isError ? 'The wait could not go on.' : 'The wait is over.');
  };

  /**
   * Starts waiting on the task's review. Resolves once the background process has said the review
   * is there; rejects when it is not.
   */
  const listen = async (task: Task): Promise<void> => {
    const socket = await connect(env);
    // The task ended while this was on its way: there is nothing to listen for.
    if (task.status !== 'working') return void socket?.destroy();
    if (!socket) throw new Error(GONE);
    task.listener = socket;
    let there = false;
    await new Promise<void>((resolve, reject) => {
      hear<Event>(socket, (message) => {
        // A connection the task has let go of has nothing more to say to it.
        if (task.listener !== socket && task.held?.socket !== socket) return;
        if (message === undefined || message.event === 'error') {
          // Before the review is there, the one thing that can be wrong is that it is not.
          const why = new Error(!there ? GONE : message ? message.message : ENDED);
          if (task.held?.socket === socket) {
            clearTimeout(task.held.timer);
            task.held = undefined;
          }
          if (task.listener === socket) task.listener = undefined;
          socket.destroy();
          // Before the review was there, whoever asked for the wait is told; after, the task is.
          if (!there) return reject(why);
          if (task.status === 'working' && !task.kept) finish(task, options.failed(why));
          return;
        }
        if (message.event === 'session') {
          there = true;
          task.page = message;
          touch(task, waiting(message));
          return resolve();
        }
        if (message.event === 'answer') {
          // Not acknowledged yet: the comments count as sent when the host has them. The host asks
          // every moment or so; if it does not come, the connection is let go and the answer stays
          // where it is kept for whoever asks next, which will be this task.
          task.listener = undefined;
          const timer = setTimeout(() => {
            task.held = undefined;
            task.kept = true;
            socket.destroy();
          }, holdMs);
          timer.unref();
          task.held = { answer: message, socket, timer };
        }
      });
      say(socket, { op: 'wait', id: task.review, who: WHO, followups: true });
    });
  };

  const make = (id: string, review: string): Task => {
    const now = new Date().toISOString();
    return { id, review, status: 'working', statusMessage: 'Waiting for the review to be answered', createdAt: now, lastUpdatedAt: now, kept: false };
  };

  /** Waiting has begun for a task: it is one of this host's now, unless the host went away meanwhile. */
  const keep = (task: Task): boolean => {
    if (closed) release(task);
    else tasks.set(task.id, task);
    return !closed;
  };

  /** A task this process does not know, whose id names a review the background process still has: the wait is taken up again. */
  const revive = (taskId: string): Promise<Task | undefined> => {
    const review = /^([\w-]+)\.[\w-]+$/.exec(taskId)?.[1];
    if (!review || closed) return Promise.resolve(undefined);
    let pending = reviving.get(taskId);
    if (!pending) {
      const task = make(taskId, review);
      pending = listen(task).then(() => (keep(task) ? task : undefined), () => undefined).finally(() => reviving.delete(taskId));
      reviving.set(taskId, pending);
    }
    return pending;
  };

  return {
    async start(review, timeoutMs, shape) {
      const task = make(`${review}.${randomBytes(9).toString('base64url')}`, review);
      if (shape) task.shape = shape;
      await listen(task);
      if (!keep(task)) throw new Error('The host has gone: nothing waits for it any more.');
      if (timeoutMs !== undefined) {
        // A wait that runs as a task has no end of its own; this call asked for one. With no answer
        // by then, the task ends saying so. An answer that has come wins, and one that is still
        // with the background process stays there, for the next call.
        task.deadline = setTimeout(() => {
          if (task.status === 'working' && !task.held && !task.kept) finish(task, options.unanswered(task.page));
        }, timeoutMs);
        task.deadline.unref();
      }
      return state(task);
    },

    async get(taskId) {
      const task = tasks.get(taskId) ?? (await revive(taskId));
      if (!task) return undefined;
      if (task.status === 'working' && task.held) {
        const { answer, socket, timer } = task.held;
        clearTimeout(timer);
        task.held = undefined;
        // The host is here for it: only now do the comments count as sent.
        say(socket, { op: 'ack' });
        socket.end();
        finish(task, options.answered(task.page, answer));
      } else if (task.status === 'working' && task.kept) {
        // The host is back. What was kept is asked for on a connection of this task's again: it
        // arrives as any answer does, and is handed over as any is, at the host's next question.
        // Taken back by the reviewer meanwhile, or given to another that asked, and the task waits on.
        task.kept = false;
        try {
          await listen(task);
        } catch (err) {
          finish(task, options.failed(err));
        }
      }
      return state(task);
    },

    running(review) {
      return [...tasks.values()].some((t) => t.review === review && t.status === 'working');
    },

    peek(taskId) {
      const task = tasks.get(taskId);
      return task && state(task);
    },

    async cancel(taskId) {
      const task = tasks.get(taskId);
      if (!task) return undefined;
      if (task.status === 'working') {
        release(task);
        task.status = 'cancelled';
        touch(task, `Stopped waiting. The review stays open${task.page ? ` at ${task.page.tailnet ?? task.page.url}` : ''}, and an answer given there is kept for the next call.`);
      }
      return state(task);
    },

    close() {
      closed = true;
      for (const task of tasks.values()) release(task);
      tasks.clear();
    },
  };
}
