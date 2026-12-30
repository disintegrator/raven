// The built `out/raven host`, spoken to as a pane does, on repositories made for it.
//   blood build raven.main -o out/raven && bun test ./host/e2e.ts
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

setDefaultTimeout(30_000);
const raven = process.env.RAVEN_BIN ?? join(import.meta.dir, "../out/raven");
const trash = mkdtempSync(join(tmpdir(), "raven-e2e-"));
const hosts = new Set<Host>();
afterAll(() => {
  for (const h of hosts) h.child.kill();
  rmSync(trash, { recursive: true, force: true });
});

type Json = any;
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function git(dir: string, ...args: string[]) {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, env });
  if (r.exitCode !== 0) throw new Error(r.stderr.toString());
}

/** A checkout with two files committed and `files` written over them, and an empty state folder. */
function scene(files: Record<string, string> = { "a.go": "package a\n\nfunc A() {\n\tnew()\n}\n", "b.go": "package b\n// b, edited\n" }) {
  const dir = mkdtempSync(join(trash, "s-"));
  const repo = join(dir, "repo");
  Bun.spawnSync(["git", "init", "-q", repo], { env });
  writeFileSync(join(repo, "a.go"), "package a\n\nfunc A() {\n\told()\n}\n");
  writeFileSync(join(repo, "b.go"), "package b\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "one");
  for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
  return { repo, state: join(dir, "state") };
}
type Scene = ReturnType<typeof scene>;

class Host {
  child;
  events: Json[] = [];
  private waiting = new Map<number, (m: Json) => void>();
  private next = 1;
  private hear: (() => void)[] = [];
  snapshot = "";
  constructor(s: Scene, ...flags: string[]) {
    this.child = Bun.spawn([raven, "host", "--repo", s.repo, "--state", s.state, ...flags], { stdin: "pipe", stdout: "pipe", stderr: "pipe", env });
    hosts.add(this);
    this.read();
  }
  private async read() {
    let rest = "";
    const decoder = new TextDecoder();
    for await (const chunk of this.child.stdout) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        const m = JSON.parse(line); // Anything else on standard output fails here.
        if (m.type === "event") this.events.push(m.event);
        else this.waiting.get(m.id)?.(m);
        for (const f of this.hear.splice(0)) f();
      }
    }
  }
  write(line: string) {
    this.child.stdin.write(line);
    this.child.stdin.flush();
  }
  heard(id: number) {
    return new Promise<Json>((done) => this.waiting.set(id, done));
  }
  raw(command: Json): Promise<Json> {
    const id = this.next++;
    const answer = this.heard(id);
    this.write(JSON.stringify({ id, command }) + "\n");
    return answer;
  }
  async ok(command: Json): Promise<Json> {
    const m = await this.raw(command);
    if (m.type !== "answer") throw new Error(`${command.type}: ${m.code}: ${m.message}`);
    return m.answer;
  }
  async no(command: Json): Promise<string> {
    const m = await this.raw(command);
    if (m.type !== "failed") throw new Error(`${command.type} was not refused`);
    expect(m.message.length).toBeGreaterThan(5);
    return m.code;
  }
  async open(more: Json = {}) {
    const o = await this.ok({ type: "open", ...more });
    this.snapshot = o.change.snapshot_id;
    return o;
  }
  async event(type: string) {
    const until = Date.now() + 10_000;
    while (Date.now() < until) {
      const i = this.events.findIndex((e) => e.type === type);
      if (i >= 0) return this.events.splice(i, 1)[0];
      await Promise.race([new Promise<void>((r) => this.hear.push(r)), Bun.sleep(100)]);
    }
    throw new Error(`no ${type}`);
  }
  async end() {
    this.child.stdin.end();
    const code = await this.child.exited;
    hosts.delete(this);
    return code;
  }
}

const unitOf = (change: Json, path: string) => change.files.find((f: Json) => f.path === path).units[0];
/** The declaration that holds the line, else the rest of the file, else any of its units. */
const unitAt = (change: Json, path: string, line: number) => {
  const units: Json[] = change.files.find((f: Json) => f.path === path).units;
  return units.find((u) => u.kind === "declaration" && u.head?.start <= line && line <= u.head?.end) ?? units.find((u) => u.kind === "rest") ?? units[0];
};
const anchorAt = (change: Json, path: string, line: number, end = line) => ({ unit: unitAt(change, path, line).key, path, side: "head", lines: { start: line, end }, quote: "" });
const comment = (h: Host, change: Json, path: string, line: number, body: string, more: Json = {}) =>
  h.ok({ type: "save_comment", snapshot_id: h.snapshot, anchor: anchorAt(change, path, line), body, ...more }).then((a) => a.review);
