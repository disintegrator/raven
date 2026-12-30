/// <reference lib="dom" />
// The review app (decision 0015), in a real browser: on the page the real server gives, on a small
// repository, and inside a shared file opened from disk. Needs Chrome (RAVEN_TEST_CHROME, default /usr/bin/google-chrome).
//
// The change, counted by hand:
//   server/calc.go       +4 −2   three units (One, Two, Three)
//   server/calc_test.go  +2
//   web/app.ts           +1
//   web/note.md          +1      new
//   package-lock.json    +1 −1   skipped: a lockfile
// Ten changed lines in four shown files.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultSettings, ReviewEngine } from '@raven/core';
import { snapshotHtml } from '@raven/protocol';
import { LIGHT_THEME } from '@raven/ui';
import { buildScript } from '@raven/ui/build';
import { chromium, type Browser, type Page } from 'playwright-core';
import { fixture, type Fixture } from '../../core/test/fixture.ts';
import { serve, type Served } from '../src/serve.ts';

const CHROME = process.env.RAVEN_TEST_CHROME ?? '/usr/bin/google-chrome';
const skip = !existsSync(CHROME) ? `no Chrome at ${CHROME}` : false;
const scratch = mkdtempSync(join(tmpdir(), 'raven-react-'));
const offline = async () => { throw new Error('offline'); };
const TITLE = 'Count by the thousand';

let browser: Browser | undefined;
const servers: Served[] = [];
const engines: ReviewEngine[] = [];
before(async () => {
  if (!skip) browser = await chromium.launch({ executablePath: CHROME, headless: true });
});
after(async () => {
  await browser?.close();
  await Promise.all(servers.map((s) => s.close().catch(() => {})));
  await Promise.all(engines.map((e) => e.dispose()));
});

function repository(): Fixture {
  const repo = fixture();
  repo.commit('first', {
    'go.mod': 'module example.test/app\n',
    'server/calc.go': 'package server\n\nfunc One() int { return 1 }\n\nfunc Two() int { return 2 }\n',
    'server/calc_test.go': 'package server\n\nimport "testing"\n\nfunc TestOne(t *testing.T) {}\n',
    'web/app.ts': 'export const a = 1;\n',
    'package-lock.json': '{ "lockfileVersion": 3 }\n',
  });
  repo.git('branch', 'base');
  repo.commit('second', {
    'server/calc.go': 'package server\n\nfunc One() int { return 11 }\n\nfunc Two() int { return 22 }\n\nfunc Three() int { return One() + Two() }\n',
    'server/calc_test.go': 'package server\n\nimport "testing"\n\nfunc TestOne(t *testing.T) {}\n\nfunc TestThree(t *testing.T) {}\n',
    'web/app.ts': 'export const a = 1;\nexport const b = 2;\n',
    'web/note.md': '# A note\n',
    'package-lock.json': '{ "lockfileVersion": 3, "packages": {} }\n',
  });
  return repo;
}
const settings = () => {
  const s = defaultSettings(join(scratch, 'config.toml'));
  s.lsp.enabled = false;
  return s;
};
const newPage = async () => {
  const page = await browser!.newPage({ viewport: { width: 1500, height: 900 }, colorScheme: 'dark' });
  page.on('pageerror', (err) => assert.fail(`page error: ${err.message}`));
  return page;
};
/** The page of that change, as the server gives it. `more` goes on the end of its address. */
async function open(more = ''): Promise<Page> {
  const served = await serve({ dir: repository().dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline } });
  servers.push(served);
  const page = await newPage();
  await page.goto(served.url + more);
  await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
  return page;
}

/** The file that is open. */
const place = (page: Page) => page.locator('[data-place]').getAttribute('data-place');
const arrive = (page: Page, path: string) => page.locator(`[data-place="${path}"]`).waitFor();
const fileLink = (page: Page, path: string) => page.locator(`a[data-file="${path}"]`);
const listed = (page: Page) => page.locator('a[data-file]').evaluateAll((links) => links.map((a) => a.getAttribute('data-file')));
const inAddress = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
/** Lets a key that should do nothing have its chance to do something. */
const settle = (page: Page) => page.waitForTimeout(250);

