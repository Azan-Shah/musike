# 7 December 2026 remediation verification

| Check | Result |
| --- | --- |
| Toolchain | Node 22.23.5 and pnpm 10.14.0. The frozen lockfile was used. |
| Automated suite | 208 passed, zero failed. |
| Type checks and builds | Both packages passed type checks. Vite/Workbox PWA and standalone server bundle completed. |
| Chromium | Two signed-in browser profiles with a disposable HTTPS fixture. Search found track 284 of 300, both views updated after the same owner edit, and playback requested the selected track. Media used fixture audio. |
| Matched build and rollback | Verified auth-on and auth-off bundles, asset headers, missing assets returning 404 in the new build, upgrade with an existing fixture database and rollback on its copy. SQLite schema was identical. |
| Physical staging | Installed PWA, locked Android/Bluetooth, real Cloudflare traffic and live providers are pending. |

Synthetic measurements. Warm inventory reads across 900 files, 30 samples, measured **0.020 ms p50 / 0.447 ms p95** after an initial **17.795 ms** reconciliation. The audit's original per-read disk-scan fixture measured **42.2 ms p50 / 77.0 ms p95** under its own run conditions. A synthetic 500-track position update encoded **200 bytes**, compared with **103,777 bytes** for the full request. These byte counts cover the JSON request only. The bounded response remains compatible. The built App chunk was **93.74 kB gzip**, with **19.03 kB gzip** of Settings loaded on demand.

# 25 November 2026 release verification

| Check | Result |
| --- | --- |
| Full automated suite, Node 22.23.5 and pnpm 10.14.0 | 194 passed. No failed, skipped or cancelled tests. |
| TypeScript check, production web/PWA build and server bundle | Passed on Node 22.23.5. Worklet emitted as a fingerprinted asset and included in the service worker precache. |
| Chromium playback smoke | Current production browser assets played three synthetic tracks sequentially, requested the compiled worklet, and reused one media-element source. Auth and media providers used synthetic fixture data. |
| FFmpeg and Fastify | Existing complete WebM cache entry played while analysis was missing. The later full route returned valid integrated LUFS/true peak metadata and unchanged media bytes. A range returned correct partial status without loudness metadata. |
| SQLite downgrade probe | The prior worker opened a fixture migrated to the Off schema and read its retained revision and foreign keys. |
| Data and auth | Fixtures covered large version 1 Favorites, rejected writes, account preferences, SSE admission, authorization, offline playback and storage, and BUG-035 YouTube History recovery. |

Local Social service fixture used 50 approved friends, 20 visible incoming shares and 60 warm sequential samples for each response shape. Timings include local data access and JSON serialization. Production network, browser and provider timing are outside this sample.

| Response | JSON bytes | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Full Social | 6,824 | 0.732 | 1.788 |
| Roster without shares | 3,595 | 0.419 | 0.621 |
| Presence | 3,443 | 0.317 | 0.500 |

Physical-device audio, locked Android playback, live providers, production Docker, and public-origin performance remain Hermes staging checks. GitHub publication and production deployment are assigned to Hermes.

---

# Validation — prebuilt performance release, 24 November 2026

| Check | Result |
| --- | --- |
| Runtime and package manager | Node 22.23.5 and pnpm 10.14.0 |
| `pnpm test` | 189 passed, zero failed, skipped or cancelled |
| `pnpm typecheck` | Server and web passed |
| `pnpm build` | Web/PWA build passed, 37 service-worker precache entries |
| `pnpm --filter @musike/server bundle` | Standalone server bundle compiled |
| Extracted ZIP, auth off | Server started on loopback using synthetic JSON. Health, Library summary, full snapshot, selected playlist, Favorites, HTML, JS, PWA manifest and service worker passed |
| Extracted ZIP, auth on | Server started on loopback with disposable SQLite data. Auth wall, auth probe, query migration and PWA assets passed |
| Verification after extraction | All files checked against release SHA-256 manifest, and executable wrapper mode retained |

The process fixture runs its local print-only child without Node's environment proxy. The browser lifecycle fixture keeps awaited finite timers live and clears them at teardown. The full Node 22 run exercises both changes. The YouTube history fixture waits for its queued SQLite lookup before advancing the test clock.