const ask = (h: Host, change: Json, path: string, line: number, body: string, more: Json = {}) =>
  h.ok({ type: "ask", snapshot_id: h.snapshot, anchor: anchorAt(change, path, line), body, ...more }).then((a) => a.review);
const prepare = (h: Host, decision: string) => h.ok({ type: "prepare", snapshot_id: h.snapshot, decision });
const view = (h: Host, unit: Json, viewed = true) => h.ok({ type: "set_viewed", snapshot_id: h.snapshot, unit: unit.key, fingerprint: unit.fingerprint, viewed }).then((a) => a.review);

test("opens, reads files, and refuses before it is open and what is not there", async () => {
  const s = scene();
  const h = new Host(s);
  expect(await h.no({ type: "read_file", snapshot_id: "x", path: "a.go" })).toBe("stale_snapshot");
  expect(await h.no({ type: "ack", ticket: "x" })).toBe("stale_snapshot");
  const { change, review } = await h.open();
  expect(change.files.map((f: Json) => f.path)).toEqual(["a.go", "b.go"]);
  expect(review).toEqual({ review_id: change.review_id, revision: 0, marks: [], comments: [], questions: [] });
  const { file } = await h.ok({ type: "read_file", snapshot_id: h.snapshot, path: "a.go" });
  expect(file.head).toContain("new()");
  expect(await h.no({ type: "read_file", snapshot_id: h.snapshot, path: "../../etc/passwd" })).toBe("not_found");
  expect(await h.no({ type: "read_file", snapshot_id: "older", path: "a.go" })).toBe("stale_snapshot");
  expect(await h.no({ type: "open", base: "no-such-branch" })).toBe("not_found");
  // The refused open left the other one open.
  await h.ok({ type: "read_file", snapshot_id: h.snapshot, path: "b.go" });
  expect(await h.end()).toBe(0);
});

test("ends with its input, says nothing but messages, and answers what is no request", async () => {
  const s = scene();
  const h = new Host(s);
  let zero = h.heard(0);
  h.write("not json\n");
  expect((await zero).code).toBe("bad_request");
  zero = h.heard(0);
  h.write("[".repeat(500_000) + "\n");
  expect((await zero).code).toBe("bad_request");
  zero = h.heard(0);
  h.write('{"id":1,"command":{"type":"open"}}'.padEnd(1_500_000, " ") + "\n");
  expect((await zero).code).toBe("bad_request");
  const seven = h.heard(7);
  h.write('\n\r\n{"id":7,"command":{"type":"launch"}}\n');
  expect((await seven).code).toBe("bad_request");
  zero = h.heard(0);
  h.child.stdin.write(new Uint8Array([0x22, 0xff, 0x22, 0x0a]));
  h.child.stdin.flush();
  expect((await zero).code).toBe("bad_request");
  await h.open();
  expect(await h.end()).toBe(0);
  // Without a newline at the end, and from a file.
  const input = join(s.repo, "../input");
  writeFileSync(input, '{"id":1,"command":{"type":"open"}}\n{"id":2,"command":{"type":"ack","ticket":"x"}}');
  const r = Bun.spawnSync([raven, "host", "--repo", s.repo, "--state", s.state], { stdin: Bun.file(input), env });
  expect(r.stdout.toString().trim().split("\n").map((l) => JSON.parse(l).id)).toEqual([1, 2]);
  expect(r.exitCode).toBe(0);
});

test("requests sent at once are answered in order, and Git takes none of them", async () => {
  const s = scene();
  const h = new Host(s);
  const all = [h.heard(1), h.heard(2), h.heard(3), h.heard(4)];
  const open = '{"id":ID,"command":{"type":"open"}}\n';
  h.write([1, 2, 3, 4].map((i) => open.replace("ID", String(i))).join(""));
  expect((await Promise.all(all)).map((m) => m.type)).toEqual(Array(4).fill("answer"));
  await h.end();
});

