// Measurement suite for the strip spike, run in headless Chromium 1254 via Playwright.
// Writes test/results/measure.json and screenshots/*.png. Run `npm run build` first.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executablePath, launch } from "./browser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const spikeDir = path.resolve(here, "..");
const shots = path.join(spikeDir, "screenshots");
const pageUrl = (query = "") => `file://${path.join(spikeDir, "dist/index.html")}${query}`;
await mkdir(shots, { recursive: true });
await mkdir(path.join(here, "results"), { recursive: true });

const browser = await launch();
const results = { chromium: `${browser.version()} (${executablePath})`, errors: [] };
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
const round = (x, d = 1) => (x == null ? x : Math.round(x * 10 ** d) / 10 ** d);

async function open(viewport, query = "") {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (e) => results.errors.push(`${query} ${e}`));
  page.on("console", (m) => m.type() === "error" && results.errors.push(`${query} ${m.text()}`));
  await page.goto(pageUrl(query));
  await page.waitForFunction(() => window.__spike && document.querySelectorAll(".cm-editor").length >= 2);
  await page.waitForTimeout(400);
  return { context, page };
}
const api = (page, fn, ...args) => page.evaluate(([f, a]) => window.__spike[f](...a), [fn, args]);
const stripState = (page) => api(page, "strip");

/** Waits until the strip's scrollLeft has not changed for `quiet` ms. */
async function settle(page, quiet = 300, timeout = 4000) {
  const read = () => page.evaluate(() => document.querySelector(".strip").scrollLeft);
  let last = await read();
  let still = 0;
  const start = Date.now();
  while (Date.now() - start < timeout) {
    await page.waitForTimeout(50);
    const now = await read();
    if (now === last) {
      still += 50;
      if (still >= quiet) break;
    } else {
      still = 0;
      last = now;
    }
  }
  return last;
}

/** A nav link fully visible inside its editor and the strip (so clicking never auto-scrolls). */
function findLink(page, { pane = null, sym = null, pick = "first" } = {}) {
  return page.evaluate(
    ({ pane, sym, pick }) => {
      const panes = [...document.querySelectorAll(".pane")];
      const strip = document.querySelector(".strip").getBoundingClientRect();
      const found = [];
      for (const el of pane == null ? panes : [panes[pane]]) {
        const scroller = el?.querySelector(".cm-scroller");
        const content = el?.querySelector(".cm-content");
        if (!scroller || !content) continue;
        const s = scroller.getBoundingClientRect();
        const gutter = el.querySelector(".cm-gutters")?.getBoundingClientRect().right ?? s.left;
        for (const link of el.querySelectorAll(sym ? `.cm-nav-link[data-sym="${sym}"]` : ".cm-nav-link")) {
          const r = link.getBoundingClientRect();
          const inside =
            r.width > 0 &&
            r.left >= Math.max(strip.left, gutter) &&
            r.right <= Math.min(strip.right, s.left + scroller.clientWidth) &&
            r.top >= s.top &&
            r.bottom <= s.top + scroller.clientHeight - 2;
          if (inside)
            found.push({
              x: r.left + r.width / 2,
              y: r.top + r.height / 2,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              sym: link.dataset.sym,
              pane: panes.indexOf(el),
            });
        }
      }
      if (!found.length) return null;
      if (pick === "rightmost") found.sort((a, b) => b.right - a.right);
      if (pick === "lowest") found.sort((a, b) => b.bottom - a.bottom);
      return found[0];
    },
    { pane, sym, pick },
  );
}

async function clickLink(page, spec) {
  const link = await findLink(page, spec);
  if (!link) throw new Error(`no visible link for ${JSON.stringify(spec)}`);
  await page.mouse.click(link.x, link.y);
  return link;
}

/** Geometry check after an insertion: new pane fully visible, no width changed. */
async function geometry(page) {
  return page.evaluate(() => {
    const strip = document.querySelector(".strip").getBoundingClientRect();
    const panes = [...document.querySelectorAll(".pane")].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: Number(el.dataset.paneId),
        width: Math.round(r.width * 100) / 100,
        fullyVisible: r.left >= strip.left - 0.5 && r.right <= strip.right + 0.5,
      };
    });
    return { panes, scrollLeft: document.querySelector(".strip").scrollLeft };
  });
}

