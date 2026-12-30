// The review in Chrome, on the real `raven host`: files, lines, comments, sending.
//   bun test ./blood/web/test/page.ts --timeout 15000
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { Session } from './open.ts';

const t = new Session();
beforeAll(() => t.start(), 30_000);
afterAll(() => t.stop());
const { button, press, key, row, focused, over, shot, agent } = t;

test('opens on the first file, with only its text read, coloured, and Git’s own rows', async () => {
  await row('"Hello, "').waitFor();
  expect(await row('"Hi, "').textContent()).toBe('5−\treturn "Hi, " + name');
  expect(await row('"Hello, "').locator('.t1').textContent()).toBe('return');
  expect(await row('"Hello, "').locator('.t2').textContent()).toBe('"Hello, "');
  await shot('diff');
});

test('the whole of a long file, and back at the same line', async () => {
  await press(/^data\/large\.txt/);
  await row('row 10: the quick brown fox jumps').waitFor();
  await key('n');
  await key('f');
  await row('row 4000: the quick').waitFor({ state: 'attached' });
  expect(await focused().locator('.row').count()).toBe(4002);
  const chosen = focused().locator('.row.chosen');
  expect(await chosen.textContent()).toContain('row 3001');
  const box = (await chosen.boundingBox())!;
  expect(box.y).toBeGreaterThan(80);
  expect(box.y).toBeLessThan(760);
  await focused().getByRole('button', { name: 'Diff', exact: true }).click();
  await t.f.waitForFunction(() => document.querySelectorAll('.focused .row').length === 16);
});

test('lines left out open where they are', async () => {
  await focused().getByRole('button', { name: /^Show 2984 lines/ }).click();
  await row('row 1500: the').waitFor({ state: 'attached' });
});

test('finds in a file, and goes from one to the next', async () => {
  await key('/');
  await t.page.keyboard.type('fox JUMPS');
  await focused().getByText('2 of 2').waitFor(); // from the line that was chosen on
  await key('Enter');
  await focused().getByText('1 of 2').waitFor();
  expect(await focused().locator('.row.chosen').textContent()).toContain('row 10:');
  await shot('find');
  await key('Escape');
  expect(await focused().locator('.find').count()).toBe(0);
  expect(await focused().locator('.found').count()).toBe(0);
});

