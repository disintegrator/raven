// Which repositories may have their own installed tools run: a language server that a repository's
// dependencies put in node_modules or a virtual environment.
//
// The answer is the person's. They give it in a review, when it matters, or with `raven trust`. It is
// kept in raven's state folder: not in a host's settings (Paseo deletes a plugin's settings when the
// plugin is removed), and never in a repository. It is given once for a repository and holds for
// every worktree of it, wherever a worktree is: they all share one git directory, and that
// directory is what the answer is filed under.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface AllowedRepository {
  /** The repository's git directory, shared by all of its worktrees. */
  id: string;
  /** Its main checkout, for showing. */
  root: string;
  /** When it was allowed. */
  at: string;
}

interface Stored {
  repositories: Record<string, { root: string; at: string }>;
}

export class TrustStore {
  readonly file: string;
  private cached: { stamp: string; data: Stored } | undefined;
  private writes: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  /** The file as it is now. Another process (the command line, another host) may have changed it. */
  private async read(): Promise<Stored> {
    const stamp = await stat(this.file).then((s) => `${s.mtimeMs}:${s.size}`, () => 'none');
    if (this.cached?.stamp === stamp) return this.cached.data;
    let data: Stored = { repositories: {} };
    if (stamp !== 'none') {
      try {
        const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Partial<Stored>;
        const entries = Object.entries(parsed.repositories ?? {}).filter(([, v]) => v && typeof v.root === 'string');
        data = { repositories: Object.fromEntries(entries) };
      } catch {
        // A file that cannot be read allows nothing.
      }
    }
    this.cached = { stamp, data };
    return data;
  }

  private change(apply: (data: Stored) => void): Promise<void> {
    // One change at a time, each on the file as the change before it left it.
    const next = this.writes.then(async () => {
      const data = structuredClone(await this.read());
      apply(data);
      await mkdir(dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(data, null, 2)}\n`);
      await rename(temp, this.file);
      this.cached = undefined;
    });
    this.writes = next.catch(() => {});
    return next;
  }

  /** Has the person allowed this repository's own tools? */
  async has(id: string): Promise<boolean> {
    return id in (await this.read()).repositories;
  }

  allow(id: string, root: string): Promise<void> {
    return this.change((data) => {
      data.repositories[id] ??= { root, at: new Date().toISOString() };
    });
  }

  revoke(id: string): Promise<void> {
    return this.change((data) => {
      delete data.repositories[id];
    });
  }

  async list(): Promise<AllowedRepository[]> {
    return Object.entries((await this.read()).repositories).map(([id, v]) => ({ id, ...v }));
  }
}