async function cdpMemory(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("HeapProfiler.enable");
  await cdp.send("Performance.enable");
  for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
  await page.evaluate(() => window.gc?.());
  await page.waitForTimeout(150);
  const { metrics } = await cdp.send("Performance.getMetrics");
  const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
  const used = await page.evaluate(() => performance.memory.usedJSHeapSize);
  await cdp.detach();
  return { usedJSHeapSize: used, cdpJSHeapUsedSize: m.JSHeapUsedSize, domNodes: m.Nodes, listeners: m.JSEventListeners };
}
const MB = (b) => round(b / 1048576, 2);

// -------------------------------------------------------------------------------------------
// 1. Screenshots at three window sizes: initial, and after decide -> apply.
results.screenshots = [];
for (const [w, h, query, tag] of [
  [1600, 1000, "", "1600x1000"],
  [900, 900, "", "900x900"],
  [430, 900, "", "430x900-half"],
  [430, 900, "?cols=auto", "430x900-cols-auto"],
]) {
  const { context, page } = await open({ width: w, height: h }, query);
  const name1 = `strip-${tag}-initial.png`;
  await page.screenshot({ path: path.join(shots, name1) });
  await clickLink(page, { pane: 0, sym: "decide" });
  await settle(page);
  // apply in the new pane; at one pane per screen the new pane is the visible one
  await clickLink(page, { pane: 1, sym: "apply" });
  await settle(page);
  const name2 = `strip-${tag}-trail.png`;
  await page.screenshot({ path: path.join(shots, name2) });
  const g = await geometry(page);
  results.screenshots.push({
    size: `${w}x${h}${query}`,
    files: [name1, name2],
    paneWidth: g.panes[0].width,
    afterTrail: { scrollLeft: g.scrollLeft, fullyVisiblePanes: g.panes.filter((p) => p.fullyVisible).map((p) => p.id) },
  });
  await context.close();
}

// -------------------------------------------------------------------------------------------
// 2. Insertion: decide (pane 0) -> apply (pane 1) -> failed (pane 2), three fresh runs.
results.insertion = { runs: [] };
for (let run = 0; run < 3; run++) {
  const { context, page } = await open({ width: 1600, height: 1000 });
  const steps = [];
  const sequence = [
    { pane: 0, sym: "decide" },
    { pane: 1, sym: "apply" },
    { pane: 2, sym: "failed" },
  ];
  for (const [i, spec] of sequence.entries()) {
    const before = await geometry(page);
    await clickLink(page, spec);
    await settle(page);
    const after = await geometry(page);
    const inserted = after.panes.find((p) => !before.panes.some((q) => q.id === p.id));
    const index = after.panes.indexOf(inserted);
    const widthsUnchanged = before.panes.every((p) => after.panes.find((q) => q.id === p.id)?.width === p.width);
    const timing = (await page.evaluate(() => window.__spike.metrics.inserts))[i];
    steps.push({
      clicked: `${spec.sym} in pane ${spec.pane}`,
      insertedAt: index,
      directlyRightOfOrigin: index === spec.pane + 1,
      newPaneFullyVisible: inserted?.fullyVisible ?? false,
      widthsUnchanged,
      newPaneWidth: inserted?.width,
      scrollLeft: after.scrollLeft,
      timing,
    });
  }
  results.insertion.runs.push(steps);
  await context.close();
}
const allSteps = results.insertion.runs.flat();
results.insertion.summary = {
  allDirectlyRight: allSteps.every((s) => s.directlyRightOfOrigin),
  allFullyVisible: allSteps.every((s) => s.newPaneFullyVisible),
  allWidthsUnchanged: allSteps.every((s) => s.widthsUnchanged),
  medianClickToDomMs: round(median(allSteps.map((s) => s.timing.clickToDomMs))),
  medianEditorCreateMs: round(median(allSteps.map((s) => s.timing.editorCreateMs))),
  medianClickToFirstFrameMs: round(median(allSteps.map((s) => s.timing.clickToFirstFrameMs))),
  medianClickToScrollEndMs: round(
    median(allSteps.filter((s) => s.timing.scrolled).map((s) => s.timing.clickToScrollEndMs)),
  ),
};