The compiled smoke used local endpoints and temporary fixture data. Browser rendering, physical device behavior, live provider playback and Docker deployment remain staging checks.

---

# Validation — approved unresolved-issues source revision, 24 November 2026

Environment: Node 24.22.3, repository-pinned pnpm 10.14.0 via Corepack. Production still targets Node 22 and needs the operator's Docker/runtime acceptance. Dependencies installed with the unchanged frozen lockfile.

| Check | Actual result |
| --- | --- |
| `corepack pnpm install --frozen-lockfile` | PASS; pnpm 10.14.0, unchanged lockfile/dependency manifests. |
| Uploaded baseline `corepack pnpm test` | 165 passed, zero failed/skipped/cancelled. Wrapper executable metadata restored before execution; content unchanged. |
| Final `corepack pnpm test` | **179 passed, zero failed/skipped/cancelled**; 27.46 seconds in the final recorded run. |
| `corepack pnpm typecheck` | PASS for server and web. |
| `corepack pnpm build` | PASS, production web/PWA; 37 precache entries, 892.93 KiB. |
| `corepack pnpm --filter @musike/server bundle` | PASS, server bundle. |
| `git diff --check` | PASS. |
| Production Chromium UI smoke | BLOCKED before page load: Chromium singleton `socket() failed: Operation not permitted`. No browser visual result claimed. |

Fourteen added tests cover the new worker, server and browser behaviors: preference field merge/owner/index validation; migration backup/idempotence; browser preference no-echo/stale/offline behavior; stable registration/epoch protection; disconnected explicit takeover; two-tab lock/output/refresh behavior; personal library cascade; local audio/pin/metadata deletion and late-write fencing; download byte/Favourites update behavior; Google queued/resolving/reason reporting and renderer metadata; unlock during pending probe; ten hidden synthetic transitions; shared confirmation Modal cancellation/commit. Existing tests were extended for immediate forward seek and truthful partial import status.

The ten-transition test uses actual player code with synthetic media; the tab test uses actual coordinator modules with a lock/channel fixture and real worker/database. The deletion DOM test uses actual React components and the existing Modal, with Motion mocked; it is not a screenshot/layout or physical-device test. The seek fixture asserts under one second locally, not physical or background network latency. Google source/resolution tests use injected sources/providers, not a live user account.

Browser real-device audio/Media Session/AudioContext/autoplay, Samsung A07 normal playlist on mobile data across third/later tracks, Bluetooth/radio, physical normal/jam seek and takeover, Google/private API coverage, actual storage eviction, Discord SDK/profile, production Node 22 Docker and operator promotion remain unperformed. No credentials, provider account, live deployment or infrastructure configuration were used/changed. No zero-miss or uninterrupted OS-killed-page guarantee is asserted.

Preserved: runtime manifests/lockfile, CSS content/tokens, Dockerfile, operator compose/environment content, yt-dlp wrapper content and original Hermes history. Only wrapper executable metadata is restored. See current ACCEPTANCE-CHECKLIST.md and DEPLOYMENT-NOTES.md.

---

# Current verification — approved source revision, 23 November 2026

Baseline: `musike-main (8).zip`, SHA-256 `9bb76ecbf6423562b10cbf6af15229ec14bf954d4536913c46749476f3ee0128`, plus the separately supplied updated `HERMES_FOUND_BUGS.md`. Node v24.22.3; repository-pinned pnpm 10.14.0 through Corepack. Production continues to target Node 22.

| Check | Actual result |
| --- | --- |
| `corepack pnpm install --frozen-lockfile --offline` | PASS — 479 packages reused from the existing store; no lockfile or manifest changes |
| `corepack pnpm test` | PASS — 165 tests; zero failed, skipped or cancelled. Baseline contained 149 tests; 16 meaningful additional tests cover the new behavior |
| `corepack pnpm typecheck` | PASS — server and web |
| `corepack pnpm build` | PASS — production web/PWA; fingerprinted normalization worklet included in service-worker precache; Library/Collection remain lazy route chunks |
| `corepack pnpm --filter @musike/server bundle` | PASS |
| `git diff --check` | PASS |
| Source restrictions | Runtime manifests, lockfile, styles.css and wrapper bytes match the ZIP exactly; wrapper mode restored to executable. No operator configuration/native/vendor binary changes |
| Physical/browser acceptance | NOT VERIFIED — headless Chromium launch was attempted and closed before opening a page. React/DOM fixtures are semantic tests, not rendered visual, decoded-audio or Android acceptance |
| Live provider/origin/tunnel/Discord/Docker | NOT VERIFIED here — operator report is evidence of the historical origin 502s; no production access or deployment occurred |

