// What the review app needs from its host. Every host (the `serve` page, a shared file)
// implements this one interface; the app never sees a transport.
import type { MethodInput, MethodName, MethodOutput } from '@raven/protocol';

export interface AgentChoice {
  id: string;
  title: string;
  status: string;
}

export interface ReviewClient {
  /** Calls one protocol method. */
  call<M extends MethodName>(method: M, input: MethodInput<M>): Promise<MethodOutput<M>>;
  /** Opens the change the host is showing: a workspace's branch, a CLI target, and so on. */
  openChange(scope: 'all' | 'committed'): Promise<MethodOutput<'changeset.open'> & { title: string; pullRequest?: number }>;
  /** Agents the review can be sent to. Hosts without agents return an empty list. */
  agents(): Promise<AgentChoice[]>;
  /** Sends the unsent comments to one agent; resolves with how many were sent. */
  send(changeSetId: string, agentId: string): Promise<number>;
  /** The directory rules apply to (the repository the change lives in). */
  readonly dir: string;
  /**
   * Set where a command can ask for the review's answer and wait for it (raven review). The review
   * then shows when one is waiting, and gives its answer: the comments, or approval with none. Hosts
   * that send comments to an agent of their own leave it out.
   */
  readonly answers?: Answers;
  /**
   * Makes a file that holds the review as it stands, to hand to somebody: the change, the comments
   * and the canvas, with the code they show. Resolves with the file's name and its contents. Hosts
   * that cannot make one leave it out.
   */
  share?(changeSetId: string): Promise<{ name: string; html: string }>;
  /** Set when the page shows a copy of somebody's review (a shared file), not a review under way. */
  readonly shared?: Shared;
}

/** A copy of a review, opened by a reader. */
export interface Shared {
  /** Whose review it is. */
  by?: string;
  /** When the copy was made. */
  at: string;
  /** The name the reader's own comments are signed with, once they have given one. */
  name(): string | undefined;
  setName(name: string): void;
}

/** Where an answer stands. `who` starts a sentence: "The command that opened this review". */
export interface AnswerState {
  /** A command is waiting for the answer right now. */
  waiting: boolean;
  who: string;
  /** An answer has been given that no command has yet; it goes to the next that asks. */
  ready?: 'comments' | 'approval';
  /** An answer ends the review: its host is the command that waits, and goes with it. */
  closes?: boolean;
  /**
   * The review is shown beside a conversation, and an answer goes there at once (raven host): nobody
   * has to ask for it, and nothing is kept for later.
   */
  direct?: boolean;
  /** An agent that takes follow-ups has this review: the page offers them (decision 0026). */
  followups?: boolean;
}

/** What became of an answer: handed to a waiting command or kept for the next, and whether that ended the review. */
export interface Answered {
  delivered: boolean;
  /** The review's host has gone with the answer: the page has nothing more to show. */
  closed: boolean;
}

export interface Answers {
  /** Asked every few seconds, so the page knows when a command starts or stops waiting. */
  state(): Promise<AnswerState>;
  /** The comments not sent yet are the answer. Rejects when the reviewer thinks better of it. */
  send(changeSetId: string): Promise<Answered & { sent: number }>;
  /** Approval with no comments is the answer. */
  approve(changeSetId: string): Promise<Answered>;
  /** Takes back an answer that no command has yet. */
  takeBack(): Promise<void>;
  /**
   * Asks the follow-ups written and not asked yet; or with `ids` those, which an agent took and never
   * replied to, asked again. Says how many were asked, and whether an agent has them now.
   */
  ask(changeSetId: string, ids?: string[]): Promise<{ asked: number; delivered: boolean }>;
}

/** Colours the app takes from its host; Paseo maps its theme here, the standalone page uses defaults. */
export interface HostTheme {
  surface0: string;
  surface1: string;
  surface2: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
  dark: boolean;
  /** The host's code font stack and size (Paseo: Settings, Appearance). Absent means the defaults below. */
  fontMono?: string;
  codeFontSize?: number;
  /** The host's interface font stack, when it does not already apply one to the page. */
  fontUi?: string;
  // The host's measures, in CSS pixels, for a review that is to look a part of it. Each stands on its
  // own: one left out is the app's, which is the number given here.
  /** What is read (13), and what stands beside it, small controls included (12). */
  uiFontSize?: number;
  smallFontSize?: number;
  /** The height of a line of code (19; with a codeFontSize, 1.6 of it). */
  codeLineHeight?: number;
  /** A button, a field or a choice (26); and a small one (22), which the header's are too where this is given. */
  controlHeight?: number;
  smallControlHeight?: number;
  /** The corners of a control (6), and of a sheet, a pane or a note (0). */
  controlRadius?: number;
  panelRadius?: number;
  /** Between controls side by side (7), and inside one, beside its words (10). */
  controlGap?: number;
  controlPadding?: number;
  /** Between the edge of the header, a pane or a sheet and what it holds (14). */
  contentGap?: number;
  /** What a sheet, a list or a passing message casts: a CSS box-shadow. */
  shadow?: string;
}

export const DARK_THEME: HostTheme = {
  surface0: '#181B1A', surface1: '#1E2120', surface2: '#272A29', border: '#252B2A', foreground: '#fafafa',
  foregroundMuted: '#A1A5A4', accent: '#20744A', accentForeground: '#ffffff', statusSuccess: '#6cb17b',
  statusWarning: '#c09664', statusDanger: '#d8847b', dark: true,
};

export const LIGHT_THEME: HostTheme = {
  surface0: '#ffffff', surface1: '#fafafa', surface2: '#f4f4f5', border: '#e4e4e7', foreground: '#1a1a1e',
  foregroundMuted: '#71717a', accent: '#20744A', accentForeground: '#ffffff', statusSuccess: '#3e704a',
  statusWarning: '#7b5d39', statusDanger: '#9d433b', dark: false,
};