// Same insertion with CodeMirror allowed to scroll the strip (no scrollHandler): the bug.
{
  const { context, page } = await open({ width: 1600, height: 1000 }, "?contain=0");
  await clickLink(page, { pane: 0, sym: "decide" });
  await settle(page);
  await clickLink(page, { pane: 1, sym: "apply" });
  await settle(page);
  const g = await geometry(page);
  results.insertion.withoutScrollHandler = {
    scrollLeftAfterApply: g.scrollLeft,
    expected: 800,
    newPaneFullyVisible: g.panes[2].fullyVisible,
  };
  await context.close();
}

// -------------------------------------------------------------------------------------------
// 3. Keys.
{
  const { context, page } = await open({ width: 1600, height: 1000 });
  await clickLink(page, { pane: 0, sym: "decide" });
  await settle(page);
  await clickLink(page, { pane: 1, sym: "apply" });
  await settle(page);
  const focusPane = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      const pane = el?.closest(".pane");
      return {
        pane: pane ? [...document.querySelectorAll(".pane")].indexOf(pane) : -1,
        tag: el?.tagName,
        cls: el?.className?.toString().slice(0, 40),
      };
    });
  const state = async () => ({
    active: await api(page, "activeIndex"),
    focus: await focusPane(),
    scrollLeft: await settle(page),
  });
  const keys = [];
  const press = async (key, note) => {
    await page.keyboard.press(key);
    keys.push({ key, note, ...(await state()) });
  };
  keys.push({ key: "(start)", note: "after decide -> apply", ...(await state()) });
  const docBefore = await api(page, "docLength", 2);
  await press("h", "previous pane, already visible");
  await press("h", "previous pane, off to the left: strip slides");
  await press("l", "next");
  await press("l", "next");
  await press("l", "next pane (gateway.go), off to the right: strip slides");
  await press("Escape", "back to the first pane");
  await press("x", "a letter in a read-only editor");
  results.keys = { sequence: keys, readOnlyDocUnchanged: (await api(page, "docLength", 2)) === docBefore };

  // Ctrl+F inside an editor: CodeMirror's own search panel, scoped to that pane.
  await page.keyboard.press("l"); // focus pane 1
  await settle(page);
  await page.keyboard.press("Control+f");
  await page.waitForTimeout(150);
  const find = {};
  find.afterCtrlF = await page.evaluate(() => {
    const el = document.activeElement;
    const panes = [...document.querySelectorAll(".pane")];
    return {
      searchPanels: [...document.querySelectorAll(".cm-search")].map((p) => panes.indexOf(p.closest(".pane"))),
      focusIsSearchInput: el?.getAttribute("name") === "search",
      focusPane: panes.indexOf(el?.closest(".pane")),
    };
  });
  const scrollBeforeTyping = await settle(page);
  await page.keyboard.type("failed"); // contains an "l": must not move panes
  find.typedValue = await page.evaluate(() => document.activeElement?.value);
  find.activeAfterTyping = await api(page, "activeIndex");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  find.afterEnter = await page.evaluate(() => {
    const pane = document.querySelectorAll(".pane")[1];
    return {
      selectedMatch: !!pane.querySelector(".cm-searchMatch-selected"),
      editorScrollTop: pane.querySelector(".cm-scroller").scrollTop,
    };
  });
  find.stripMovedByFind = (await settle(page)) !== scrollBeforeTyping;
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  find.afterFirstEscape = {
    searchPanels: await page.evaluate(() => document.querySelectorAll(".cm-search").length),
    scrollLeft: await settle(page),
    active: await api(page, "activeIndex"),
  };
  await page.keyboard.press("Escape");
  find.afterSecondEscape = {
    scrollLeft: await settle(page),
    active: await api(page, "activeIndex"),
    note: "Escape after closing find: the strip goes home (CodeMirror Escape binding removed)",
  };
  await page.keyboard.press("Escape");
  find.afterThirdEscape = { scrollLeft: await settle(page), active: await api(page, "activeIndex") };
  // Ctrl+F with focus outside any editor (a trail button): opens search in the active pane.
  await page.focus(".trail button >> nth=1");
  await page.keyboard.press("Control+f");
  await page.waitForTimeout(150);
  find.fromTrailButton = await page.evaluate(() => {
    const panes = [...document.querySelectorAll(".pane")];
    return { searchPanels: [...document.querySelectorAll(".cm-search")].map((p) => panes.indexOf(p.closest(".pane"))) };
  });
  results.keys.find = find;

  // Typing into the comment widget's textarea must not trigger h / l.
  await page.keyboard.press("Escape"); // close search
  await page.keyboard.press("Escape"); // first pane
  await settle(page);
  const box = await page.evaluate(() => {
    const r = document.querySelector(".cm-comment-box textarea")?.getBoundingClientRect();
    return r && { x: r.left + 20, y: r.top + 10 };
  });
  if (box) {
    await page.mouse.click(box.x, box.y);
    await page.keyboard.type("hello l h");
    results.keys.commentTextarea = {
      value: await page.evaluate(() => document.querySelector(".cm-comment-box textarea").value),
      active: await api(page, "activeIndex"),
      scrollLeft: await settle(page),
    };
  }
  // Gutter alignment below the block widget: line 189's number vs line 189's text.
  results.keys.commentWidgetGutter = await page.evaluate(() => {
    const pane = document.querySelectorAll(".pane")[0];
    const number = [...pane.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find((e) => e.textContent === "189");
    const widget = pane.querySelector(".cm-comment-wrap")?.getBoundingClientRect();
    const line = [...pane.querySelectorAll(".cm-line")].find(
      (e) => e.textContent === "\tswitch {" && widget && e.getBoundingClientRect().top >= widget.bottom - 1,
    );
    if (!number || !line) return { measured: false };
    const offset = number.getBoundingClientRect().top - line.getBoundingClientRect().top;
    const box = pane.querySelector(".cm-comment-box").getBoundingClientRect();
    const scroller = pane.querySelector(".cm-scroller").getBoundingClientRect();
    return { measured: true, offsetPx: Math.round(offset * 10) / 10, boxInsideScroller: box.right <= scroller.right };
  });
  await page.screenshot({ path: path.join(shots, "keys-comment-1600x1000.png") });
  await context.close();
}