Tests execute actual server/worker persistence and API routes, browser stores/coordinators/React components with controlled transports/media, fake-indexeddb transaction semantics, the streaming normalization core on synthetic samples and a mock AudioContext/AudioWorklet graph. They do not demonstrate audible output, mobile signal coverage, uninterrupted OS background execution, Spotify-equivalent LUFS or browser quota/eviction behavior.

The initial regression run exposed missing subscription methods in older test mocks when persistence was placed at a download-module boundary; preference persistence was moved to the real AuthGate lifecycle. The initial new endpoint fixture assumed unknown JSON properties would be rejected; Fastify instead strips them, so the security assertion now verifies that an injected owner cannot affect another account. New UI fixtures also needed complete i18n mocks. These harness/expectation corrections are not reported as application defects. The download queue/playlist collision and lifecycle/source changes have targeted fixtures.

The supplied updated report is an unchanged prefix of the delivered HERMES_FOUND_BUGS.md; dated source acknowledgements follow it. Earlier counts/instructions below are historical and superseded by this section.

---

# Current verification — all-issues review and playback repair, 20 November 2026

Baseline: user upload `musike-main (7).zip`, SHA-256 `625ca84bc7115064a867eac89da4d59a76d47bcb92077a2abcc54dcbff8e4d96`. Node v24.22.3, repository-pinned pnpm 10.14.0 through Corepack; production Docker remains Node 22.

| Check | Actual result |
| --- | --- |
| Original application suite | PASS — 138/138 using its exact Node/tsx test command, with shared integrity-pinned installed dependencies and the wrapper executable bit restored |
| Regression reproductions before application edits | Five targeted new fixtures fail on the original application: budget retry, jam repeat timeline, stale pause, offline hydration and native repeat; the remaining 25 tests in those files pass |
| Final `pnpm test` | PASS — 149 tests, zero failed/skipped/cancelled; eleven added tests plus extended download/coordinator assertions |
| `pnpm typecheck` | PASS — server and web |
| `pnpm build` | PASS — production web/PWA; see build output for current asset sizes |
| `pnpm --filter @musike/server bundle` | PASS |
| `pnpm install --frozen-lockfile` | PASS — pnpm 10.14.0, exact original lockfile; esbuild postinstall succeeds |
| Headless Chromium | Launch attempted; blocked by environment `socket() failed: Operation not permitted`, with ptrace also prohibited. No rendered/Android acceptance claimed |
| Wrapper | Original bytes preserved; uploaded ZIP lacked executable mode, restored to 0755; all five subprocess fixtures pass |
| Dependencies/CSS/architecture contracts | Manifests, lockfile, styles, endpoints, DOM hooks, SQLite/browser schemas, ARCHITECTURE.md and operator configuration unchanged |
| Samsung A07/A15, providers/tunnel, revised Discord SDK, real offline quota and Docker runtime | NOT VERIFIED — operator acceptance remains pending |

The initial broad regression run exposed incomplete new test mocks and missing archive executable permissions; the mocks were corrected and permissions restored before recording the five genuine before-fix reproductions. Baseline execution through pnpm was rejected because its reused node_modules directory was a symlink; the baseline then passed using the exact underlying Node/tsx command. These setup failures are not presented as application defects or successful checks.

Media fixtures execute actual bundled player/coordinator/polling source with synthetic media and transport. IndexedDB tests use fake-indexeddb; React/SVG tests use jsdom. The server timeline/cache tests use the real worker and controlled clock/transport. They establish source regressions, not audible lock-screen reliability or physical OS survival. No deployment or live credentials were used.