test('text is text, wraps, and can be selected', async () => {
  await press(/^web\/page\.html/);
  await row('owned').waitFor();
  expect(await t.page.title()).toBe('Raven');
  expect((await row('long long').boundingBox())!.height).toBeGreaterThan(20);
  expect(await focused().locator('.scroller').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await row('漢字').locator('.t').dblclick({ position: { x: 75, y: 10 } });
  expect(await t.f.evaluate(() => getSelection()!.toString().trim())).toBe('name');
  await button(/^Look up name/).waitFor();
});

test('a file’s declarations are units of their own', async () => {
  await press(/^greet\/greet\.go/);
  await focused().locator('.unit').first().waitFor();
  expect(await focused().locator('.unit h2').allTextContents()).toEqual(['Hello', 'Shout']);
  await focused().locator('.unit', { hasText: 'Hello' }).getByRole('button', { name: 'Mark viewed' }).click();
  await button(/^Hello, viewed/).waitFor();
  await shot('units');
  await key('v');
  await button(/greet\.go, modified, viewed/).waitFor();
});

test('a comment and a question under their lines, by key and by mouse, kept over a reload', async () => {
  await row('"Hello, "').locator('.n').last().click();
  await key('c');
  await t.page.keyboard.type('Why change jkv <b>?');
  await key('Control+Enter');
  await t.f.locator('.card.comment', { hasText: 'Not sent' }).waitFor();
  expect(await t.f.locator('.card.comment .body').textContent()).toBe('Why change jkv <b>?');
  await row('func Shout').locator('.n').first().click();
  await row('Hello(name) + "!!"').locator('.n').first().click({ modifiers: ['Shift'] });
  await press(/^Ask/);
  await t.page.keyboard.type('Who calls this?');
  await button('Add question').click();
  await t.f.locator('.card.question', { hasText: 'lines 12–13' }).waitFor();
  await shot('comments');
  await t.kept('greet.go', (r) => Session.at(r)?.target.path === 'greet/greet.go');
  await t.load();
  await t.f.locator('.card.question').waitFor(); // the same file, too
  await t.f.locator('.card.comment').getByRole('button', { name: 'Edit' }).click();
  await t.f.locator('textarea').fill('Why change the greeting?');
  await button('Save').click();
  await t.f.locator('.card.comment', { hasText: 'Why change the greeting?' }).waitFor();
});

test('sending shows the text first, and what was sent can be taken back until somebody has it', async () => {
  await key('s');
  await t.f.getByRole('heading', { name: 'Your review' }).waitFor();
  expect(await button('Prepare approval').isDisabled()).toBe(true);
  await shot('review');
  await button('Prepare comments').click();
  const text = (await over().locator('.text pre').textContent())!;
  expect(text).toContain('Why change the greeting?');
  expect(text).not.toContain('Who calls this?');
  await shot('prepared');
  await button('Send').click();
  await over().getByText('wait for the next command or agent').waitFor();
  // Nobody changes under an agent's hands what it may be taking.
  expect(await over().locator('.card.comment').getByRole('button', { name: 'Edit' }).count()).toBe(0);
  await button('Take it back').click();
  await over().locator('.card.comment', { hasText: 'Not sent' }).waitFor();

  await button('Prepare comments').click();
  await button('Send').click();
  await over().getByText('wait for the next command or agent').waitFor();
  const [, taken] = await agent({ type: 'take' });
  expect(taken.answer.answer.text).toBe(text);
  await agent({ type: 'took', ticket: taken.answer.answer.ticket });
  await over().locator('.card.comment', { hasText: 'Sent' }).waitFor();
  await over().locator('.card.question', { hasText: 'Not asked yet' }).waitFor();
});

test('by hand, nothing is marked before its text left the page', async () => {
  await button('Prepare questions').click();
  const sent = button(/^I delivered it/);
  expect(await sent.isDisabled()).toBe(true);
  await button('Copy').click();
  await over().getByText('Copied').waitFor();
  const text = await over().locator('.text pre').textContent();
  const saving = t.page.waitForEvent('download');
  await button('Save as a file').click();
  expect(await Bun.file((await (await saving).path())!).text()).toBe(text!);
  await sent.click();
  await over().locator('.card.question', { hasText: 'Waiting for an answer' }).waitFor();
});

test('an agent’s answer arrives by itself, as Markdown and never as markup', async () => {
  const [opened] = await agent();
  const question = opened.answer.review.questions[0].id;
  const [, reply] = await agent({ type: 'reply', replies: [{ question, body: 'Only **`main`**. <img src=x onerror=alert(1)>\n\n- [docs](https://example.com/a)\n- [bad](javascript:alert(1))' }] });
  expect(reply.type).toBe('answer');
  const said = over().locator('.reply');
  await said.locator('strong code', { hasText: 'main' }).waitFor();
  expect(await said.textContent()).toContain('<img src=x onerror=alert(1)>');
  expect(await said.locator('img').count()).toBe(0);
  expect(await said.locator('a').evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href))).toEqual(['https://example.com/a']);
  await t.f.locator('#said', { hasText: 'answered: “Who calls this?”' }).waitFor({ state: 'attached' });
  await key('Escape');
  expect(await over().isVisible()).toBe(false);
});