test('the page opens on the change: its files in the order they are read, the first of them open', { skip }, async () => {
  const page = await open();
  assert.deepEqual(await listed(page), ['server/calc.go', 'server/calc_test.go', 'web/app.ts', 'web/note.md']);
  assert.equal(await place(page), 'server/calc.go');
  assert.deepEqual(await page.locator('a[data-unit]').evaluateAll((links) => links.map((a) => a.getAttribute('data-unit'))), ['server/calc.go#One', 'server/calc.go#Two', 'server/calc.go#Three']);
  await page.getByText('0% viewed: 0 of 10 changed lines in 4 files').waitFor();
  await page.getByText('1 file skipped by rules (2 lines), not counted').waitFor();
});

test('a change with no files says so, and one whose files the rules all skip says that', { skip }, async () => {
  const repo = fixture();
  repo.commit('first', { 'go.mod': 'module example.test/app\n', 'package-lock.json': '{ "lockfileVersion": 3 }\n' });
  repo.git('branch', 'base');
  const empty = await serve({ dir: repo.dir, base: 'base', head: 'HEAD', title: TITLE, port: 0, host: '127.0.0.1', engine: { stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline } });
  servers.push(empty);
  const page = await newPage();
  await page.goto(empty.url);
  await page.getByRole('region', { name: 'Your place' }).getByText('No changes to review.', { exact: true }).waitFor();
  repo.commit('second', { 'package-lock.json': '{ "lockfileVersion": 3, "packages": {} }\n' });
  await page.reload();
  await page.getByRole('region', { name: 'Your place' }).getByText('No file of this change is shown. The rules skip all of them.', { exact: true }).waitFor();
  await page.close();
});

test('where the reviewer is, is in the address beside the key of the page, and a reload comes back to it', { skip }, async () => {
  const page = await open();
  await fileLink(page, 'web/app.ts').click();
  await arrive(page, 'web/app.ts');
  assert.equal(inAddress(page, 'file'), 'web/app.ts');
  assert.ok(inAddress(page, 't'), 'the key of the page is kept');
  // A file is a link, to open in another tab or to send: it carries the key too.
  const href = new URL((await fileLink(page, 'web/note.md').getAttribute('href'))!, page.url());
  assert.deepEqual([href.searchParams.get('t'), href.searchParams.get('file')], [inAddress(page, 't'), 'web/note.md']);

  await page.reload();
  await arrive(page, 'web/app.ts');
  await page.goBack();
  await arrive(page, 'server/calc.go');
});

test('how the files are listed is in the address too', { skip }, async () => {
  const page = await open();
  await page.getByRole('radio', { name: 'Files' }).click();
  await page.getByRole('heading', { level: 2, name: 'Files' }).waitFor();
  assert.equal(inAddress(page, 'mode'), 'files');
  // By path: calc_test.go sorts before calc.go.
  assert.deepEqual(await listed(page), ['server/calc_test.go', 'server/calc.go', 'web/app.ts', 'web/note.md']);
  await page.reload();
  await page.getByRole('heading', { level: 2, name: 'Files' }).waitFor();
  // The way the files are listed when nothing says otherwise is not written out.
  await page.getByRole('radio', { name: 'Outline' }).click();
  await page.getByRole('heading', { level: 2, name: 'Outline' }).waitFor();
  assert.equal(inAddress(page, 'mode'), null);
});

test('a key works while the focus is in the app, and not while it is elsewhere on the page', { skip }, async () => {
  const page = await open();
  await page.locator('.raven-root').focus();
  await page.keyboard.press('j');
  await arrive(page, 'server/calc_test.go');
  await page.keyboard.press('k');
  await arrive(page, 'server/calc.go');
  await page.keyboard.press('t');
  await page.getByRole('heading', { level: 2, name: 'Files' }).waitFor();

  // Something of the page that is not the app's, as Paseo's own controls are around its panel.
  await page.evaluate(() => {
    const other = document.createElement('button');
    other.textContent = 'not the review';
    document.body.append(other);
    other.focus();
  });
  await page.keyboard.press('j');
  await settle(page);
  assert.equal(await place(page), 'server/calc.go');
});

