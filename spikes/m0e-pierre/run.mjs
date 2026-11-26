// Functional check of the slim Pierre bundle: render a real diff from gram#8377 in headless Chrome,
// time it, click a name and read what onTokenClick reports.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const S = '/tmp/claude-1000/pierre-spike';
const require = createRequire('/home/devbox/github.com/disintegrator/paseo-review/package.json');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

// Same aliases as the size check, IIFE so a plain page can load it.
const alias = {
  name: 'slim',
  setup(b) {
    b.onResolve({ filter: /^shiki\/langs$/ }, () => ({ path: `${S}/slim/langs.mjs` }));
    b.onResolve({ filter: /^shiki\/(wasm|engine\/oniguruma)$/ }, () => ({ path: `${S}/slim/stub.mjs` }));
    b.onResolve({ filter: /^@pierre\/highlights\/themes\/loader$/ }, () => ({ path: `${S}/slim/stub.mjs` }));
    b.onResolve({ filter: /collections\/shiki\.js$/ }, () => ({ path: `${S}/slim/shiki-themes.mjs` }));
    b.onResolve({ filter: /backends\/highlights\.js$/ }, () => ({ path: `${S}/slim/stub.mjs` }));
  },
};
writeFileSync(`${S}/slim/page.mjs`, `import { FileDiff } from '@pierre/diffs';\nwindow.FileDiff = FileDiff;\n`);
const bundle = (await build({ entryPoints: [`${S}/slim/page.mjs`], bundle: true, format: 'iife', platform: 'browser', minify: true, write: false, plugins: [alias], logLevel: 'error', absWorkingDir: S })).outputFiles[0].text;

const git = (rev, path) => execFileSync('git', ['-C', '/tmp/paseo-review-scratch/gram', 'show', `${rev}:${path}`], { encoding: 'utf8', maxBuffer: 1 << 26 });
const path = 'server/internal/netingress/attestation.go';
const oldText = git('1343e575e4', path);
const newText = git('9b16c1d3b9', path);

writeFileSync(`${S}/slim/page.html`, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff"><div id="mount" style="height:900px;overflow:auto"></div><script>${bundle.replace(/<\/script/gi, '<\\/script')}</script></body>`);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
await page.goto(`file://${S}/slim/page.html`);
const result = await page.evaluate(async ({ oldText, newText, path }) => {
  const clicks = [];
  const t0 = performance.now();
  const diff = new window.FileDiff({
    theme: { dark: 'github-dark', light: 'github-light' },
    overflow: 'wrap',
    onTokenClick: (e) => clicks.push({ tokenText: e.tokenText, lineNumber: e.lineNumber, lineCharStart: e.lineCharStart, lineCharEnd: e.lineCharEnd, side: e.side }),
  });
  diff.render({ oldFile: { name: path, contents: oldText }, newFile: { name: path, contents: newText }, containerWrapper: document.getElementById('mount') });
  const tRender = performance.now() - t0;
  // Wait for syntax highlighting to arrive (rows gain coloured spans).
  const host = document.getElementById('mount').firstElementChild;
  const root = host?.shadowRoot ?? host;
  let tHighlight = null;
  for (let i = 0; i < 200; i++) {
    if (root?.querySelector('[data-line] span[style*="color"], [data-line] span[class*="token"], [data-line] [data-char]')) { tHighlight = performance.now() - t0; break; }
    await new Promise((r) => setTimeout(r, 25));
  }
  const lines = root?.querySelectorAll('[data-line]').length ?? 0;
  // Click the first token that reads "gatewayHost", the function this change adds.
  const tok = [...(root?.querySelectorAll('[data-line] *') ?? [])].find((el) => el.childElementCount === 0 && el.textContent === 'gatewayHost');
  tok?.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  await new Promise((r) => setTimeout(r, 50));
  return { tRender: Math.round(tRender), tHighlight: tHighlight && Math.round(tHighlight), shadow: !!host?.shadowRoot, renderedLines: lines, clickedFound: !!tok, clicks };
}, { oldText, newText, path });
console.log(JSON.stringify(result, null, 1));
if (errors.length) console.log('page errors:', errors);
await page.screenshot({ path: '/tmp/claude-1000/paseo-shots/pierre-attestation.png' });
await browser.close();
