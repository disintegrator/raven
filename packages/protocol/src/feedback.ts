import type { ChangeSetSummary, Comment } from './model.ts';

/**
 * Renders comments as Markdown an agent (or a person) can act on: grouped by file, in line order, each
 * with the code it was written against. Hosts with a richer channel can send the same comments natively.
 */
export function feedbackMarkdown(summary: Pick<ChangeSetSummary, 'worktree' | 'head' | 'baseRef'>, comments: Comment[], me?: string): string {
  if (!comments.length) return '';
  const byFile = new Map<string, Comment[]>();
  for (const c of comments) (byFile.get(c.anchor.path) ?? byFile.set(c.anchor.path, []).get(c.anchor.path)!).push(c);
  const range = (c: Comment) => (c.anchor.endLine && c.anchor.endLine !== c.anchor.line ? `lines ${c.anchor.line}-${c.anchor.endLine}` : `line ${c.anchor.line}`);
  const head = summary.worktree ? 'the working tree' : summary.head;
  const out = [`Review comments on ${head} (against ${summary.baseRef}): ${comments.length} comment${comments.length === 1 ? '' : 's'} in ${byFile.size} file${byFile.size === 1 ? '' : 's'}.`];
  for (const [path, list] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    out.push('', `## ${path}`);
    for (const c of list.sort((a, b) => a.anchor.line - b.anchor.line)) {
      const where = `${range(c)}${c.anchor.side === 'old' ? ' (removed code)' : ''}${c.anchor.key ? `, in ${c.anchor.key.slice(c.anchor.key.indexOf('#') + 1)}` : ''}`;
      // A comment that somebody else wrote says so: the reviewer is passing it on.
      out.push('', `- ${where}${c.author && c.author !== me ? `, from ${c.author}` : ''}:`);
      if (c.quote.trim()) out.push('', '  ```', ...c.quote.split('\n').map((l) => `  ${l}`), '  ```');
      out.push('', ...c.body.trim().split('\n').map((l) => `  ${l}`));
    }
  }
  return out.join('\n') + '\n';
}
