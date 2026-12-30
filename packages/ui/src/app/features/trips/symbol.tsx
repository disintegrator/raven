// A side trip to a name clicked in the code: where it is defined, and where it is used. The text
// search answers at once; the language server for its file is asked at the same time, and its
// answer takes the place of the first. While the server is being asked the pane says so, and when
// none can answer it says why, keeping the text search's answer.
import * as stylex from '@stylexjs/stylex';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import type { NavResult, PaneTarget } from '@raven/protocol';
import type { ReactNode } from 'react';
import { label } from '../../../model/trail.ts';
import { Button } from '../../components/button.tsx';
import { Tag } from '../../components/tag.tsx';
import { useChange } from '../../data/change.ts';
import { useReviewContext } from '../../data/context.ts';
import { lookupQuery, preciseQuery } from '../../data/queries.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { Declaration } from './code-lines.tsx';
import { LocGroups, LocRow, MoveButton, OutsideSection, Preview, Section, Where, type From } from './locations.tsx';
import { Notice } from './notice.tsx';

const route = getRouteApi('/');

type Named = Extract<PaneTarget, { kind: 'symbol' }>;
/** Where the pane stands with the precise answer: being asked for (and what is said meanwhile), arrived, or not coming (and why). */
type Asking = { state: 'asking'; text: string } | { state: 'done' } | { state: 'none'; note?: string; own?: string; fault?: boolean };

export function SymbolBody({ target, from }: { target: Named; from: From }) {
  const { client } = useReviewContext();
  const { change } = useChange();
  const live = !client.shared;
  const lookup = useQuery(lookupQuery(client, change.id, target));
  const precise = useQuery(preciseQuery(client, change.id, target));
  const answer = precise.data;
  if (answer?.status === 'ready' && answer.result) return <SymbolView target={target} result={answer.result} asking={{ state: 'done' }} from={from} />;
  if (lookup.error) {
    const why = lookup.error instanceof Error ? lookup.error.message : String(lookup.error);
    return <Notice>{live ? `Could not load this: ${why}` : why}</Notice>;
  }
  if (!lookup.data) return <Notice>Looking it up…</Notice>;
  const asking: Asking =
    !answer || answer.status === 'pending'
      ? { state: 'asking', text: answer ? `asking ${answer.server ?? 'the language server'}${answer.note ? `: ${answer.note}` : ''}` : 'asking the language server' }
      : { state: 'none', ...(answer.note ? { note: answer.note } : {}), ...(answer.own ? { own: answer.own } : {}), ...(answer.fault ? { fault: true } : {}) };
  return <SymbolView target={target} result={lookup.data} asking={asking} from={from} />;
}

