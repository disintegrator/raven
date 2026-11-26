// A scripted language server for tests. It speaks the protocol over stdio and answers from the text
// it is given and the files in its folder, with rules simple enough to predict:
//   definition       a line that starts "def NAME", "func NAME", "type NAME" or "class NAME"
//   references       every other line that has NAME as a word
//   implementations  lines that say "implements NAME"
//   hover            a signature, a sentence and a link
// Files are read from disk once, when it starts or when it is told they changed, as real servers do.
// FAKE_LSP_MODE changes how it behaves: exit-early, never-ready, crash-on-request, no-hover.
// FAKE_LSP_UNKNOWN lists words it knows nothing about, as a real server knows nothing about a keyword.
// FAKE_LSP_LOAD_MS makes it report loading for that long, and answer nothing until it is done.
// FAKE_LSP_LOG names a file that gets one line of JSON for each message it receives.
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODE = process.env.FAKE_LSP_MODE ?? 'ok';
const LOAD_MS = Number(process.env.FAKE_LSP_LOAD_MS ?? 0);
const LOG = process.env.FAKE_LSP_LOG;
const ENDINGS = (process.env.FAKE_LSP_ENDINGS ?? '.fake,.go,.ts').split(',');
const UNKNOWN = (process.env.FAKE_LSP_UNKNOWN ?? '').split(',').filter(Boolean);
const log = (entry) => { if (LOG) appendFileSync(LOG, `${JSON.stringify(entry)}\n`); };

if (MODE === 'exit-early') {
  process.stderr.write("error: unknown option '--lsp'\n");
  process.exit(1);
}

let root = process.cwd();
/** uri → text: what is on disk, as last read. */
const disk = new Map();
/** uri → text: documents the client opened. They win over the disk. */
const open = new Map();
let loaded = LOAD_MS === 0;
const waiting = [];
let nextId = 1;
const pending = new Map();

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message }));
  process.stdout.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]));
}
function request(method, params) {
  const id = `s${nextId++}`;
  send({ id, method, params });
  return new Promise((resolve) => pending.set(id, resolve));
}

function scan(dir) {
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) scan(full);
    else if (ENDINGS.some((e) => name.endsWith(e))) disk.set(pathToFileURL(full).href, readFileSync(full, 'utf8'));
  }
}
const texts = () => new Map([...disk, ...open]);
const wordAt = (text, line, character) => {
  const l = text.split('\n')[line] ?? '';
  const before = /[\w$]*$/.exec(l.slice(0, character))[0];
  const after = /^[\w$]*/.exec(l.slice(character))[0];
  return before + after;
};
function find(word, test) {
  const out = [];
  if (!word) return out;
  for (const [uri, text] of texts()) {
    text.split('\n').forEach((l, line) => {
      const character = l.search(new RegExp(`\\b${word}\\b`));
      if (character >= 0 && test(l)) out.push({ uri, range: { start: { line, character }, end: { line, character: character + word.length } } });
    });
  }
  return out;
}
const isDef = (word) => (l) => new RegExp(`^\\s*(export\\s+)?(def|func|type|class|function)\\s+${word}\\b`).test(l);

function answer(method, params) {
  const doc = params?.textDocument?.uri;
  const text = open.get(doc) ?? disk.get(doc) ?? '';
  const word = params?.position ? wordAt(text, params.position.line, params.position.character) : '';
  if (UNKNOWN.includes(word) && method.startsWith('textDocument/')) return method === 'textDocument/hover' ? null : [];
  switch (method) {
    case 'textDocument/definition': {
      if (MODE === 'crash-on-request') process.exit(7);
      // A name written "outside.NAME" is defined in a file that is not in the project.
      if (process.env.FAKE_LSP_OUTSIDE && new RegExp(`outside\\.${word}\\b`).test(text.split('\n')[params.position.line] ?? '')) {
        return [{ targetUri: pathToFileURL(process.env.FAKE_LSP_OUTSIDE).href, targetRange: { start: { line: 0, character: 0 }, end: { line: 3, character: 0 } }, targetSelectionRange: { start: { line: 1, character: 5 }, end: { line: 1, character: 5 + word.length } } }];
      }
      return find(word, isDef(word));
    }
    case 'textDocument/references':
      return find(word, (l) => !isDef(word)(l) && !new RegExp(`implements\\s+${word}\\b`).test(l));
    case 'textDocument/implementation': {
      const found = find(word, (l) => new RegExp(`implements\\s+${word}\\b`).test(l));
      if (!found.length && MODE === 'strict-implementation') throw Object.assign(new Error(`${word} is not an interface`), { code: -32603 });
      return found;
    }
    case 'textDocument/hover':
      if (MODE === 'no-hover' || !word) return null;
      return { contents: { kind: 'markdown', value: `\`\`\`go\nfunc ${word}(n int) error\n\`\`\`\n\n---\n\n${word} does what its name says.\n\n[\`${word}\` on docs.example](https://docs.example/${word})` } };
    case 'shutdown':
      return null;
    default:
      throw Object.assign(new Error(`${method} is not supported`), { code: -32601 });
  }
}