test("marks stay, reopen when the unit changes, and follow a move that is certain", async () => {
  const s = scene();
  writeFileSync(join(s.repo, "new.go"), "package n\n");
  let h = new Host(s);
  let { change } = await h.open();
  const a = unitOf(change, "a.go");
  expect(await h.no({ type: "set_viewed", snapshot_id: h.snapshot, unit: a.key, fingerprint: "head:other", viewed: true })).toBe("conflict");
  expect(await h.no({ type: "set_viewed", snapshot_id: h.snapshot, unit: "zz#", fingerprint: "", viewed: true })).toBe("not_found");
  await view(h, a);
  await view(h, unitOf(change, "b.go"));
  let review = await view(h, unitOf(change, "new.go"));
  expect(review.revision).toBe(3);
  expect((await view(h, a)).revision).toBe(3);
  await h.end();

  // One edited, one moved, one left alone, and a new process.
  writeFileSync(join(s.repo, "a.go"), "package a\n\nfunc A() {\n\tnewer()\n}\n");
  renameSync(join(s.repo, "new.go"), join(s.repo, "moved.go"));
  h = new Host(s);
  ({ change, review } = await h.open());
  const states = Object.fromEntries(review.marks.map((m: Json) => [m.unit, m.state]));
  expect(states).toEqual({ [a.key]: "changed", [unitOf(change, "b.go").key]: "viewed", [unitOf(change, "moved.go").key]: "viewed" });
  // Taken away, it does not come back under the old name.
  await view(h, unitOf(change, "moved.go"), false);
  ({ review } = await h.open());
  expect(review.marks.length).toBe(2);

  // Moved to two places that hold the same: which one was viewed is a guess, so neither is.
  await view(h, unitOf(change, "moved.go"));
  rmSync(join(s.repo, "moved.go"));
  writeFileSync(join(s.repo, "x.go"), "package n\n");
  writeFileSync(join(s.repo, "y.go"), "package n\n");
  ({ review } = await h.open());
  expect(review.marks.length).toBe(2);
  await h.end();
});

test("comments: written, edited, deleted, brought along, outdated", async () => {
  const s = scene();
  const h = new Host(s);
  let { change } = await h.open();
  let review = await comment(h, change, "a.go", 4, "Why?");
  let c = review.comments[0];
  expect(c).toMatchObject({ id: "c1", revision: 1, sent: false, outdated: false, anchor: { quote: "\tnew()" } });
  for (const lines of [{ start: 0, end: 0 }, { start: 3, end: 2 }, { start: 5, end: 6 }, { start: 1, end: Number.MAX_SAFE_INTEGER }])
    expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, anchor: { ...anchorAt(change, "a.go", 1), lines }, body: "x" })).toBe("bad_request");
  expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, anchor: { ...anchorAt(change, "a.go", 1), path: "b.go" }, body: "x" })).toBe("bad_request");
  expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, anchor: anchorAt(change, "a.go", 1), body: " \n" })).toBe("bad_request");
  expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, anchor: anchorAt(change, "a.go", 1), body: "x".repeat(70_000) })).toBe("bad_request");
  expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, id: "c1", anchor: anchorAt(change, "a.go", 1), body: "x" })).toBe("bad_request");
  review = await comment(h, change, "a.go", 4, "Why not?", { id: "c1", revision: 1 });
  expect(review.comments[0]).toMatchObject({ revision: 2, body: "Why not?" });
  expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, id: "c1", revision: 1, anchor: anchorAt(change, "a.go", 4), body: "late" })).toBe("conflict");
  expect(await h.no({ type: "delete", id: "c1", revision: 1 })).toBe("conflict");

  // Lines above it push it down.
  writeFileSync(join(s.repo, "a.go"), "package a\n\n// One.\n// Two.\nfunc A() {\n\tnew()\n}\n");
  expect(await h.no({ type: "save_comment", snapshot_id: "older", anchor: anchorAt(change, "a.go", 4), body: "x" })).toBe("stale_snapshot");
  ({ change, review } = await h.open());
  expect(review.comments[0]).toMatchObject({ outdated: false, anchor: { lines: { start: 6, end: 6 }, quote: "\tnew()" } });

  // Its change taken back: outdated, and still readable. Made again: not.
  const edited = readFileSync(join(s.repo, "a.go"), "utf8");
  git(s.repo, "checkout", "-q", "a.go");
  ({ review } = await h.open());
  expect(review.comments[0]).toMatchObject({ outdated: true, anchor: { quote: "\tnew()" } });
  writeFileSync(join(s.repo, "a.go"), edited);
  ({ review } = await h.open());
  expect(review.comments[0].outdated).toBe(false);

  review = (await h.ok({ type: "delete", id: "c1", revision: 2 })).review;
  expect(review.comments).toEqual([]);
  expect(await h.no({ type: "delete", id: "c1", revision: 2 })).toBe("not_found");
  // An id is not used again.
  expect((await comment(h, change, "a.go", 1, "Next")).comments[0].id).toBe("c2");
  await h.end();
});

