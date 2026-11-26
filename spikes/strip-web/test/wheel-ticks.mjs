// Multi-event wheel input against the strip's snapping modes: mouse-wheel notches
// (Shift + deltaY 120) and a stream of small deltaX events like a trackpad swipe. CDP cannot
// send real trackpad phases or momentum, so the stream only approximates a trackpad.
// Writes test/results/wheel-ticks.json. Run `npm run build` first.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./browser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const browser = await launch();
const out = [];

async function run(query, where, label, events) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(`file://${path.resolve(here, "../dist/index.html")}${query}`);
  await page.waitForTimeout(500);
  for (const [name, after] of [["decide", 0], ["apply", 1], ["failed", 2]]) {
    await page.evaluate(([n, a]) => window.__spike.open(n, a), [name, after]);
    await page.waitForTimeout(700);
  }
  await page.evaluate(() => document.querySelector(".strip").scrollTo({ left: 0, behavior: "instant" }));
  await page.waitForTimeout(600);
  const at = await page.evaluate((where) => {
    const el = document.querySelector(where === "code" ? ".pane .cm-scroller" : ".pane .pane-head");
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width * 0.6, y: r.top + r.height / 2 };
  }, where);
  await page.mouse.move(at.x, at.y);
  const trace = [];
  for (const e of events) {
    if (e.shift) await page.keyboard.down("Shift");
    await page.mouse.wheel(e.dx, e.dy);
    if (e.shift) await page.keyboard.up("Shift");
    await page.waitForTimeout(e.gapMs);
    trace.push(await page.evaluate(() => document.querySelector(".strip").scrollLeft));
  }
  let last = -1;
  let settled = 0;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(150);
    settled = await page.evaluate(() => document.querySelector(".strip").scrollLeft);
    if (settled === last) break;
    last = settled;
  }
  const editorScrollLeft = await page.evaluate(() => document.querySelector(".pane .cm-scroller").scrollLeft);
  out.push({
    mode: query || "?snap=mandatory",
    over: where,
    label,
    traceAfterEachEvent: trace.map(Math.round),
    settled,
    panes: settled / 800,
    editorScrollLeft,
  });
  await page.close();
}

const ticks = (n, gapMs) => Array.from({ length: n }, () => ({ dx: 0, dy: 120, shift: true, gapMs }));
const stream = (n, dx, gapMs) => Array.from({ length: n }, () => ({ dx, dy: 0, shift: false, gapMs }));
const cases = [
  ["1 Shift+wheel notch (120)", ticks(1, 50)],
  ["3 Shift+wheel notches, 60 ms apart", ticks(3, 60)],
  ["5 Shift+wheel notches, 250 ms apart", ticks(5, 250)],
  ["trackpad-like: 12 x deltaX 25, 16 ms apart (300 px)", stream(12, 25, 16)],
  ["trackpad-like: 24 x deltaX 25, 16 ms apart (600 px)", stream(24, 25, 16)],
  ["trackpad-like: 40 x deltaX 25, 16 ms apart (1000 px)", stream(40, 25, 16)],
];
for (const [query, where] of [
  ["", "header"],
  ["?snap=proximity", "header"],
  ["?snap=none", "header"],
  ["?snap=js", "header"],
  ["?snap=js", "code"],
  ["?snap=js&wrap=1", "code"],
]) {
  for (const [label, events] of cases) await run(query, where, label, events);
}
await browser.close();
await writeFile(path.join(here, "results/wheel-ticks.json"), JSON.stringify(out, null, 2) + "\n");
for (const r of out)
  console.log(
    `${r.mode} over ${r.over}`.padEnd(30),
    r.label.padEnd(54),
    "settled",
    String(r.settled).padStart(5),
    "editor",
    String(r.editorScrollLeft).padStart(3),
    "trace",
    r.traceAfterEachEvent.slice(-4).join(","),
  );
