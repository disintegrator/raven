#!/usr/bin/env bash
# Everything that has to hold before a change to Raven in Blood is done.
# Needs Blood 0.0.28 (`toolchain` in workspace.blood), Clang 16+, Git and Bun.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
blood check
blood test
blood lint
blood build raven.main -o out/raven
blood build raven.example.main -o out/example
if [ "${1:-}" = --update ]; then out/example > docs/contract.example.json; fi
out/example | diff docs/contract.example.json - || { echo 'The contract changed: ./check.sh --update' >&2; exit 1; }
bun replay.ts
