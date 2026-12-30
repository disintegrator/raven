// Regolith's own Raven plugin, in a Pi Roam of its own making, on this Raven. It needs a checkout of Regolith
// with its packages installed, so it runs only where one is named:
//   REGOLITH=…/regolith RAVEN_BIN=… bun test ./agent/regolith.ts
// The checkout is copied without its history, regolith-csp.patch is applied to the copy, and Pi's test server
// keeps everything in temporary folders. Nothing reaches the checkout, an installed Pi or a person: the
// conversation's model is a script. Needs the Node that Regolith asks for, on PATH.
import { afterAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { RAVEN } from './world.ts';

const regolith = process.env.REGOLITH ?? '';
const there = existsSync(join(regolith, 'plugins/raven/plugin.json')) && existsSync(join(regolith, 'node_modules/@earendil-works/pi-roam'));
const copy = there ? mkdtempSync(join(tmpdir(), 'raven-regolith-')) : '';
afterAll(() => { if (copy) rmSync(copy, { recursive: true, force: true }); });

/** Two cases of ours beside the plugin's, with its own test's way of opening the app. */
const OURS = String.raw`
const git = (...args: readonly string[]) => execFileSync("git", ["-c", "user.name=Rae", "-c", "user.email=rae@example.com", ...args], { cwd: folder });
/** What the review holds, from Raven's own process. */
const kept = () => JSON.parse(execFileSync("raven", ["host"], { cwd: folder, input: '{"id":1,"command":{"type":"open"}}\n', encoding: "utf8", maxBuffer: 1 << 26 }).split("\n")[0]!).answer;
const until = async (done: () => boolean, what: string) => {
	for (let i = 0; i < 100; i++) {
		if (done()) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	assert.fail("it never came to: " + what);
};

it("is explained by the agent, commented on, and sent once the person agrees", async (test) => {
	git("init", "-q", "-b", "main");
	await writeFile(join(folder, "a.txt"), "one\ntwo\nthree\n");
	git("add", ".");
	git("commit", "-qm", "first");
	await writeFile(join(folder, "a.txt"), "one\n2\nthree\n");
	test.after(await raven.real(process.env["RAVEN_BIN"]!));
	const code = [
		"const r = tools.regolith__raven__tools__open_review, d = tools.regolith__raven__tools__describe_review;",
		"const opened = await r({}), about = await d({});",
		"await tools.regolith__raven__tools__add_inquiry({ title: 'Why a digit?', summary: 'It is **shorter**.', stops: [{ path: 'a.txt', line: 2, note: 'Here.' }] });",
		"await tools.regolith__raven__tools__focus_review({ folds: [] });",
		"await tools.regolith__raven__tools__configure_review({ view: 'diff' });",
		"const drawn = await tools.regolith__raven__tools__check_diagram({ source: 'flowchart LR\\n a --> b' });",
		"return { opened, about, drawn };",
	].join("\n");
	const { browser, server } = await opened([callAnswer("codemode", { code }), "Have a look.", "I will."]);
	await browser.type('[data-composer-field] [contenteditable="true"]', "Show me");
	await browser.click("[data-composer-send]");
	await browser.wait(is(FRAME));
	await browser.wait(says("Have a look."));
	await until(() => kept().review.inquiries.length === 1 && kept().review.focus.view === "diff", "what the agent wrote");

	// In the frame, by its keys: it is a page of another origin, and nobody reaches into it.
	const key = async (key: string, modifiers = 0) => {
		const code = key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Enter: 13, Escape: 27, Tab: 9 }[key];
		await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers, windowsVirtualKeyCode: code, ...(modifiers !== 0 ? {} : key === "Enter" ? { text: "\r" } : key.length === 1 ? { text: key } : {}) });
		await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers, windowsVirtualKeyCode: code });
	};
	const { x, y, width, height } = await browser.box(FRAME);
	const at = { x: x + width / 2, y: y + height - 90, button: "left", clickCount: 1 };
	await new Promise((resolve) => setTimeout(resolve, 1500));
	for (const type of ["mousePressed", "mouseReleased"]) await browser.call("Input.dispatchMouseEvent", { type, ...at });
	await key("c");
	await new Promise((resolve) => setTimeout(resolve, 300));
	await browser.call("Input.insertText", { text: "Why not a word?" });
	await key("Enter", 2);
	await until(() => kept().review.comments.length === 1, "the comment");
	await picture(browser, "blood-commented");
	await key("s");
	await new Promise((resolve) => setTimeout(resolve, 500));
	await picture(browser, "blood-review");
	// The sheet's first button.
	await key("Tab");
	await key("Enter");
	await browser.settled(CONFIRM);
	assert.match(await browser.text("[data-raven-preview]"), /Why not a word\?/);
	await picture(browser, "blood-confirm");
	await browser.click(CANCEL);
	await browser.wait(isNot(CONFIRM));
	assert.equal(kept().review.comments[0].sent, false);
	// The page is as it was: closed and opened again, its button is the first.
	await browser.evaluate("document.querySelector(" + JSON.stringify(FRAME) + ").focus()");
	await new Promise((resolve) => setTimeout(resolve, 500));
	await key("Escape");
	await new Promise((resolve) => setTimeout(resolve, 300));
	await key("s");
	await new Promise((resolve) => setTimeout(resolve, 500));
	await picture(browser, "blood-again");
	await key("Tab");
	await key("Enter");
	await browser.settled(CONFIRM);
	await browser.click(GO);
	await browser.wait(isNot(CONFIRM) + " && " + says("Why not a word?") + " && " + says("I will."));
	await until(() => kept().review.comments[0].sent === true, "the comment marked as sent");
	await picture(browser, "blood-sent");
	assert.deepEqual(browser.errors, []);
	assert.deepEqual(server.errors, []);
});
`;

test.skipIf(!there)('the plugin’s own tests, and a whole review in its pane', () => {
  const skip = new Set(['node_modules', '.git']);
  cpSync(regolith, copy, { recursive: true, filter: (from) => !skip.has(relative(regolith, from).split('/').at(-1)!) });
  symlinkSync(join(regolith, 'node_modules'), join(copy, 'node_modules'));
  const run = (command: string, args: string[], env = {}) => spawnSync(command, args, { cwd: copy, encoding: 'utf8', timeout: 280_000, maxBuffer: 1 << 26, env: { ...process.env, ...env } });
  expect(run('git', ['init', '-q']).status).toBe(0);
  const applied = run('git', ['apply', join(import.meta.dir, 'regolith-csp.patch')]);
  expect([applied.status, applied.stderr]).toEqual([0, '']);
  const theirs = readFileSync(join(copy, 'plugins/raven/test/roam.test.ts'), 'utf8');
  const first = theirs.indexOf('\nit(');
  const last = theirs.lastIndexOf('/** The path of a Raven to try');
  if (first < 0 || last < 0) throw new Error('the plugin’s test is another than this was written for');
  writeFileSync(join(copy, 'plugins/raven/test/blood.test.ts'), theirs.slice(0, first) + OURS);
  const r = run('node', ['--disable-warning=ExperimentalWarning', '--import', '@earendil-works/pi-roam/v1/testing/register', '--test', '--test-timeout=60000', 'plugins/raven/test/*.test.ts'], { RAVEN_BIN: RAVEN, ...(process.env.RAVEN_TEST_SHOTS ? { PICTURES: process.env.RAVEN_TEST_SHOTS } : {}) });
  if (r.status !== 0) throw new Error((r.stdout + r.stderr).slice(-6000));
  expect(r.stdout).toContain('✔ leaves nothing of a real Raven when the session\'s worker is killed');
  expect(r.stdout).toContain('✔ is explained by the agent, commented on, and sent once the person agrees');
}, 300_000);
