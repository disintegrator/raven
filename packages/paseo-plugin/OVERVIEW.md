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
lines this change touched and lines it left alone. Each lookup from that pane opens another pane, so
your trail stays laid out left to right, and nothing already open is resized. Lookups currently come
from a text search and are labelled approximate. The file a name is clicked in narrows the search. Its
imports, and what is written before the name, tell which package or file can hold the definition. A
name from the standard library or a dependency, such as `bufio.NewScanner`, is shown as defined
outside the repository, with a link to its documentation, not matched to a same-named function in it.

Comments sit under their line. Send them to an agent in the workspace, with file and line context, or
copy them as Markdown.

Review state is kept in `~/.local/state/paseo-review`, outside the repository and outside Paseo's
plugin settings. The panel runs in the desktop app and in the browser; phones show a short notice.
The plugin reads the workspace's repository with git and writes only to attributes files when you add
or remove a rule.
