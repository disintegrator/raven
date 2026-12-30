# Notes for agents

Raven is guided code review for large changes. Read the relevant decisions under `docs/decisions/`,
including 0028 (Blood) and 0029 (builds and testing), and `blood/README.md`. Before touching Blood,
read `.agents/skills/blood/SKILL.md`. Use the pinned compiler and matching upstream UI sources.

- `blood/` is the product. `contract/` in that workspace is pure and compiles natively and for Wasm.
  The engine and host are separate from the command. The page is in `blood/web/app/`, its browser
  adapters in `blood/web/browser/`. Never hand-edit `blood/out/`, `blood/web/dist/` or `dist/`.
- `tools/` is a separate Blood workspace using only the standard library. Keep build and test
  machinery out of the release. `scripts/tool.sh` builds and runs individual tools from the root.
- Run `./blood/check.sh` from the root for the browser-free gate. For just the controls and page
  model, `./blood/check.sh --ui` uses Blood's headless UI. Prefer that to a browser wherever it can
  prove the behavior. `./blood/check.sh --browser` adds real Chrome and is the CI gate. Only update
  the example contract when intended, with `./blood/check.sh --update`.
- `./scripts/build.sh` produces one release for this platform. `./scripts/raven.sh` runs the checkout.
  No package manager, JS runtime, or installed browser is required to build.
- `reference/` is the historical TypeScript app, not a dependency. Its separate `AGENTS.md` applies
  only when explicitly working on that reference. Old design experiments live in `spikes/`.
