# Implementation plan and file map • 22 December 2026

| Area | Files | Implementation |
| --- | --- | --- |
| Browser connection lifecycle | web/src/App.tsx, web/src/components/AuthGate.tsx, web/src/views/OfflineLibrary.tsx, new web/src/lib/connectivity.ts | Keep identity bootstrap in AuthGate. Monitor health under the authenticated app. Acquire the offline lock before switching views. Recheck session and grant before resuming. |
| Playback | web/src/player/player.ts, web/src/lib/playbackSync.ts, playbackWindow.ts and playbackPreload.ts under web/src/lib | Reuse one audio element, protect live ownership, consult complete local audio before streaming and preserve queue context. |
| Download storage | web/src/lib/offlineStore.ts, web/src/lib/offlineDownloads.ts, web/src/stores/offline.ts | Keep IndexedDB v2, owner-keyed commits, single worker per tab, capped retries and explicit protection. |
| Playback and download UI | web/src/components/Controls.tsx, OfflineStorage.tsx, Selection.tsx, TrackList.tsx and TrackMenu.tsx in the same folder, web/src/views/Album.tsx, Collection.tsx and Home.tsx, web/src/i18n/en.ts | Reuse IconButton, typed labels, existing Portuguese fallback, semantic utilities, memoized rows and pagination. |
| Ordering and transport | web/src/lib/format.ts, playbackCommands.ts and jams.ts in the same folder, server/src/playbackSync.ts and server/src/jams.ts | Unbiased browser permutations and server-generated Jam ordering. Preserve row selection in remote commands. |
| Regression tests | server/test/collaboration.test.ts, library-delete-dom.test.ts, offline-downloads.test.ts, player-lifecycle.test.ts, playback-window.test.ts and new playback-shuffle.test.ts | Use the existing test harnesses and one new pure command and randomness test file. |
| Release | ARCHITECTURE.md, AGENTS.md, DEPLOYMENT-NOTES.md, ACCEPTANCE-CHECKLIST.md, CHANGELOG.md, HERMES-DEPLOYMENT.md, this plan and RELEASE-20261222.sha256 | Update contracts and operator checks. Include regenerated web/dist and server/dist/server.mjs. |

Existing logic stays in the documented player, browser library and server modules. No new HTTP route, SQLite query, index, package, CSS variable or operator file is needed. The replacement archive contains the complete contents of each new or changed file.
