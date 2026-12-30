#!/usr/bin/env bash
# The checkout's command. Build a self-contained dev binary on first use and after edits.
# Keep all build output off stdout: this command may be used for host or mcp.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
raven="$root/blood/out/dev/raven"
changed() {
  (cd "$root" && find blood/{app,contract,engine,host,cli,web/app,web/browser} \
    blood/web/build.ts blood/workspace.blood blood/package.lock skills/raven/SKILL.md scripts/raven.sh \
    -newer "$raven" -print -quit)
}
if [[ ! -x $raven ]] || [[ -n $(changed) ]]; then
  unset RAVEN_WEB_DIST
  (cd "$root" && bun blood/web/build.ts && bun blood/cli/build.ts -o "$raven") >&2
fi
exec "$raven" "$@"