function handle(message) {
  if (message.method === undefined) {
    pending.get(message.id)?.(message.result);
    pending.delete(message.id);
    return;
  }
  const { id, method, params } = message;
  log({ method, ...(params?.textDocument ? { uri: params.textDocument.uri } : {}), ...(method === 'workspace/didChangeWatchedFiles' ? { changes: params.changes } : {}), ...(method === 'textDocument/didChange' || method === 'textDocument/didOpen' ? { text: params.contentChanges?.[0]?.text ?? params.textDocument.text } : {}), ...(method === 'initialize' ? { options: params.initializationOptions ?? null, folder: params.rootUri } : {}) });
  if (method === 'initialize') {
    if (MODE === 'never-ready') return;
    root = fileURLToPath(params.rootUri);
    return send({ id, result: { capabilities: { definitionProvider: true, referencesProvider: true, implementationProvider: true, hoverProvider: true, textDocumentSync: 1 }, serverInfo: { name: 'fake-lsp', version: '1.0' } } });
  }
  if (method === 'initialized') {
    void request('client/registerCapability', { registrations: [{ id: 'watch', method: 'workspace/didChangeWatchedFiles', registerOptions: { watchers: [{ globPattern: '**/*' }] } }] });
    void request('workspace/configuration', { items: [{ section: 'fake' }, { section: 'fake.depth' }, { section: 'other' }] }).then((result) => log({ method: 'configuration-answer', result }));
    if (LOAD_MS > 0) {
      void request('window/workDoneProgress/create', { token: 'load' }).then(() => {
        send({ method: '$/progress', params: { token: 'load', value: { kind: 'begin', title: 'Setting up workspace', message: 'Loading packages' } } });
        setTimeout(() => {
          scan(root);
          send({ method: '$/progress', params: { token: 'load', value: { kind: 'end' } } });
          loaded = true;
          for (const m of waiting.splice(0)) handle(m);
        }, LOAD_MS);
      });
    } else scan(root);
    return;
  }
  if (method === 'exit') process.exit(0);
  if (method === 'textDocument/didOpen') return void open.set(params.textDocument.uri, params.textDocument.text);
  if (method === 'textDocument/didChange') return void open.set(params.textDocument.uri, params.contentChanges[0].text);
  if (method === 'textDocument/didClose') return void open.delete(params.textDocument.uri);
  if (method === 'workspace/didChangeWatchedFiles') {
    for (const change of params.changes) {
      if (change.type === 3) disk.delete(change.uri);
      else try { disk.set(change.uri, readFileSync(fileURLToPath(change.uri), 'utf8')); } catch { disk.delete(change.uri); }
    }
    return;
  }
  if (id === undefined) return; // a notification it has no use for
  if (!loaded && method !== 'shutdown') return void waiting.push(message);
  try {
    send({ id, result: answer(method, params) });
  } catch (err) {
    send({ id, error: { code: err.code ?? -32603, message: err.message } });
  }
}

let buffer = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf('\r\n\r\n');
    if (end < 0) return;
    const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())[1]);
    if (buffer.length < end + 4 + length) return;
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString());
    buffer = buffer.subarray(end + 4 + length);
    handle(message);
  }
});
process.stdin.on('end', () => process.exit(0));
