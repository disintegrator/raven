# The engine

`raven.engine` reads a change out of a repository and answers what a reviewer asks about it. It runs no
code of the checkout and writes nothing to it, but for a rule the reviewer adds. `docs/contract.md` says
what it gives; this is how it decides, and where it stops.

Three services are the way in: `Source` (a change, and whether it still is the same), `Code` (everything
else about the repository) and `Nav` ([language servers](nav.md)). `Source.Git` and `Code.Live` are the real
ones. What needs no repository is plain functions: `lookup`, `colored`, `diff_texts`, `markdown`, `diagram`.

## What is compared

`Target` names a folder, and maybe a base and a head.

| Head | |
| --- | --- |
| none, `:worktree` | The working files: tracked, and untracked ones that are not ignored |
| `:staged` | The index |
| `HEAD`, or any revision | What is committed |

The change starts at the **merge base**: where head left the base. Without a base it is the default branch:
origin's `HEAD`, else `origin/main`, `origin/master`, `main`, `master`, else `HEAD`. A named base that is not
here, or shares no history, is a fault; with `base_optional` it is said in `base_note` and the default is
used. `Code.bases` offers the others worth looking at: the branch this one builds on, and `HEAD`.

A review is named by the repository and the branch, or the commit when there is no branch. So another base,
only what is committed, or another worktree with `--head` keep the marks and comments.

**Nothing uses the network** but `Code.pull_request` and `Code.branch_pull_request`, which run `gh` as
whoever uses it, for up to 15 seconds. No other operation calls them. They need origin to be on github.com.

## What is shown

For each file, the first of these that has a say:

1. The reviewer's choice for this review (`Target.overrides`).
2. The attribute `review=show` or `review=skip`.
3. The attribute `linguist-generated`, set or unset.
4. A line near the top that says it is generated: `Code generated … DO NOT EDIT.`, `@generated` and the like.
5. A lockfile's name.
6. It is shown.

An attribute is looked for in `.git/info/attributes`, then in the `.gitattributes` files, then in the
person's own global file. The `.gitattributes` are read **at base**, so a change can't hide its own files; what
its edits would do is in `Change.rules_would`. Git matches the patterns itself. `File.decided` says what
decided, with the file and line of the rule.

`add_rule` and `remove_rule` write the first and the last of those files, never `.gitattributes`. Taking a
rule out leaves what else its line says. The global file may be a link; `.git/info/attributes` may not lead out
of the repository.

A skipped file has no text in the snapshot, and one unit. Its lines are counted, unless a side is over 2 MiB.
`Code.file_text` still reads it when asked.

## Declarations and names

| Language | Cut into |
| --- | --- |
| Go | Functions, methods, types; a `const` or `var` group is one |
| TypeScript, JavaScript, with JSX | Functions, classes, interfaces, types, enums, namespaces, variables, `test(…)` calls |
| Blood | Everything at the top, with `Type.method`, `impl`, `test` and `prop` |
| Rust | Items, and those in an `impl` or `mod` as `Type::new`, `tests::works` |
| Python | Functions, classes, methods (`C.f`), and names given a value at the top. `if` blocks are the rest |
| SQL | `sqlc` queries by name; without any, each `CREATE` |
| Markdown | Sections. Headings that repeat go by the one above: `1.2 / Fixed` |

Every other file is one unit, and so is one that can't be followed. `lookup` finds names in the first six by
what is code, and in others by whole words. `Code.look_everywhere` reads the files that did not change as well:
at most 400, the same folder first, and 16 MiB. From Go it finds the `sqlc` query of that name first. It
goes by text: `Nav` gives exact answers.

Colours are given for about 60 languages, up to 1 MiB a text and 4,000 bytes a line.

## Files and history

- `excerpt`, `file_text`, `file_texts`: a file of the change as the snapshot has it, any other tracked file from
  the base's tree. So an ignored file, a path that leads out, and a newer version can't be read. A link is
  given as where it leads.
- `blame`, `line_history`: at base, by the path the file had there. Changes of white space are passed over, and
  so are commits in `.git-blame-ignore-revs` at base. 50 commits of history, 60 seconds.
- `commit`, `commit_file`: against the first parent, 200 files listed. GitHub addresses are made from the
  owner's and the repository's names, never from the remote as written, which may hold a password.

## Markdown and diagrams

`markdown` gives pieces to make elements from. HTML in it is text, an image is a link, and a link is `http:`,
`https:`, `mailto:`, a fragment or a path. Anything else keeps its text and leads nowhere. Past 256 KiB, or
40,000 pieces, the source is shown as it is.

`diagram` draws Mermaid's **flowcharts, sequence, state, class, entity relationship and pie diagrams**, as
shapes in the page's colours. Others (Gantt, mind maps, Git graphs, timelines) are refused with a sentence, and
the page shows the source. `click` and links in a diagram do nothing. `check_markdown` says before
anything is kept whether every diagram draws.

## Tests

```sh
(cd blood && blood test raven.engine)
./scripts/tool.sh probe replay 40    # compare against Git; optionally add a checkout path after the count
```

Run from the root. Replay uses the built `blood/out/raven` or the absolute path in `RAVEN_BIN`.
