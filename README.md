# Musike

Musike is a self-hosted music player with a streaming website and a private Android app. Search YouTube and YouTube Music, build playlists, play a queue or radio, and move playback between signed-in devices. The Fastify server provides discovery, media delivery and library storage for both clients.

## Which client should I use?

| Capability | Website | Private Android app |
| --- | --- | --- |
| Search, playlists, Favorites, history, shuffle and repeat | Yes | Yes |
| Signed-in library updates, output selection, friends, sharing and Jams | Yes | Yes |
| Playback | Browser audio and video, Media Session controls, TV navigation | Bundled React interface with a Media3 playback service |
| Saved audio, playlist pins and offline Library | Unavailable | Available on the installation |
| Installation | Open the website in a browser | Install the privately signed APK on Android 12 or later |

**Upgrading from the former PWA removes browser downloads.** Once the new website loads, it unregisters service workers and clears Cache Storage on the origin, then retires the old offline database. Use a dedicated origin. Account libraries remain on the server. Download songs again in the APK if you need them offline. The app has its own storage.

## Run locally

Use Node.js 22.13 or later and pnpm 10.14.0. Install yt-dlp for stream resolution, Deno for JavaScript challenges and FFmpeg for HD merging and optional audio analysis. Put the tools on PATH or use the paths in [Deployment notes](DEPLOYMENT-NOTES.md).

From the repository root, run the following on a trusted development network.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL printed by Vite. It proxies `/api` to Fastify at `127.0.0.1:4180`. The default development commands expose network listeners. With authentication disabled, anyone who can reach the instance shares the same library and can access system tools.

For a local production-style website, stop the development servers and run these commands from the root.

```sh
pnpm build
pnpm start
```

Visit [localhost:4180](http://localhost:4180). The server serves `web/dist`. Check [the health endpoint](http://localhost:4180/api/health) for an HTTP response. Provider availability and media tools need separate checks.

## Choose a storage and access model

| Configuration | Behavior |
| --- | --- |
| Default shared mode | A single JSON library under `server/data`. Suitable for a trusted private environment. |
| `AUTH_ENABLED=true` | Approved accounts, private libraries, secure session cookies and admin controls. One server process owns the SQLite database and in-memory snapshots. |
| `MUSIKE_DATA_DIR` | Persistent account or shared library data. Keep the instance secret with the corresponding backups. |
| `MUSIKE_CACHE_DIR`, `MUSIKE_CACHE_MAX_MB` | Shared media cache, defaulting to `server/cache` and 2048 MiB. Allow extra working space for HD merges. |
| `HOST`, `PORT`, `MUSIKE_WEB_DIST` | Listen address, port and website directory. Defaults are `0.0.0.0`, `4180` and the workspace's `web/dist`. |

For accounts, prepare HTTPS, set `MUSIKE_PUBLIC_ORIGIN`, and trust only the immediate proxies you operate. Configure the Wasphere provider and Malaysian bootstrap identity before enabling OTP sign-in. The first successful bootstrap verification grants admin access once. Existing shared libraries require an explicit migration owner. Back up the data and instance secret before switching modes. Turning authentication off later exposes the old shared library and does not export private changes.

Follow the [configuration and migration guide](DEPLOYMENT-NOTES.md) for provider keys, OTP limits, backups and the admin CLI. Keep credentials, signing material and runtime data outside source control.

## Using Musike

- **Library** loads a summary first. Open a playlist or Favorites to search the entire collection. Selecting a match keeps the collection as the queue. Settings offers versioned JSON backup, merge and replacement.
- **Devices** shows signed-in outputs. Switching asks the current output to pause. If a device is unreachable, takeover requires an explicit request once it becomes stale. A disconnected device may still have buffered audio.
- **Social** supports accepted friends, groups, viewer or editor access and explicit playlist copies. Presence is opt-in. Jam members share a queue and host controls. Timing depends on the clients and network.
- **Imports** accepts supported public YouTube playlist links for signed-in users. Check the item report and retry transient failures. Private, removed or unavailable items may be skipped. Optional Google import uses separate account credentials. Google import credentials never supply playback.
- **Optional integrations** include YouTube history and [Discord presence](services/discord-presence/README.md). Each requires separate setup. The private Discord adapter needs the operator's SDK.

## Android builds and storage

The private package is `live.machan.music`. Its bundled UI connects to `https://music.machan.live`. The device list uses the Android device name when readable, then the model. The label is separate from the installation ID. Google Cast is deferred.

Follow [the private build and signing guide](HERMES_PCM0267.md) in an isolated checkout. For the update from build 1 use build number 2 and the existing key. The builder selects Vite's `android` mode before Gradle packages the assets. The ordinary website build excludes offline modules. Keep the two outputs separate.

The app stores complete audio in IndexedDB and mirrors it to private playback files. Allow room for both copies. Playlist changes require an explicit download update. **Manually saved songs can carry over to the next account on the same phone.** Recent items are cleared on logout. Uninstalling removes local data. Background behavior depends on Android audio focus, battery policy and process lifetime.

## Verify a change

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm --filter @musike/server bundle
node --experimental-strip-types --test web/test/platform.test.mjs
bash tools/android-builder/check.sh
```

The server bundle is `server/dist/server.mjs`. The platform tests build both UI targets in memory and check the APK's inline script hash. The Android fixtures simulate the bridge. Use [the acceptance checklist](ACCEPTANCE-CHECKLIST.md) for hardware, transfer and provider checks.

## Repository guide

| Path | Purpose |
| --- | --- |
| `server/src`, `server/test` | Fastify routes, media jobs, SQLite worker and regression suites |
| `web/src`, `web/test` | React, Zustand, Tailwind, browser playback, native bridge and target checks |
| `android/app`, `tools/android-builder` | WebView, Media3 service, isolated assembly and private signing tools |
| `services/discord-presence` | Optional server-side presence adapter |

Read [AGENTS.md](AGENTS.md), [Architecture](ARCHITECTURE.md) and [Hermes reports](HERMES_FOUND_BUGS.md) before contributing. Dated follow-ups supersede older release notes. See [the changelog](CHANGELOG.md) for changes and [the MIT license](LICENSE) for source terms.
