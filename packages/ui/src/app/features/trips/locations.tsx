// The places a lookup found, as a side trip lists them: where each is, how it stands with the change,
// and its line. Each is a way on: clicked, it opens as a pane of its own from this one.
import * as stylex from '@stylexjs/stylex';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { NavLoc, NavOutside, NavResult, PaneTarget, Tokens } from '@raven/protocol';
import type { ReactNode } from 'react';
import { fileName } from '../../../model/outline.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange, useOutline } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { color, control, font, panel } from '../../theme/tokens.stylex.ts';
import { lineIn, showLineWhenThere } from '../canvas/motion.ts';
import type { Origin } from '../canvas/store.ts';
import { useCanvas, useGoToFile } from '../canvas/use-canvas.ts';
import { CodeLines, languageOf } from './code-lines.tsx';
import { useOpenTrip } from './open.ts';

const isTest = (p: string) => /(_test\.go|\.(test|spec)\.[cm]?[jt]sx?|_test\.py)$/.test(p);

/** What a pane's places need to know: the pane they open from, and the place the pane in focus was opened for, if it was from here. */
export interface From {
  origin: Origin;
  marked: PaneTarget | undefined;
}

/** A part of a side trip, under a heading with a count beside it. */
export function Section({ title, count, hint, flush, children }: { title?: string; count?: string; hint?: string; flush?: boolean; children: ReactNode }) {
  return (
    <section data-section={title} {...stylex.props(styles.section, flush && styles.flush)}>
      {title ? (
        <h3 title={hint} {...stylex.props(styles.heading)}>
          {title}
          {count !== undefined ? <span {...stylex.props(styles.count)}>{count}</span> : null}
        </h3>
      ) : null}
      {children}
    </section>
  );
}

/** Where a place is, and how it stands with the change. */
export function Where({ loc }: { loc: NavLoc }) {
  const { change } = useChange();
  const f = change.files.find((x) => x.path === loc.path);
  return (
    <div data-where="" {...stylex.props(styles.where)}>
      <span>{`${loc.path}:${loc.line}`}</span>
      {loc.changed ? <Tag tone="good">changed line</Tag> : loc.inChange ? <Tag>changed file</Tag> : <Tag>unchanged file</Tag>}
      {loc.generated ? <Tag tone="generated">generated</Tag> : null}
      {f && f.disposition === 'skipped' ? <Tag>skipped by rule</Tag> : null}
    </div>
  );
}

/** A place, as a way on: it opens as a pane from this one. The one the focused pane was opened for is marked. */
export function LocRow({ loc, from }: { loc: NavLoc; from: From }) {
  const open = useOpenTrip();
  const at = `${loc.path}:${loc.line}`;
  const marked = from.marked?.kind === 'place' && `${from.marked.path}:${from.marked.line}` === at;
  return (
    <Button look="link" data-loc={at} data-open={marked ? '' : undefined} onClick={() => open({ kind: 'place', path: loc.path, line: loc.line }, from.origin)} style={[styles.loc, marked && styles.open]}>
      <Where loc={loc} />
      <span {...stylex.props(styles.text)}>{loc.text.trim()}</span>
    </Button>
  );
}

/** Places in four groups, by what they have to do with the change: what the review changed comes first. */
export function LocGroups({ locs, from }: { locs: readonly NavLoc[]; from: From }) {
  const groups: Array<[string, NavLoc[]]> = [
    ['Changed in this review', locs.filter((x) => x.changed)],
    ['In changed files, untouched lines', locs.filter((x) => !x.changed && x.inChange)],
    ['Not part of this change', locs.filter((x) => !x.inChange && !isTest(x.path))],
    ['Tests, not part of this change', locs.filter((x) => !x.inChange && isTest(x.path))],
  ];
  return groups
    .filter(([, list]) => list.length)
    .map(([title, list]) => {
      const rows = (
        <>
          {list.slice(0, 60).map((l) => (
            <LocRow key={`${l.path}:${l.line}`} loc={l} from={from} />
          ))}
          {list.length > 60 ? <p {...stylex.props(styles.muted, styles.small)}>and {list.length - 60} more</p> : null}
        </>
      );
      if (title.startsWith('Tests')) return <Fold key={title} summary={`${title} (${list.length})`}>{rows}</Fold>;
      return (
        <div key={title}>
          <h4 {...stylex.props(styles.group)}>
            {title}
            <span {...stylex.props(styles.count)}>{list.length}</span>
          </h4>
          {rows}
        </div>
      );
    });
}

/** Something to unfold, under a line that says what it holds. */
function Fold({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <Collapsible>
      <CollapsibleTrigger {...stylex.props(styles.summary)}>{summary}</CollapsibleTrigger>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  );
}

