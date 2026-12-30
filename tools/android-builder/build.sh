#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
number=${1:?Pass a positive version code}
[[ "$number" =~ ^[1-9][0-9]{0,8}$ ]]
base=${MUSIKE_BUILD_HOME:-"$HOME/musike-apk"}
mkdir -p "$base/cache" "$base/out/$number"
out=$(realpath "$base/out/$number")
test ! -e "$out/unsigned.apk"
docker build -t musike-builder:35 tools/android-builder
docker run --rm --user "$(id -u):$(id -g)" -e NUMBER="$number" \
  -v "$PWD:/src:ro" -v "$base/cache:/cache" -v "$out:/out" musike-builder:35 bash -euc '
  mkdir -p "$HOME" /tmp/work
  cp -R /src/. /tmp/work/
  cd /tmp/work
  pnpm install --frozen-lockfile --store-dir /cache/pnpm
  pnpm typecheck
  pnpm test
  bash tools/android-builder/check.sh
  pnpm --filter @musike/web exec vite build --mode android
  grep -ql "musike-offline" web/dist/assets/*.js
  test -s web/dist/index.html
  gradle --no-daemon -p android :app:assembleRelease -PbuildNumber="$NUMBER"
  apk=android/app/build/outputs/apk/release/app-release-unsigned.apk
  unzip -p "$apk" assets/index.html | grep -q "assets/"
  zipalign -c -P 16 4 "$apk"
  cp "$apk" /out/unsigned.apk
  aapt dump badging "$apk" | head -n 5
'