test('a file marked as viewed counts for its lines, by its button and by its key', { skip }, async () => {
  const page = await open();
  await page.getByRole('button', { name: 'Mark file viewed' }).click();
  // The file's own button, in its header: each unit of it has one besides.
  const viewed = page.locator('[data-file-head]').getByRole('button', { name: 'Viewed', exact: true });
  await viewed.waitFor();
  assert.equal(await viewed.getAttribute('aria-pressed'), 'true');
  await page.getByText('60% viewed: 6 of 10 changed lines in 4 files').waitFor();
  // In the outline the file is struck through, and its row stays on one line.
  const row = page.locator('a[data-file="server/calc.go"]');
  assert.equal(await row.getByText('calc.go', { exact: true }).evaluate((e) => getComputedStyle(e).textDecorationLine), 'line-through');
  assert.ok(await row.evaluate((e) => e.getBoundingClientRect().height < 26), 'one line');

  await page.locator('.raven-root').focus();
  await page.keyboard.press('j');
  await arrive(page, 'server/calc_test.go');
  await page.keyboard.press('v');
  await page.getByText('80% viewed: 8 of 10 changed lines in 4 files').waitFor();
  // The button takes the mark back.
  await page.locator('[data-file-head]').getByRole('button', { name: 'Viewed', exact: true }).click();
  await page.getByText('60% viewed: 6 of 10 changed lines in 4 files').waitFor();
});

test('the rules sheet: a rule is added through its form and taken away, and the change is read again each time', { skip }, async () => {
  const page = await open();
  await page.locator('.raven-root').focus();
  await page.keyboard.press('r');
  const sheet = page.getByRole('dialog', { name: 'Rules for generated files' });
  await sheet.waitFor();
  assert.equal(inAddress(page, 'sheet'), 'rules');
  await sheet.getByText('No rules mention review or linguist-generated.').waitFor();
  // Every file the rules skip, with the reason.
  assert.deepEqual(await sheet.getByRole('row').filter({ hasText: 'package-lock.json' }).getByRole('cell').allInnerTexts(), ['package-lock.json', 'Lockfile (built-in list)']);

  // While the sheet is open, the keys of the review behind it do nothing.
  await page.keyboard.press('j');
  await settle(page);
  assert.equal(await place(page), 'server/calc.go');

  // A rule needs a pattern.
  await sheet.getByRole('button', { name: 'Add rule' }).click();
  await sheet.getByText('Give a pattern').waitFor();
  const pattern = sheet.getByRole('textbox', { name: 'Pattern' });
  assert.equal(await pattern.getAttribute('aria-invalid'), 'true');

  await pattern.fill('*.md');
  await sheet.getByRole('button', { name: 'Add rule' }).click();
  const remove = sheet.getByRole('button', { name: 'Remove the rule for *.md' });
  await remove.waitFor();
  // The note has left the review, and the form is ready for another rule.
  await fileLink(page, 'web/note.md').waitFor({ state: 'detached' });
  assert.equal(await page.getByTitle('Files skipped by rules').innerText(), '2');
  assert.equal(await pattern.inputValue(), '');
  await page.getByText('0% viewed: 0 of 9 changed lines in 3 files').waitFor();

  await remove.click();
  await fileLink(page, 'web/note.md').waitFor();
  await sheet.getByText('No rules mention review or linguist-generated.').waitFor();

  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => !new URL(location.href).searchParams.has('sheet'));
});

test('the sheet is a place: its address opens the page with the sheet shown', { skip }, async () => {
  const page = await open('&sheet=rules');
  await page.getByRole('dialog', { name: 'Rules for generated files' }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
});

test('a skipped file can be shown for this review, from the foot of the outline', { skip }, async () => {
  const page = await open();
  await page.getByRole('button', { name: /Skipped by rules/ }).click();
  await page.getByRole('button', { name: 'Show package-lock.json once' }).click();
  await fileLink(page, 'package-lock.json').waitFor();
  await page.getByText('0% viewed: 0 of 12 changed lines in 5 files').waitFor();
});

test('the page is drawn in the theme its address names, and the name stays in the address', { skip }, async () => {
  const page = await open('&theme=light');
  const frame = page.locator('.raven-root > div').first();
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  assert.equal(await frame.evaluate((el) => getComputedStyle(el).backgroundColor), rgb(LIGHT_THEME.surface1));
  assert.equal(await frame.evaluate((el) => getComputedStyle(el).color), rgb(LIGHT_THEME.foreground));
  await fileLink(page, 'web/app.ts').click();
  await arrive(page, 'web/app.ts');
  assert.equal(inAddress(page, 'theme'), 'light');
});

test('the app styles nothing outside itself', { skip }, async () => {
  const page = await open('&sheet=rules');
  await page.getByRole('dialog').waitFor();
  // Every rule of the app's stylesheet is tried on the page. One may reach the page's root, to give
  // the app's own variables their first values there, under names nothing else has.
  const strays = await page.evaluate(() => {
    const own = [...document.styleSheets].find((s) => (s.ownerNode as Element | null)?.id === 'raven-app-style');
    if (!own) return ['the stylesheet is not on the page'];
    const found: string[] = [];
    const visit = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) {
          const variablesOnly = [...rule.style].every((property) => property.startsWith('--rv'));
          for (const el of document.querySelectorAll(rule.selectorText)) {
            if (el.closest('.raven-root') || (el === document.documentElement && variablesOnly)) continue;
            found.push(rule.selectorText);
            break;
          }
        } else if ('cssRules' in rule) visit((rule as CSSGroupingRule).cssRules);
      }
    };
    visit(own.cssRules);
    return found;
  });
  assert.deepEqual(strays, []);
});

