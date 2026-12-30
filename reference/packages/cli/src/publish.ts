// Publishing the review page over the person's tailnet, for a browser on another machine than the
// one the review runs on (a remote dev box). The page stays bound to this machine; Tailscale Serve
// carries HTTPS requests from the tailnet to it. Only devices on the tailnet can reach it, and the
// page still opens only from the link with its key.
//
// `tailscale serve` runs in the foreground for as long as the review does, as a child of this
// process: Tailscale drops what a foreground serve published when it ends, so nothing is left behind.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { which } from '@raven/core';

export interface Published {
  /** The address the page answers at on the tailnet, without a path: "https://box.example.ts.net:43127". */
  origin: string;
  /** The same, as a request names it: "box.example.ts.net:43127". */
  host: string;
  /** Takes the page off the tailnet. */
  stop(): Promise<void>;
}

export interface PublishOptions {
  /** The environment to find and run tailscale in; tests point PATH at a stand-in. */
  env?: Record<string, string | undefined>;
  /** How long Tailscale has to say the page is up. */
  timeoutMs?: number;
}

interface TailscaleStatus {
  BackendState?: string;
  Self?: { DNSName?: string };
}

function run(bin: string, args: string[], env: Record<string, string | undefined>, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { env: env as NodeJS.ProcessEnv, timeout: timeoutMs, maxBuffer: 32 << 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr).trim().split('\n')[0] || err.message));
      else resolve(stdout);
    });
  });
}

/** Ends a child and waits for it: asked first, as Ctrl+C would, then made to. */
async function end(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const within = (ms: number) => Promise.race([gone.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms).unref())]);
  child.kill('SIGINT');
  if (await within(3000)) return;
  child.kill('SIGKILL');
  await within(2000);
}

/**
 * Publishes a server on this machine's port over the tailnet, at the same port number. Rejects with a
 * sentence for the person when it cannot: Tailscale missing or not connected, or Serve refusing.
 */
export async function publishOnTailnet(port: number, options: PublishOptions = {}): Promise<Published> {
  const env = options.env ?? process.env;
  const tailscale = await which('tailscale', env.PATH);
  if (!tailscale) throw new Error('Tailscale is not installed where the review runs, so the page is not on your tailnet.');
  let status: TailscaleStatus;
  try {
    status = JSON.parse(await run(tailscale, ['status', '--json'], env, 10_000)) as TailscaleStatus;
  } catch (err) {
    throw new Error(`Tailscale did not say how it stands, so the page is not on your tailnet: ${err instanceof Error ? err.message : String(err)}`);
  }
  const name = status.Self?.DNSName?.replace(/\.$/, '');
  if (status.BackendState !== 'Running' || !name) throw new Error('Tailscale is not connected, so the page is not on your tailnet.');

  const child = spawn(tailscale, ['serve', `--https=${port}`, `http://127.0.0.1:${port}`], { env: env as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  const up = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Tailscale Serve did not start in time')), options.timeoutMs ?? 15_000);
    const hear = (chunk: Buffer) => {
      said += chunk.toString('utf8');
      // It prints where the page is available once it is. (Its other messages can hold links too:
      // only this machine's own address means the page is up.)
      if (said.toLowerCase().includes(`https://${name!.toLowerCase()}`)) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout!.on('data', hear);
    child.stderr!.on('data', hear);
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      const why = said.trim().split('\n').filter(Boolean).at(-1);
      reject(new Error(why || `tailscale serve exited with code ${code}`));
    });
  });
  try {
    await up;
  } catch (err) {
    await end(child);
    throw new Error(`Tailscale Serve would not publish the page, so it is not on your tailnet: ${err instanceof Error ? err.message : String(err)}`);
  }
  const host = `${name}:${port}`.toLowerCase();
  return { origin: `https://${host}`, host, stop: () => end(child) };
}
