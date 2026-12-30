#!/usr/bin/env bash
# A standalone binary, its notices and its checksum, for the machine running this command.
set -euo pipefail
exec "$(dirname "$0")/tool.sh" ship release "$@"
