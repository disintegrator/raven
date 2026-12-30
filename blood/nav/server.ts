// A small language server for tests: a real process that speaks the protocol, and answers by rules a test
// can predict from the text it was given and the files in its folder.
//   definition       a line that starts "def NAME", "func NAME" or "export function NAME"
//   references       every other line that has NAME as a word
//   implementation   lines that say "implements NAME"
// Files are read once, at the start and when it is told they changed, as real servers do.
// FIXTURE_MODE: exit, silent, garbage, crash, deaf, slow, utf8, launcher. FIXTURE_LOG names a file that gets a line of JSON
// for every message. FIXTURE_ENV is a list of variables to log.
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

type Json = any;
const mode = process.env.FIXTURE_MODE ?? "";
const say = (entry: Json) => {
  if (process.env.FIXTURE_LOG) appendFileSync(process.env.FIXTURE_LOG, JSON.stringify(entry) + "\n");
};
const seen = Object.fromEntries((process.env.FIXTURE_ENV ?? "").split(",").filter(Boolean).map((k) => [k, process.env[k] ?? null]));
say({ started: process.pid, cwd: process.cwd(), args: process.argv.slice(2), env: seen });

if (mode === "exit") {
  process.stderr.write("\u001b[31merror: unknown option '--stdio'\u001b[0m\n");
  process.exit(3);
}
if (mode === "launcher") {
  // The real server is a child, as under npm's launchers.
  const child = Bun.spawn([process.execPath, import.meta.path], { env: { ...process.env, FIXTURE_MODE: "" }, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  process.exit(await child.exited);
}
if (mode === "garbage") process.stdout.write("Listening on port 80\r\n\r\n");
if (mode === "deaf") await new Promise(() => setInterval(() => {}, 1000));

const disk = new Map<string, string>();
const open = new Map<string, string>();
const bytesWide = mode === "utf8";
let slow = mode === "slow";
let next = 1;

function send(message: Json) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
  // In two parts, so that a reader that takes a read for a message is found out.
  process.stdout.write(`Content-Length: ${body.length}\r\n`);
  process.stdout.write(Buffer.concat([Buffer.from("\r\n"), body]));
}

function scan(dir: string) {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) scan(full);
    else if (/\.(fake|go|ts|sql\.go)$/.test(name)) disk.set(pathToFileURL(full).href, readFileSync(full, "utf8"));
  }
}

/** Where a character is in a line, in the units that were agreed on. */
const out = (line: string, at: number) => (bytesWide ? Buffer.byteLength(line.slice(0, at)) : at);
const back = (line: string, at: number) => (bytesWide ? Buffer.from(line).subarray(0, at).toString().length : at);

function find(word: string, wanted: (line: string) => boolean) {
  const found: Json[] = [];
  if (!word) return found;
  for (const [uri, text] of new Map([...disk, ...open])) {
    text.split("\n").forEach((line, i) => {
      const at = line.search(new RegExp(`\\b${word}\\b`));
      if (at >= 0 && wanted(line)) found.push({ uri, range: { start: { line: i, character: out(line, at) }, end: { line: i, character: out(line, at + word.length) } } });
    });
  }
  return found;
}

function answer(method: string, params: Json): Json {
  const text = open.get(params?.textDocument?.uri) ?? "";
  const line = text.split("\n")[params?.position?.line] ?? "";
  const at = back(line, params?.position?.character ?? 0);
  const word = (/[\w$]*$/.exec(line.slice(0, at))?.[0] ?? "") + (/^[\w$]*/.exec(line.slice(at))?.[0] ?? "");
  const defines = (l: string) => new RegExp(`^\\s*(export )?(def|func|function|type)\\s+(\\([^)]*\\)\\s*)?${word}\\b`).test(l);
  const implement = (l: string) => new RegExp(`implements ${word}\\b`).test(l);
  if (word === "keyword") return method.endsWith("hover") ? null : [];
  switch (method) {
    case "textDocument/definition":
      if (mode === "crash") process.exit(7);
      if (word === "Outside") return [{ targetUri: process.env.FIXTURE_OUTSIDE, targetRange: { start: { line: 0, character: 0 } }, targetSelectionRange: { start: { line: 2, character: 5 } } }];
      return find(word, defines);
    case "textDocument/references":
      if (word === "Unlisted") throw new Error("no references for that");
      return find(word, (l) => !defines(l) && !implement(l));
    case "textDocument/implementation":
      return find(word, implement);
    case "textDocument/hover":
      return { contents: { kind: "markdown", value: `\`\`\`go\nfunc ${word}(n int)\n\`\`\`\n\n${word} does <b>that</b>.` } };
    default:
      return null;
  }
}

const later: Json[] = [];
function take(m: Json) {
  if (m.method === undefined) return say({ answered: m.result ?? m.error });
  say({ method: m.method, id: m.id, params: m.params });
  switch (m.method) {
    case "initialize":
      if (mode === "silent") return;
      return send({ id: m.id, result: { capabilities: bytesWide ? { positionEncoding: "utf-8" } : {}, serverInfo: { name: "fixture", version: "v1.0" } } });
    case "initialized":
      scan(process.cwd());
      send({ id: `c${next++}`, method: "workspace/configuration", params: { items: [{ section: "fixture" }, { section: "fixture.depth" }, { section: "other" }] } });
      send({ id: `c${next++}`, method: "workspace/applyEdit", params: { edit: {} } });
      send({ id: next++, method: "made/up" });
      if (slow) send({ method: "$/progress", params: { token: 1, value: { kind: "begin", title: "Loading", message: "packages" } } });
      return;
    case "exit":
      process.exit(0);
      break;
    case "textDocument/didOpen":
      return void open.set(m.params.textDocument.uri, m.params.textDocument.text);
    case "textDocument/didChange":
      return void open.set(m.params.textDocument.uri, m.params.contentChanges[0].text);
    case "textDocument/didClose":
      return void open.delete(m.params.textDocument.uri);
    case "workspace/didChangeWatchedFiles":
      for (const c of m.params.changes) {
        if (c.type === 3) disk.delete(c.uri);
        else disk.set(c.uri, readFileSync(fileURLToPath(c.uri), "utf8"));
      }
      return;
  }
  if (m.id === undefined) return;
  if (slow && m.method !== "shutdown") return void later.push(m);
  try {
    send({ id: m.id, result: answer(m.method, m.params) });
  } catch (e) {
    send({ id: m.id, error: { code: -32603, message: String((e as Error).message) } });
  }
}

// A slow one answers once the file FIXTURE_GO is there.
if (slow) {
  const wait = setInterval(() => {
    try {
      statSync(process.env.FIXTURE_GO!);
    } catch {
      return;
    }
    clearInterval(wait);
    slow = false;
    send({ method: "$/progress", params: { token: 1, value: { kind: "end" } } });
    later.splice(0).forEach(take);
  }, 20);
}

let bytes = Buffer.alloc(0);
process.stdin.on("data", (chunk: Buffer) => {
  bytes = Buffer.concat([bytes, chunk]);
  for (;;) {
    const end = bytes.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/content-length: *(\d+)/i.exec(bytes.subarray(0, end).toString())![1]);
    if (bytes.length < end + 4 + length) return;
    const m = JSON.parse(bytes.subarray(end + 4, end + 4 + length).toString());
    bytes = bytes.subarray(end + 4 + length);
    take(m);
  }
});
process.stdin.on("end", () => {
  say({ ended: process.pid });
  process.exit(0);
});
