// Screenshot the approved mockup at the four-hop trail, for reference only.
import { launch } from "./browser.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mockup = path.resolve(here, "../../../review-mockup.html");
const hash = "#step=6.1&chain=decide~refs,@server/internal/tailnetgateway/certificate.go:471,apply";
const browser = await launch();
for (const [w, h] of [[1600, 1000], [430, 900]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto(`file://${mockup}${hash}`);
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(here, `../screenshots/mockup-${w}x${h}.png`) });
  const info = await page.evaluate(() => {
    const scrollers = [...document.querySelectorAll("*")].filter((el) => {
      const cs = getComputedStyle(el);
      return el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(cs.overflowX);
    });
    return scrollers.slice(0, 5).map((el) => ({
      cls: el.className, sw: el.scrollWidth, cw: el.clientWidth, sl: el.scrollLeft,
      snap: getComputedStyle(el).scrollSnapType, osb: getComputedStyle(el).overscrollBehaviorX,
      kids: [...el.children].slice(0, 8).map((c) => `${c.className}:${Math.round(c.getBoundingClientRect().width)}`),
    }));
  });
  console.log(w, h, JSON.stringify(info, null, 1));
  await page.close();
}
await browser.close();
