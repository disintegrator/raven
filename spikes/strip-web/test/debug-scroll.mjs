// Debug: who scrolls the strip during an insertion? Logs scrollLeft writes and scroll events.
import { launch } from "./browser.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const url = `file://${path.resolve(here, "../dist/index.html")}${process.argv[2] ?? ""}`;
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.stack || e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.addInitScript(() => {
  window.__log = [];
  const log = (kind, el, v) => {
    if (el?.classList?.contains("strip"))
      window.__log.push({ t: Math.round(performance.now()), kind, v: JSON.stringify(v), stack: new Error().stack.split("\n").slice(2, 5).map((s) => s.trim().slice(0, 80)).join(" | ") });
  };
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollLeft");
  Object.defineProperty(Element.prototype, "scrollLeft", {
    get() { return desc.get.call(this); },
    set(v) { log("set scrollLeft", this, v); desc.set.call(this, v); },
    configurable: true,
  });
  for (const m of ["scrollTo", "scrollBy", "scrollIntoView"]) {
    const orig = Element.prototype[m];
    Element.prototype[m] = function (...a) { log(m, this, a); return orig.apply(this, a); };
  }
  document.addEventListener("scroll", (e) => {
    if (e.target?.classList?.contains("strip")) window.__log.push({ t: Math.round(performance.now()), kind: "scroll event", v: e.target.scrollLeft });
  }, true);
  document.addEventListener("scrollend", (e) => {
    if (e.target?.classList?.contains("strip")) window.__log.push({ t: Math.round(performance.now()), kind: "scrollend", v: e.target.scrollLeft });
  }, true);
});
await page.goto(url);
await page.waitForTimeout(500);
await page.locator(".pane >> nth=0").locator('.cm-nav-link[data-sym="decide"]').first().click();
await page.waitForTimeout(700);
await page.evaluate(() => window.__log.push({ kind: "---- click apply" }));
await page.locator(".pane >> nth=1").locator('.cm-nav-link[data-sym="apply"]').first().click();
await page.waitForTimeout(1200);
const log = await page.evaluate(() => window.__log);
for (const e of log) console.log(JSON.stringify(e));
console.log("final", await page.evaluate(() => JSON.stringify(window.__spike.strip())));
console.log("errors", errors.slice(0, 3));
await browser.close();