// A shared review is one file with the app's script in it. Its address is a path on somebody's disk,
// so the app keeps its place in the fragment. The script is built with Redact, and with React
// itself, which is the way back should Redact let us down: both have to work.
const AGENT_VIEWER = fileURLToPath(new URL('./web/viewer-agent.ts', import.meta.url));
for (const runtime of ['redact', 'react'] as const) {
  test(`a shared review opens from its file, keeps its place across a reload, and names every control (${runtime})`, { skip }, async () => {
    const engine = new ReviewEngine({ stateRoot: mkdtempSync(join(scratch, 'state-')), settings: settings(), gh: offline });
    engines.push(engine);
    const change = await engine.open({ dir: repository().dir, base: 'base', head: 'HEAD', reviewId: 'r1' });
    const snapshot = await engine.snapshot(change.id, { title: TITLE });
    const file = join(scratch, `shared-${runtime}.html`);
    writeFileSync(file, snapshotHtml(snapshot, await buildScript({ entry: AGENT_VIEWER, runtime })));

    const page = await newPage();
    await page.goto(pathToFileURL(file).href);
    await page.getByRole('heading', { level: 1, name: TITLE }).waitFor();
    assert.equal(await place(page), 'server/calc.go');
    // A copy shows the change as its author saw it: what it takes in is no choice here.
    assert.equal(await page.getByRole('button', { name: 'Uncommitted included' }).count(), 0);

    await fileLink(page, 'web/app.ts').click();
    await arrive(page, 'web/app.ts');
    assert.match(new URL(page.url()).hash, /^#\/\?file=web%2Fapp\.ts$/);
    await page.reload();
    await arrive(page, 'web/app.ts');
    await page.locator('[data-place] [data-line]').first().waitFor();

    // ui-sdk's bridge lists the controls an agent could use. One without a name could not be found
    // by it, nor by somebody who cannot see the page.
    const controls = await page.evaluate(() => {
      const { agent } = window as unknown as { agent: { snapshot(): Array<{ component: string; label?: string; offPage?: boolean }> } };
      return agent.snapshot().filter((c) => !c.offPage && c.component !== 'more').map((c) => `${c.component}: ${c.label ?? ''}`);
    });
    // Sorted: a part's controls are listed as it arrives, and the code of the file comes after the rest.
    const frame = ['segmented-control: View', 'button: Line history', 'button: Find', 'button: Save a copy', 'button: Rules 1', 'button: Comments 0', 'input: Sign comments as', 'meter: Viewed', 'collapsible: Skipped by rules 1 file', 'button: Hide the outline'];
    const openFile = ['segmented-control: How much of the file is shown', 'segmented-control: Width of app.ts', 'button: Mark file viewed', 'button: Mark viewed', 'button: Previous', 'button: Mark viewed and continue', 'button: Next'];
    assert.deepEqual([...controls].sort(), [...frame, ...openFile].sort());

    // The rules, as they were: nothing to add or take away in a copy.
    await page.getByRole('button', { name: /^Rules/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Rules for generated files' });
    await sheet.getByText('These are the rules as they applied when this review was shared.').waitFor();
    assert.equal(await sheet.getByRole('button', { name: 'Add rule' }).count(), 0);
  });
}
