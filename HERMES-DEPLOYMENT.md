# Musike • Hermes deployment guide

**22 December 2026 | Release musike-offline-20261222**

Deploy the browser and server together. Keep the existing single-owner process, HTTPS hostname, Compose project, data and cache mounts, environment, device identities and tool wrapper. Do not publish to a registry, replace live configuration, sign users out or clear site storage. Use the existing operator authorization and release process for live changes.

## 1. Select one source

Use Musike_Full_20261222.zip for a clean build. It extracts into musike-main/. Musike_Replacements_20261222.zip is an alternative overlay with paths relative to the repository root. Apply it only to a clean staging copy of the exact uploaded musike-main.zip. Its SHA-256 is recorded below.

```text
4d5e25102d1b72343ed6becd0df83addae25ea38fc8573182ea7c57b2f08fe0c
```

Both packages include full changed files and the matching generated builds. Never mix the old server with the new web assets. Neither ZIP includes node_modules. Use a fresh staging directory. If the deployed fork contains additional changes, reconcile them before building. Earlier manifests and test reports refer to earlier packages.

```bash
set -eu
stage="$(mktemp -d)"
unzip -q Musike_Full_20261222.zip -d "$stage"
cd "$stage/musike-main"
sha256sum -c RELEASE-20261222.sha256
```

For the overlay, substitute these commands in a new shell in the ZIP directory.

```bash
set -eu
echo '4d5e25102d1b72343ed6becd0df83addae25ea38fc8573182ea7c57b2f08fe0c  musike-main.zip' | sha256sum -c -
stage="$(mktemp -d)"
unzip -q musike-main.zip -d "$stage"
unzip -oq Musike_Replacements_20261222.zip -d "$stage/musike-main"
cd "$stage/musike-main"
sha256sum -c RELEASE-20261222.sha256
```

The manifest covers all packaged files except itself. Check it before rebuilding because generated filenames may differ. Stop on any mismatch.

## 2. Preflight and build

1. Record the current Musike container ID, immutable image ID, service name, full Compose file order, project name, port, health, origin and volume identities. Keep credentials out of logs. Preserve the last known good image locally for rollback.
2. Verify an existing recoverable backup of the application data and matching instance secret. For a new backup, use the existing consistent SQLite backup procedure or stop the owner for a consistent copy including WAL state. Auth-off deployments must also preserve library.json. Do not open a second owner against the live data.
3. Use Node 22.13+ and pnpm 10.14.0. The source Dockerfile uses Node 22. Run the following in the staging source root on a build host with access to npm, base images and the existing Dockerfile's media-tool downloads.

```bash
corepack pnpm --version
corepack pnpm install --frozen-lockfile
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
corepack pnpm --filter @musike/server bundle
docker build -t musike-local:offline-20261222 .
```

The supplied Compose example points to a public latest image. Running that file alone can launch a different build. Use the existing operator project with an external, temporary override. Keep all existing service definitions and mounts. The example assumes a Linux Docker host, one existing Compose file and a service named musike. Supply actual resolved values for PROJECT and LIVE_COMPOSE. Include any other live overrides in their original order before the temporary image override. Use the existing deployment manager for managed stacks.

## 3. Deploy when authorized

```bash
set -eu
: "${PROJECT:?Set existing Compose project name}"
: "${LIVE_COMPOSE:?Set absolute path of operator Compose file}"
live() { docker compose -p "$PROJECT" -f "$LIVE_COMPOSE" "$@"; }
old_container="$(live ps -q musike)"
test -n "$old_container"
old_id="$(docker inspect -f '{{.Image}}' "$old_container")"
rollback_tag="musike-local:rollback-$(date +%Y%m%d%H%M%S)"
docker image tag "$old_id" "$rollback_tag"
printf 'Retain rollback tag %s and image %s\n' "$rollback_tag" "$old_id"
override="$(mktemp)"
printf 'services:\n  musike:\n    image: musike-local:offline-20261222\n' > "$override"
live -f "$override" config --quiet
live -f "$override" up -d --no-deps --no-build --pull never musike
new_container="$(live ps -q musike)"
test "$(docker inspect -f '{{.Image}}' "$new_container")" = "$(docker image inspect -f '{{.Id}}' musike-local:offline-20261222)"
docker exec "$new_container" node -e 'fetch("http://127.0.0.1:"+(process.env.PORT||4180)+"/api/health").then(async r=>{if(!r.ok||!(await r.json()).ok)process.exit(1)})'
```

