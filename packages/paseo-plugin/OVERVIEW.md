Review adds a panel for reviewing what an agent changed in a workspace: its branch against the pull
request's base (or the default branch), uncommitted work included.

When the branch does not sit directly on the default branch, the panel offers both bases, each with
its file and line counts. Examples are a pull request into another branch, or a branch built on one
that is not merged yet. Against its own base, the review shows only this branch's work; against the
default branch, it shows everything the branch would bring. Your choice is kept for the review until
the pull request moves to another base.

The change is cut into review units, one per changed declaration: a function, a type, a query, a
section of a document. You mark units as viewed. When the agent changes a unit you already viewed, it
comes back as "changed since you viewed it"; everything else stays viewed.

Generated files are skipped, and each one says why: a `linguist-generated` rule, a "Code generated ...
DO NOT EDIT" header, or the lockfile list. Rules are git attributes. Add `review=show` or
`review=skip` to `.gitattributes` (shared), `.git/info/attributes` (yours, this repository) or your
global attributes file (yours, everywhere), or edit them from the panel. Shared rules are read from the
merge base, so a change cannot hide its own files.

Click any name in the code to open a pane to the right with its definition and references, split into
lines this change touched and lines it left alone. Panes lie on a canvas as trees, one for each file
you open from the outline: opening another file starts a new tree and leaves the others in place. A lookup from a
pane carries its line of inquiry on to the right; a second lookup from the same pane starts a new line
on its own lane below. A pane stays in view on every line that grew from it, so the pane on the left
is always the one you came from. Press `m` for a map of every line: click a pane there to return to
it, or its close button to close it with everything opened from it. `h` and `l` move along a line,
`J` and `K` between lines, and `x` closes the focused pane the same way. Lookups currently come from a text search and are labelled
approximate. The file a name is clicked in narrows the search. Its
imports, and what is written before the name, tell which package or file can hold the definition. A
name from the standard library or a dependency, such as `bufio.NewScanner`, is shown as defined
outside the repository, with a link to its documentation, not matched to a same-named function in it.

Line history shows the pull request that last changed each unchanged and removed line, beside the
line; the lane's edge is brighter the newer the change. Each block of removed lines says which pull
requests added it. A declaration's History button opens the commits that shaped it, newest first,
down to the one that created it; a sweeping change, such as a rename across a thousand files, is
folded. Clicking a pull request number opens its commit: the message, who wrote it, the files it
changed, and the pull request's description, which is fetched from GitHub with the `gh` command and
cached. The Line history button in the header turns the lane off.

Comments sit under their line. Send them to an agent in the workspace, with file and line context, or
copy them as Markdown.

Review state is kept in `~/.local/state/paseo-review`, outside the repository and outside Paseo's
plugin settings. The panel runs in the desktop app and in the browser; phones show a short notice.
The plugin reads the workspace's repository with git, and reads pull requests from GitHub with `gh`,
cached in `~/.cache/paseo-review`. It writes to the repository only to change attributes files when
you add or remove a rule.
