import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highlight, highlights } from '../src/syntax/highlight.ts';
import { languageOf } from '../src/triage/classify.ts';

/** Each coloured piece of a text, as `text=classes`, with `*` on a name that can be looked up. */
function pieces(language: string, text: string): string[] {
  const t = highlight(language, text);
  assert.ok(t, `${language} has colours`);
  const out: string[] = [];
  text.split('\n').forEach((line, i) => {
    const runs = t.lines[i]!;
    let at = 0;
    for (let k = 0; k < runs.length; k += 3) {
      at += runs[k]!;
      const cls = runs[k + 2]!;
      out.push(`${line.slice(at, at + runs[k + 1]!)}=${t.classes[cls >> 1]}${cls & 1 ? '*' : ''}`);
      at += runs[k + 1]!;
    }
  });
  return out;
}

test('a shell script is coloured, though Lezer has no grammar for it, and nothing in it is a name to look up', () => {
  const got = pieces('shell', '#!/bin/sh\nif [ -z "$IMAGE" ]; then\n  echo "no image" >&2; exit 1\nfi');
  for (const want of ['#!/bin/sh=tok-meta', 'if=tok-keyword', '"no image"=tok-string', 'exit=tok-keyword', '1=tok-number', 'fi=tok-keyword']) assert.ok(got.includes(want), `${want} in ${got.join('  ')}`);
  assert.ok(got.every((p) => !p.endsWith('*')));
  assert.equal(highlight('shell', 'a\n\nb')!.lines.length, 3, 'a line for every line, blank ones too');
});

test("YAML is coloured by Lezer's grammar: its keys, and its comments", () => {
  const got = pieces('yaml', 'name: build\non:\n  push: { branches: [main] } # all');
  for (const want of ['name=tok-propertyName tok-definition', 'branches=tok-propertyName tok-definition', '# all=tok-comment']) assert.ok(got.includes(want), `${want} in ${got.join('  ')}`);
  assert.ok(got.every((p) => !p.endsWith('*')));
});

test('names are marked to look up only where a lookup can follow them: Go, and not Python', () => {
  assert.ok(pieces('go', 'package a\nfunc F(n int) {}').includes('F=tok-variableName tok-definition*'));
  assert.ok(pieces('python', 'def f(x):\n    return x').includes('f=tok-variableName tok-definition'));
});

test('every language raven knows a file by is coloured, but go.mod; and a name that is not a language is not', () => {
  const samples: Record<string, string> = {
    'a.py': 'x = 1', 'a.rs': 'fn main() {}', 'A.java': 'class A {}', 'a.c': 'int x;', 'a.cpp': 'int x;', 'a.php': '<?php $x = 1;',
    'a.css': 'a { color: red }', 'a.scss': '$x: 1;', 'a.sass': '$x: 1', 'a.html': '<p>x</p>', 'a.xml': '<a/>', 'a.json': '{"a": 1}',
    'a.md': '# A', 'a.toml': 'a = 1', 'Dockerfile': 'FROM x', 'a.rb': 'def a; end', 'a.kt': 'fun a() {}', 'a.cs': 'class A {}',
    'a.swift': 'func a() {}', 'a.sql': 'select 1', 'a.proto': 'message A {}', 'a.lua': 'local a = 1', 'a.pl': 'my $a = 1;',
    'a.r': 'a <- 1', 'a.hs': 'a = 1', 'a.scala': 'val a = 1', 'a.dart': 'var a = 1;', 'build.gradle': 'apply plugin: "x"',
    'a.ps1': '$a = 1', 'a.erl': 'a() -> 1.', 'a.clj': '(def a 1)', 'a.jl': 'a = 1', 'a.elm': 'a = 1', 'a.ml': 'let a = 1',
    'a.fs': 'let a = 1', 'a.cr': 'a = 1', 'a.tcl': 'set a 1', 'a.pas': 'begin end.', 'a.vb': 'Dim a', 'a.f90': 'program a',
    'a.sv': 'module a; endmodule', 'a.vhd': 'entity a is end;', 'a.coffee': 'a = 1', 'a.hx': 'var a = 1;', 'a.styl': 'a\n  color red',
    'a.pug': 'p x', 'a.j2': '{{ a }}', 'a.scm': '(define a 1)', 'a.lisp': '(defun a ())', 'a.feature': 'Feature: a',
    'a.ini': 'a = 1', 'CMakeLists.txt': 'project(a)', 'a.diff': '+a', 'a.less': '@a: 1;', 'nginx.conf': 'server { listen 80; }',
    '.bashrc': 'export A=1', 'a.mm': 'int a;', 'a.yaml': 'a: 1', 'a.ts': 'let a = 1', 'a.go': 'package a',
  };
  for (const [path, text] of Object.entries(samples)) {
    const language = languageOf(path);
    assert.ok(highlights(language), `${path} (${language}) is coloured`);
    assert.ok(highlight(language, text)!.lines[0]!.length > 0, `${path} has a coloured piece`);
  }
  assert.equal(highlights(languageOf('go.mod')), false);
  assert.equal(languageOf('a.constructor'), undefined);
  assert.equal(highlights('toString'), false);
  assert.equal(highlight('toString', 'x'), undefined);
});
