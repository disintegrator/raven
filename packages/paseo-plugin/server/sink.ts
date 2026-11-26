// Sends review comments to a Paseo agent. Each single-line comment also travels as Paseo's native review
// attachment (what Paseo's own diff sends), so the agent sees exact file and line context; ranges and
// removed-code comments are covered by the Markdown message body.
import type { ChangeSetSummary, Comment, FileView } from '@raven/protocol';

type ReviewLine = { oldLineNumber: number | null; newLineNumber: number | null; type: 'context' | 'add' | 'remove'; content: string };

// "application/paseo-review" is Paseo's name for its own review attachment, not this tool's old name.
export interface ReviewAttachment {
  type: 'review';
  mimeType: 'application/paseo-review';
  cwd: string;
  mode: 'all' | 'uncommitted' | 'base';
  baseRef?: string | null;
  comments: Array<{
    filePath: string;
    side: 'old' | 'new';
    lineNumber: number;
    body: string;
    context: { hunkHeader: string; targetLine: ReviewLine; lines: ReviewLine[] };
  }>;
}

export function reviewAttachment(summary: ChangeSetSummary, comments: Comment[], fileOf: (path: string) => FileView | undefined): ReviewAttachment {
  return {
    type: 'review',
    mimeType: 'application/paseo-review',
    cwd: summary.repoRoot,
    mode: summary.worktree ? 'all' : 'base',
    baseRef: summary.baseRef,
    comments: comments.flatMap((c) => {
      const file = fileOf(c.anchor.path);
      const text = c.anchor.side === 'new' ? file?.newText : file?.oldText;
      if (!text) return [];
      const lines = text.split('\n');
      const line = (n: number): ReviewLine => ({
        oldLineNumber: c.anchor.side === 'old' ? n : null,
        newLineNumber: c.anchor.side === 'new' ? n : null,
        type: 'context',
        content: lines[n - 1] ?? '',
      });
      const from = Math.max(1, c.anchor.line - 3);
      const to = Math.min(lines.length, (c.anchor.endLine ?? c.anchor.line) + 3);
      return [{
        filePath: c.anchor.path,
        side: c.anchor.side,
        lineNumber: c.anchor.line,
        body: c.body,
        context: {
          hunkHeader: `@@ ${c.anchor.side === 'old' ? '-' : '+'}${from},${to - from + 1} @@`,
          targetLine: { ...line(c.anchor.line), type: c.anchor.side === 'old' ? 'remove' : 'add' },
          lines: Array.from({ length: to - from + 1 }, (_, i) => line(from + i)),
        },
      }];
    }),
  };
}
