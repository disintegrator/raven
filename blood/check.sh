#!/usr/bin/env bash
# From the checkout: ./blood/check.sh              full build and tests, no browser
#                    ./blood/check.sh --ui         only the Blood UI, no browser or Wasm compiler
#                    ./blood/check.sh --native     native host and engine only, no UI sources
#                    ./blood/check.sh --browser    also exercise the actual page in Chrome
set -euo pipefail
if [[ -n ${BLOOD_SRC:-} ]]; then BLOOD_SRC=$(cd "$BLOOD_SRC" && pwd); export BLOOD_SRC; fi
cd "$(dirname "$0")/.."
mode=full update=''
for arg in "$@"; do
  case $arg in
    --update) update=1 ;;
    --ui|--native|--browser|--web)
      if [[ $mode != full ]]; then echo 'check.sh: choose a single suite' >&2; exit 2; fi
      mode=${arg#--} ;;
    *) echo 'usage: ./blood/check.sh [--native|--ui|--browser] [--update]' >&2; exit 2 ;;
  esac
done
if [[ $mode != native && ! -f ${BLOOD_SRC:-}/pkg/ui/web/js/host.js ]]; then
  echo 'check.sh: set BLOOD_SRC to a checkout of github.com/anomalyco/blood at v0.0.28, or use --native' >&2
  exit 2
fi
out=$PWD/blood/out
mkdir -p "$out/tools"
unset RAVEN_PAGE RAVEN_SKILL RAVEN_WEB_DIST
export RAVEN_BIN="$out/raven"
tool=scripts/tool.sh
strict_lint() {
  local log=$1
  shift
  "$@" 2>&1 | tee "$log"
  if grep -q 'lint\[' "$log"; then echo 'Address Blood lint findings before release.' >&2; exit 1; fi
}
if [[ $mode = ui ]]; then
  if [[ $update ]]; then echo 'check.sh: --ui does not write the contract' >&2; exit 2; fi
  strict_lint "$out/web-check.log" "$tool" pagebuild --test
  exit
fi
(
  cd tools
  blood --db "$out/tools/db" check
  blood --db "$out/tools/db" test
  strict_lint "$out/tools/lint.log" blood --db "$out/tools/db" lint
)
(
  cd blood
  blood check
  blood test
  strict_lint out/lint.log blood lint
  blood build raven.example.main -o out/example
  out/example > out/contract.example.json
  if [[ $update ]]; then cp out/contract.example.json docs/contract.example.json; fi
  diff docs/contract.example.json out/contract.example.json || { echo 'The contract changed: ./blood/check.sh --update' >&2; exit 1; }
  if [[ $mode = native ]]; then blood build raven.main -o "$RAVEN_BIN"; fi
)
if [[ $mode != native ]]; then
  strict_lint "$out/web-check.log" "$tool" pagebuild --check
  "$tool" ship embed -o "$RAVEN_BIN"
  "$tool" probe smoke
fi
"$tool" probe replay 40
"$tool" hostcase
"$tool" navtest
if [[ $mode != native ]]; then
  "$tool" hostcase workflow
  "$tool" clitest
  "$tool" returnfile
  "$tool" agenttest
  "$tool" agenttest mcp
fi
if [[ $mode = browser ]]; then
  "$tool" webtest driver
  "$tool" webtest
  "$tool" clitest browser
  "$tool" returnfile browser
  "$tool" panetest
fi