test("a binary file has no text, and can be marked and remarked on", async () => {
  const s = scene();
  writeFileSync(join(s.repo, "x.bin"), new Uint8Array([0, 1, 2, 0]));
  const h = new Host(s);
  const { change } = await h.open();
  expect(await h.no({ type: "read_file", snapshot_id: h.snapshot, path: "x.bin" })).toBe("unavailable");
  await view(h, unitOf(change, "x.bin"));
  const review = await comment(h, change, "x.bin", 0, "Is this needed?");
  expect(review.comments[0].anchor).toMatchObject({ lines: { start: 0, end: 0 }, quote: "" });
  await h.end();
});

test("sending: staged, reworded in between, acknowledged, repeated, and across a restart", async () => {
  const s = scene();
  let h = new Host(s);
  let { change } = await h.open();
  await h.no({ type: "prepare", snapshot_id: h.snapshot, decision: "comment" });
  await comment(h, change, "a.go", 4, "First");
  await comment(h, change, "b.go", 2, "Second");
  expect(await h.no({ type: "prepare", snapshot_id: h.snapshot, decision: "approve" })).toBe("bad_request");
  const staged = await prepare(h, "comment");
  expect(staged.text).toContain("a.go, line 4");
  expect(staged.text).toContain("First");
  let { review } = await h.open();
  expect(review.comments.some((c: Json) => c.sent)).toBe(false);
  expect(await prepare(h, "comment")).toEqual(staged);
  h.child.kill("SIGKILL");
  await h.child.exited;

  // Lost between sending and acknowledging: the same ticket, and it still stands.
  h = new Host(s);
  ({ change } = await h.open());
  expect(await prepare(h, "comment")).toEqual(staged);
  // Another process rewords one before the acknowledgement comes.
  const other = new Host(s);
  await other.open();
  await comment(other, change, "b.go", 2, "Second, reworded", { id: "c2", revision: 1 });
  review = (await h.ok({ type: "ack", ticket: staged.ticket })).review;
  expect(review.comments.map((c: Json) => [c.id, c.sent])).toEqual([["c1", true], ["c2", false]]);
  expect((await h.ok({ type: "ack", ticket: staged.ticket })).review.revision).toBe(review.revision);
  expect(await h.no({ type: "save_comment", snapshot_id: h.snapshot, id: "c1", revision: 1, anchor: anchorAt(change, "a.go", 4), body: "x" })).toBe("conflict");
  expect(await h.no({ type: "delete", id: "c1", revision: 1 })).toBe("conflict");
  expect(await h.no({ type: "ack", ticket: "made-up" })).toBe("not_found");
  const second = await prepare(h, "comment");
  expect(second.ticket).not.toBe(staged.ticket);
  expect(second.text).not.toContain("First");
  await h.ok({ type: "ack", ticket: second.ticket });

  // An approval keeps its ticket until it is acknowledged. The next is another.
  const yes = await prepare(h, "approve");
  await h.end();
  h = new Host(s);
  await h.open();
  expect(await prepare(h, "approve")).toEqual(yes);
  await h.ok({ type: "ack", ticket: yes.ticket });
  expect((await prepare(h, "approve")).ticket).not.toBe(yes.ticket);
  await h.end();
  await other.end();
});

test("approves only what is there now, and says which state that is", async () => {
  const s = scene();
  const h = new Host(s);
  let { change } = await h.open();
  const approve = () => h.raw({ type: "prepare", snapshot_id: h.snapshot, decision: "approve" });
  const first = (await approve()).answer;
  expect(first.text).toContain(`working files (tree ${change.head.tree.slice(0, 10)})`);

  // Edited, and asked at once: the page has not been told yet.
  const reviewed = readFileSync(join(s.repo, "b.go"), "utf8");
  writeFileSync(join(s.repo, "b.go"), "package b\n// not reviewed\n");
  const refused = await approve();
  expect(refused).toMatchObject({ type: "failed", code: "stale_snapshot" });
  // Told, it is refused all the same. Everything else goes on at the snapshot that is open.
  await h.event("change_stale");
  expect((await approve()).code).toBe("stale_snapshot");
  await comment(h, change, "a.go", 4, "Still mine to write");
  expect((await prepare(h, "comment")).text).not.toContain("tree ");
  await h.ok({ type: "delete", id: "c1", revision: 1 });

  // What was approved and sent before the edit can still be acknowledged.
  await h.ok({ type: "ack", ticket: first.ticket });

  ({ change } = await h.open());
  const second = (await approve()).answer;
  expect(second.ticket).not.toBe(first.ticket);
  expect(second.text).toContain(change.head.tree.slice(0, 10));
  expect(second.text).not.toBe(first.text);

  // Put back as it was reviewed first, it is that state again, and not the one that is open.
  writeFileSync(join(s.repo, "b.go"), reviewed);
  expect((await approve()).code).toBe("stale_snapshot");
  await h.open();
  expect((await approve()).answer.text).toBe(first.text);

  // Not being able to look is no approval.
  renameSync(join(s.repo, ".git"), join(s.repo, "../git-away"));
  const unknown = await approve();
  expect(unknown).toMatchObject({ type: "failed", code: "failed" });
  expect(unknown.message).toContain("Nothing was approved");
  renameSync(join(s.repo, "../git-away"), join(s.repo, ".git"));
  expect((await approve()).type).toBe("answer");

  // Between two commits, a branch that moved is another change too.
  git(s.repo, "add", ".");
  git(s.repo, "commit", "-qm", "two");
  await h.open({ base: "HEAD~1", head: "HEAD" });
  expect((await approve()).type).toBe("answer");
  git(s.repo, "commit", "-q", "--allow-empty", "-m", "three");
  expect((await approve()).code).toBe("stale_snapshot");
  await h.end();
});