Allow startup to finish and repeat the health check if necessary. Verify healthy status and the HTTPS origin through the actual tunnel. Confirm that the expected volume identities and media tools are still present. Keep the selected image override in the operator's normal release process so a later recreation does not revert to latest. Do not run compose down -v, delete the database, overwrite .env or change the browser origin.

## 4. Acceptance

- Reopen the PWA online after its service worker updates. Close stale tabs and reopen if needed. Preserve site data. Check account, playlists, prior downloads and output ownership.
- Enable caching on a test account if needed. Download a song, Favorites and a playlist. Verify automatic cache entries say Cached and protected entries say Saved on this device. Older single downloads have no historical manual flag. Click Download song again to protect those local bytes.
- Check the browser network panel for the song's audio URL. Play it online, disable networking during playback and lock the screen. Verify time advances and no second audio body is fetched. A queue preparation request is allowed. Check downloaded, missing, downloaded in that order. Test a second run with no downloaded successor, followed by reconnect. A paused song must stay paused.
- Test an unreachable origin with Wi-Fi still connected, restored origin, deliberate takeover elsewhere and a revoked account. Valid ownership permits resume. Another owner or an expired session must keep this output silent. A short pause for authentication is expected.
- Interrupt a large download and restart the PWA. Verify completed bodies are reused. Pause manually and check restart again. Test Retry failed songs, a permanent failure in the middle, storage shortage, explicit release and clear recents. Retry after a provider outage with one known playable song. Record only sanitized error category, status, timestamp, browser version and trace ID.
- Test Shuffle on/off before Play, explicit row zero, Play Next, Previous, Repeat All, Repeat One and Jam host/guest order. Use Android Chrome installed PWA first, desktop Chrome and iOS Safari next. Complete the December section in ACCEPTANCE-CHECKLIST.md.

## 5. Rollback

If playback ownership, login, data visibility or media delivery regresses, restore the captured image through the same Compose project, file order and mounts. With the variables and live function above still available, run the following.

```bash
test "$(docker image inspect -f '{{.Id}}' "$rollback_tag")" = "$old_id"
printf 'services:\n  musike:\n    image: %s\n' "$rollback_tag" > "$override"
live -f "$override" up -d --no-deps --no-build --pull never musike
live ps musike
```

Recheck health, login, playback and data. Reload both web and server versions together. This release requires no schema rollback. Older clients may ignore manual protection and pause flags. Avoid trimming local data during rollback. Do not restore an older database over live user changes without a separate recovery decision.

## 6. Verification supplied with this build

The workspace ran Node 24.24.0 with pnpm 10.14.0. All 219 automated tests passed, with no skips. TypeScript checks, the Vite PWA build with 43 precache entries and the server bundle passed. The bundled server served health and the library summary locally. A Fastify Reply.then listener-count warning appeared in the static delivery fixture. Its three tests passed again with warning tracing enabled.

Headless Chromium used real IndexedDB, Web Locks and generated MP3 audio with simulated accounts, provider responses and device grants. A cached track continued on the same audio source while offline, then resumed after reconnection with only one audio fetch in total. An alternate active device and an HTTP 401 each stopped local output. These checks used relaxed autoplay and blocked service workers for request interception. They do not validate installed-PWA updates, physical lock-screen audio, live yt-dlp responses, production Docker, or the deployment tunnel. No live deployment was performed.
