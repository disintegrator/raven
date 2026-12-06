# raven

Guided code review for large changes, with code navigation.

raven is for changes too large to read as one diff, such as the ones a coding agent hands you. It
cuts a change into the declarations it touched, lets you follow any name to its definition and its
references without leaving the review, and keeps track of what you have read. Your comments, or
your approval, go back to the agent that asked.

It runs on your machine as one program. The review opens in your browser, or as a panel in
[Paseo](https://paseo.sh).

- **Review by declaration.** The change is cut into units, one for each changed declaration: a
  function, a type, a query, a section of a document. You mark units as viewed. When the change
  moves on, a unit you viewed comes back only if it changed.
- **The diff, or the whole file.** A file opens as its diff, with the code between the changes
  folded away. One button shows the whole file instead, with every changed line still marked.
  Code is coloured in about sixty languages.
- **Code navigation inside the review.** Click a name for its definition and its references, split
  into the lines this change touched and the lines it left alone. A text search answers at once,
  and the language server follows with the precise answer. Go, TypeScript and JavaScript, Rust and
  Python are set up; your settings can add others.
- **A canvas for side trips.** Each lookup opens a pane beside the code. Panes form trees, one for
  each file you open, so every line of inquiry stays where you left it.
- **Generated files stay out of the way.** They are skipped, and each one says why. The rules are
  git attributes: `review=show` or `review=skip`.
- **Line history.** Beside each unchanged or removed line, the pull request that last changed it.
  For a declaration, the commits that shaped it.
- **Made for reviewing an agent's work.** `raven review` opens the review and waits. Your comments
  come back as Markdown, each with its file, its line and the code it is about; with no comments,
  your approval does. An MCP server offers the same to agents as tools.
- **Reviews you can hand on.** `raven share` saves a review as one HTML file that opens in any
  browser, with your comments and your side trips. `raven import` takes a reader's comments back.
- **Yours.** Everything runs on your machine, and pages are served only there, or over your
  tailnet. Language servers come from your own settings, never from the repository under review,
  and a repository's own tools run only after you allow them.
- **In Paseo too.** A plugin (`packages/paseo-plugin`) adds a Review panel to a workspace. It
  shows the same marks and comments as the page in the browser: they are kept with the review.

## Installation

With [mise](https://mise.jdx.dev):

```sh
mise use -g packslip:github.com/disintegrator/raven
```

mise picks the build for your platform and checks it against the release's signed
[packslip](https://github.com/jdx/packslip): the publisher's signature, and the digest of what it
downloaded.

Or go to the [releases page](https://github.com/disintegrator/raven/releases) and take the binary
for your platform:

| Asset | Platform |
|---|---|
| `raven-linux-x64` | Linux, x86-64 |
| `raven-linux-arm64` | Linux, arm64 |
| `raven-darwin-arm64` | macOS, Apple silicon |

Make it executable and put it on your `PATH` as `raven`:

```sh
chmod +x raven-linux-x64
mv raven-linux-x64 ~/.local/bin/raven
```

`SHA256SUMS` in the release holds the checksums. Each binary is self-contained. raven needs `git`,
and with [`gh`](https://cli.github.com) it also finds the pull request of a branch. Windows is not
supported.

Then ask for a review of the repository you are in:

```sh
raven review
```

It prints the link to the review's page and waits for your answer there.
[`docs/review-command.md`](docs/review-command.md) has the rest, and
[`docs/sharing.md`](docs/sharing.md) is about handing a review to somebody else.

## Paseo plugin

The plugin adds a Review panel to each workspace in [Paseo](https://paseo.sh) 0.17.3 or later.
Install it from npm:

```sh
paseo plugin install npm:@disintegrator/raven-paseo
```

Paseo asks you to trust the plugin. It runs unsandboxed, like every Paseo plugin: it reads the
workspace's repository with git, and starts the language servers named in your settings. Open the
panel from the Command Center (Ctrl+K) in a workspace. `paseo plugin update raven` takes a newer
release.

The package is the plugin already built, with everything it uses bundled in and a source map beside
each bundle. Every version is published from this repository's release workflow, with
[provenance](https://docs.npmjs.com/generating-provenance-statements).

`paseo plugin logs raven` shows what the plugin printed, if the panel does not load. The language
servers must be on the `PATH` of Paseo's daemon, not just your shell's. Your marks and comments are
kept in `~/.local/state/raven`, so removing the plugin does not lose them, and `raven review` sees
the same review.

To run the plugin from a checkout instead, for working on it, install the packages with
[Bun](https://bun.sh), build the review app for the panel, and install the folder:

```sh
bun install
bun run build:paseo-app
paseo plugin install ./packages/paseo-plugin
```

Paseo cannot build the review app itself, so after a change to it run `bun run build:paseo-app`
again before `paseo plugin reload raven`. A change to the plugin alone needs only the reload. When
the app has not been built, the panel says so, and what to run.

## MCP server

`raven mcp` serves raven to an agent's harness over the
[Model Context Protocol](https://modelcontextprotocol.io), on standard input and output. An agent
then asks you for a review with a tool call, and has your answer as the result.

Claude Code:

```sh
claude mcp add raven -- raven mcp                  # this project
claude mcp add --scope user raven -- raven mcp     # every project
```

A harness that reads the usual configuration file:

```json
{ "mcpServers": { "raven": { "command": "raven", "args": ["mcp"] } } }
```

| Tool | Does |
|---|---|
| `open_review` | Opens the review of a checkout and returns the link to its page |
| `wait_for_review` | Waits for your answer, and returns your comments or your approval |
| `describe_review` | Says what an open review holds: its files and the changed declarations |
| `add_inquiry` | Writes an explanation into the review: an answer, and the places that show it |

Where the harness supports MCP tasks, the wait runs in the background and the harness brings the
agent your answer. Anywhere else the call itself waits, a while at a time.

The server also bundles a skill, `raven`, which teaches an agent how to drive a review: to hand you
the link before it waits, what an answer that has not come yet means, how to act on your comments,
and what is yours alone to decide. The skill is built into the binary and offered through the MCP
Skills extension, so a harness that supports it needs nothing else.

> [!NOTE]
> Skills over MCP is a new feature. Check whether your harness supports it. If it does not,
> install the skill yourself:
>
> ```sh
> npx skills add disintegrator/raven
> ```

[`docs/mcp.md`](docs/mcp.md) has the rest: how a review goes, how long a call waits, and what
Claude Code does with a wait that runs as a task.

## Configuration

Settings are one TOML file that belongs to you: `~/.config/raven/config.toml`, on macOS too (or
`$XDG_CONFIG_HOME/raven/config.toml` when that is set). Nothing in a repository under review can
change it. With no file, the built-in settings are in use, and every key is optional. For example:

```toml
[lsp]
memory = "16GiB"                     # a budget for all language servers together
idle = "15m"                         # stop a server nobody has asked anything for this long

[lsp.servers.go]
command = ["/opt/gopls/bin/gopls"]   # which program serves a language

[web]
port = 7283                          # where review pages are served on this machine
idle = "30m"                         # the background process ends after this long unused
```

- **Language servers.** Rows for Go (`gopls`), TypeScript and JavaScript, Rust (`rust-analyzer`)
  and Python are built in; the Go and TypeScript ones are those tested against real servers. A row
  under `[lsp.servers.<name>]` changes one or adds another. Install the servers where your `PATH`
  reaches them. Without one, lookups are text searches.
- **A repository's own tools**, such as the TypeScript in its `node_modules`, run only after you
  allow them: in the review's Lookups sheet, or with `raven trust`. One answer covers the
  repository and every worktree of it.
- **Checking.** `raven config` shows the file, any mistake in it, and the servers in effect.

[`docs/settings.md`](docs/settings.md) describes every key.

### Tailscale

A review's page listens only on the machine raven runs on. When your browser is on another machine
(raven on a remote dev box, say), publish the pages over your tailnet:

```toml
[web]
tailscale = true
```

Or pass `--tailscale` to `raven review` to publish without the setting. The command then prints
both addresses:

```
raven: review of "Add widgets" (9 files, +1,249 -20 against origin/main)
  https://box.example.ts.net:7283/r/Xk3…/?t=…
    on your tailnet
  http://127.0.0.1:7283/r/Xk3…/?t=…
    on this machine
```

raven runs `tailscale serve` for as long as its background process runs, for all its pages, and
takes them down when the process ends. Only devices on your tailnet can reach them, and a page
still opens only from its link, which carries the page's key.

This needs Tailscale installed and connected on the machine raven runs on, with HTTPS enabled for
your tailnet (the `tailscale` command offers to turn it on). On Linux, your user must also be
allowed to run `tailscale serve`: `sudo tailscale set --operator=$USER`. When the pages cannot be
published, raven says why and serves them on the machine alone.

## License

[MIT](LICENSE)
