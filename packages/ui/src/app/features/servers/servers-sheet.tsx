// The language servers of the change: how each stands and what it serves, what they hold together,
// the question about the repository's own tools, and where the settings are. Open or not is in the
// address.
import * as stylex from '@stylexjs/stylex';
import { getRouteApi } from '@tanstack/react-router';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { LspServer, LspStatus } from '@raven/protocol';
import { Fragment } from 'react';
import { bytes, memoryInWords, SERVER_STATE, SETTINGS_EXAMPLE } from '../../../model/servers.ts';
import { Sheet } from '../../components/sheet.tsx';
import { Tag } from '../../components/tag.tsx';
import { plural } from '../../lib/format.ts';
import { usePending } from '../../lib/pending.ts';
import { color, font, panel } from '../../theme/tokens.stylex.ts';
import { OwnTools } from './own-tools.tsx';
import { useServers } from './watch.ts';

const route = getRouteApi('/');

export function ServersSheet() {
  const { sheet } = route.useSearch();
  const navigate = route.useNavigate();
  const [open, setOpen] = usePending(sheet === 'servers', (next) => navigate({ search: (s) => ({ ...s, sheet: next ? ('servers' as const) : undefined }) }));
  return (
    <Sheet
      title="Lookups"
      about="A name you click is looked up by text search at once. The language server for its file then answers precisely, and its answer replaces the first one."
      open={open}
      onClose={() => setOpen(false)}
    >
      <Servers />
    </Sheet>
  );
}

function Servers() {
  const { data: status } = useServers();
  if (!status) return <p {...stylex.props(styles.muted, styles.spaced)}>Nothing is known about language servers here yet.</p>;
  return (
    <>
      {status.enabled ? null : <p {...stylex.props(styles.box)}>Language servers are turned off in the settings, so every lookup is a text search.</p>}
      {status.note ? <p {...stylex.props(styles.box)}>{status.note}</p> : null}
      {status.servers.length ? (
        <table {...stylex.props(styles.table)}>
          <thead>
            <tr>
              {['Server', 'Serves', 'State', 'Memory', 'Runs'].map((name) => (
                <th key={name} {...stylex.props(styles.cell, styles.columnHead)}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {status.servers.map((server) => (
              <ServerRow key={`${server.name} ${server.folder ?? ''}`} server={server} status={status} />
            ))}
          </tbody>
        </table>
      ) : (
        <p {...stylex.props(styles.muted, styles.spaced)}>No file in this change is in a language that a server is set up for.</p>
      )}
      <p {...stylex.props(styles.muted, styles.small)}>{memoryInWords(status)}</p>

      <h3 {...stylex.props(styles.heading)}>This repository's own tools</h3>
      <OwnTools status={status} />

      <h3 {...stylex.props(styles.heading)}>Settings</h3>
      <p {...stylex.props(styles.spaced)}>
        <span {...stylex.props(styles.file)}>{status.settings.file}</span>
        {status.settings.exists ? ' is read again whenever it changes.' : ' does not exist yet, so the built-in settings are in use. Create it to change them.'} It is yours: nothing in a
        repository under review can change which programs run.
      </p>
      {status.settings.problems.length ? (
        <div {...stylex.props(styles.box)}>
          <b>Mistakes in the file. Each is left at its built-in value.</b>
          <ul {...stylex.props(styles.problems)}>
            {status.settings.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <Collapsible>
        <CollapsibleTrigger {...stylex.props(styles.fold)}>
          {(state) => (
            <>
              <span aria-hidden="true">{state.open ? '▾' : '▸'}</span> What the file can say
            </>
          )}
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <pre {...stylex.props(styles.example)}>{SETTINGS_EXAMPLE}</pre>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}

function ServerRow({ server, status }: { server: LspServer; status: LspStatus }) {
  const [word, tone] = SERVER_STATE[server.state];
  // The question about the repository's own tools is asked under the table: the row only points at it.
  const why = server.own && !status.trust.allowed ? `None is on the PATH. This repository has its own ${server.own}, which has not been allowed: see below.` : server.note;
  return (
    <Fragment>
      <tr data-server={server.name}>
        <td {...stylex.props(styles.cell)}>
          <b>{server.name}</b>
          {server.product ? <div {...stylex.props(styles.muted, styles.small)}>{server.product}</div> : null}
        </td>
        <td {...stylex.props(styles.cell)}>
          {server.languages.join(', ')}: {plural(server.files, 'file')} here
        </td>
        <td {...stylex.props(styles.cell)}>
          <Tag tone={tone}>{word}</Tag>
        </td>
        <td {...stylex.props(styles.cell, styles.nowrap)}>{server.memory ? bytes(server.memory) : ''}</td>
        <td {...stylex.props(styles.cell)}>
          {server.command ? <div {...stylex.props(styles.code)}>{server.command}</div> : null}
          {server.folder ? (
            <div {...stylex.props(styles.muted, styles.small)}>
              {server.folder === '.' ? 'for the whole repository' : `for ${server.folder}`}
              {server.environment ? `, with the project's tools from ${server.environment}` : ''}
            </div>
          ) : null}
        </td>
      </tr>
      {why ? (
        <tr data-why={server.name}>
          <td colSpan={5} {...stylex.props(styles.cell, styles.why)}>
            {why}
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}

const styles = stylex.create({
  muted: { color: color.textMuted },
  small: { fontSize: font.small, lineHeight: 1.5 },
  spaced: { maxWidth: '78ch', marginTop: 8, lineHeight: 1.55 },
  nowrap: { whiteSpace: 'nowrap' },
  code: { fontFamily: font.mono, fontSize: font.tiny },
  file: { fontFamily: font.mono, fontSize: font.codeSize },
  box: {
    marginBlock: 8,
    paddingBlock: 8,
    paddingInline: 10,
    borderRadius: panel.radius,
    backgroundColor: `color-mix(in srgb, ${color.warn} 16%, transparent)`,
    fontSize: font.small,
    lineHeight: 1.5,
  },
  problems: { marginTop: 4, paddingInlineStart: 18, listStyleType: 'disc' },
  heading: { marginBlock: '14px 6px', fontSize: font.size, fontWeight: 600 },
  table: { width: '100%', marginTop: 8, borderCollapse: 'collapse' },
  cell: {
    paddingBlock: 4,
    paddingInline: 8,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.line,
    textAlign: 'left',
    verticalAlign: 'baseline',
  },
  columnHead: {
    borderTopWidth: 0,
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
  },
  why: {
    paddingTop: 0,
    borderTopWidth: 0,
    color: color.textMuted,
    fontSize: font.small,
    lineHeight: 1.5,
  },
  fold: {
    paddingBlock: '8px 2px',
    color: color.textMuted,
    fontSize: font.small,
    fontWeight: 600,
    outlineStyle: 'solid',
    outlineColor: color.accentText,
    outlineOffset: 1,
    outlineWidth: { default: 0, ':focus-visible': 2 },
  },
  example: {
    marginTop: 6,
    paddingBlock: 10,
    paddingInline: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.line,
    backgroundColor: color.surface1,
    fontFamily: font.mono,
    fontSize: font.codeSize,
    lineHeight: 1.5,
    overflow: 'auto',
    whiteSpace: 'pre',
  },
});
