// Runs Paseo 0.17.3's own plugin compiler (compilePlugin from the installed @getpaseo/server)
// on this spike's plugin-shaped entry and on two CSS probes. Local and read-only: no daemon,
// no install, nothing written outside this spike. Then evaluates the compiled client bundle
// in headless Chrome the way the app does (indirect eval + a host `require`).
import { readFile, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { launch } from "./browser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const spike = path.resolve(here, "..");
const mise = path.join(os.homedir(), ".local/share/mise/installs/npm-getpaseo-cli/0.17.3/node_modules/.mise");
const serverDir = readdirSync(mise).find((d) => d.startsWith("@getpaseo+server@0.17.3"));
const compilerPath = path.join(mise, serverDir, "node_modules/@getpaseo/server/dist/server/server/plugins/compiler-build.js");
if (!existsSync(compilerPath)) throw new Error(`Paseo compiler not found at ${compilerPath}`);
const { compilePlugin } = await import(pathToFileURL(compilerPath).href);

const sizes = (text) => {
  const b = Buffer.from(text);
  return {
    bytes: b.length,
    gzip: gzipSync(b, { level: 9 }).length,
    brotli: brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
};

const report = { compiler: compilerPath.replace(os.homedir(), "~") };

// 1. The spike's client entry (CodeMirror + lang-go + search + commands + strip code).
let t0 = performance.now();
const { clientBundle } = await compilePlugin({ client: path.join(spike, "index.client.tsx"), server: null });
report.spikeEntry = { ok: true, compileMs: Math.round(performance.now() - t0), ...sizes(clientBundle) };
await writeFile(path.join(spike, "dist/paseo-client-bundle.js"), clientBundle);
report.spikeEntry.evaluatesLazily = /require\("\.\/strip"\)|init_strip\(\)/.test(clientBundle);
report.spikeEntry.wrapper = clientBundle.slice(0, 60).replace(/\n/g, "\\n");

// 2. CSS probes.
for (const probe of ["css-import", "css-text"]) {
  t0 = performance.now();
  try {
    const out = await compilePlugin({ client: path.join(here, "fixtures", probe, "index.client.tsx"), server: null });
    report[probe] = {
      ok: true,
      compileMs: Math.round(performance.now() - t0),
      cssInlinedAsText: out.clientBundle.includes(".probe { color: #7ccba0; }"),
      bytes: out.clientBundle.length,
    };
  } catch (error) {
    report[probe] = { ok: false, error: String(error?.message ?? error).split("\n").slice(0, 3).join(" ") };
  }
}

// 3. Evaluate the compiled bundle in Chrome like packages/app/src/plugins/evaluate.ts does.
const gram = "/tmp/paseo-review-scratch/gram/server/internal/tailnetgateway";
const files = {
  "certificate.go": await readFile(path.join(gram, "certificate.go"), "utf8"),
  "gateway.go": await readFile(path.join(gram, "gateway.go"), "utf8"),
  "statestore.go": await readFile(path.join(gram, "statestore.go"), "utf8"),
};
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.setContent("<!doctype html><html><head></head><body style='margin:0;background:#181B1A'></body></html>");
report.browserEval = await page.evaluate(
  ({ bundle, files }) => {
    const requested = [];
    const hostRequire = (name) => {
      requested.push(name);
      if (name === "react-native") return { Platform: { OS: "web" }, View: function View() {} };
      if (name === "react") return { useLayoutEffect() {}, useRef: () => ({ current: null }) };
      if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null, Fragment: "f" };
      if (name.startsWith("@getpaseo/plugin")) return {};
      throw new Error(`Module "${name}" is not available in plugin client code`);
    };
    const factory = globalThis.eval(bundle); // indirect eval, as evaluate.ts does
    const exports = factory(hostRequire);
    let registered = null;
    exports.default({
      addWorkspacePanel(c) {
        registered = c.id;
        return () => {};
      },
    });
    const sheetsBefore = document.adoptedStyleSheets.length + document.querySelectorAll("style").length;
    const root = document.createElement("div");
    root.style.height = "900px";
    document.body.append(root);
    const t = performance.now();
    const handle = exports.mountStripOnView(root, files);
    const mountMs = performance.now() - t;
    const result = {
      registered,
      hostModulesRequested: [...new Set(requested)],
      mountMs: Math.round(mountMs * 10) / 10,
      panes: root.querySelectorAll(".pane").length,
      editors: root.querySelectorAll(".cm-editor").length,
      highlightedTokens: root.querySelectorAll(".cm-line span[class]").length,
      styleSheetsAddedByJs:
        document.adoptedStyleSheets.length + document.querySelectorAll("style").length - sheetsBefore,
      adoptedStyleSheets: document.adoptedStyleSheets.length,
      gutterBackground: getComputedStyle(root.querySelector(".cm-gutters")).backgroundColor,
    };
    handle.destroy();
    result.afterDestroy = { editors: root.querySelectorAll(".cm-editor").length, styleTags: document.querySelectorAll("style").length };
    return result;
  },
  { bundle: clientBundle, files },
);
report.browserEval.pageErrors = errors;
await browser.close();

await writeFile(path.join(here, "results/paseo-compile.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
