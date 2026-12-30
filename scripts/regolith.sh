#!/usr/bin/env bash
# Optional interop check. Run Regolith's own Node suite in a disposable copy, not a live Pi.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
: "${REGOLITH:?Set REGOLITH to a trusted Regolith checkout with its dependencies installed}"
source_tree=$(cd "$REGOLITH" && pwd)
export RAVEN_BIN=${RAVEN_BIN:-"$root/blood/out/raven"}
[[ $RAVEN_BIN = /* && -x $RAVEN_BIN ]] || { echo 'RAVEN_BIN must name a built Raven by absolute path' >&2; exit 2; }
[[ -d $source_tree/node_modules/@earendil-works/pi-roam ]] || { echo 'Missing Regolith dependencies' >&2; exit 2; }
if [[ -n ${RAVEN_TEST_SHOTS:-} ]]; then export PICTURES=$RAVEN_TEST_SHOTS; fi
copy=$(mktemp -d /tmp/raven-regolith.XXXXXXXX)
trap 'rm -rf "$copy"' EXIT
cd "$copy"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
mkdir plugins
cp -R "$source_tree/plugins/raven" plugins/
cp -R "$source_tree/shared" "$source_tree/package.json" "$source_tree/package-lock.json" "$source_tree/tsconfig.json" .
if [[ -n $(find plugins shared package.json package-lock.json tsconfig.json -type l -print -quit) ]]; then
  echo 'Refusing links back out of the copied Regolith sources' >&2
  exit 2
fi
ln -s "$source_tree/node_modules" node_modules
git init -q --template=
# Use the plugin's harness with a fresh checkout and session for our additional case.
sed '/^it(/,$d' plugins/raven/test/roam.test.ts > plugins/raven/test/blood.test.ts
git apply "$root/blood/agent/regolith-csp.patch" "$root/blood/agent/regolith-review.patch"
node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-concurrency=1 --test-reporter=spec --test-timeout=60000 'plugins/raven/test/*.test.ts' | tee result.log
grep -Fq '✔ leaves nothing of a real Raven when the session' result.log
grep -Fq '✔ is explained by the agent, commented on, and sent once the person agrees' result.log