test("a question: asked, sent, answered by an agent in its own process", async () => {
  const s = scene();
  const page = new Host(s);
  const { change } = await page.open();
  await comment(page, change, "a.go", 4, "A draft that is not the agent's to see");
  await ask(page, change, "a.go", 4, "Who calls this?");

  const agent = new Host(s, "--agent");
  let seen = await agent.open();
  expect(seen.review).toMatchObject({ comments: [], questions: [] });
  expect(await agent.no({ type: "reply", question: "q2", body: "Nobody" })).toBe("not_found");
  const staged = await prepare(page, "ask");
  expect(staged.text).toContain("q2");
  expect(staged.text).not.toContain("A draft");

  // Nothing of the reviewer's is an agent's to do.
  const unit = unitOf(change, "a.go");
  for (const command of [
    { type: "ack", ticket: staged.ticket },
    { type: "prepare", snapshot_id: agent.snapshot, decision: "approve" },
    { type: "set_viewed", snapshot_id: agent.snapshot, unit: unit.key, fingerprint: unit.fingerprint, viewed: true },
    { type: "save_comment", snapshot_id: agent.snapshot, anchor: anchorAt(change, "a.go", 4), body: "x" },
    { type: "ask", snapshot_id: agent.snapshot, anchor: anchorAt(change, "a.go", 4), body: "x" },
    { type: "delete", id: "c1", revision: 1 },
  ])
    expect(await agent.no(command)).toBe("unavailable");

  await page.ok({ type: "ack", ticket: staged.ticket });
  await agent.ok({ type: "reply", question: "q2", body: "Only `main`." });
  const heard = await page.event("review_changed");
  expect(heard.review.questions[0].replies.map((r: Json) => r.body)).toEqual(["Only `main`."]);
  expect(heard.review.comments.length).toBe(1);
  // Tried again, it is still one reply.
  const again = await agent.ok({ type: "reply", question: "q2", body: "Only `main`." });
  expect(again.review.questions[0].replies.length).toBe(1);

  await agent.ok({ type: "go_to", snapshot_id: agent.snapshot, place: { path: "a.go", side: "head", line: 3, column: 5 } });
  expect(await page.event("go_to")).toEqual({ type: "go_to", place: { path: "a.go", side: "head", line: 3, column: 5 } });
  expect((await page.open()).review.at.line).toBe(3);
  expect(agent.events).toEqual([]);
  await agent.end();
  await page.end();
});

test("an agent is given no draft and no ticket, whatever it asks", async () => {
  const s = scene();
  const page = new Host(s);
  const { change } = await page.open();
  await comment(page, change, "a.go", 4, "SECRET comment");
  await ask(page, change, "a.go", 4, "Open question");
  const { ticket } = await prepare(page, "ask");
  await page.ok({ type: "ack", ticket });
  await ask(page, change, "a.go", 4, "SECRET question");
  const tickets = [(await prepare(page, "ask")).ticket, (await prepare(page, "comment")).ticket, ticket];

  const agent = new Host(s, "--agent");
  const at = { path: "a.go", side: "head", line: 3, column: 5 };
  const said = [await agent.raw({ type: "open" })];
  const snapshot_id = said[0].answer.change.snapshot_id;
  for (const command of [
    { type: "read_file", snapshot_id, path: "a.go" },
    { type: "look_up", snapshot_id, from: at, name: "A" },
    { type: "go_to", snapshot_id, place: at },
    { type: "reply", question: "q2", body: "Yes" },
    { type: "reply", question: "q3", body: "A draft's id" },
    { type: "reply", question: "q9", body: "No such id" },
    ...tickets.map((t) => ({ type: "ack", ticket: t })),
    { type: "prepare", snapshot_id, decision: "comment" },
    { type: "delete", id: "c1", revision: 1 },
    { type: "open" },
  ])
    said.push(await agent.raw(command));
  // The page keeps writing: nothing of it reaches the agent unasked.
  await comment(page, change, "b.go", 1, "SECRET, later");
  await Bun.sleep(1200);
  const all = JSON.stringify([said, agent.events]);
  expect(all).toContain("Open question");
  expect(all).not.toContain("SECRET");
  for (const t of tickets) expect(all).not.toContain(t);
  // A draft's id and one that never was are refused in the same words.
  expect(said[5].message.replace("q3", "q9")).toBe(said[6].message);
  expect(said[5].code).toBe(said[6].code);
  // None of what was refused happened.
  const { review } = await page.open();
  expect(review.comments.map((c: Json) => [c.body, c.sent])).toEqual([["SECRET comment", false], ["SECRET, later", false]]);
  await agent.end();
  await page.end();
});