function SymbolView({ target, result: r, asking, from }: { target: Named; result: NavResult; asking: Asking; from: From }) {
  const navigate = route.useNavigate();
  const o = r.outside;
  const precise = r.precision === 'precise';
  const found = r.scope ? `Found by searching the text in ${r.scope}.` : 'Found by searching the text, so same-named symbols elsewhere can appear.';
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const d = r.definitions[0];
  return (
    <>
      <div {...stylex.props(styles.about)}>
        <div data-name-looked-up="" {...stylex.props(styles.name)}>
          {label(target)}
        </div>
        <div data-tags="" {...stylex.props(styles.tags)}>
          {precise ? (
            <Tag tone="good" title="Answered by the language server for this file">
              precise: {r.server ?? 'language server'}
            </Tag>
          ) : o ? null : (
            <Tag tone="warn">approximate: text search</Tag>
          )}
          {o ? <Tag tone={o.certain ? 'plain' : 'warn'}>{o.certain ? 'outside this repository' : 'probably outside this repository'}</Tag> : null}
          {asking.state === 'asking' ? (
            <span role="status" data-asking="" {...stylex.props(styles.asking)}>
              {asking.text}
            </span>
          ) : null}
          {o ? null : <Tag>{plural(r.definitions.length, 'definition', 'definitions')}</Tag>}
          {r.implementations?.length ? <Tag>{plural(r.implementations.length, 'implementation', 'implementations')}</Tag> : null}
          <Tag>{`${r.references.length}${r.truncated ? '+' : ''} ${o ? (r.references.length === 1 ? 'use here' : 'uses here') : 'references'}`}</Tag>
        </div>
        {r.hover?.signature ? <Declaration tokens={r.hover.signatureTokens} text={r.hover.signature} /> : null}
        {r.hover?.doc ? (
          <p data-doc="" {...stylex.props(styles.doc)}>
            {r.hover.doc}
          </p>
        ) : null}
        {precise ? (
          r.gaps?.length ? <Box>{`${r.server ?? 'The language server'} could not answer part of this. ${r.gaps.join('; ')}`}</Box> : null
        ) : asking.state === 'none' && asking.note && asking.fault ? (
          <>
            {/* Something to put right, so it is not said in passing: its own box, in the colour of a warning. */}
            <div role="alert" data-fault="" {...stylex.props(styles.box, styles.fault)}>
              <strong {...stylex.props(styles.faultTitle)}>No precise answer: the language server could not give one</strong>
              <p {...stylex.props(styles.faultWhy)}>{asking.note}</p>
              <Button size="small" aria-label={`See the language servers, for ${label(target)}`} onClick={() => void navigate({ search: (s) => ({ ...s, sheet: 'servers' as const }) })} style={styles.decide}>
                Open Lookups
              </Button>
            </div>
            {o ? null : <Box>{found}</Box>}
          </>
        ) : asking.state === 'none' && asking.note ? (
          <Box>
            {o ? asking.note : `${found} ${asking.note}`}
            {asking.own ? (
              <div>
                <Button size="small" aria-label={`Decide in Lookups, for ${label(target)}`} onClick={() => void navigate({ search: (s) => ({ ...s, sheet: 'servers' as const }) })} style={styles.decide}>
                  Decide in Lookups
                </Button>
              </div>
            ) : null}
          </Box>
        ) : o ? null : (
          <Box>{asking.state === 'asking' ? `${found} The language server for this file is being asked, and its answer will replace this one.` : found}</Box>
        )}
      </div>
      {o ? (
        <OutsideSection target={target} outside={o} sameName={r.sameName ?? []} source={r.outsideSource} from={from} />
      ) : r.preview && d ? (
        <Section title="Definition">
          <Where loc={d} />
          <Preview path={r.preview.path} start={r.preview.start} lines={r.preview.lines} tokens={r.preview.tokens} mark={d.line} />
          <MoveButton path={d.path} line={d.line} />
        </Section>
      ) : (
        <Section title="Definition">
          <p {...stylex.props(styles.muted)}>{r.scope ? `No definition found in ${r.scope}.` : 'No definition found by text search.'}</p>
        </Section>
      )}
      {r.definitions.length > 1 ? (
        <Section title="Other definitions" count={String(r.definitions.length - 1)}>
          {r.definitions.slice(1, 30).map((l) => (
            <LocRow key={`${l.path}:${l.line}`} loc={l} from={from} />
          ))}
        </Section>
      ) : null}
      {r.implementations?.length ? (
        <Section title="Implementations" count={String(r.implementations.length)} hint="The types that implement this, or the interface methods that this implements">
          <LocGroups locs={r.implementations} from={from} />
        </Section>
      ) : null}
      <Section title={o ? 'Uses in this repository' : 'References'} count={`${r.references.length}${r.truncated ? '+' : ''}`}>
        <LocGroups locs={r.references} from={from} />
        {r.references.length ? null : <p {...stylex.props(styles.muted)}>No references found.</p>}
      </Section>
    </>
  );
}

/** What is to be known about the answer: how it was found, and what the server could not say. */
function Box({ children }: { children: ReactNode }) {
  return (
    <div data-info="" {...stylex.props(styles.box)}>
      {children}
    </div>
  );
}

const styles = stylex.create({
  about: { paddingBlock: '12px 2px', paddingInline: panel.inset },
  name: { fontFamily: font.mono, fontSize: font.title, fontWeight: 600, lineHeight: 1.3, wordBreak: 'break-all' },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  // A tag that is still saying something: as long as it needs, cut where it must be.
  asking: {
    display: 'inline-block',
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    height: `calc(${font.tiny} + 8px)`,
    paddingInline: 6,
    overflow: 'hidden',
    boxShadow: `inset 0 0 0 1px ${color.lineStrong}`,
    color: color.textMuted,
    fontSize: font.tiny,
    fontWeight: 500,
    lineHeight: `calc(${font.tiny} + 8px)`,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  doc: {
    maxHeight: '9em',
    marginTop: 8,
    overflow: 'auto',
    color: color.textMuted,
    lineHeight: 1.5,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
  box: {
    marginBlock: 8,
    paddingBlock: 8,
    paddingInline: 10,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.line,
    borderRadius: panel.radius,
    backgroundColor: color.surface1,
    fontSize: font.small,
    lineHeight: 1.5,
  },
  decide: { marginTop: 6 },
  fault: {
    borderColor: color.warn,
    borderLeftWidth: 3,
    backgroundColor: `color-mix(in srgb, ${color.warn} 14%, transparent)`,
  },
  faultTitle: { display: 'block', color: color.warn, fontSize: font.size },
  faultWhy: { marginTop: 4, fontFamily: font.mono, fontSize: font.codeSize, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
  muted: { color: color.textMuted },
});