// -------------------------------------------------------------------------------------------
// 4. Wheel scrolling and snapping. Four panes; each case starts from scrollLeft 0.
async function wheelCases(query) {
  const { context, page } = await open({ width: 1600, height: 1000 }, query);
  await clickLink(page, { pane: 0, sym: "decide" });
  await settle(page);
  await clickLink(page, { pane: 1, sym: "apply" });
  await settle(page);
  const paneWidth = (await geometry(page)).panes[0].width;
  // Measure positions with the strip at its start, where every case begins.
  await page.evaluate(() => document.querySelector(".strip").scrollTo({ left: 0, behavior: "instant" }));
  await settle(page);
  const header = await page.evaluate(() => {
    const r = document.querySelector(".pane .pane-head").getBoundingClientRect();
    return { x: r.left + r.width * 0.6, y: r.top + r.height / 2 };
  });
  const code = await page.evaluate(() => {
    const s = document.querySelectorAll(".pane .cm-scroller")[0].getBoundingClientRect();
    return { x: s.left + s.width * 0.6, y: s.top + s.height * 0.5 };
  });
  const cases = [
    ["deltaX +120 over a pane header", header, 120, 0, false],
    ["deltaX +400 over a pane header", header, 400, 0, false],
    ["deltaX +1000 over a pane header", header, 1000, 0, false],
    ["Shift + deltaY +120 over a pane header", header, 0, 120, true],
    ["Shift + deltaY +400 over a pane header", header, 0, 400, true],
    ["deltaX +400 over code", code, 400, 0, false],
    ["Shift + deltaY +400 over code", code, 0, 400, true],
    ["deltaY +400 over code (no Shift)", code, 0, 400, false],
  ];
  const out = [];
  for (const [label, at, dx, dy, shift] of cases) {
    await page.evaluate(() => {
      const s = document.querySelector(".strip");
      s.scrollTo({ left: 0, behavior: "instant" });
      document.querySelectorAll(".cm-scroller")[0].scrollLeft = 0;
    });
    await settle(page);
    const inner = () =>
      page.evaluate(() => {
        const s = document.querySelectorAll(".pane .cm-scroller")[0];
        return { left: s.scrollLeft, top: Math.round(s.scrollTop), overflowX: s.scrollWidth > s.clientWidth };
      });
    const innerBefore = await inner();
    await page.mouse.move(at.x, at.y);
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.wheel(dx, dy);
    if (shift) await page.keyboard.up("Shift");
    await page.waitForTimeout(60);
    const early = (await stripState(page)).scrollLeft;
    const settled = await settle(page, 400);
    const innerAfter = await inner();
    out.push({
      case: label,
      stripScrollLeft: { early, settled },
      snappedToPaneEdge: Math.abs(settled / paneWidth - Math.round(settled / paneWidth)) < 0.01,
      panesMoved: round(settled / paneWidth, 2),
      editorScroller: {
        overflowX: innerBefore.overflowX,
        scrollLeft: [innerBefore.left, innerAfter.left],
        scrollTop: [innerBefore.top, innerAfter.top],
      },
    });
  }
  const computed = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector(".strip"));
    return { scrollSnapType: cs.scrollSnapType, overscrollBehaviorX: cs.overscrollBehaviorX };
  });
  await context.close();
  return { paneWidth, computed, cases: out };
}
results.wheel = { noWrap: await wheelCases(""), lineWrapping: await wheelCases("?wrap=1") };