test("an agent replies while the reviewer edits, writes and opens again: each sees the other, and no draft is lost", async () => {
  const s = scene();
  const page = new Host(s);
  let { change } = await page.open();
  await ask(page, change, "a.go", 4, "Why?");
  await page.ok({ type: "ack", ticket: (await prepare(page, "ask")).ticket });
  const agent = new Host(s, "--agent");
  await agent.open();
  // The agent stays at the first snapshot and replies; the page moves to a new one each time.
  const replies = (async () => {
    for (let i = 0; i < 20; i++) await agent.ok({ type: "reply", question: "q1", body: `reply ${i}` });
  })();
  let last: Json;
  for (let i = 0; i < 10; i++) {
    writeFileSync(join(s.repo, "a.go"), `package a\n${"// more\n".repeat(i)}\nfunc A() {\n\tnew()\n}\n`);
    ({ change, review: last } = await page.open());
    last = await comment(page, change, "a.go", 1, `draft ${i}`);
  }
  await replies;
  const { review } = await page.open();
  expect(review.comments.map((c: Json) => c.body)).toEqual(Array.from({ length: 10 }, (_, i) => `draft ${i}`));
  expect(review.questions[0].replies.map((r: Json) => r.body)).toEqual(Array.from({ length: 20 }, (_, i) => `reply ${i}`));
  expect(review.questions[0].anchor.lines.start).toBe(13);
  // Then the page sends its comments, and the agent sees them, at its old snapshot and at a new one.
  await page.ok({ type: "ack", ticket: (await prepare(page, "comment")).ticket });
  const told = await agent.ok({ type: "reply", question: "q1", body: "after" });
  expect(told.review.comments.length).toBe(10);
  expect((await agent.open()).review.comments.length).toBe(10);
  while ((await page.event("review_changed")).review.questions[0].replies.at(-1).body !== "after");
  await agent.end();
  await page.end();
});

test("says once that the checkout has changed, and again after it was opened", async () => {
  const s = scene();
  const h = new Host(s);
  await h.open();
  await Bun.sleep(3000);
  expect(h.events).toEqual([]);
  for (const text of ["package b\n// again\n", "package b\n// and again\n"]) {
    writeFileSync(join(s.repo, "b.go"), text);
    expect(await h.event("change_stale")).toEqual({ type: "change_stale", snapshot_id: h.snapshot });
    // What was open can still be read.
    await h.ok({ type: "read_file", snapshot_id: h.snapshot, path: "b.go" });
    await h.open();
  }
  await Bun.sleep(3000);
  expect(h.events).toEqual([]);
  expect(await h.end()).toBe(0);
});

test("a file too large to read makes what is open stale, and opening says why", async () => {
  const s = scene();
  const h = new Host(s);
  await h.open();
  // Holes, so it takes no room on disk.
  writeFileSync(join(s.repo, "huge.img"), "");
  truncateSync(join(s.repo, "huge.img"), 600 * 1024 * 1024);
  expect(await h.event("change_stale")).toEqual({ type: "change_stale", snapshot_id: h.snapshot });
  const approval = await h.raw({ type: "prepare", snapshot_id: h.snapshot, decision: "approve" });
  expect(approval.code).toBe("failed");
  expect(approval.message).toContain("huge.img");
  const refused = await h.raw({ type: "open" });
  expect(refused.code).toBe("failed");
  expect(refused.message).toContain("huge.img");
  await h.ok({ type: "read_file", snapshot_id: h.snapshot, path: "a.go" });
  rmSync(join(s.repo, "huge.img"));
  await h.open();
  await h.ok({ type: "prepare", snapshot_id: h.snapshot, decision: "approve" });
  await h.end();
});

