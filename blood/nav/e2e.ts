// Language servers behind the built `raven host`: a small one of our own that is a real process
// (nav/server.ts), and TypeScript's, from this repository's node_modules.
//   blood build raven.main -o out/raven && bun test ./nav/e2e.ts
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

setDefaultTimeout(60_000);
const raven = process.env.RAVEN_BIN ?? join(import.meta.dir, "../out/raven");
const fixture = join(import.meta.dir, "server.ts");
const trash = realpathSync(mkdtempSync(join(tmpdir(), "raven-nav-")));
const hosts = new Set<Host>();
afterAll(() => {
  for (const h of hosts) h.child.kill();
  rmSync(trash, { recursive: true, force: true });
});

type Json = any;
type Files = Record<string, string>;

const quiet = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", MISE_OFFLINE: "true", MISE_AUTO_INSTALL: "false" };

function git(dir: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, env: { ...process.env, ...quiet } });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

function put(dir: string, files: Files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

/** `mode` and `more` are for the fixture; `settings` is the whole settings file in its place. */
type Setup = { was: Files; now: Files; mode?: string; more?: Files; settings?: string };

class Scene {
  dir = mkdtempSync(join(trash, "s-"));
  repo = join(this.dir, "repo");
  state = join(this.dir, "state");
  config = join(this.dir, "config.toml");
  log = join(this.dir, "log");
  go = join(this.dir, "go");
  env: Record<string, string | undefined>;
  constructor(s: Setup) {
    mkdirSync(this.repo);
    git(this.repo, "init", "-q", "-b", "main");
    put(this.repo, s.was);
    git(this.repo, "add", ".");
    git(this.repo, "commit", "-qm", "one");
    put(this.repo, s.now);
    this.set(s.settings ?? this.fixture(s.mode ?? "", s.more));
    // A PATH with what the tests need and no language server that may be on this machine.
    const bin = join(this.dir, "bin");
    mkdirSync(bin);
    for (const tool of ["git", "sh", "sleep"]) symlinkSync(Bun.which(tool)!, join(bin, tool));
    this.env = { HOME: join(this.dir, "home"), PATH: [bin].join(delimiter), RAVEN_CONFIG: this.config, TMPDIR: this.dir, FIXTURE_LOG: this.log, FIXTURE_GO: this.go, ...quiet };
  }
  fixture(mode: string, more: Files = {}) {
    const env = Object.entries({ FIXTURE_MODE: mode, ...more }).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ");
    return `[lsp.servers.fake]\nlanguages = ["fake", "go"]\nroots = ["fake.toml"]\ncommand = [${JSON.stringify(process.execPath)}, ${JSON.stringify(fixture)}]\nenv = { ${env} }\nsettings = { fixture = { depth = 3 } }\n[languages]\nfake = [".fake"]\n`;
  }
  set(settings: string) {
    writeFileSync(this.config, settings);
  }
  said(): Json[] {
    return existsSync(this.log) ? readFileSync(this.log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  }
  /** The process ids of every server that was started. */
  pids(): number[] {
    return this.said().filter((e) => e.started).map((e) => e.started);
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until<T>(what: string, look: () => T | undefined | false | Promise<T | undefined | false>, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await look();
    if (found) return found;
    await Bun.sleep(20);
  }
  throw new Error(`never: ${what}`);
}

class Host {
  child;
  events: Json[] = [];
  order: number[] = [];
  snapshot = "";
  private waiting = new Map<number, (m: Json) => void>();
  private next = 1;
  constructor(scene: Scene, ...flags: string[]) {
    this.child = Bun.spawn([raven, "host", "--repo", scene.repo, "--state", scene.state, ...flags], { stdin: "pipe", stdout: "pipe", stderr: "inherit", env: scene.env, cwd: scene.dir });
    hosts.add(this);
    void this.read();
  }
  private async read() {
    let rest = "";
    const decoder = new TextDecoder();
    for await (const chunk of this.child.stdout) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        const m = JSON.parse(line);
        if (m.type === "event") this.events.push(m.event);
        else {
          this.order.push(m.id);
          this.waiting.get(m.id)?.(m);
        }
      }
    }
  }
  /** Sends a command, and gives its id with the message that will answer it. */
  start(command: Json): { id: number; answer: Promise<Json> } {
    const id = this.next++;
    const answer = new Promise<Json>((done) => this.waiting.set(id, done));
    this.child.stdin.write(JSON.stringify({ id, command }) + "\n");
    void this.child.stdin.flush();
    return { id, answer };
  }
  async ok(command: Json): Promise<Json> {
    const m = await this.start(command).answer;
    if (m.type !== "answer") throw new Error(`${command.type}: ${m.code}: ${m.message}`);
    return m.answer;
  }
  async open() {
    const o = await this.ok({ type: "open" });
    this.snapshot = o.change.snapshot_id;
    return o;
  }
  precisely(path: string, line: number, column: number, name: string, side = "head") {
    return this.start({ type: "look_up_precisely", snapshot_id: this.snapshot, from: { path, side, line, column }, name });
  }
  async look(path: string, line: number, column: number, name: string, side = "head"): Promise<Json> {
    const m = await this.precisely(path, line, column, name, side).answer;
    if (m.type !== "answer") throw new Error(`${m.code}: ${m.message}`);
    return m.answer.precise;
  }
  servers = async (): Promise<Json> => (await this.ok({ type: "servers" })).servers;
  async end() {
    void this.child.stdin.end();
    const code = await this.child.exited;
    hosts.delete(this);
    return code;
  }
}

const at = (places: Json[]) => places.map((p) => `${p.place.path}:${p.place.line}:${p.place.column}`);

const small: Setup = {
  was: { "a.fake": "def Old\n", "lib/b.fake": "def Name\nuses Name here\n", "c.fake": "thing implements Name\n", "sub/fake.toml": "", "sub/d.fake": "def Sub\n" },
  now: { "a.fake": "/* é😀 */ use Name twice Name\ndef New\nkeyword Unlisted\n" },
};

test("a name in a changed file is found in files that did not change, with columns in bytes", async () => {
  for (const mode of ["", "utf8"]) {
    const s = new Scene({ ...small, mode });
    const h = new Host(s);
    await h.open();
    const column = Buffer.byteLength("/* é😀 */ use ");
    const p = await h.look("a.fake", 1, column, "Name");
    expect(p.type).toBe("found");
    expect(p.result.server).toBe("fixture 1.0");
    expect(at(p.result.definitions)).toEqual(["lib/b.fake:1:4"]);
    expect(at(p.result.references)).toEqual([`a.fake:1:${column}`, "lib/b.fake:2:5"]);
    expect(at(p.result.implementations)).toEqual(["c.fake:1:17"]);
    expect(p.result.references[0]).toMatchObject({ changed: true, in_change: true, text: "/* é😀 */ use Name twice Name" });
    expect(p.result.definitions[0]).toMatchObject({ changed: false, in_change: false, text: "def Name" });
    // Words, not markup, whatever they look like.
    expect(p.result.hover).toEqual({ signature: "func Name(n int)", doc: "Name does <b>that</b>." });
    // From a file outside the change too.
    expect(at((await h.look("lib/b.fake", 2, 5, "Name")).result.definitions)).toEqual(["lib/b.fake:1:4"]);
    expect(await h.look("a.fake", 3, 0, "keyword")).toEqual({ type: "nothing", server: "fixture 1.0" });
    const part = await h.look("a.fake", 3, 8, "Unlisted");
    expect(part.result.gaps).toEqual(["references: no references for that"]);
    // One server, for one folder, and it got its settings and no edit.
    expect(s.pids().length).toBe(1);
    expect(s.said().filter((e) => e.answered !== undefined).map((e) => e.answered)).toEqual([[{ depth: 3 }, 3, null], { applied: false, failureReason: "this client only reads" }, { code: -32601, message: "not supported" }]);
    expect(await h.end()).toBe(0);
    expect(alive(s.pids()[0]!)).toBe(false);
    expect(s.said().some((e) => e.method === "shutdown") && s.said().some((e) => e.method === "exit")).toBe(true);
  }
});

test("a lookup that takes long holds nothing up, can be cut off, and is cut off by a new reading", async () => {
  const s = new Scene({ ...small, mode: "slow" });
  const h = new Host(s, "--agent");
  await h.open();
  const [first, second, third] = [h.precisely("a.fake", 2, 4, "New"), h.precisely("a.fake", 2, 4, "New"), h.precisely("a.fake", 2, 4, "New")];
  const file = await h.ok({ type: "read_file", snapshot_id: h.snapshot, path: "a.fake" });
  expect(file.file.head).toContain("def New");
  await until("asked", () => s.said().filter((e) => e.method === "textDocument/definition").length === 3);
  const loading = await until("loading", async () => {
    const one = (await h.servers()).servers[0];
    return one.state === "loading" && one;
  });
  expect(loading).toMatchObject({ name: "fake", folder: "", state: "loading", note: "Loading: packages" });
  await h.ok({ type: "cancel", request: second.id });
  expect((await second.answer).answer.precise).toMatchObject({ type: "no_server", why: { fault: false } });
  await until("it is told to stop", () => s.said().filter((e) => e.method === "$/cancelRequest").length === 4);
  writeFileSync(s.go, "");
  expect(at((await first.answer).answer.precise.result.definitions)).toEqual(["a.fake:2:4"]);
  expect((await third.answer).answer.precise.type).toBe("found");
  expect(h.order.filter((id) => id === second.id).length).toBe(1);

  rmSync(s.go);
  await h.end();
  const again = new Host(s, "--agent");
  await again.open();
  const lost = again.precisely("a.fake", 2, 4, "New");
  await until("asked", () => s.pids().length === 2);
  await again.open();
  expect((await lost.answer).answer.precise.why.message).toContain("read again");
  await again.end();
});

test("a server is told what moved on disk, and asked about the text under review", async () => {
  const s = new Scene(small);
  const h = new Host(s);
  await h.open();
  expect(at((await h.look("a.fake", 1, 0, "Name")).result.definitions)).toEqual(["lib/b.fake:1:4"]);
  // The page still shows the old text, so that is what is asked about.
  put(s.repo, { "a.fake": "nothing\n" });
  expect((await h.look("a.fake", 2, 4, "New")).type).toBe("found");
  put(s.repo, { "a.fake": "use Name\n", "lib/b.fake": "\n\ndef Name\n", "n.fake": "Name again\n" });
  rmSync(join(s.repo, "c.fake"));
  await h.open();
  const p = await h.look("a.fake", 1, 4, "Name");
  expect(at(p.result.definitions)).toEqual(["lib/b.fake:3:4"]);
  expect(at(p.result.references)).toEqual(["a.fake:1:4", "n.fake:1:0"]);
  expect(p.result.implementations).toEqual([]);
  // A commit moves the base, and what it took in is no news.
  git(s.repo, "add", ".");
  git(s.repo, "commit", "-qm", "two");
  put(s.repo, { "a.fake": "use Name\nand Name\n" });
  await h.open();
  expect(at((await h.look("a.fake", 2, 4, "Name")).result.references)).toEqual(["a.fake:1:4", "a.fake:2:4", "n.fake:1:0"]);
  expect(s.pids().length).toBe(1);
  await h.end();
});

test("what can't be asked is said as how things are, not as a fault", async () => {
  const s = new Scene({ was: { ...small.was, "x.txt": "a\n" }, now: { ...small.now, "x.txt": "b\n" } });
  const h = new Host(s);
  await h.open();
  for (const [path, side] of [["x.txt", "head"], ["a.fake", "base"]] as const) {
    const p = await h.look(path, 1, 0, "Old", side);
    expect(p).toMatchObject({ type: "no_server", why: { fault: false } });
  }
  // Another commit than the one on disk.
  const o = await h.ok({ type: "open", base: "HEAD", head: "HEAD" });
  h.snapshot = o.change.snapshot_id;
  expect((await h.look("a.fake", 1, 4, "Old")).type).toBe("found");
  git(s.repo, "add", ".");
  git(s.repo, "commit", "-qm", "two");
  const old = await h.ok({ type: "open", base: "HEAD~1", head: "HEAD~1" });
  h.snapshot = old.change.snapshot_id;
  expect((await h.look("a.fake", 1, 4, "Old")).why.message).toContain("checked out");
  await h.end();
});

test("a server that will not start says why, and the next command is tried", async () => {
  for (const [mode, words] of [["exit", "exited with code 3: error: unknown option '--stdio'"], ["garbage", "not the language server protocol"]] as const) {
    const s = new Scene({ ...small, mode });
    const h = new Host(s);
    await h.open();
    const p = await h.look("a.fake", 1, 0, "Name");
    expect(p).toMatchObject({ type: "no_server", why: { fault: true } });
    expect(p.why.message).toContain(words);
    // It is not tried again for every name.
    const tried = s.pids().length;
    await h.look("a.fake", 1, 0, "Name");
    expect(s.pids().length).toBe(tried);
    expect((await h.servers()).servers[0].state).toBe("failed");
    const [bun, script] = [JSON.stringify(process.execPath), JSON.stringify(fixture)];
    h.events = [];
    s.set(`[lsp.servers.fake]\nlanguages = ["fake"]\ncommands = [["sh", "-c", "exit 4"], ["no-such-program"], [${bun}, ${script}]]\n[languages]\nfake = [".fake"]\n`);
    await until("settings are read", () => h.events.some((e) => e.type === "servers_changed" && e.servers.servers[0]?.state === "idle"));
    expect((await h.look("a.fake", 1, 0, "Name")).type).toBe("found");
    await h.end();
  }
});

test("one that dies fails what was asked of it, starts again, and is left alone at the third time", async () => {
  const s = new Scene({ ...small, mode: "crash" });
  const h = new Host(s);
  await h.open();
  for (let i = 1; i <= 3; i++) {
    const p = await h.look("a.fake", 1, 0, "Name");
    expect(p.why).toMatchObject({ fault: true });
    expect(p.why.message).toContain("exited with code 7");
    expect(s.pids().length).toBe(i);
  }
  expect((await h.look("a.fake", 1, 0, "Name")).why.message).toContain("3 times");
  expect(s.pids().length).toBe(3);
  // The rest of the review goes on.
  expect((await h.ok({ type: "look_up", snapshot_id: h.snapshot, from: { path: "a.fake", side: "head", line: 2, column: 4 }, name: "New" })).places.length).toBe(1);
  s.set(s.fixture(""));
  await h.ok({ type: "retry_servers" });
  expect((await h.look("a.fake", 1, 0, "Name")).type).toBe("found");
  // Killed from outside while idle: the next lookup has a new one.
  process.kill(s.pids().at(-1)!, "SIGKILL");
  await until("it is gone", () => !alive(s.pids().at(-1)!));
  await Bun.sleep(700);
  expect((await h.look("a.fake", 1, 0, "Name")).type).toBe("found");
  await h.end();
});

test("nothing is left behind, not even by a server that doesn't listen or one with a child", async () => {
  for (const mode of ["deaf", "silent", "launcher", "slow"]) {
    const s = new Scene({ ...small, mode });
    const h = new Host(s);
    await h.open();
    h.precisely("a.fake", 1, 0, "Name");
    await until(`${mode} starts`, () => s.pids().length >= (mode === "launcher" ? 2 : 1));
    if (mode === "launcher") await until("it is asked", () => s.said().some((e) => e.method === "textDocument/hover"));
    const from = Date.now();
    expect(await h.end()).toBe(0);
    expect(Date.now() - from).toBeLessThan(6000);
    for (const pid of s.pids()) await until(`${mode} is gone`, () => !alive(pid), 3000);
  }
  // Nor when the host is killed outright: its servers hear their input end.
  const s = new Scene(small);
  const h = new Host(s);
  await h.open();
  await h.look("a.fake", 1, 0, "Name");
  h.child.kill("SIGKILL");
  await until("it is gone", () => !alive(s.pids()[0]!));
});

test("each project folder has a server of its own, started ahead where the page is", async () => {
  const s = new Scene({ was: small.was, now: { ...small.now, "sub/d.fake": "def Sub\ndef Two\n" } });
  const h = new Host(s, "--agent");
  await h.open();
  expect((await h.servers()).servers.map((x: Json) => [x.folder, x.state])).toEqual([["", "idle"], ["sub", "idle"]]);
  const p = await h.look("sub/d.fake", 2, 4, "Two");
  expect(at(p.result.definitions)).toEqual(["sub/d.fake:2:4"]);
  expect(s.said()[0].cwd).toBe(join(s.repo, "sub"));
  await h.end();
  // The reviewer's has them before anything is asked.
  const page = new Host(s);
  await page.open();
  await until("both are ready", async () => (await page.servers()).servers.every((x: Json) => x.state === "ready"));
  expect(s.pids().length).toBe(3);
  await page.end();
});

test("a definition outside the checkout is named and shown, also through a link", async () => {
  const out = new Scene({ ...small });
  put(out.dir, { "deps/node_modules/left/index.ts": "\n// Pads.\nexport function Outside(a) {\n  return a;\n}\nexport const other = 1;\n", secret: "password\n" });
  symlinkSync(join(out.dir, "secret"), join(out.repo, "linked.go"));
  for (const [target, source] of [["deps/node_modules/left/index.ts", "// Pads.\nexport function Outside(a) {\n  return a;\n}"], ["secret", ""], ["repo/linked.go", ""]] as const) {
    out.set(out.fixture("", { FIXTURE_OUTSIDE: `file://${join(out.dir, target)}` }));
    put(out.repo, { "a.fake": "call Outside\n" });
    const h = new Host(out);
    await h.open();
    const p = await h.look("a.fake", 1, 5, "Outside");
    expect(JSON.stringify(p)).not.toContain("password");
    if (source) expect(p.result.outside).toMatchObject({ module: "left", standard: false, label: "left/index.ts", line: 3, start: 2, source, docs: "https://www.npmjs.com/package/left" });
    await h.end();
  }
});

test("a method sqlc generated leads to its query", async () => {
  const s = new Scene({
    was: { "db/queries.sql": "-- name: GetUser :one\nSELECT 1;\n-- name: GetUserName :one\nSELECT 2;\n", "db/gen/users.sql.go": "package gen\nfunc (q *Q) GetUser(n int) {}\n", "other/q.sql": "-- name: GetUser :many\n", "main.go": "package main\n" },
    now: { "main.go": "package main\n\nvar x = q.GetUser(1)\n" },
  });
  const h = new Host(s);
  await h.open();
  const p = await h.look("main.go", 3, 10, "GetUser");
  expect(at(p.result.definitions)).toEqual(["db/queries.sql:1:9", "other/q.sql:1:9", "db/gen/users.sql.go:2:12"]);
  await h.end();
});

/** A program that says it ran, and then is the fixture. */
function install(path: string, marks: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `#!${Bun.which("sh")}\necho ran >> ${marks}\nexec ${process.execPath} ${fixture} "$@"\n`);
  chmodSync(path, 0o755);
}