test('what was viewed and changed since says so after a refresh, says what, and what is being written stays', async () => {
  await row('func Shout').locator('.n').first().click();
  await key('c');
  await t.page.keyboard.type('Half a thought');
  t.c.put('greet/greet.go', t.c.greet('Good day', '!'));
  await press(/^Refresh/);
  await button(/greet\.go, modified, changed since/).waitFor();
  await row('"Good day, "').waitFor();
  expect(await t.f.locator('textarea').inputValue()).toBe('Half a thought');
  await button(/^Shout, viewed/).waitFor();
  await shot('changed');
  const asked = t.page.waitForEvent('dialog');
  const reload = t.page.reload({ timeout: 500 }).catch(() => {}); // it stays, as the answer is no
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.dismiss();
  await reload;
  await button('Discard').click();

  await focused().locator('.unit', { hasText: 'Hello' }).getByRole('button', { name: 'What changed since' }).click();
  const since = t.panel('since viewed: ');
  await row('"Good day, "', since).waitFor();
  // Against what was seen, not against the base.
  expect(await since.locator('.row.delete').textContent()).toContain('"Hello, "');
  await since.getByRole('button', { name: 'Mark viewed' }).click();
  await button(/^greet\/greet\.go, modified, viewed/).waitFor();
  await key('x');
});

test('a draft on lines that changed is not saved until it is put on others, and an approval grows old', async () => {
  await row('"Good day, "').locator('.n').last().click();
  await key('a');
  await t.page.keyboard.type('Why this one?');
  t.c.put('greet/greet.go', t.c.greet('Howdy', '!'));
  await press(/^Refresh/);
  await row('"Howdy, "').waitFor();
  await button('Add question').click();
  const draft = t.f.locator('.draft');
  await draft.getByText('have changed, so it wasn’t saved').waitFor();
  expect(await draft.locator('textarea').inputValue()).toBe('Why this one?');
  expect(await draft.locator('.quote').textContent()).toContain('Good day');
  await shot('lost');
  await row('"Howdy, "').locator('.n').last().click();
  await draft.getByRole('button', { name: 'Put it on the chosen lines' }).click();
  await button('Add question').click();
  const saved = t.f.locator('.card.question', { hasText: 'Why this one?' });
  await saved.getByText('Not asked yet').waitFor();
  expect(JSON.stringify(await agent())).not.toContain('Why this one?'); // an agent sees no draft
  await saved.getByRole('button', { name: 'Delete' }).click();
  await saved.waitFor({ state: 'detached' });

  await key('s');
  await button('Prepare approval').click();
  await t.f.getByRole('heading', { name: 'Approval, ready to send' }).waitFor();
  t.c.put('greet/greet.go', t.c.greet('Good day', '!'));
  await t.f.getByRole('heading', { name: 'An old approval' }).waitFor();
  expect(await button('Copy').isDisabled()).toBe(true);
  expect(await button('Send').isDisabled()).toBe(true);
  await shot('old-approval');
  await button('Back, nothing sent').click();
  expect(await button('Prepare approval').isDisabled()).toBe(true);
  await press(/^Read again/);
  await t.f.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Prepare approval' && !b.disabled));
  await key('Escape');
});

test('an edit is noticed, and read when the reviewer says so', async () => {
  t.c.put('greet/new.go', 'package greet\n');
  await button(/^Read again/).waitFor();
  expect(await button(/new\.go/).count()).toBe(0);
  await press(/^Read again/);
  await button(/new\.go, added/).waitFor();
  await button(/^Read again/).waitFor({ state: 'detached' });
});

test('files without text can still be marked and written about', async () => {
  await press(/^logo\.png/);
  await focused().getByText('A binary file').waitFor();
  await key('v');
  await button(/logo\.png, added, viewed/).waitFor();
  await key('c');
  await t.page.keyboard.type('Which logo?');
  await key('Control+Enter');
  await t.f.locator('.card.comment', { hasText: 'Which logo?' }).waitFor();
});

test('a button keeps the focus when something above it goes away', async () => {
  await key('s');
  const edit = over().locator('.card.comment', { hasText: 'Which logo?' }).getByRole('button', { name: 'Edit' });
  await edit.waitFor();
  // Unlike old.go, or Git would call it that file, moved.
  t.c.put('greet/new.go', '// Nothing here is like what was in the file that is gone.\npackage greet\n');
  const stale = over().getByText('Read them again before you approve');
  await stale.waitFor();
  await edit.focus();
  await key('r');
  await stale.waitFor({ state: 'detached' });
  expect(await edit.evaluate((e) => e === document.activeElement)).toBe(true);
  await key('Escape');
});

