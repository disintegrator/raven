#!/usr/bin/env bash
# The checkout's command. Keep build messages off the host and MCP protocols on stdout.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
raven="$root/blood/out/dev/raven"
changed() {
  (cd "$root" && find blood/{app,contract,engine,host,web/app,web/browser} tools/{ship,pagebuild} \
    blood/workspace.blood blood/package.lock skills/raven/SKILL.md tools/workspace.blood scripts/{tool,raven}.sh \
    -newer "$raven" -print -quit)
}
if [[ ! -x $raven ]] || [[ -n $(changed) ]]; then
  unset RAVEN_WEB_DIST
  "$root/scripts/tool.sh" pagebuild >&2
  "$root/scripts/tool.sh" ship embed -o "$raven" >&2
fi
exec "$raven" "$@"