// Focus scroll: clicking into a pane that peeks in from the right must not jump the strip.
// Pane 0 is widened to two thirds (the plan's "widen a pane"), so pane 1 is partly visible.
{
  const { context, page } = await open({ width: 1600, height: 1000 });
  await page.evaluate(() => {
    const first = document.querySelector(".pane");
    first.style.setProperty("--w", "66.667%");
  });
  await settle(page);
  const before = (await stripState(page)).scrollLeft;
  // Click on plain text in the rightmost, partly visible pane.
  const spot = await page.evaluate(() => {
    const strip = document.querySelector(".strip").getBoundingClientRect();
    const panes = [...document.querySelectorAll(".pane")];
    const partial = panes.find((p) => {
      const r = p.getBoundingClientRect();
      return r.left < strip.right - 20 && r.right > strip.right + 20;
    });
    if (!partial) return null;
    const r = partial.querySelector(".cm-content").getBoundingClientRect();
    return { x: Math.min(strip.right - 10, r.left + 60), y: r.top + 200, index: panes.indexOf(partial) };
  });
  if (spot) {
    await page.mouse.click(spot.x, spot.y);
    const afterClick = await settle(page);
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    const afterArrows = await settle(page);
    results.focusClickOnPartialPane = {
      pane: spot.index,
      scrollLeftBefore: before,
      afterClick,
      afterFiveArrowDowns: afterArrows,
      focusInThatPane: await page.evaluate(
        (i) => document.querySelectorAll(".pane")[i].contains(document.activeElement),
        spot.index,
      ),
    };
  } else {
    results.focusClickOnPartialPane = { note: "no partially visible pane in this layout" };
  }
  await context.close();
}

