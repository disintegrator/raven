import { spawn } from 'node:child_process';
import { git } from './exec.ts';
import type { Repo } from './repo.ts';

/** Sizes of blobs, from one `git cat-file --batch-check`. Missing objects are left out. */
export async function blobSizes(repo: Repo, shas: string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  if (!shas.length) return sizes;
  const out = await git(['cat-file', '--batch-check'], { cwd: repo.root, input: shas.join('\n') + '\n' });
  for (const line of out.toString('utf8').split('\n')) {
    const [sha, type, size] = line.split(' ');
    if (sha && type === 'blob' && size) sizes.set(sha, Number(size));
  }
  return sizes;
}

/** Full contents of blobs, from one `git cat-file --batch`. */
export async function readBlobs(repo: Repo, shas: string[]): Promise<Map<string, Buffer>> {
  const blobs = new Map<string, Buffer>();
  const unique = [...new Set(shas)];
  if (!unique.length) return blobs;
  const out = await git(['cat-file', '--batch'], { cwd: repo.root, input: unique.join('\n') + '\n' });
  let pos = 0;
  while (pos < out.length) {
    const eol = out.indexOf(0x0a, pos);
    if (eol < 0) break;
    const [sha, type, size] = out.subarray(pos, eol).toString('utf8').split(' ');
    pos = eol + 1;
    if (!sha || type === 'missing' || size === undefined) continue;
    const n = Number(size);
    blobs.set(sha, out.subarray(pos, pos + n));
    pos += n + 1; // contents are followed by a newline
  }
  return blobs;
}

/** The first `limit` bytes of a blob, without reading the rest: for headers of very large files. */
export function readBlobHead(repo: Repo, sha: string, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['cat-file', 'blob', sha], { cwd: repo.root, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    let total = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= limit) child.kill();
    });
    child.on('error', reject);
    child.on('close', () => resolve(Buffer.concat(chunks).subarray(0, limit)));
  });
}

/** Decodes text, or returns undefined for content that looks binary (a NUL in the first 8 KB). */
export function decodeText(buf: Buffer): string | undefined {
  if (buf.subarray(0, 8192).includes(0)) return undefined;
  return buf.toString('utf8');
}