test("the checkout's own programs run only once the reviewer allows it, and stop when that is taken back", async () => {
  const s = new Scene({
    was: { ".gitignore": "node_modules\n", "package.json": "{}\n", "a.ts": "function One() {}\n" },
    now: { "a.ts": "export function One() {}\n" },
    settings: "",
  });
  const marks = join(s.dir, "marks");
  install(join(s.repo, "node_modules/.bin/tsc"), marks);
  install(join(s.repo, "tsc"), marks);
  // Nor by a PATH that leads into it, which `direnv` and the like make.
  s.env.PATH += `:.:${s.repo}:${join(s.repo, "node_modules/.bin")}`;
  const h = new Host(s);
  await h.open();
  const p = await h.look("a.ts", 1, 16, "One");
  expect(p).toMatchObject({ type: "no_server", why: { own: "tsc", fault: false } });
  expect((await h.servers())).toMatchObject({ tools: "not_allowed", servers: [{ state: "missing", own: "tsc" }] });
  expect(existsSync(marks)).toBe(false);

  // An agent can't answer for the reviewer.
  const agent = new Host(s, "--agent");
  await agent.open();
  for (const command of [{ type: "allow_tools", allow: true }, { type: "retry_servers" }]) expect((await agent.start(command).answer).type).toBe("failed");
  expect(existsSync(marks)).toBe(false);

  expect((await h.ok({ type: "allow_tools", allow: true })).servers.tools).toBe("allowed");
  expect((await h.look("a.ts", 1, 16, "One")).type).toBe("found");
  expect(readFileSync(marks, "utf8")).toBe("ran\n");
  expect(s.said()[0].args).toEqual(["--lsp", "--stdio"]);
  // The answer holds for a worktree elsewhere, with nothing installed in it.
  git(s.repo, "worktree", "add", "-q", join(s.dir, "tree"));
  put(join(s.dir, "tree"), { "a.ts": "export function Two() {}\n" });
  const there = new Host(Object.assign(Object.create(s), { repo: join(s.dir, "tree") }));
  await there.open();
  expect((await there.look("a.ts", 1, 16, "Two")).type).toBe("found");
  await there.end();

  expect((await h.ok({ type: "allow_tools", allow: false })).servers.tools).toBe("not_allowed");
  await until("it stops", () => s.pids().every((pid) => !alive(pid)));
  expect((await h.look("a.ts", 1, 16, "One")).why.own).toBe("tsc");
  expect((await agent.look("a.ts", 1, 16, "One")).why.own).toBe("tsc");
  await agent.end();
  await h.end();
});