See ALL-BUGFIXES-HANDOFF.md for exact impact, per-item disposition, delivery/rollback and documentation-sync guidance. Source patch/tree/ZIP integrity is verified separately during packaging.

---

# Current verification — background/offline revision, 20 November 2026

Uploaded baseline: `c1293caa1302c779b589289b6ba590c2d43f6caa`. Node v24.22.3, pnpm 10.14.0. Docker targets Node 22; no container/device acceptance is implied.

| Check | Observed result |
| --- | --- |
| `pnpm test` | PASS — 138 tests, 0 failed, 0 skipped/cancelled |
| `pnpm typecheck` | PASS — server and web |
| `pnpm build` | PASS — production web/PWA, 36 precached entries, 868.91 KiB |
| `pnpm --filter @musike/server bundle` | PASS |
| `pnpm install --frozen-lockfile` | PASS with pnpm 10.14.0 and available cache/registry; new test dependencies linked, esbuild postinstall succeeded |
| Dependency scope | Only server devDependencies jsdom 27.2.0 and fake-indexeddb 6.2.4 plus 43 required lock package/snapshot additions; existing lock entries/versions preserved |
| Existing shell wrapper | All five fixtures pass; content unchanged, original ZIP executable permissions retained |
| Source/patch/archive | Clean patch application, byte/tree/hash and ZIP CRC verification recorded with this package |
| Headless Chromium | NOT RUN successfully — browser exits at launch (`socket() failed: Operation not permitted`). Actual React SVG and AuthGate tests use jsdom; storage fixtures use fake-indexeddb, not real-browser quota/eviction |
| Samsung A07 / Wi-Fi / mobile / locked notification | PENDING — synthetic hidden/media fixtures do not establish physical OS behavior |
| Real offline PWA, quota/persistence/Web Locks, provider/tunnel, Discord SDK and Docker runtime | PENDING — operator acceptance in ACCEPTANCE-CHECKLIST.md |

Sixteen new fixtures cover Media Session/metadata and data-only commands, the actual React SVG fiber/click/jam pipeline, owner/budget/pin/concurrent IndexedDB admission, full-body audio-only downloads, interruption/resume/logout and last-output eligibility, and real AuthGate fallback for offline/401/challenge/pending logout. One additional preload hydration fixture brings the suite from 121 to 138 tests. Existing lifecycle fixtures now verify the same audio element rather than a spare and exercise loading play/pause cancellation. The reported OS freeze cause remains unproven until physical testing.

The pnpm 11 fallback attempted an automatic policy install and stopped; its unsolicited workspace setting was removed. Final package commands and frozen install used the repository-pinned pnpm 10.14.0. No dependency artifacts or generated build output enter the source ZIP.

---

# Current verification — expanded web/PWA revision, 19 November 2026

Baseline upload: `79958c4d54b9173ce2d80182973c6dce80e208be`. Node v24.22.3; package commands use pnpm 10.14.0. Production Docker still targets Node 22; no actual container runtime was available here.

| Check | Actual result |
| --- | --- |
| `pnpm test` | PASS — 121 tests, 0 failures, 0 skipped |
| `pnpm typecheck` | PASS — server and web packages |
| `pnpm build` | PASS — production web/PWA assets and service worker |
| `pnpm --filter @musike/server bundle` | PASS — bundled server |
| pnpm 10.14 lockfile-only generation | PASS — offline metadata reconstructed from already-installed integrity-pinned packages; 810 → 436 package entries; no new package versions or direct dependency upgrades |
| Clean `pnpm install --frozen-lockfile --offline` | Resolution accepted the lockfile, but reinstall could not finish: the pnpm 10 store lacked the Geist 5.3.0 tarball. Earlier registry lookup returned HTTP 403 for an existing transitive package. Source checks used the existing cached exact-version dependencies; a clean install remains an operator check |
| Retired-platform executable reference sweep | PASS — no remaining local imports, native scripts, Capacitor/Electron dependencies or Docker COPYs; intentional upstream remote streaming URL retained |
| Patch/tree/hash verification | PASS — clean patch application, complete resulting tree/byte comparison and archive source hashes |
| Headless browser visual inspection | NOT COMPLETED — installed Chromium exited during launch; no screenshot/UI acceptance claimed |
| Docker image build/run | NOT RUN — Docker unavailable |
| Official SDK C++ build and actual revised presence service | NOT RUN — private vendor headers/binaries are not supplied; the prior Hermes CA fix/user-confirmed presence remains documented |
| Samsung/background, real jam timing, public playlist and tunnel/provider acceptance | PENDING — fixtures are not physical device or live provider evidence |

