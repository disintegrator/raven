#!/usr/bin/env bash
# Everything that has to hold before a change to Raven in Blood is done.
#   ./check.sh             the native program, against its tests and Git
#   ./check.sh --web       that, then the review page: its build, and Chrome on the host just built
#   ./check.sh --update    either, after changing the contract on purpose: rewrites its example
# What each needs is in README.md.
set -euo pipefail
cd "$(dirname "$0")"
update='' web=''
for arg in "$@"; do
  case $arg in
    --update) update=1 ;;
    --web) web=1 ;;
    *) echo "check.sh: no such flag: $arg (--web, --update)" >&2; exit 2 ;;
  esac
done
if [ -n "$web" ] && [ ! -f "${BLOOD_SRC:-}/pkg/ui/web/js/host.js" ]; then
  echo 'check.sh: --web needs BLOOD_SRC, a checkout of github.com/anomalyco/blood at v0.0.28' >&2
  exit 2
fi

mkdir -p out
blood check
blood test
blood lint
blood build raven.main -o out/raven
blood build raven.example.main -o out/example
if [ -n "$update" ]; then out/example > docs/contract.example.json; fi
out/example | diff docs/contract.example.json - || { echo 'The contract changed: ./check.sh --update' >&2; exit 1; }
bun replay.ts
bun engine/replay.ts out/raven . 40
RAVEN_BIN="$PWD/out/raven" bun test ./host/e2e.ts

if [ -n "$web" ]; then
  bun web/build.ts --check
  bun test ./web/test/page.ts --timeout 15000
fi
