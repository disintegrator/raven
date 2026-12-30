// What an agent is told of a review, whichever way it reached it: the tools of raven mcp (mcp.ts), or
// a program that hosts the review in its own window and hands the reviewer's answer on (host.ts).
import { checkDiagram } from '@raven/core';
import type { Thread } from '@raven/protocol';

/** A follow-up as it is given to an agent: what it asks, the note it is under, and what was said there before. */
export interface GivenFollowup {
  followup_id: string;
  asks: string;
  author?: string | undefined;
  inquiry: string;
  path?: string | undefined;
  line?: number | undefined;
  end_line?: number | undefined;
  note?: string | undefined;
  note_author?: string | undefined;
  code?: string | undefined;
  summary?: string | undefined;
  gone?: boolean | undefined;
  earlier: Array<{ asked: string; reply?: string | undefined }>;
}

/** What approval with no comments says. */
export const APPROVED = 'The reviewer approved this change with no comments.';

/** What to do with follow-ups. */
export const REPLY_TO_FOLLOWUPS = 'Reply to each follow-up with reply_to_followups, in one call: the user sees each reply under the note. Answer what is asked; change code only when a follow-up asks for a change, and then say in the reply what you changed.';

/** Whether a Mermaid diagram draws, and its kind and size, or why it does not. One given with its fence is checked as what is inside it. */
export function diagramCheck(source: string): { drawn: boolean; kind?: string; width?: number; height?: number; error?: string } {
  const d = checkDiagram(source.replace(/^\s*```mermaid[^\n]*\n/, '').replace(/\n```\s*$/, ''));
  return 'error' in d ? { drawn: false, error: d.error } : { drawn: true, ...d };
}

/** The follow-ups asked in these threads, for an agent: each with its note, and what was said under it before. */
export function followupsOf(threads: readonly Thread[]): Array<GivenFollowup> {
  return threads.flatMap((t) => {
    const a = t.about;
    const earlier = t.followups.filter((f) => f.state === 'answered').map((f) => ({ asked: f.body, ...(f.reply ? { reply: f.reply.body } : {}) }));
    return t.followups.filter((f) => f.state === 'asked').map((f) => ({
      followup_id: f.id, asks: f.body, ...(f.author ? { author: f.author } : {}), inquiry: a.title,
      ...(a.path !== undefined ? { path: a.path } : {}), ...(a.line !== undefined ? { line: a.line } : {}), ...(a.endLine !== undefined ? { end_line: a.endLine } : {}),
      ...(a.note !== undefined ? { note: a.note } : {}), ...(a.author ? { note_author: a.author } : {}),
      ...(a.code !== undefined ? { code: a.code } : {}), ...(a.summary !== undefined ? { summary: a.summary } : {}),
      ...(t.gone ? { gone: true } : {}), earlier,
    }));
  });
}

/** A block of text quoted in Markdown, each line of it. */
const quoted = (s: string) => s.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
/** A code block that what it holds cannot end early. */
const fenced = (s: string) => {
  const fence = '`'.repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}\n${s}\n${fence}`;
};

/** Follow-ups as an agent reads them: each under a heading, with its note, what came before, and what it asks. */
export function followupsText(list: ReadonlyArray<GivenFollowup>): string {
  return list.map((f) => {
    const where = f.path === undefined ? 'its summary' : `the note on ${f.path}${f.line === undefined ? '' : `:${f.line}${f.end_line && f.end_line !== f.line ? `-${f.end_line}` : ''}`}`;
    return [
      `### Follow-up ${f.followup_id}: on ${where}, in "${f.inquiry}"`,
      ...(f.gone ? ['That note has since been taken out of the review, or written anew. As it read then:'] : []),
      ...(f.summary !== undefined ? [`The summary${f.note_author ? ` (by ${f.note_author})` : ''}:`, quoted(f.summary)] : []),
      ...(f.note !== undefined ? [`The note${f.note_author ? ` (by ${f.note_author})` : ''}:`, quoted(f.note)] : []),
      ...(f.code ? ['The code it is about:', fenced(f.code)] : []),
      ...f.earlier.flatMap((e) => [`Asked before:`, quoted(e.asked), ...(e.reply ? ['Replied:', quoted(e.reply)] : [])]),
      `${f.author ?? 'The user'} asks:`,
      quoted(f.asks),
    ].join('\n\n');
  }).join('\n\n');
}