Added/extended fixtures cover accepted friend requests and phone privacy; opt-in presence; owner-controlled groups; viewer/editor grants, optimistic conflict rejection, revocation and explicit copies; public import ordering/dedup/partial failures/checkpoints/cancellation; direct Malaysian admin phone edit and session/challenge revocation; guarded hard deletion and FK cleanup; backed-up/idempotent migration; complete preload body bounds and release; foreground recovery without overriding deliberate pause; false SSE liveness and explicit stale takeover; and actual browser coordinator modules across account/device/jam boundaries using synthetic media/transport.

The jam removal authorization fixture rejects naming a nonmember and verifies that a rejected request cannot change room settings or affect the unrelated account. Existing legacy auth-off, media Range/cache, matching, OAuth, provider-redaction, wrapper and cancellation fixtures remain passing. The wrapper's uploaded executable permission was restored; its content did not change.

---

## Historical verification records (superseded by current results above)

# Verification results — BUG-002–006 — 19 November 2026

Base: uploaded fork main `da3f88384651cdf8ee487054a50b0effb277cb45`. The unchanged baseline passed **58 tests** before implementation. This patch adds **34 tests**; the final full suite passes **92 tests, 0 failed, 0 skipped/cancelled**. No live deployment/provider/device acceptance is implied.

| Check | Result |
| --- | --- |
| pnpm test | PASS: 92 tests; baseline regressions plus targeted fixtures |
| pnpm typecheck | PASS: server, Electron and web/native-mode TypeScript |
| pnpm build | PASS: web/PWA production assets/service worker |
| pnpm --filter @musike/web build:native | PASS: standalone-native assets; existing large-chunk warning remains |
| pnpm --filter @musike/server bundle | PASS: single-file Node server |
| pnpm --filter musike-desktop bundle | PASS: Electron main/preload/assets |
| Source/patch integrity | Compared against the actual uploaded ZIP; changed/new replacements and an alternative clean patch reconstruct the source; wrapper executable mode preserved |
| Guardrail preservation | DB schema, dependency manifests/lockfile, styles.css/tv.css, environment/compose/Dockerfile and all other deploy files unchanged |

## Added coverage

| Test file | New tests | Evidence |
| --- | --- | --- |
| server/test/import-matching.test.ts | 4 | Typo/artist/duration scoring, Japanese width/voicing, version conflicts, ambiguity/original IDs and provider deduplication |
| server/test/google-import.test.ts | 5 | Running progress before completion, owner/cursor deltas, reviewable provider failures/idempotent top-up, original-before-search order, ambiguous suggestions and retained restart checkpoints |
| server/test/cold-audio.test.ts | 5 | Usable fallback while primary body stalls, losing-source cancellation, Range/206, bytes before full file, selection deadline/abort, 416/HTML rejection and bounded burst admission |
| server/test/direct-client-cache.test.ts | 1 | Cached/default clients usable immediately, one advisory refresh, failed stale/default client retries a changed refreshed list once |
| server/test/playback-diagnostics.test.ts | 6 | Async trace isolation/redaction, JSON/HTML/opaque redirect/challenge classification, bounded radio retry, HTTP cold lifecycle/Range/no-store, telemetry limits and non-resolving error probes |
| server/test/player-lifecycle.test.ts | 5 | Actual bundled Zustand player with synthetic media: central entry points/manual edits/jump/shuffle/repeat; hidden ended handoff without another next URL; stale radio/auth errors; transient retry/pause intent; autoplay fallback |
| server/test/resolve-cancellation.test.ts | 1 | Cancelled consumer preserves another owner/independent process; same-ID rejoin recovers |
| server/test/wrapper.test.ts | 5 | No implicit success sleep, argument fidelity, transient retry cap/clean stdout, fatal/pass-through behavior, explicit legacy override and child signal/reaping |
| server/test/accounts.test.ts | 2 | Telemetry auth/CSRF boundary and error-probe ownership isolation |

