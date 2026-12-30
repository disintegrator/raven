# Raven in Blood

The rewrite. So far: reading a change out of Git, and what the parts will say to each other
(`docs/contract.md`). The Raven that works is still the one in `packages/`.

Needs Blood 0.0.28 (`workspace.blood` and `package.lock` pin it and its packages together), Clang 16+,
Git 2.44+, and Bun for the check against Git.

```sh
cd blood
./check.sh             # types, tests, lint, builds, the example, and the last 40 commits against Git
./check.sh --update    # the same, after changing the contract on purpose: rewrites the example
blood test             # while working
blood build raven.main -o out/raven

out/raven snapshot                               # HEAD to the working files, as JSON
out/raven snapshot --base HEAD~3 --head HEAD     # two commits, exactly
out/raven snapshot --overview --repo ../other    # without the text
```

| Folder | Package | Holds |
| --- | --- | --- |
| `contract/` | `raven.contract` | The types on the wire. No I/O, so it builds for Wasm too |
| `engine/` | `raven.engine` | Git to snapshot. `Source` is the seam: `Source.Git` for real, a made-up change in tests |
| `app/` | `raven` | The `raven` command, and `raven.example.main`, which writes `docs/contract.example.json` |

To come, each a package of its own that names `raven.contract`: `host/` (`raven.host`) and `web/`
(`raven.web`). `workspace.blood` and `package.lock` are shared: one person changes them at a time.
