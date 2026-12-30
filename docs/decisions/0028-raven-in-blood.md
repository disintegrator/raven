# 0028 One native program and one Wasm page, in Blood

Status: accepted. [0029](0029-builds-and-testing.md) supersedes the build tools in point 7. Replaces the implementation choices of 0010 and 0015 and the record
compatibility promise of 0009 for this version. The TypeScript implementation is now in `reference/packages/`
for comparison. The new program does not run it.

## Question

Can we keep a guided review, including the walk an agent writes and the answer the reviewer sends
back, without a JavaScript runtime on the machine that serves it? Can the same types describe the
review in Git, in a file someone else opens and in a pane of another program?

## Decisions

1. **Blood 0.0.28, pinned.** The language is pre-alpha. A different compiler, standard library or
   UI source tree is not an upgrade to take by accident. `blood/workspace.blood` names the compiler,
   `blood/package.lock` the libraries. CI installs the compiler through mise and uses the locked UI revision.
2. **The contract has no I/O.** Its records, requests and answers build for native code and Wasm.
   `raven.engine` reads Git and code through services; pure code assembles the change. A test can
   supply a change without a checkout. `raven.host` keeps a review, decides who may do what and
   answers the page. Only the command chooses the real services and how the page reaches them.
   A permission on the wire is not a sandbox around a process with access to the same files.
3. **One page.** Blood's UI toolkit draws the controls; Blood compiled to Wasm owns the review
   state. Code is selectable browser text, not glyphs painted in a second coordinate system. The
   toolkit's fixed advances alone don't match a browser's fonts. A browser adapter measures text,
   applies the page's updates and carries messages. No Vite, React, remote assets or runtime build.
   For the page to run inside another program, its sandbox must allow Wasm compilation. That is
   `script-src 'wasm-unsafe-eval'`, not the broader `'unsafe-eval'`.
4. **Keep the different lifetimes.** A terminal or MCP server can leave a review open for the next
   command. `raven host` belongs to its supervisor (0027): requests and answers on pipes, no web
   listener of its own. A shared file has no host with a checkout. Reading a file to import comments
   must never run its scripts.
5. **Keep a review separate from the exact change it shows.** A branch's review can outlast an edit,
   another comparison base or a commit. A mark names the unit *and* what was read. A command acting
   on code says which snapshot the page saw. An approval is about the reviewed trees, not just a
   branch name. Preparing text is not delivering it. A reviewer can see a draft before any agent can.
6. **Start with new records.** No replay of old logs, import of old HTML formats or conversion in
   place. The new state lives under `raven-blood`, separate from old reviews. The human's settings
   and Git attributes are inputs, not review records. The embedding adapter speaks the supervisor's
   protocol; this does not make old pages clients of the new host.
7. **Build on the platform that runs the binary.** The initial rewrite used Bun for build scripts,
   browser tests and comparisons with Git. The release is a native program with the Wasm page and agent instructions
   inside it, not a Bun executable. Each artifact has to open a real change and write a standalone
   review with no project or runtime beside it before it is collected for signing.

## Costs

The UI build needs a source checkout in addition to the compiler. The page still needs a modern
browser, and the native program still needs Git. Blood's ownership checker has known gaps. Exercise
real processes, bound inputs, keep server access local by default, and test the optimized binary as
well as pure functions. Use the versioned compiler and sources together when changing the pin.
