#!/usr/bin/env bash
# Set up a pinned compiler and matching UI sources on an ephemeral GitHub-hosted runner.
# For a development machine see blood/README.md. Nothing here installs into a home directory.
set -euo pipefail
: "${GITHUB_PATH:?Only for Actions}" "${GITHUB_ENV:?Only for Actions}" "${RUNNER_TEMP:?Only for Actions}"
version=0.0.28
commit=c3b7430d145ebedb7248e0b92a86780d14c8c211
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-x86_64; sha=6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b ;;
  Linux-aarch64) platform=linux-arm64; sha=657610f36a2c0b04148a651f2f1308f58ef304e11f2991a4b7e0ad2207db1bce ;;
  Darwin-arm64) platform=macos-arm64; sha=67037f4b13d6e8eacfd9f320dac2a02f9f6fe393263bed06d02ba281db2d9ee1 ;;
  *) echo 'No Blood toolchain for this runner' >&2; exit 1 ;;
esac

if [[ $platform = macos-* ]]; then
  brew install llvm lld
  cc="$(brew --prefix llvm)/bin/clang"
  ld="$(brew --prefix lld)/bin/wasm-ld"
else
  sudo apt-get update -qq
  sudo apt-get install -y --no-install-recommends clang-18 lld-18
  cc=/usr/bin/clang-18
  ld=/usr/bin/wasm-ld-18
fi
"$cc" --version
"$ld" --version

umask 077
dir=$(mktemp -d "$RUNNER_TEMP/raven-blood.XXXXXXXX")
archive="blood-$version-$platform.tar.gz"
curl --fail --location --silent --show-error --retry 3 --max-time 180 --proto '=https' \
  "https://github.com/anomalyco/blood/releases/download/v$version/$archive" -o "$dir/$archive"
(cd "$dir" && printf '%s  %s\n' "$sha" "$archive" | shasum -a 256 -c - && tar -xzf "$archive")
"$dir/blood" --version

# The UI is not in the release. Check the tag against the same commit as the native package lock.
git clone --quiet --depth 1 --branch "v$version" https://github.com/anomalyco/blood.git "$dir/source"
test "$(git -C "$dir/source" rev-parse HEAD)" = "$commit"
(cd blood && "$dir/blood" pkg fetch)
printf '%s\n' "$dir" >> "$GITHUB_PATH"
printf '%s\n' "BLOOD_SRC=$dir/source" "BLOOD_CC=$cc" "BLOOD_WASM_LD=$ld" BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1 >> "$GITHUB_ENV"
