#!/usr/bin/env bash
# Interactive, one time only. Do not run in recorded shell sessions.
set -euo pipefail
umask 077
base=${MUSIKE_BUILD_HOME:-"$HOME/musike-apk"}
dir="$base/private"
backup=${1:?Supply the directory on a separate mounted backup volume}
test -d "$backup"
test -w "$backup"
mkdir -p "$dir"
chmod 700 "$dir"
test "$(stat -c %d "$dir")" != "$(stat -c %d "$backup")" || { echo 'Use a separate backup volume';exit 1; }
test ! -e "$backup/musike.p12.gpg"
command -v gpg >/dev/null
container=(docker run --rm -it --network none --user "$(id -u):$(id -g)" -v "$dir:/keys" musike-builder:35)
if [[ ! -e "$dir/musike.p12" ]]; then
  "${container[@]}" keytool -genkeypair -alias musike -keyalg RSA -keysize 3072 -validity 15000 \
    -keystore /keys/musike.p12 -storetype PKCS12 -dname 'CN=Musike Android'
fi
test ! -e "$dir/certificate.sha256" || { echo 'Key already initialized';exit 1; }
"${container[@]}" keytool -exportcert -alias musike -keystore /keys/musike.p12 -file /keys/public.der
export GPG_TTY=$(tty)
gpg --symmetric --cipher-algo AES256 -o "$backup/musike.p12.gpg" "$dir/musike.p12"
gpg --decrypt "$backup/musike.p12.gpg" | cmp - "$dir/musike.p12"
sha256sum "$dir/public.der" | awk '{print $1}' > "$dir/certificate.sha256"
cat "$dir/certificate.sha256"