// -------------------------------------------------------------------------------------------
// 5. Memory and per-editor time: 2 panes, 8 panes, 8 panes with lazy editors; three runs.
results.memory = { runs: [] };
const opens = [
  ["decide", 0],
  ["apply", 1],
  ["failed", 2],
  ["ClaimCertificateIssuance", 3],
  ["Registered", 4],
  ["decide", 5],
];
for (let run = 0; run < 3; run++) {
  const { context, page } = await open({ width: 1600, height: 1000 });
  await page.waitForTimeout(1200);
  const two = await cdpMemory(context, page);
  for (const [name, after] of opens) {
    await api(page, "open", name, after);
    await page.waitForTimeout(450);
  }
  await settle(page);
  await page.waitForTimeout(1200);
  const eight = await cdpMemory(context, page);
  const live8 = await api(page, "liveCount");
  // Remember where a soon-to-be-parked pane was scrolled.
  await page.evaluate(() => {
    const s = document.querySelectorAll(".pane .cm-scroller")[1];
    s.scrollTop = 900;
  });
  await page.waitForTimeout(200);
  const lineBefore = await api(page, "firstVisibleLineOf", 1);
  const liveLazy = await api(page, "setLazy", true, 0.5);
  await page.waitForTimeout(300);
  const eightLazy = await cdpMemory(context, page);
  const liveStrict = await api(page, "setLazy", true, 0);
  await page.waitForTimeout(300);
  const eightStrict = await cdpMemory(context, page);
  // Back to the start: parked panes come back with their scroll position.
  await page.keyboard.press("Escape");
  await settle(page);
  await page.waitForTimeout(300);
  const lineAfter = await api(page, "firstVisibleLineOf", 1);
  const m = await page.evaluate(() => window.__spike.metrics);
  results.memory.runs.push({
    twoPanes: two,
    eightPanes: { ...eight, live: live8 },
    eightPanesLazyMargin05: { ...eightLazy, live: liveLazy },
    eightPanesLazyMargin0: { ...eightStrict, live: liveStrict },
    revive: { parks: m.parks, revives: m.revives, firstVisibleLineBefore: lineBefore, firstVisibleLineAfter: lineAfter },
    editorCreateMs: m.editorCreates.map((e) => `${e.file}:${round(e.ms)}`),
  });
  await context.close();
}
{
  const runs = results.memory.runs;
  const med = (pick) => median(runs.map(pick));
  const heap2 = med((r) => r.twoPanes.usedJSHeapSize);
  const heap8 = med((r) => r.eightPanes.usedJSHeapSize);
  const nodes2 = med((r) => r.twoPanes.domNodes);
  const nodes8 = med((r) => r.eightPanes.domNodes);
  const creates = runs.flatMap((r) => r.editorCreateMs.map((s) => Number(s.split(":")[1])));
  results.memory.summary = {
    heapMB: {
      twoPanes: MB(heap2),
      eightPanes: MB(heap8),
      eightPanesLazyMargin05: MB(med((r) => r.eightPanesLazyMargin05.usedJSHeapSize)),
      eightPanesLazyMargin0: MB(med((r) => r.eightPanesLazyMargin0.usedJSHeapSize)),
    },
    liveEditors: {
      eightPanes: med((r) => r.eightPanes.live),
      lazyMargin05: med((r) => r.eightPanesLazyMargin05.live),
      lazyMargin0: med((r) => r.eightPanesLazyMargin0.live),
    },
    perEditorHeapMB: MB((heap8 - heap2) / 6),
    domNodes: {
      twoPanes: nodes2,
      eightPanes: nodes8,
      lazyMargin05: med((r) => r.eightPanesLazyMargin05.domNodes),
      lazyMargin0: med((r) => r.eightPanesLazyMargin0.domNodes),
    },
    perEditorDomNodes: Math.round((nodes8 - nodes2) / 6),
    editorCreateMs: { median: round(median(creates)), max: round(Math.max(...creates)), n: creates.length },
  };
}

// Linearity check: 16 panes.
{
  const { context, page } = await open({ width: 1600, height: 1000 });
  await page.waitForTimeout(800);
  const two = await cdpMemory(context, page);
  const names = ["decide", "apply", "failed", "Registered", "ClaimCertificateIssuance"];
  for (let i = 0; i < 14; i++) {
    await api(page, "open", names[i % names.length], i);
    await page.waitForTimeout(250);
  }
  await settle(page);
  await page.waitForTimeout(1200);
  const sixteen = await cdpMemory(context, page);
  results.memory.sixteenPanes = {
    heapMB: MB(sixteen.usedJSHeapSize),
    perEditorHeapMB: MB((sixteen.usedJSHeapSize - two.usedJSHeapSize) / 14),
    domNodes: sixteen.domNodes,
  };
  await context.close();
}