test('the files filter, and are listed by folder or by size', async () => {
  const filter = t.f.getByRole('textbox', { name: 'Filter files' });
  await filter.click();
  await t.page.keyboard.type('greet');
  await button(/moved\.md/).waitFor({ state: 'detached' });
  expect(await button(/^greet\//).count()).toBe(3);
  await filter.fill('');
  await button(/moved\.md/).waitFor();
  const order = () => t.f.locator('#access button').evaluateAll((all) => all.map((b) => b.ariaLabel!).filter((l) => /, (added|modified|deleted|moved)/.test(l) && !/skipped/.test(l)).map((l) => l.split(',')[0]));
  await t.f.locator('#access').click({ position: { x: 700, y: 400 }, force: true }).catch(() => {});
  await press(/^Largest changes first/);
  await button(/^By folder/).waitFor();
  const named = await order();
  expect(named).toEqual([...named].sort((a, b) => { const dir = (p: string) => p.slice(0, p.lastIndexOf('/') + 1); return dir(a!) < dir(b!) ? -1 : dir(a!) > dir(b!) ? 1 : a! < b! ? -1 : 1; }));
});

test('a pane of 390 points has everything in reach', async () => {
  await t.page.setViewportSize({ width: 390, height: 760 });
  await button(/^More/).waitFor();
  await t.f.waitForFunction(() => [...document.querySelectorAll('#access button')].every((b) => { const box = b.getBoundingClientRect(); return box.left >= 0 && box.right <= 390; }));
  await shot('narrow');
  await press(/^More/);
  await over().getByRole('button', { name: /^Rules/ }).waitFor();
  await key('Escape');
  await press(/^Files/);
  await press(/^greet\/greet\.go/);
  await row('"Good day, "').waitFor();
  await t.page.setViewportSize({ width: 1280, height: 800 });
  await button(/^Rules/).waitFor();
});

test('only this page gets in, and it can reach nothing', async () => {
  const url = new URL(t.s.url);
  const status = (path: string, headers: Record<string, string> = {}) => fetch(new URL(path, url), { headers }).then((r) => r.status);
  expect(await status('/')).toBe(404);
  expect(await status(`${url.pathname}ws`, { connection: 'upgrade', upgrade: 'websocket', origin: 'http://evil.test' })).toBe(403);
  const other = execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '-H', 'Host: evil.test', t.s.url]).toString();
  expect(other).toBe('403');
  expect((await fetch(t.s.url)).headers.get('access-control-allow-origin')).toBeNull();
  const tried = await t.f.evaluate(async (to) => {
    const net = await fetch(to).then(() => 'in', () => 'refused');
    // Later, on the page's own terms: what a debugger runs is let through.
    const code = await new Promise((ok) => setTimeout(() => { try { new Function('return 1')(); ok('in'); } catch { ok('refused'); } }));
    let up = 'in';
    try { void parent.document.title; } catch { up = 'refused'; }
    return [net, code, up, origin];
  }, t.s.url);
  expect(tried).toEqual(['refused', 'refused', 'refused', 'null']);
  t.noise = t.noise.filter((n) => !/Content Security Policy/.test(n)); // it said so in the console
});

test('nothing went wrong unseen, and no host is left', async () => {
  expect(t.noise).toEqual([]);
  const child = () => { try { return execFileSync('pgrep', ['-P', String(t.s.child.pid)]).toString().trim(); } catch { return ''; } };
  expect(child()).not.toBe('');
  const host = child();
  await t.s.stop();
  expect(() => process.kill(Number(host), 0)).toThrow();
  await t.f.getByText('Raven stopped').waitFor();
});