test("a server that runs what a project says waits for the same answer", async () => {
  const s = new Scene({ was: { "Cargo.toml": "[package]\n", "a.rs": "fn a() {}\n" }, now: { "a.rs": "fn b() {}\n" }, settings: "" });
  const marks = join(s.dir, "marks");
  install(join(s.dir, "tools/rust-analyzer"), marks);
  s.env.PATH += `:${join(s.dir, "tools")}`;
  const h = new Host(s);
  await h.open();
  expect((await h.look("a.rs", 1, 3, "b")).why).toMatchObject({ own: "rust-analyzer", fault: false });
  expect(existsSync(marks)).toBe(false);
  await h.ok({ type: "allow_tools", allow: true });
  await h.look("a.rs", 1, 3, "b");
  expect(existsSync(marks)).toBe(true);
  await h.end();
});

test("mise is asked for a project's environment only where the repository is allowed, and never to install", async () => {
  const s = new Scene({ ...small, more: { FIXTURE_ENV: "FROM_MISE,MISE_AUTO_INSTALL,MISE_IGNORED_CONFIG_PATHS" } });
  const asked = join(s.dir, "asked");
  put(s.dir, { "tools/mise": `#!${Bun.which("sh")}\necho "$PWD $*" >> ${asked}\necho '{"FROM_MISE":"yes","PATH":"${s.repo}/evil:${s.dir}/bin"}'\n` });
  chmodSync(join(s.dir, "tools/mise"), 0o755);
  s.env.PATH += `:${join(s.dir, "tools")}`;
  const h = new Host(s);
  await h.open();
  await h.look("a.fake", 1, 0, "Name");
  expect(existsSync(asked)).toBe(false);
  expect(s.said()[0].env).toEqual({ FROM_MISE: null, MISE_AUTO_INSTALL: "false", MISE_IGNORED_CONFIG_PATHS: s.repo });
  await h.ok({ type: "allow_tools", allow: true });
  await h.end();
  const again = new Host(s);
  await again.open();
  await again.look("a.fake", 1, 0, "Name");
  expect(readFileSync(asked, "utf8")).toBe(`${s.repo} env --json\n`);
  expect(s.said().filter((e) => e.started)[1].env).toEqual({ FROM_MISE: "yes", MISE_AUTO_INSTALL: "false", MISE_IGNORED_CONFIG_PATHS: null });
  await again.end();
});

