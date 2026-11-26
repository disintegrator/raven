// Bundles src/standalone.ts with esbuild into one self-contained HTML file (dist/index.html, works
// from file://). The Go sources are embedded at build time from the scratch gram clone.
import * as esbuild from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const GRAM = process.env.GRAM_DIR ?? "/tmp/paseo-review-scratch/gram";
const dist = path.join(here, "dist");

/** `import text from "gram:<path>"` -> the file's contents, as a string. */
const gramFiles = {
  name: "gram-files",
  setup(build) {
    build.onResolve({ filter: /^gram:/ }, (args) => ({
      path: path.join(GRAM, args.path.slice("gram:".length)),
      namespace: "gram",
    }));
    build.onLoad({ filter: /.*/, namespace: "gram" }, async (args) => ({
      contents: await readFile(args.path, "utf8"),
      loader: "text",
    }));
  },
};

await mkdir(dist, { recursive: true });
const result = await esbuild.build({
  absWorkingDir: here,
  entryPoints: ["src/standalone.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  outfile: "dist/strip.js",
  legalComments: "none",
  metafile: true,
  plugins: [gramFiles],
  logLevel: "warning",
});

const js = await readFile(path.join(dist, "strip.js"), "utf8");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>paseo-review strip spike</title>
</head>
<body>
<script>${js.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;
await writeFile(path.join(dist, "index.html"), html);

// Size report: whole bundle, then bytes attributed to each package by esbuild's metafile.
const bytes = Buffer.from(js);
const gzip = (b) => gzipSync(b, { level: 9 }).length;
const brotli = (b) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const byGroup = {};
for (const [input, info] of Object.entries(result.metafile.outputs["dist/strip.js"].inputs)) {
  const group = input.startsWith("gram:")
    ? "embedded Go sources"
    : (input.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1] ?? "spike code (client/, src/)");
  byGroup[group] = (byGroup[group] ?? 0) + info.bytesInOutput;
}
const report = {
  file: "dist/strip.js",
  minifiedBytes: bytes.length,
  gzipBytes: gzip(bytes),
  brotliBytes: brotli(bytes),
  htmlBytes: Buffer.byteLength(html),
  bytesInOutputByGroup: Object.fromEntries(Object.entries(byGroup).sort((a, b) => b[1] - a[1])),
};
await writeFile(path.join(dist, "size.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
