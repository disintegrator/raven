# Raven

Raven is a guided code review for changes too large to read as one diff. Review a declaration at a
time, follow a name into unchanged code, and ask an agent to explain a decision where it matters.
Your comments, questions or approval go back to the agent that asked.

Raven runs on your machine as **one native Blood program**. Its review page is written in Blood,
compiled to WebAssembly and bundled with the program. The browser displays selectable code. There is
no Bun, Node, compiler, cloud account or source checkout of Raven needed to run the binary.

**This is the Blood rewrite.** Build it here; an older published release is not this version. It
starts new reviews under `$XDG_STATE_HOME/raven-blood` (normally `~/.local/state/raven-blood`). It
neither migrates nor overwrites the TypeScript version's reviews. Keep old shared files with the
version that wrote them if you want to import comments from them.

## Try it

Follow [the build setup](blood/README.md) for Blood **0.0.28**, its matching UI source checkout,
Clang and `wasm-ld`. Then, from this repository:

```sh
./scripts/raven.sh serve --base main --no-open --no-pr --no-tailscale
```

Open the link it prints. Ctrl-C ends that server. `./scripts/build.sh` makes a standalone program for
this machine in `dist/`. Put it on your PATH as `raven`, or substitute its path in the examples.

| Program | Platform |
| --- | --- |
| `dist/raven-linux-x64` | Linux x86-64, glibc |
| `dist/raven-linux-arm64` | Linux arm64, glibc |
| `dist/raven-darwin-arm64` | macOS 15 or newer, Apple silicon |

Once the rewrite is [released](https://github.com/disintegrator/raven/releases), the signed
packslip and `SHA256SUMS` will cover the three binaries. Until then, build from source.

Use Git 2.44 or newer. The GitHub CLI (`gh`) is optional: it finds the pull request for a checked-out
branch. `--no-pr` skips that for `review` and `serve`. The page listens locally by default. Treat a
review link as a password. [Serving the page and optional Tailscale access](blood/docs/cli.md).

## Review a change

```sh
raven review                         # open a page and wait for the answer
raven review ../feature --base main  # where the branch left main, including local edits
raven review --base main --head HEAD # committed work only
raven review --no-wait               # just give me the link
raven summary                        # what changed, and what the rules left out
raven background                     # what's still open
raven background stop                # stop serving those pages
```

- **Start with the outline.** Review by declaration, or by file when Raven can't split one confidently.
  Mark what you've read. If the code changes, the mark reopens and you can see what changed since.
  Generated files say why they're skipped. The change's own new Git attributes can't hide its files.
- **Walk an explanation.** An agent can write a summary with stops in the code, including unchanged
  files. Ask a follow-up under a note or its summary. An agent can fold lines with a reason; you can
  unfold them, show the diff or read the whole file.
- **Follow a name.** A panel opens beside the code. Keep going from there, or branch out from the
  original panel. Text search answers first; a language server can refine it. Open history to see
  which commits shaped those lines. Press **M** for the map, **?** for the keys.
- **Answer deliberately.** A draft is private from agent tools. Sending is separate from writing, and
  an answer waiting for an agent can be withdrawn. Raven checks that an approval still matches the
  code before handing it over. The command prints the answer as Markdown, or `--json` as a record.

[Command guide](blood/docs/cli.md) · [The page](blood/web/README.md) · [Git and code](blood/docs/engine.md)

### Language servers and settings

`raven config` shows the effective settings and any mistakes. Put settings in
`$XDG_CONFIG_HOME/raven/config.toml` (normally `~/.config/raven/config.toml`), or name another file
in `RAVEN_CONFIG`. Go, JavaScript/TypeScript, Rust and Python have built-in server choices. Raven
doesn't install them. It asks before running repository-installed tools and built-in servers known to run
project code. Custom server commands you configure can start without asking. Allow only repositories
you trust. Use `raven trust --revoke` to take permission back,
or `RAVEN_LSP=off` to skip language servers. [Settings and trust](blood/docs/nav.md).

## Work with an agent

Run `raven mcp` over standard input and output, for example with this MCP configuration:

```json
{ "mcpServers": { "raven": { "command": "raven", "args": ["mcp"] } } }
```

The agent can open a review, give you its link, explain a change, and wait for comments, questions
or approval. Where the client supports MCP tasks the wait can be a background task. The program
bundles the [Raven skill](skills/raven/SKILL.md). The agent tools can't approve, see unsent drafts
or authorize a repository. This is a limit on the tools, not a sandbox for a shell running as you.

**Pi Roam:** `raven host` runs a review in the foreground for a pane owned by another program. The
Regolith Raven plugin speaks its protocol, but **its frame policy must allow Wasm**. See the
[patch and test instructions](blood/docs/agents.md#pi-roam) before switching the pane to this binary.
The patch adds `'wasm-unsafe-eval'`, not general JavaScript evaluation. It is not applied by Raven.

[Agents and embedding](blood/docs/agents.md) · [Direct host](blood/docs/host.md) · [Wire format](blood/docs/contract.md)

## Hand a review to somebody else

```sh
raven share --out ~/review.html
raven import ~/Downloads/review-with-comments.html
```

The file opens offline. Its reader can write comments and save a copy to send back. **It contains
source code**, including both sides of shown files and context from open panels. Check what you
share; Raven does not scan for secrets. Import reads data without executing the file, keeps your
comments separate and ignores duplicates. [Sharing and import](blood/docs/sharing.md).

## Development

```sh
./blood/check.sh --ui       # page model and real controls, no browser or Wasm build
./blood/check.sh            # build and test the program, including the UI, without a browser
./blood/check.sh --browser  # also exercise the packaged page in Chrome, as CI does
```

Raven's build and test tools are written in Blood. No JavaScript runtime or package install is
needed. The [TypeScript reference](reference/README.md) is a separate workspace, not a dependency.

[Build and test](blood/README.md) · [Release process](docs/releasing.md) · [Why Blood](docs/decisions/0028-raven-in-blood.md)

The old [Paseo plugin](docs/decisions/0025-no-paseo-plugin.md) remains discontinued. Use MCP instead.

[MIT](LICENSE). Release builds include Blood's license and third-party notices.
