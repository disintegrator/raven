# 0021 Every language raven knows a file by is coloured

Status: built, 2026-12-06. Adds to point 2 of decision 0019. Asked for by the user.

## Question

The engine coloured Go, TypeScript and JavaScript only: the three Lezer grammars it carried for
outlines. The user found shell scripts and YAML in plain text, and asked, since the colours are now
worked out by the engine, for every language the highlighter has. Lezer is not one library of every
language: it has a grammar for a dozen more (Python, Rust, Java, C and C++, PHP, CSS and Sass, HTML,
XML, JSON, YAML, Markdown), and none for shell, TOML, Dockerfile, Ruby, Kotlin, C#, Swift, SQL and the
rest. CodeMirror carries those as its older tokenisers (`@codemirror/legacy-modes`): each reads a
text a line at a time and names the style of each token.

## Decision

1. **A language with a Lezer grammar is parsed with it**, as Go and TypeScript were.
2. **Any other is read by CodeMirror's older tokeniser for it**, run by the engine with no editor
   (`core/src/syntax/stream.ts`): only `StringStream` comes with them. The style names they give,
   CodeMirror 5's and Lezer's tags both, are given as the classes Lezer's grammars give, so the
   page draws them all the same way and does not change.
3. **Names are marked to look up only in Go, TypeScript and JavaScript**: those are the languages a
   lookup can follow. In any other, a click on a name would promise what it cannot do.
4. **raven knows more files by their name**: about sixty languages, by their endings, and some
   files by their whole name (`Dockerfile`, `CMakeLists.txt`, `Gemfile`, `.bashrc`, `nginx.conf`).
   A language the person names in their settings is coloured when its name is one of these.

## What it costs

- The engine, the release binary and Paseo's plugin: about 790 KB more script (260 KB gzipped).
  The grammars are most of it: C++ 103 KB, PHP 97, Rust 83, Java 49. The page does not grow.
- A shared file carries the colours of more of its files: about as many bytes again as their text.

## Checked

- `highlight.test.ts` (`packages/core/test`): a shell script and YAML coloured, with nothing to look
  up in them; Go's names marked and Python's not; a file of each language, coloured.

## Not tried

- How each of the sixty looks: a tokeniser can colour less than a grammar would.
