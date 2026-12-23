#!/usr/bin/env bash
# Applies the app change and, when given a packed library, points the workspace at it.
set -euo pipefail
here="$(dirname "$0")"
git apply --whitespace=nowarn "$here/app.patch"
if [ $# -gt 0 ]; then
  old="$(basename apps/mobile/deps/react-native-enriched-markdown-*.tgz)"
  new="$(basename "$1")"
  hash() { printf 'sha512-%s' "$(openssl dgst -sha512 -binary "$1" | base64 -w0)"; }
  before="$(hash "apps/mobile/deps/$old")"
  after="$(hash "$1")"
  grep -qF "$before" pnpm-lock.yaml
  sed -i "s|$before|$after|" pnpm-lock.yaml
  sed -i "s|${old//./\\.}|$new|g" apps/mobile/package.json pnpm-workspace.yaml pnpm-lock.yaml apps/mobile/deps/README.md
  rm "apps/mobile/deps/$old"
  cp "$1" "apps/mobile/deps/$new"
fi
