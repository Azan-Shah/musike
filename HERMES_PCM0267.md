# Musike Android • PCM0267 build and signing

Hand this guide and both source files to Hermes. This guide applies only to the Android package. Old web deployment instructions and historic checksums in the fork do not apply to this build.

## Scope

Use Ubuntu host PCM0267, an isolated directory and disposable Docker containers. Build only the supplied source. No Git operations, commits, pushes, server builds for deployment, production restarts, .env inspection, API calls, OTPs, live logins, Cloudflare changes or public uploads. The owner performs all live app actions. Report source differences and keep the ZIP as the baseline. Do not merge changes from production. The APK connects directly to https://music.machan.live and has no demo selector.

## 1. Verify and compare

Use an unprivileged Docker-capable account with Python 3, unzip, GnuPG, a terminal and outbound access to Docker Hub, npm, Google Android SDK, Google Maven, Maven Central and Gradle repositories. Confirm applicable Android SDK licences are accepted by the operator before using the automated SDK installer. Keep the working folder separate from production, signing material and backup. Check available RAM and disk first. The first run downloads several GB. Run from the directory containing the ZIP and checksum.

```bash
set -euo pipefail
umask 077
hostname
uname -m
free -h
df -h "$HOME"
docker version
sha256sum -c Musike_Build4_Source.zip.sha256
unzip -tq Musike_Build4_Source.zip
export MUSIKE_BUILD_HOME="$HOME/musike-apk"
mkdir -p "$MUSIKE_BUILD_HOME"
work=$(mktemp -d "$MUSIKE_BUILD_HOME/work-XXXXXXXX")
unzip -q Musike_Build4_Source.zip -d "$work"
cd "$work/musike-main"
sha256sum -c ANDROID_SOURCE.sha256 > "$work/verified.txt"
```

Locate the actual source used for the running image from existing deployment records. Set DEPLOYED_SOURCE to that source root, not this extraction. Compare files only. The comparison script uses the historical pre-Android baseline. The current archive inventory is ANDROID_SOURCE.sha256.

```bash
python3 tools/android-builder/compare.py "${DEPLOYED_SOURCE:?Set the verified deployed source directory}" | tee "$work/comparison.txt"
```

If only compiled bundles exist, record that source comparison is unavailable. Do not treat an unverified checkout as the deployed revision. Flag login, streaming, sync or data format differences before phone testing. Continue building the ZIP.

## 2. Build without a key

```bash
N=4
bash tools/android-builder/build.sh "$N" 2>&1 | tee "$work/build.log"
```

Use a higher unused positive integer for every subsequent update. The script builds the disposable builder image, checks types, runs existing tests and two Android bridge fixtures, builds the React assets and runs Gradle assembleRelease. Source is mounted read-only. Cache and output persist outside the checkout. No signing secrets are mounted. The unsigned file under $MUSIKE_BUILD_HOME/out/$N is not installable. On a failed build, keep the first actual error and relevant surrounding lines. Report it for correction without changing project sources. Do not bypass failing checks.

## 3. Establish the permanent signing identity once

The owner must use a private interactive terminal for password entry. Do not use chat, command arguments, shell history, environment variables, recorded sessions or build logs for passwords. Use a password manager. Choose a strong keystore password and a separate GPG backup passphrase. Confirm the separate backup volume is mounted and writable. Set BACKUP_DIR to a private directory on it. The script refuses same-device backups, generates a PKCS12 key with alias musike, encrypts a backup with GPG and verifies it by decrypting into a comparison pipe. It records the public certificate fingerprint only after successful verification.

```bash
bash tools/android-builder/key.sh "${BACKUP_DIR:?Set the separate mounted backup directory}"
```

Store the displayed certificate fingerprint separately. Never distribute the private directory or encrypted backup with the APK. If any previous key exists, preserve it. For all later builds skip this step and reuse the original key. If backup verification failed, inspect the backup and existing key before proceeding. Never replace the key to fix an update problem.

## 4. Sign and verify offline

```bash
bash tools/android-builder/sign.sh "$N"
cd "$MUSIKE_BUILD_HOME/out/$N"
sha256sum -c "Musike-$N.apk.sha256"
cat verification.txt
```

The signing container runs with networking disabled, reads the keystore via a read-only mount and prompts for its password. It verifies the APK signature and compares the certificate digest before publishing the versioned local file. Report the absolute APK path, SHA-256, signer fingerprint, package live.machan.music, build number, tests, baseline differences and any warnings. Give only the signed APK and its checksum to the owner for private sharing. Never upload automatically.

## 5. Owner phone check

Install the signed APK on the Samsung A07 and A16. Run the build 3 and build 4 checks in ACCEPTANCE-CHECKLIST.md on both phones. Use the owner's account. Stop browser playback first so the app has the active output. Normal history and device-sync updates are expected.

1. Start a queue longer than 30 minutes with several short tracks. Lock the screen for 30 minutes on Wi-Fi. Use Bluetooth and lock-screen pause, resume, next and previous. Check automatic transitions past minutes 5, 10 and 15.
2. Repeat on mobile data with Wi-Fi off. Swipe the app out of Recents during playback. Reopen it and compare track and position. Disconnect earbuds and confirm pause with no automatic restart on reconnection.
3. If playback fails, note time, network and last action. Export Android playback log from Offline Storage before closing the process. Hermes may review the exported file only. The rolling log contains up to 600 in-memory events. Inspect before sharing.
4. After both checks pass and no critical problem remains, the owner can share privately. No extended endurance gate. For updates install the higher version over the existing app. For rollback, rebuild known-good sources using a higher number and the same key. Uninstalling deletes app data and local downloads. The streaming website remains available.

## Boundaries of this build

The APK uses a bundled React UI, same-origin requests and Media3 playback. The web interface still handles radio discovery, device coordination, history, preference changes and offline library metadata. The service owns the loaded queue, audio focus, playback and transport. Android may terminate a process. Forced stop and automatic playback after a reboot are not promised. The saved player state is restored through the existing UI. Media controls and button placement depend on Android and Samsung.

Google Cast is deferred. No private relay or unauthenticated stream endpoint is included. Native playback uses volume adjustments with loudness headers when available and a fallback otherwise. It does not duplicate the browser audio worklet. Gapless transitions depend on encoding and buffering. The video overlay, PiP, external login/import flows, account transfer and offline recovery need device validation. A 403 alone cannot confirm the location rule. The app reports an access issue without asserting a specific cause.

Offline audio uses IndexedDB plus app-private playback copies, so storage use may approach twice the media size. The adjustable free-space reserve starts at 5 GiB and browser quotas still apply. Manually saved songs can be accessed by the next signed-in account on that phone. Explicit logout removes recents. Download again in the APK. The website retires the old PWA storage separately.
