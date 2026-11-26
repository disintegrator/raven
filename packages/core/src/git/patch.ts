import type { LineRange } from '@paseo-review/protocol';

export interface FilePatch {
  /** From the `diff --git a/x b/y` header; used to check alignment with --raw output. */
  header: string;
  /** Changed lines at head and removed lines at the base, as inclusive ranges. */
  added: LineRange[];
  removed: LineRange[];
  binary: boolean;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Collapses ascending line numbers into inclusive ranges. */
function ranges(lines: number[]): LineRange[] {
  const out: LineRange[] = [];
  for (const n of lines) {
    const last = out.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

/**
 * Splits `git diff` output (with context) into one entry per file, in output order, recording exactly
 * which lines were added and removed.
 *
 * Context matters: git can align a change differently with -U0 than with context. On gram#8377,
 * netingress/attestation.go is +182/-24 with -U0 but +179/-21 with the default context, which is what
 * numstat and every diff view report. So hunks are walked line by line from a normal diff.
 */
export function parsePatch(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  let current: { header: string; added: number[]; removed: number[]; binary: boolean } | undefined;
  let inHunk = false;
  let oldLine = 0;
  let newLine = 0;
  const finish = () => {
    if (current) files.push({ header: current.header, added: ranges(current.added), removed: ranges(current.removed), binary: current.binary });
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      finish();
      current = { header: line, added: [], removed: [], binary: false };
      inHunk = false;
      continue;
    }
    if (!current) continue;
    const hunk = HUNK.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') current.binary = true;
      continue;
    }
    switch (line[0]) {
      case ' ': oldLine++; newLine++; break;
      case '-': current.removed.push(oldLine++); break;
      case '+': current.added.push(newLine++); break;
      case '\\': break; // "\ No newline at end of file"
      default: inHunk = false;
    }
  }
  finish();
  return files;
}