// -------------------------------------------------------------------------------------------
// 6. Hover card: delay, and clipping near pane and strip edges (body vs in-pane mounting).
async function hoverCase(page, link) {
  await page.mouse.move(link.x, link.y);
  const t0 = Date.now();
  let appearedAfterMs = null;
  while (Date.now() - t0 < 1500) {
    if (await page.evaluate(() => !!document.querySelector(".strip-hover-card"))) {
      appearedAfterMs = Date.now() - t0;
      break;
    }
    await page.waitForTimeout(20);
  }
  const box = await page.evaluate(() => {
    const card = document.querySelector(".strip-hover-card");
    if (!card) return null;
    const c = card.getBoundingClientRect();
    const sym = card.dataset.sym;
    const pane = [...document.querySelectorAll(".pane")].find((p) =>
      p.querySelector(`.cm-nav-link[data-sym="${sym}"]`) && p.matches(":hover"),
    );
    const p = (pane ?? document.querySelector(".pane")).getBoundingClientRect();
    const strip = document.querySelector(".strip").getBoundingClientRect();
    let hits = 0;
    let total = 0;
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 5; j++) {
        const x = c.left + 3 + ((c.width - 6) * i) / 6;
        const y = c.top + 3 + ((c.height - 6) * j) / 4;
        total++;
        if (card.contains(document.elementFromPoint(x, y))) hits++;
      }
    return {
      card: { left: Math.round(c.left), top: Math.round(c.top), right: Math.round(c.right), bottom: Math.round(c.bottom) },
      pane: { left: Math.round(p.left), right: Math.round(p.right), bottom: Math.round(p.bottom) },
      extendsOutsidePane: c.left < p.left || c.right > p.right || c.bottom > p.bottom || c.top < p.top,
      extendsOutsideStrip: c.left < strip.left || c.right > strip.right || c.bottom > strip.bottom || c.top < strip.top,
      insideViewport: c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight,
      visibleFraction: Math.round((hits / total) * 100) / 100,
    };
  });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  return { link: { sym: link.sym, pane: link.pane, left: Math.round(link.left), bottom: Math.round(link.bottom) }, appearedAfterMs, ...box };
}
results.hover = {};
for (const mode of ["body", "pane"]) {
  const { context, page } = await open({ width: 900, height: 900 }, mode === "pane" ? "?card=pane" : "");
  // Bring gateway.go's "failed" comments (lines 167-170) into the right-hand pane.
  await page.evaluate(() => {
    const s = document.querySelectorAll(".pane .cm-scroller")[1];
    s.scrollTop = 150 * 20;
  });
  await page.waitForTimeout(300);
  const right = await findLink(page, { pane: 1, pick: "rightmost" });
  const rightCase = right ? await hoverCase(page, right) : null;
  // A link near the bottom edge of the strip: scroll the left pane so `decide` (line 188)
  // sits about 30 px above the bottom of the editor.
  await page.evaluate(() => {
    const pane = document.querySelectorAll(".pane")[0];
    const s = pane.querySelector(".cm-scroller");
    const link = pane.querySelector('.cm-nav-link[data-sym="decide"]');
    if (!link) return;
    const bottom = s.getBoundingClientRect().top + s.clientHeight;
    s.scrollTop -= bottom - 30 - link.getBoundingClientRect().bottom;
  });
  await page.waitForTimeout(300);
  const low = await findLink(page, { pane: 0, pick: "lowest" });
  const lowCase = low ? await hoverCase(page, low) : null;
  // Screenshot with the card showing at the right edge.
  if (right) {
    await page.evaluate(() => {
      const s = document.querySelectorAll(".pane .cm-scroller")[1];
      s.scrollTop = 150 * 20;
    });
    await page.waitForTimeout(250);
    const again = await findLink(page, { pane: 1, pick: "rightmost" });
    await page.mouse.move(again.x, again.y);
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(shots, `hover-card-${mode}-900x900.png`) });
  }
  results.hover[mode] = { nearRightEdge: rightCase, nearBottomEdge: lowCase, screenshot: `hover-card-${mode}-900x900.png` };
  await context.close();
}
// A quick 150 ms hover must not show a card.
{
  const { context, page } = await open({ width: 1600, height: 1000 });
  const link = await findLink(page, { pane: 0, sym: "decide" });
  await page.mouse.move(link.x, link.y);
  await page.waitForTimeout(150);
  const at150 = await page.evaluate(() => !!document.querySelector(".strip-hover-card"));
  await page.waitForTimeout(250);
  const at400 = await page.evaluate(() => !!document.querySelector(".strip-hover-card"));
  results.hover.delay = { cardAt150ms: at150, cardAt400ms: at400 };
  await context.close();
}

// -------------------------------------------------------------------------------------------
// 7. Bundle sizes (from the build and from Paseo's own compiler, if it was run).
results.bundle = JSON.parse(await readFile(path.join(spikeDir, "dist/size.json"), "utf8"));
try {
  const compiled = JSON.parse(await readFile(path.join(here, "results/paseo-compile.json"), "utf8"));
  results.bundle.paseoCompiledClientEntry = compiled.spikeEntry;
} catch {
  results.bundle.paseoCompiledClientEntry = "run test/paseo-compile.mjs";
}

await browser.close();
await writeFile(path.join(here, "results/measure.json"), JSON.stringify(results, null, 2) + "\n");
console.log(
  JSON.stringify(
    {
      errors: results.errors,
      screenshots: results.screenshots,
      insertion: { summary: results.insertion.summary, withoutScrollHandler: results.insertion.withoutScrollHandler },
      memory: { ...results.memory.summary, sixteenPanes: results.memory.sixteenPanes },
      hoverDelay: results.hover.delay,
      focusClickOnPartialPane: results.focusClickOnPartialPane,
    },
    null,
    1,
  ),
);
