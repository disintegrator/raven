# 0029 Build and test Raven with Blood

Status: accepted. Replaces the build and test tooling in [0028](0028-raven-in-blood.md).

## Question

Can a contributor build, test and package the same program that a reviewer uses without maintaining
a second language toolchain? Which of those tests actually need a browser?

## Decisions

1. **Separate development and release code.** `tools/` is a second Blood workspace, pinned to the
   same compiler and using only its standard library. Shell scripts select and compile tools; the
   build logic and test clients live in Blood. Integration suites are programs that exercise an
   actual executable on each run, not cached test verdicts. The historical TypeScript workspace
   lives under `reference/` and has no role in development, CI or release of the Blood program.
2. **Assemble the page without a JavaScript runtime.** The browser still needs its adapters for
   selectable text, input, storage and communication. `pagebuild` bundles their restricted module
   syntax and the pinned Blood browser host. It checks imports and the expected upstream source
   adaptations, embeds the Wasm and styles and computes the content policy. It is deliberately not
   a general JavaScript compiler. `ship` embeds the page, version and skill in a copy of the native
   workspace. The checkout command and browser tests use the real server, not a development bridge.
3. **Test controls without a browser first.** `./blood/check.sh --ui` stages the page workspace and
   runs native tests with Blood's headless UI. They exercise layout, drawing, hit targets and key
   handling as well as the model. They do not need a Wasm build. `./blood/check.sh` includes those
   tests, builds Wasm and the packaged program, and tests Git, processes and protocols without Chrome.
4. **Use Chrome for the browser boundary.** `./blood/check.sh --browser` adds real input, text
   selection, frames, sandbox and content policy, loading Wasm, downloads, offline files and the
   agent pane. The driver talks to Chrome over a private pipe, not a listening debugging port. CI
   runs this gate. A passing native UI test cannot establish that a DOM adapter or frame works.
5. **Keep outside integrations optional.** Language server fixtures are real processes. Native MCP
   tests speak the protocol rather than installing a client SDK. An installed server can be checked
   explicitly. A separate interoperability check runs Regolith's own suite with its prerequisites
   in a disposable copy. It does not change an installed plugin or run as part of Raven's gate.

## Costs

Changes to the upstream UI or browser module syntax may require changes to `pagebuild`. Chrome's
protocol and fixtures need maintenance too. Keep the compiler, UI source, package lock and notices
in step, and test the browser and optimized release on top of the faster native checks.