The existing audio-budget regression was made deterministic by waiting for its observable budget-stop event rather than a guessed number of event-loop ticks. Its no-thrash assertion and the other original 58 tests remain intact.

## Environment and limits

Checks used Node v24.22.3 and pnpm v11.25.0; repository manifests remain Node-22-targeted/pnpm@10.14.0. Auth still requires Node 22.13+ for its existing built-in SQLite worker. No package/version/lockfile changes were needed. The offline install lacked a mirror metadata entry; the working tree reused the previously verified local dependency tree only after confirming the entire frozen lockfile was byte-identical. No new dependency was downloaded or dependency policy changed.

Player tests execute the actual player store with controlled media/API fixtures, not a real Chromium renderer or a physical locked Android process. Candidate/provider/wasphere/Google tests use injected or disposable fixtures, not operator secrets. The POSIX wrapper tests invoke a temporary fake executable, not the production yt-dlp installation. No Docker image/installer/device build, live provider import, public tunnel/Access/WAF inspection or audible latency measurement was performed.

The exact failed Takeout input/production adapter is absent from this ZIP. BUG-002's source matching/progress is fixed, but no measured reduction of the reported 387 misses is claimed. BUG-004/006 remain real-incident/device/edge-verification pending despite source instrumentation and recovery mitigations. Use DEMO-VERIFICATION.md and append sanitized evidence before marking those symptoms fully resolved.

## Approved BUG-007–012 + device-sync revision — 19 November 2026

| Check | Actual result |
| --- | --- |
| Full pnpm test script | **106 tests passed; 0 failed, 0 skipped** |
| pnpm typecheck script | Server, web, standalone native types and Electron types passed |
| pnpm build | Web/PWA production build passed; manifest/service worker generated |
| pnpm --filter @musike/server bundle | Passed |
| pnpm --filter @musike/web build:native | Passed; existing large-chunk advisory remains |
| pnpm --filter musike-desktop bundle | Passed |
| Node syntax check: presence service.mjs | Passed |
| git diff --check | Passed |
| Browser screenshot/UI runtime test | Attempted but blocked: no packaged Playwright browser; system Chromium then failed with socket Operation not permitted. No visual acceptance claimed. |
| Official Discord C++ SDK compilation/runtime | Not run: Developer Portal SDK headers/binaries and application access not supplied. HTTP service used a mock SDK process in tests. |
| Docker image, physical device, live provider and Cloudflare acceptance | Not run here; Hermes checklist supplied |

Environment: Node v24.22.3; available pnpm runner 11.25.0; repository declaration pnpm@10.14.0 is unchanged. The environment runner attempted dependency verification/build-policy rewriting on initial bare pnpm commands. Those workspace edits were removed. Checks were executed with environment-only `--config.verifyDepsBeforeRun=false --config.managePackageManagerVersions=false` so source/lockfile policy remained unchanged. The operator should use the declared pnpm 10.14.0 and production Node 22.13+ in the image pipeline. Dependency package versions and lockfile did not change.

Regressions added: Malaysian format equivalence and foreign rejection; consistent phone backup/backfill/idempotence and collision failure; server ownership/command/transfer fencing; two actual browser coordinator modules against the real synchronization backend, including reconnect, shuffle object identity and pause-before-output ordering; actual player hidden playing→waiting recovery, position retention and cancellation; Discord PKCE/owner/single-use/encrypted storage and identity uniqueness; playback/clear/disconnect and safe logs; real internal HTTP service authentication/capacity/cleanup with an injected mock SDK process.

One existing Google progress fixture was timing-sensitive: it observed processed=1 before its durable imported count reached 1 under parallel load. Its wait now requires both conditions; no Google engine behavior changed. Synthetic account fixtures were changed to Malaysian canonical-compatible examples. The original wrapper's ZIP permission was 0644 and direct execution failed; contents are unchanged and executable mode is restored.

These results establish source behavior, not the original tunnel cause, uninterrupted physical lock-screen audio, rendered narrow/TV UI quality, vendor SDK compatibility or production deployment. Historical results above belong to earlier packages.
