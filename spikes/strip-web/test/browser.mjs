// Shared launcher: Playwright driving the locally installed Chromium 1254 (no download).
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const candidates = [
  process.env.CHROME_PATH,
  path.join(os.homedir(), ".cache/ms-playwright/chromium-1254/chrome-linux-arm64/chrome"),
  path.join(os.homedir(), ".cache/ms-playwright/chromium-1254/chrome-linux/chrome"),
  "/usr/bin/google-chrome",
].filter(Boolean);

export const executablePath = candidates.find((p) => existsSync(p));

export async function launch(extraArgs = []) {
  if (!executablePath) throw new Error("No Chromium found; set CHROME_PATH");
  return chromium.launch({
    executablePath,
    headless: true,
    args: ["--enable-precise-memory-info", "--js-flags=--expose-gc", ...extraArgs],
  });
}