/** A declaration a lookup found, with its line marked: its names are links. */
export function Preview({ path, start, lines, tokens, mark }: { path: string; start: number; lines: readonly string[]; tokens: Tokens | undefined; mark?: number }) {
  return (
    <div {...stylex.props(styles.preview)}>
      <CodeLines path={path} tokens={tokens} start={start} lines={lines} mark={mark} />
    </div>
  );
}

/** The way from a place in a file of the change to that place in the file itself, as your place. */
export function MoveButton({ path, line }: { path: string; line: number }) {
  const { canvas, host } = useReviewContext();
  const { order } = useOutline();
  const { view } = useCanvas();
  const go = useGoToFile();
  if (!order.some((f) => f.path === path)) return null;
  const here = path === view.place;
  const text = here ? 'Show it in my place' : 'Move my place to this file';
  return (
    <Button
      size="small"
      aria-label={`${text}: ${fileName(path)}:${line}`}
      onClick={() => {
        if (here) canvas.setFocus('home');
        else go(path);
        showLineWhenThere(host, lineIn(path, line));
      }}
    >
      {text}
    </Button>
  );
}

/** A name defined in the standard library or a dependency: where, how that was worked out, its documentation, its source. */
export function OutsideSection({ target, outside, sameName, source, from }: { target: Extract<PaneTarget, { kind: 'symbol' }>; outside: NavOutside; sameName: readonly NavLoc[]; source: NavResult['outsideSource']; from: From }) {
  const { change } = useChange();
  const lang = languageOf(change.files, target.path);
  const library = lang === 'go' ? 'the Go standard library' : lang === 'rust' ? 'the Rust standard library' : lang === 'python' ? 'the Python standard library' : 'a Node.js built-in module';
  // A module that already says what it is ("TypeScript's built-in library") needs no more said.
  const where = outside.kind === 'dependency' ? ', a dependency' : outside.module.endsWith('library') ? '' : `, ${library}`;
  return (
    <Section title="Definition">
      {/* via starts with a name from the code ("scanner comes from …"), so it must not be capitalised. */}
      <p data-lead="" {...stylex.props(styles.lead)}>{`${outside.certain ? 'Defined' : 'Probably defined'} in ${outside.module}${where}, outside this repository${outside.via ? `, because ${outside.via}` : ''}.`}</p>
      {outside.docs ? (
        <p {...stylex.props(styles.lead)}>
          <a href={outside.docs} target="_blank" rel="noopener noreferrer" {...stylex.props(styles.link)}>
            Documentation for {outside.module}
          </a>
        </p>
      ) : null}
      {source ? (
        <>
          <div data-where="" {...stylex.props(styles.where)}>
            <span>{`${source.label}:${source.line}`}</span>
            <Tag>on this machine</Tag>
          </div>
          <div {...stylex.props(styles.preview)}>
            <CodeLines path={source.label} tokens={source.tokens} start={source.start} lines={source.lines} mark={source.line} quiet />
          </div>
          <p {...stylex.props(styles.muted, styles.small)}>This file is outside the repository, so the names in it are not links.</p>
        </>
      ) : null}
      {sameName.length ? (
        <Fold summary={`Same name in this repository (${sameName.length}), in case it is one of these`}>
          {sameName.map((l) => (
            <LocRow key={`${l.path}:${l.line}`} loc={l} from={from} />
          ))}
        </Fold>
      ) : null}
    </Section>
  );
}

const styles = stylex.create({
  section: { paddingBlock: '2px 10px', paddingInline: panel.inset },
  // A file's code runs to the pane's edges, as it does in your place.
  flush: { paddingInline: 0 },
  heading: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginBlock: '12px 6px',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    fontSize: font.size,
    fontWeight: 650,
  },
  group: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginBlock: '10px 2px',
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
  },
  count: { color: color.textFaint, fontWeight: 400 },
  summary: {
    display: 'block',
    paddingBlock: '8px 2px',
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
    cursor: 'pointer',
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  where: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    color: color.textMuted,
    fontFamily: font.mono,
    fontSize: font.label,
  },
  loc: {
    display: 'block',
    width: '100%',
    paddingBlock: 4,
    paddingInline: 8,
    borderRadius: control.radius,
    color: color.text,
    textDecorationLine: 'none',
    textAlign: 'start',
    whiteSpace: 'normal',
    backgroundColor: { default: 'transparent', ':hover': color.surface2 },
  },
  open: { backgroundColor: `color-mix(in srgb, ${color.accentText} 18%, transparent)` },
  text: {
    display: 'block',
    marginTop: 1,
    overflow: 'hidden',
    fontFamily: font.mono,
    fontSize: font.codeSize,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  preview: {
    marginBlock: '6px 8px',
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.line,
    backgroundColor: color.surface0,
  },
  lead: { marginBlock: '2px 8px', lineHeight: 1.5 },
  link: { color: color.accentText, textDecorationLine: 'underline', textUnderlineOffset: 2 },
  muted: { color: color.textMuted },
  small: { fontSize: font.small, lineHeight: 1.5 },
});
