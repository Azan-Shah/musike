#!/usr/bin/env bash
set -euo pipefail
umask 077
number=${1:?Pass the same version code as build.sh}
[[ "$number" =~ ^[1-9][0-9]{0,8}$ ]]
base=${MUSIKE_BUILD_HOME:-"$HOME/musike-apk"}
out="$base/out/$number"
test -s "$out/unsigned.apk"
test -s "$base/private/musike.p12"
test -s "$base/private/certificate.sha256"
test ! -e "$out/Musike-$number.apk"
docker run --rm -it --network none --user "$(id -u):$(id -g)" -e NUMBER="$number" \
 -v "$base/private:/keys:ro" -v "$out:/out" musike-builder:35 bash -euc '
  mkdir -p "$HOME"
  cd /out
  name="Musike-$NUMBER.apk"
  apksigner sign --ks /keys/musike.p12 --ks-key-alias musike --v4-signing-enabled false --out candidate.apk unsigned.apk
  apksigner verify --verbose --print-certs candidate.apk > verification.txt
  cat verification.txt
  actual=$(awk "/certificate SHA-256 digest:/{print \$NF;exit}" verification.txt)
  test -n "$actual" && test "$actual" = "$(cat /keys/certificate.sha256)" || exit 1
  mv candidate.apk "$name"
  sha256sum "$name" > "$name.sha256"
  sha256sum -c "$name.sha256"
'
