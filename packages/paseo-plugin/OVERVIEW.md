Raven adds a Review panel for reviewing what an agent changed in a workspace: its branch against the pull
request's base (or the default branch), uncommitted work included.

When the branch does not sit directly on the default branch, the panel offers both bases, each with
its file and line counts. Examples are a pull request into another branch, or a branch built on one
that is not merged yet. Against its own base, the review shows only this branch's work; against the
default branch, it shows everything the branch would bring. Your choice is kept for the review until
the pull request moves to another base.

The change is cut into review units, one per changed declaration: a function, a type, a query, a
section of a document. You mark units as viewed. When the agent changes a unit you already viewed, it
comes back as "changed since you viewed it"; everything else stays viewed.

A file opens as its diff: the changed lines, with three lines around each and the rest folded away.
**File**, in the header of the file's pane, shows the whole file instead, with every changed line
still marked as added or removed; **Diff** folds it again, and `f` goes from one to the other. You
keep your place: the line at the top of the view stays there. The choice is one for every file, and
stays as you walk them. Opening one folded run, or finding a line inside one, shows the whole of
that file only, until you choose again.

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
it, or its close button to close it. `h` and `l` move along a line, `J` and `K` between lines, and
`x` closes the focused pane. A close takes one pane: what was opened from it stays and moves one step
in. Hold Shift (`Shift+x`, or Shift with a close button) to close everything opened from it too. A
pane is as wide as half the view, two thirds of it or all of it: `1/2`, `2/3` and `1/1` in its
header, or `w` for the next width.

A lookup is answered twice. A text search answers at once and is labelled approximate. The file a
name is clicked in narrows the search: its imports, and what is written before the name, tell which
package or file can hold the definition. Then the language server for that file answers, and its
answer takes the first one's place, labelled precise: the right definition among same-named ones,
what the name is, and for an interface the types that implement it, split into those this change
touched and those it left alone. A name from the standard library or a dependency, such as
`bufio.NewScanner`, is shown as defined outside the repository, with a link to its documentation
and, from the language server, its source.

Language servers start when the review opens. Go (`gopls`), TypeScript and JavaScript, Rust and
Python work when their server is installed where Paseo's daemon can find it; the Lookups button in
the header says how each stands and why one could not be used. A server holds a whole project in
memory (gopls on a large Go module, about 11 GiB), so all of them together are kept within a budget
and stopped when idle. Which program serves which files is set in your own settings file,
`~/.config/raven/config.toml` (`docs/settings.md` in the repository describes it). A repository
under review cannot change it. A repository's own installed tools, such as the TypeScript in its
`node_modules`, are not run until you allow them: when a server is missing and the repository has
its own, Lookups asks, and one answer covers the repository and every worktree of it. The answer
is kept in `~/.local/state/raven`, so it outlives the plugin. A server reads the
files on disk, so it is asked only when the review is of what is checked out; removed lines are
always looked up by text search.

Line history shows the pull request that last changed each unchanged and removed line, beside the
line; the lane's edge is brighter the newer the change. Each block of removed lines says which pull
requests added it. A declaration's History button opens the commits that shaped it, newest first,
down to the one that created it; a sweeping change, such as a rename across a thousand files, is
folded. Clicking a pull request number opens its commit: the message, who wrote it, the files it
changed, and the pull request's description, which is fetched from GitHub with the `gh` command and
cached. The Line history button in the header turns the lane off.

Lines of inquiry can be written out to explain the change: a question, its answer in a few
sentences, and the places in the code that show it, each with a note. They are listed at the top of
the outline; click one to walk it as a line of panes, each note under the lines it is about. An
agent writes them through raven's MCP server, when asked how something works. You add your own
with **Keep as a note** where you would write a comment. A note explains: it is not a comment, and
is never sent. One whose lines have changed since says so.

Comments sit under their line. Send them to an agent in the workspace, with file and line context, or
copy them as Markdown.

Review state is kept in `~/.local/state/raven`, outside the repository and outside Paseo's
plugin settings. The panel runs in the desktop app and in the browser; phones show a short notice.
The plugin reads the workspace's repository with git, and reads pull requests from GitHub with `gh`,
cached in `~/.cache/raven`. It writes to the repository only to change attributes files when
you add or remove a rule. It starts the language servers named in your settings, in the workspace's
folder, and stops them when the plugin stops.
