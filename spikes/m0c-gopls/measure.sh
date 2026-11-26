#!/usr/bin/env bash
# M0 spike (c): what does gopls cost on a gram-sized repository?
# Usage: measure.sh <checkout at the change's head> <output file>
# Each query runs the gopls CLI, which starts a fresh server, so "warm" below means a warm on-disk cache only.
set -u
REPO=$1 OUT=$(realpath -m "$2")
GO_BIN=$HOME/.local/share/mise/installs/go/1.27.4/bin      # the Go version gram pins
GOPLS=$HOME/.local/share/mise/installs/go/1.27.3/bin/gopls  # gram's Go ships no gopls, so borrow one
export PATH=$GO_BIN:$PATH GOPROXY=off GOFLAGS= GOCACHE=$(GOFLAGS= go env GOCACHE)
T=server/internal/tailnetgateway K=server/internal/k8s N=server/internal/netingress
cd "$REPO"
run() { # label, cache dir, extra env, gopls args...
  local label=$1 cache=$2 envs=$3; shift 3
  local start=$(date +%s.%N)
  local res; res=$(env XDG_CACHE_HOME=$cache $envs /usr/bin/time -f 'TIME %e %M' timeout 600 "$GOPLS" "$@" 2>&1)
  local t=$(echo "$res" | awk '/^TIME/{print $2}') rss=$(echo "$res" | awk '/^TIME/{printf "%.2f", $3/1048576}')
  local hits=$(echo "$res" | grep -c "^$REPO" || true)
  printf '%-58s %7ss %7s GiB  %3s results\n' "$label" "$t" "$rss" "$hits" | tee -a "$OUT"
  echo "$res" | grep -v '^TIME' | sed "s|$REPO/||" | sed 's/^/    /' >> "$OUT.details"
}
: > "$OUT"; : > "$OUT.details"
echo "gopls $("$GOPLS" version | head -1 | awk '{print $2}'), go $(go env GOVERSION), $(nproc) cores, $(free -g | awk '/Mem:/{print $2}') GiB RAM" | tee -a "$OUT"
C1=$(mktemp -d) C2=$(mktemp -d) C3=$(mktemp -d)
mkdir -p "$C1/go-build" "$C2/go-build" "$C3/go-build"
run "1 cold cache: implementations of NodeRuntime"           "$C1" ""                 implementation $T/runtime.go:112:6
run "2 warm cache: implementations of NodeRuntime"           "$C1" ""                 implementation $T/runtime.go:112:6
run "3 warm cache: references to Node"                       "$C1" ""                 references $T/runtime.go:95:6
run "4 warm cache: implementations of NetworkIngressProvisioner" "$C1" ""             implementation $K/network_ingress_provisioner.go:236:6
run "5 warm cache: definition of GetActiveIngressesByDNSName" "$C1" ""                definition $N/lookup.go:68:18
run "6 cold cache, GOMEMLIMIT=4GiB: implementations"         "$C2" "GOMEMLIMIT=4GiB"  implementation $T/runtime.go:112:6
run "7 cold cache, GOMEMLIMIT=2GiB: implementations"         "$C3" "GOMEMLIMIT=2GiB"  implementation $T/runtime.go:112:6
du -sh "$C1/gopls" 2>/dev/null | awk '{print "gopls disk cache after the runs: " $1}' | tee -a "$OUT"
rm -rf "$C1" "$C2" "$C3"
echo done | tee -a "$OUT"
