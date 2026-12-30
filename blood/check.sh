#!/usr/bin/env bash
# ./blood/check.sh          native types, tests, lint, example, Git history and host
# ./blood/check.sh --web    also build the Wasm page, embed it and test the whole product
# ./blood/check.sh --update either, writing the example after a deliberate contract change
set -euo pipefail
if [[ -n ${BLOOD_SRC:-} ]]; then BLOOD_SRC=$(cd "$BLOOD_SRC" && pwd); export BLOOD_SRC; fi
cd "$(dirname "$0")"
update='' web=''
for arg in "$@"; do
  case $arg in
    --update) update=1 ;;
    --web) web=1 ;;
    *) echo "check.sh: no such flag: $arg (--web, --update)" >&2; exit 2 ;;
  esac
done
if [[ -n $web && ! -f ${BLOOD_SRC:-}/pkg/ui/web/js/host.js ]]; then
  echo 'check.sh: --web needs BLOOD_SRC, a checkout of github.com/anomalyco/blood at v0.0.28' >&2
  exit 2
fi

mkdir -p out
blood check
blood test
blood lint 2>&1 | tee out/lint.log
if grep -q 'lint\[' out/lint.log; then echo 'Address Blood lint findings before release.' >&2; exit 1; fi
blood build raven.example.main -o out/example
out/example > out/contract.example.json
if [[ -n $update ]]; then cp out/contract.example.json docs/contract.example.json; fi
diff docs/contract.example.json out/contract.example.json || { echo 'The contract changed: ./blood/check.sh --update' >&2; exit 1; }

export RAVEN_BIN="$PWD/out/raven"
if [[ -n $web ]]; then
  # Do not test a page built elsewhere or left behind by an earlier run.
  unset RAVEN_PAGE RAVEN_SKILL RAVEN_WEB_DIST
  bun web/build.ts --check 2>&1 | tee out/web-check.log
  if grep -q 'lint\[' out/web-check.log; then echo 'Address Blood UI lint findings before release.' >&2; exit 1; fi
  bun cli/build.ts -o "$RAVEN_BIN"
  bun ../scripts/smoke.ts "$RAVEN_BIN"
else
  blood build raven.main -o "$RAVEN_BIN"
fi
bun replay.ts
bun engine/replay.ts "$RAVEN_BIN" . 40
bun test ./host/e2e.ts ./nav/e2e.ts --timeout 60000
if [[ -n $web ]]; then
  # Give each group its own process. Several suites share fixtures, browsers and cleanup handlers.
  bun test ./test/workflow.ts ./cli/e2e.ts ./share/e2e.ts --timeout 60000
  bun test ./agent/pi.ts --timeout 60000
  bun test ./agent/mcp.ts --timeout 60000
  bun test ./web/test/page.ts ./web/test/guide.ts ./web/test/canvas.ts ./web/test/names.ts --timeout 30000
  bun test ./cli/page.ts --timeout 60000
  bun test ./share/page.ts --timeout 60000
  bun test ./agent/transport.ts --timeout 60000
  bun test ./agent/pane.ts --timeout 60000
  bun test ./agent/together.ts --timeout 60000
fi