test("killed while it writes, it leaves a review that reads", async () => {
  const s = scene();
  let kept = 0;
  for (let round = 0; round < 8; round++) {
    const h = new Host(s);
    const { change, review } = await h.open();
    expect(review.comments.length).toBeGreaterThanOrEqual(kept);
    let done = 0;
    for (let i = 0; i < 40; i++) void comment(h, change, "a.go", 1, `${round}.${i}`).then(() => done++, () => {});
    await Bun.sleep(5 + round * 7);
    h.child.kill("SIGKILL");
    await h.child.exited;
    await Bun.sleep(5);
    // Everything that was answered is there.
    kept = review.comments.length + done;
  }
  const h = new Host(s);
  expect((await h.open()).review.comments.length).toBeGreaterThanOrEqual(kept);
  await h.end();
});

test("places are checked, and one is remembered", async () => {
  const s = scene();
  const h = new Host(s);
  await h.open();
  const go = (place: Json) => ({ type: "go_to", snapshot_id: h.snapshot, place: { side: "head", line: 1, column: 0, ...place } });
  expect((await h.ok(go({ path: "a.go", line: 4, column: 1 }))).review.at).toMatchObject({ line: 4, column: 1 });
  for (const [place, code] of [
    [{ path: "a.go", line: 0 }, "bad_request"],
    [{ path: "a.go", line: 99 }, "not_found"],
    [{ path: "a.go", line: 4, column: 99 }, "bad_request"],
    [{ path: "../repo/a.go" }, "bad_request"],
    [{ path: "/etc/passwd" }, "bad_request"],
    [{ path: "nowhere.go" }, "not_found"],
  ] as const)
    expect(await h.no(go(place))).toBe(code);
  const found = await h.ok({ type: "look_up", snapshot_id: h.snapshot, from: { path: "a.go", side: "head", line: 3, column: 5 }, name: "A" });
  expect(found.precise).toBe(false);
  expect(found.places[0]).toEqual({ place: { path: "a.go", side: "head", line: 3, column: 5 }, definition: true, text: "func A() {" });
  await h.end();
  const next = new Host(s);
  expect((await next.open()).review.at).toMatchObject({ path: "a.go", line: 4 });
  await next.end();
});

test("processes writing at once lose nothing", async () => {
  const s = scene();
  const all = [new Host(s), new Host(s), new Host(s), new Host(s)];
  const { change } = await all[0]!.open();
  await Promise.all(all.slice(1).map((h) => h.open()));
  await Promise.all(all.flatMap((h, n) => Array.from({ length: 15 }, (_, i) => comment(h, change, "a.go", 1, `${n}.${i}`))));
  const { review } = await all[0]!.open();
  expect(new Set(review.comments.map((c: Json) => c.body)).size).toBe(60);
  expect(new Set(review.comments.map((c: Json) => c.id)).size).toBe(60);
  expect(review.revision).toBe(60);
  // The same edit from two: one goes in, one is told.
  const both = await Promise.all(all.slice(0, 2).map((h, n) => h.raw({ type: "save_comment", snapshot_id: h.snapshot, id: "c1", revision: 1, anchor: anchorAt(change, "a.go", 1), body: `edit ${n}` })));
  expect(both.map((m) => m.code ?? "ok").sort()).toEqual(["conflict", "ok"]);
  for (const h of all) await h.end();
});

test("what is on disk is private, and a damaged review is left as it is", async () => {
  const s = scene();
  let h = new Host(s);
  const { change } = await h.open();
  await view(h, unitAt(change, "a.go", 4));
  await h.end();
  const folder = join(s.state, "reviews", change.review_id);
  expect(statSync(s.state).mode & 0o777).toBe(0o700);
  expect(statSync(folder).mode & 0o777).toBe(0o700);
  expect(statSync(join(folder, "review.json")).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(folder, "seen")).map((n) => readFileSync(join(folder, "seen", n), "utf8"))).toEqual(["func A() {\n\tnew()\n}"]);
  expect(readdirSync(folder).sort()).toEqual([".review.json.lock", "review.json", "seen"]);

  writeFileSync(join(folder, "review.json"), '{"version":1,"rev');
  h = new Host(s);
  expect(await h.no({ type: "open" })).toBe("failed");
  expect(readFileSync(join(folder, "review.json"), "utf8")).toBe('{"version":1,"rev');
  await h.end();
});

