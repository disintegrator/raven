# Spike: Pierre's diffs and trees under Paseo's compiler

Evidence for `docs/decisions/0004-pierre-diffs-and-trees.md`.

The scripts expect a scratch plugin folder at `/tmp/claude-1000/pierre-spike` with
`@pierre/diffs@1.7.2`, `@pierre/trees@1.0.0` and `@getpaseo/plugin@0.17.3` installed
(`npm install --ignore-scripts`), and the gram clone at `/tmp/paseo-review-scratch/gram`.

- `size.mjs` compiles the published packages with Paseo 0.17.3's `compileDirectoryPlugin`.
- `slim.mjs` prebuilds a slim bundle (16 grammars, no WebAssembly engine, GitHub themes only, no
  Highlights backend) and compiles it with Paseo's compiler again.
- `run.mjs` renders gram#8377's `netingress/attestation.go` from the slim bundle in headless Chrome
  and clicks a name to read what `onTokenClick` reports.
