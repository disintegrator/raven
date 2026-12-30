// The notes written into a review (decision 0014), as plain data: which are about a file and where
// in it, what each one's heading says, its text as paragraphs with `code` in them, and which lines
// they keep in the diff. A note explains; nothing here has to do with comments.
import type { Inquiry, NoteStop } from '@raven/protocol';
import type { LineRow } from './rows.ts';

/** A note, with the line of inquiry it is a stop of and its place there, from 0. */
export interface NoteAt {
  inquiry: Inquiry;
  stop: NoteStop;
  index: number;
}

/** Every note about a file, in the order of the inquiries and their stops. */
export const notesOf = (inquiries: readonly Inquiry[], path: string): NoteAt[] =>
  inquiries.flatMap((inquiry) => inquiry.stops.flatMap((stop, index) => (stop.path === path ? [{ inquiry, stop, index }] : [])));

/** What a note is about, in a few words: "line 102", "lines 14 to 15", "this file". */
export const noteWhere = (stop: NoteStop) => (stop.line === undefined ? 'this file' : stop.endLine ? `lines ${stop.line} to ${stop.endLine}` : `line ${stop.line}`);

/** A note's heading: its inquiry, which stop of it this is, and what it is about. */
export const noteHeading = ({ inquiry, stop, index }: NoteAt) => `${inquiry.title}, ${index + 1} of ${inquiry.stops.length}: ${noteWhere(stop)}`;

/** Who wrote a note: whoever wrote the stop, else whoever began the inquiry. */
export const noteAuthor = ({ inquiry, stop }: NoteAt) => stop.author ?? inquiry.author;

/** What a note says when what it is about has changed since it was written. */
export const staleInWords = (stop: NoteStop) => (stop.line === undefined ? 'This file has gone since this was written.' : 'These lines have changed since this was written.');

/** The lines a note stands under: the last of the lines it is about. Undefined for a note about a whole file. */
export const noteLine = (stop: NoteStop) => (stop.line === undefined ? undefined : (stop.endLine ?? stop.line));

/** A piece of a paragraph of a note: plain text, or `code`. */
export interface ProsePiece {
  text: string;
  code: boolean;
}

/** Text with `names` from the code set as code: a paragraph for each block of it, as pieces of text. Never markup. */
export const prose = (body: string): ProsePiece[][] =>
  body.split(/\n\s*\n/).map((para) => para.split('`').flatMap((text, i) => (text ? [{ text, code: i % 2 === 1 }] : [])));

/** "3 stops", "1 stop". */
export const stopsInWords = (n: number) => `${n} stop${n === 1 ? '' : 's'}`;

/**
 * A line the diff keeps in view, with the lines around it, as it keeps a changed one: one that a
 * note is about (decision 0014, point 7). Undefined when no note is about lines of this file.
 */
export function notedLines(notes: readonly NoteAt[]): ((row: LineRow) => boolean) | undefined {
  const spans = notes.flatMap(({ stop }) => (stop.line === undefined ? [] : [[stop.line, stop.endLine ?? stop.line] as const]));
  if (!spans.length) return undefined;
  return (row) => row.newLine !== undefined && spans.some(([from, to]) => row.newLine! >= from && row.newLine! <= to);
}

/** The inquiries in `now` that were not in `before` as they stand: new ones, and ones written again. */
export function freshInquiries(before: readonly Inquiry[], now: readonly Inquiry[]): Inquiry[] {
  const known = new Set(before.map((q) => `${q.id} ${q.at}`));
  return now.filter((q) => !known.has(`${q.id} ${q.at}`));
}

/** What the page says when somebody has written out a line of inquiry while it was open. */
export const freshInWords = (q: Inquiry) => `${q.author} wrote out a line of inquiry: "${q.title}". It is at the top of the outline.`;

/** What the outline says of the inquiry being walked, under its name. */
export const begunInWords = (q: Inquiry) => `Begun by ${q.author}. It explains; it asks nothing of anybody.`;
