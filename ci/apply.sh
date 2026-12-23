#!/usr/bin/env bash
# Applies the app change and, when given a packed library, points the workspace at it.
set -euo pipefail
git apply --whitespace=nowarn ci/app.patch
if [ $# -gt 0 ]; then
  old="$(basename apps/mobile/deps/react-native-enriched-markdown-*.tgz)"
  new="$(basename "$1")"
  grep -rlF "$old" apps/mobile/package.json pnpm-workspace.yaml apps/mobile/deps/README.md | xargs sed -i "s/${old//./\\.}/$new/g"
  rm "apps/mobile/deps/$old"
  cp "$1" "apps/mobile/deps/$new"
fi