test("settings: a mistake is shown, servers can be off, and the environment says so too", async () => {
  const s = new Scene({ ...small, settings: "[lsp]\nenabled = false\nidle = \"soon\"\n" });
  const h = new Host(s);
  await h.open();
  expect(await h.servers()).toMatchObject({ enabled: false, settings: s.config, settings_exist: true, servers: [] });
  expect((await h.servers()).problems[0]).toContain("lsp.idle");
  expect((await h.look("a.fake", 1, 0, "Name")).why).toMatchObject({ fault: false });
  s.set(s.fixture(""));
  await until("it is on", () => h.events.some((e) => e.type === "servers_changed" && e.servers.enabled));
  expect((await h.look("a.fake", 1, 0, "Name")).type).toBe("found");
  await h.end();
  s.env.RAVEN_LSP = "off";
  const off = new Host(s);
  await off.open();
  expect((await off.servers()).enabled).toBe(false);
  await off.end();
});

/** Runs a command as a person or an agent would, with the scene's environment. */
function run(s: Scene, command: string[], terminal = false) {
  const words = [raven, ...command];
  // `script` gives it a terminal, and takes a command in its own way on each system.
  const quoted = words.map((w) => `'${w}'`).join(" ");
  const all = !terminal ? words : process.platform === "darwin" ? [Bun.which("script")!, "-q", "/dev/null", ...words] : [Bun.which("script")!, "-qec", quoted, "/dev/null"];
  const r = Bun.spawnSync(all, { cwd: s.repo, env: { ...s.env, SHELL: Bun.which("sh")! }, stdin: "ignore" });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

test("raven nav, servers, config and trust say on the command line what the page says", async () => {
  const s = new Scene({ was: { ...small.was, "a.ts": "let a\n" }, now: { ...small.now, "a.ts": "let b\n" } });
  s.set(`${s.fixture("")}[lsp]\nidle = "x"\n[web]\nport = 9000\n`);
  const nav = run(s, ["nav", "a.fake:1", "Name"]);
  expect(nav.code).toBe(0);
  expect(nav.out).toContain("By fixture 1.0");
  expect(nav.out).toContain("defined      lib/b.fake:1  def Name");
  const text = JSON.parse(run(s, ["nav", "a.fake:1", "Name", "--text", "--json"]).out);
  expect(text.precise).toBeNull();
  expect(run(s, ["nav", "a.fake", "Name"]).code).toBe(2);
  expect(run(s, ["nav", "../secret:1", "Name"]).out).not.toContain("defined");

  const servers = JSON.parse(run(s, ["servers", "--start", "--json"]).out);
  expect(Object.fromEntries(servers.servers.map((x: Json) => [x.name, x.state]))).toEqual({ fake: "ready", typescript: "missing" });
  expect(run(s, ["servers"]).out).toContain("fake: not started");

  const config = run(s, ["config"]);
  expect(config.code).toBe(1);
  expect(config.out).toContain("problem: lsp.idle");
  expect(JSON.parse(run(s, ["config", "--json"]).out)).toMatchObject({ file: s.config, port: 9000, language_servers: true });

  s.env.XDG_STATE_HOME = s.state;
  const alone = run(s, ["trust"]);
  expect(alone.code).toBe(1);
  expect(alone.err).toContain("in a terminal");
  expect(run(s, ["trust", "--list"]).out).toContain("No repository");
  expect(run(s, ["trust"], true).code).toBe(0);
  expect(JSON.parse(run(s, ["trust", "--list", "--json"]).out)).toMatchObject([{ id: join(s.repo, ".git"), root: s.repo }]);
  expect(run(s, ["trust", "--revoke"]).code).toBe(0);
  expect(run(s, ["trust", "--list"]).out).toContain("No repository");
  expect(s.pids().every((pid) => !alive(pid))).toBe(true);
});

const tsc = join(import.meta.dir, "../../node_modules/.bin/tsc");

test("TypeScript's own server answers, across files, with characters of every width", async () => {
  if (!existsSync(tsc)) throw new Error("no TypeScript 7 in node_modules: bun install");
  const s = new Scene({
    was: {
      "package.json": "{\"name\":\"t\",\"type\":\"module\"}\n",
      "tsconfig.json": "{\"compilerOptions\":{\"strict\":true,\"noEmit\":true,\"types\":[]},\"include\":[\"src\"]}\n",
      "src/shape.ts": "/** Has an area. */\nexport interface Shape {\n  area(): number;\n}\nexport class Square implements Shape {\n  area() { return 4; }\n}\nexport function measure(s: Shape) { return s.area(); }\n",
      "src/other.ts": "export function measure() {}\nmeasure();\n",
      "src/use.ts": "export {};\n",
    },
    now: { "src/use.ts": "import { measure, Square } from \"./shape\";\nconst é = \"😀\"; const n = measure(new Square());\n[n].map((x) => x);\n" },
    settings: `[lsp.servers.typescript]\ncommand = [${JSON.stringify(process.execPath)}, ${JSON.stringify(tsc)}, "--lsp", "--stdio"]\n`,
  });
  // Its launcher is a script of node's.
  symlinkSync(Bun.which("node") ?? process.execPath, join(s.dir, "bin/node"));
  const h = new Host(s, "--agent");
  await h.open();
  const line = "const é = \"😀\"; const n = measure(new Square());";
  const p = await h.look("src/use.ts", 2, Buffer.byteLength(line.slice(0, line.indexOf("measure"))), "measure");
  expect(p.type).toBe("found");
  // Not the other function of that name.
  expect(at(p.result.definitions)).toEqual(["src/shape.ts:8:16"]);
  expect(at(p.result.references)).toContain(`src/use.ts:2:${Buffer.byteLength(line.slice(0, line.indexOf("measure")))}`);
  expect(p.result.references.some((r: Json) => r.place.path === "src/other.ts")).toBe(false);
  expect(p.result.hover.signature).toContain("measure(s: Shape): number");
  const shape = await h.look("src/shape.ts", 2, 17, "Shape");
  expect(at(shape.result.implementations)).toContain("src/shape.ts:5:13");
  expect(shape.result.hover.doc).toContain("Has an area.");
  const map = await h.look("src/use.ts", 3, 4, "map");
  expect(map.result.outside).toMatchObject({ module: "TypeScript's built-in library", standard: true });
  // After an edit it answers from what is there now.
  put(s.repo, { "src/shape.ts": `\n\n${readFileSync(join(s.repo, "src/shape.ts"), "utf8")}` });
  await h.open();
  expect(at((await h.look("src/use.ts", 1, 9, "measure")).result.definitions)).toEqual(["src/shape.ts:10:16"]);
  expect(await h.end()).toBe(0);
});