test("keeps the text of the unit that was marked, from the side it is on", async () => {
  const s = scene({});
  const keep = "func Keep() {\n\tkeep()\n}\n";
  const gone = "func Gone() {\n\tgone()\n}\n";
  const added = "func Added() {\n\tadded()\n}\n";
  const base = `package a\n\n${gone}\n${keep}`;
  const head = `package a\n\n${keep}\n${added}`;
  writeFileSync(join(s.repo, "a.go"), base);
  git(s.repo, "commit", "-qam", "two");
  writeFileSync(join(s.repo, "a.go"), head);
  const h = new Host(s);
  const { change } = await h.open();
  const unit = (name: string) => change.files[0].units.find((u: Json) => u.name === name);
  // Which blank lines go with a declaration is the engine's to say, so its own lines are cut out here.
  const cut = (text: string, lines: Json) => text.split("\n").slice(lines.start - 1, lines.end).join("\n");
  const folder = join(s.state, "reviews", change.review_id, "seen");
  const seen = () => readdirSync(folder).map((n) => readFileSync(join(folder, n), "utf8")).sort();

  // Its file is still there at head: what was on screen is what it was at base.
  const deleted = unit("Gone");
  expect(deleted.kind).toBe("declaration");
  expect(deleted.head).toBeUndefined();
  await view(h, deleted);
  expect(seen()).toEqual([cut(base, deleted.base)]);
  expect(seen()[0]).toStartWith(gone.trimEnd());
  expect(seen()[0]).not.toMatch(/keep|added|package/);

  // And one that is only at head, though the file is at base too.
  const fresh = unit("Added");
  expect(fresh.kind).toBe("declaration");
  expect(fresh.base).toBeUndefined();
  await view(h, fresh);
  const both = seen();
  expect(both).toEqual([cut(base, deleted.base), cut(head, fresh.head)].sort());
  expect(both[0]).toContain(added.trimEnd());
  expect(both[0]).not.toMatch(/keep|gone|package/);
  await h.end();
});

test("a function moved, one edited and one dropped, over a restart: viewed, changed, outdated", async () => {
  const s = scene({});
  const move = "func Move() string {\n\treturn \"move\"\n}\n";
  const edit = "func Edit() string {\n\treturn \"before\"\n}\n";
  const drop = "func Drop() string {\n\treturn \"drop\"\n}\n";
  writeFileSync(join(s.repo, "new.go"), `package a\n\n${move}\n${edit}\n${drop}`);
  const key = (path: string, name: string) => `${path}#${name}`;
  let h = new Host(s);
  let { change, review } = await h.open();
  const unit = (k: string) => change.files.flatMap((f: Json) => f.units).find((u: Json) => u.key === k);
  await view(h, unit(key("new.go", "Move")));
  await view(h, unit(key("new.go", "Edit")));
  review = await comment(h, change, "new.go", 12, "DRAFT: is this used?");
  expect(review.comments[0].anchor).toMatchObject({ unit: key("new.go", "Drop"), quote: '\treturn "drop"' });
  expect(review.marks.map((m: Json) => m.state)).toEqual(["viewed", "viewed"]);
  await h.end();

  writeFileSync(join(s.repo, "moved.go"), `package a\n\n${move}`);
  writeFileSync(join(s.repo, "new.go"), `package a\n\n${edit.replace("before", "after")}`);
  h = new Host(s);
  ({ change, review } = await h.open());
  const check = (r: Json) => {
    expect(Object.fromEntries(r.marks.map((m: Json) => [m.unit, m.state]))).toEqual({ [key("moved.go", "Move")]: "viewed", [key("new.go", "Edit")]: "changed" });
    expect(r.comments).toMatchObject([{ body: "DRAFT: is this used?", sent: false, outdated: true, anchor: { unit: key("new.go", "Drop"), quote: '\treturn "drop"' } }]);
  };
  check(review);

  const agent = new Host(s, "--agent");
  const told = await agent.open();
  expect(told.review.comments).toEqual([]);
  expect(JSON.stringify([told, agent.events])).not.toContain("DRAFT");
  await agent.end();
  // The agent's look changed nothing, on disk either.
  await h.end();
  h = new Host(s);
  check((await h.open()).review);
  await h.end();
});

test("reviews go to XDG_STATE_HOME, away from the other Raven's", async () => {
  const s = scene();
  const input = join(s.repo, "../input");
  writeFileSync(input, '{"id":1,"command":{"type":"open"}}\n');
  const home = join(s.repo, "../home");
  const r = Bun.spawnSync([raven, "host", "--repo", s.repo], { stdin: Bun.file(input), env: { ...env, XDG_STATE_HOME: home } });
  expect(r.exitCode).toBe(0);
  expect(readdirSync(home)).toEqual(["raven-blood"]);
  expect(existsSync(join(home, "raven-blood/reviews"))).toBe(true);
});
