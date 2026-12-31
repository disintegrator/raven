#!/usr/bin/env bash
# Compile a development program in its own workspace, then run it from the checkout root.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
out=$root/blood/out/tools
mkdir -p "$out"
if [[ -n ${BLOOD_SRC:-} ]]; then BLOOD_SRC=$(cd "$BLOOD_SRC" && pwd); export BLOOD_SRC; fi
compile() {
  (cd tools && blood --db "$out/db" build "$1.main" -o "$out/$1") >&2
}
case ${1:-} in
  pagebuild|ship|hostcase|clitest|navtest|agenttest|panetest|webtest|returnfile|probe) tool=$1; shift ;;
  *) echo 'usage: scripts/tool.sh pagebuild|ship|hostcase|clitest|navtest|agenttest|panetest|webtest|returnfile|probe [args...]' >&2; exit 2 ;;
esac
if [[ $tool = ship && ${1:-} = release && ${2:-} != --page ]]; then
  compile pagebuild
  export RAVEN_PAGEBUILD="$out/pagebuild"
elif [[ $tool = webtest && ( $# = 0 || $1 = names ) ]]; then
  compile navtest
  export RAVEN_TEST_SERVER="$out/navtest"
fi
compile "$tool"
export RAVEN_BIN=${RAVEN_BIN:-"$root/blood/out/raven"}
# A non-interactive shell can start a background job with SIGINT ignored. The CLI tests
# exercise graceful Ctrl-C shutdown with a shell fixture, which cannot undo that itself.
if [[ $tool = clitest ]] && env --default-signal=INT true 2>/dev/null; then
  exec env --default-signal=INT "$out/$tool" "$@"
fi
exec "$out/$tool" "$@"
