// Sharing a review as one file. The file is a page that holds the snapshot and the review app, and
// opens with no repository and no server (protocol/page.ts). Taking a shared file back in brings
// the comments a reader wrote in it into the review.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { ReviewEngine } from '@raven/core';
import { readSnapshot, snapshotFileName, snapshotHtml, type Snapshot } from '@raven/protocol';

let bundled: Promise<string> | undefined;
/** The script that goes inside a shared file, built once for the life of the process. */
export function viewerScript(): Promise<string> {
  return (bundled ??= build({
    entryPoints: [fileURLToPath(new URL('./web/viewer.ts', import.meta.url))],
    bundle: true, format: 'iife', platform: 'browser', target: 'es2022', minify: true, write: false, logLevel: 'silent',
  }).then((out) => out.outputFiles[0]!.text));
}

export interface SharedFile {
  /** A name for the file: the review's title, as a file name. */
  name: string;
  html: string;
  snapshot: Snapshot;
}

/** The file for a review as it stands now. */
export async function shareFile(engine: ReviewEngine, changeSetId: string, about: { title?: string; pullRequest?: number } = {}): Promise<SharedFile> {
  const [snapshot, viewer] = await Promise.all([engine.snapshot(changeSetId, about), viewerScript()]);
  return { name: snapshotFileName(snapshot), html: snapshotHtml(snapshot, viewer), snapshot };
}

export async function writeShare(path: string, html: string): Promise<void> {
  await writeFile(path, html);
}

/** The snapshot in a shared file (the page, or the snapshot's JSON on its own). */
export async function readShare(path: string): Promise<Snapshot> {
  return readSnapshot(await readFile(path, 'utf8'));
}
