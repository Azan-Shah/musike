# 30 December 2026 — Device labels and website retirement of PWA features

- BUG-036 resolved in source. Android reports its configured name or model over the existing bridge without changing playback identity.
- BUG-037 resolved in source. Separate website and Android asset builds retain browser playback and move offline routes, downloads and health monitoring to the APK. First website load retires legacy origin caches, workers and browser audio. No server, database or CSS change.
- Rewrote README and updated the platform checks, release guidance and append-only Hermes dispositions. Earlier BUG-001–035 follow-ups stand, including unresolved external acceptance checks. No live deployment or APK signing performed.

# 22 December 2026 — Offline playback and shuffle

- Addressed BUG-007/022/023/028/032 playback and download paths. Kept Hermes synchronization guards, existing wrapper, authenticated ownership and all historical reports intact.
- Added automatic reachability checks and owner-verified offline handoff, local-first audio starts, interrupted download recovery, independent single-song protection, item-level retries, failure reasons and a global shuffle toggle. Added shared Jam order and randomized collection starts. No operator or database changes.
- Passed 219 tests, both TypeScript checks, PWA and server builds. Chromium with fixture media verified playback continuity, other-device denial and session revocation. The static delivery fixture emitted a Fastify listener warning. Physical devices, the installed PWA lifecycle and live provider behavior remain deployment checks. See HERMES-DEPLOYMENT.md.

# 7 December 2026 — Musike remediation and playlist search

- Added search within personal playlists and Favorites. Filtering applies to the entire collection while the selected track plays in its full collection context. Next-up paging follows the same queue through edits and track advances.
- Added authenticated, post-commit Library updates across open browsers and PWA clients. Kept optimistic edits and separated a confirmed backup write from its subsequent Library refresh.
- Staged playback candidate state before SQLite confirmation and made failed acknowledgements retryable. Added negotiated position-only requests and split source lifecycle and retry handling from player orchestration.
- Batched playlist-link import writes. Added in-process cache accounting, bounded audio reservations and HD admission. Reduced Admin and import polling overlap and deferred settings UI loading until open.
- Fixed stale-asset 404s, modal keyboard focus, failed playlist-delete navigation, concurrent admin settings patches and exact backup-version validation. No storage migrations. See `TEST-RESULTS.md` and `ACCEPTANCE-CHECKLIST.md` for fixture coverage and staging checks.

# 2 December 2026 — locked playback, song downloads and restore recovery

- Keep a complete collection started on the active device, including playback that first claims free output. Sync and same-installation mirrors carry bounded, revisioned windows so position commands target the correct occurrence.
- Preserve play intent for same-installation refresh and foreground recovery after a denied automatic hidden handoff. Retry the existing media source on unlock once and respect a subsequent Pause. Reattach the coordinator after a back/forward-cache return.
- Add direct song download and retry, deduplicated local progress, and reconnect handling for queued songs. Reuse prepared complete audio when already being saved and keep storage admission transactional.
- Preview invalid, duplicate and excess backup rows before confirmed Replace. Recover playlist-link imports with an atomic extraction checkpoint and durable per-track records. Retain the existing SQLite and IndexedDB schemas.
- Physical Samsung playback and live provider acceptance remain open. See the current acceptance checklist.

---

# 25 November 2026 — fixed track volume and release reliability

- Replace streaming RMS gain changes with fixed per-rendition loudness gain, peak-limited boost and source-bound start fades. Add the account-synced Off setting, with an additive backed-up migration.
- Persist Library edits before making them visible, preserve large valid version 1 backups, report skipped input and release idle snapshots. Reuse committed summaries and membership lookups.
- Admit playback SSE before HTTP headers, reuse accepted queue comparisons, and narrow Social polling and offline progress work. Keep auth-off support and existing playback/output contracts.
- Correct the BUG-035 YouTube History test and fence late link lookups after credential or account changes. Package a Git bundle and the Hermes push/staging/rollback procedure.

---

# Performance release with compiled server and PWA — 24 November 2026

- Start Library from an account-scoped index. Load a complete playlist or Favorites on demand and retain queue order after paging.
- Refresh full offline metadata only for opted-in installations. Save recent history to the local snapshot without downloading all playlists again.
- Preserve backup format, playlist import refresh, sharing access, and optimistic edit ordering.
- Fix Node 22 process and playback test fixtures. The production code retains its existing media and timer behavior.
- Include the verified query, CSS, paging, and SQLite improvements below in the prebuilt release.

---

# Performance audit and source overlay — 24 November 2026

- Page and filter personal playlists, page sidebar links, and load incoming shares through an owner-scoped summary endpoint.
- Batch direct and group grant evaluation and jam revocation membership reads. Reuse SQLite prepared statements, index four cleanup/recovery queries, and trim audit records inside the insert transaction.
- Keep tool discovery asynchronous and use shared tokens for focus, secondary controls, cards and panels.
- Apply after the 24 November unresolved-issues source revision. See the current acceptance and deployment notes.

---

# Approved source revision — 24 November 2026

- Fix BUG-007/022 unlock/probe ordering, preserve failure classification and bounded recovery; retain ten-transition synthetic coverage and require physical Samsung acceptance.
- Fix BUG-029–031 forward seek publication, stable account/browser identity with exclusive tab coordination, stale-output labels/disconnect notification and event-driven jam grant waiting. Retain explicit takeover and epochs.
- Implement BUG-032 Favourites pin/update, bounded per-track progress, confirmed personal-library cascade and initiating-installation-only cached-audio deletion with late-write fencing.
- Improve BUG-033/002 Google-first source mapping, per-collection supplementation, partial-source retention, anonymous original-ID fallback, queued/resolving progress and safe failure reasons; retain uncertain replacement review.
- Implement BUG-034 shared appearance/language/normalization preferences through existing account API/heartbeat, worker migration `account-appearance-v1`, revision protection and no-echo subscriptions.
- Preserve all existing fixes and operator configuration. Restore archive-lost executable metadata on the unchanged yt-dlp wrapper.
- See TEST-RESULTS.md and current acceptance checklist; source tests are separate from live device/provider/Docker acceptance. No deployment performed.

---

## 23 November 2026 — playback recovery, account normalization and shared offline Library

- BUG-007/022: preserve notification play intent through bounded recovery; actual-ended/duplicate guards; three bounded nearest-first complete upcoming bodies; next-downloaded successor after exhausted automatic personal retries; better lifecycle evidence and classified origin failures.
- BUG-001/004/006: retain previous mitigations; add one deadline-bounded fresh candidate pass after confirmed 403/410 and safe transport/provider categories. Origin evidence does not establish expired URLs or mobile dead-zone causation; probes intentionally read recorded errors.
- BUG-027: Quiet/Standard/Loud (Standard default), measured browser audio/video level matching with sample-peak protection, independent volume/mute and owner-scoped account preference synchronization. Add backed-up `audio-normalization-v1` worker migration and authenticated PATCH contract.
- BUG-028/023: reuse online Library/Collection/player components offline, grey missing bodies, preserve all-downloads access, explicit online individual download queue, read-only offline metadata/navigation, non-destructive IndexedDB v2 owner snapshots and logout purge.
- BUG-002/003/005/008–021/024–026 reviewed: existing accepted source fixes/guardrails retained; external provider, SDK, tunnel, Docker and physical-device acceptance remains separate. Wrapper content, runtime dependencies, lockfile, CSS and operator configuration are unchanged; archive-lost wrapper executable bit is restored.
- Validation: 165 tests, no failures/skips/cancellations; TypeScript, web/PWA and server bundle pass. No deployment. A07 locked automatic transitions, actual Web Audio output/visuals and real storage acceptance remain pending.

# 20 November 2026 — approved all-issues review / BUG-025–026 and Android transitions

- Fixed unchanged lookahead queues permanently blocked by BudgetFull; preserve bounded 30-second retries, revisions, active leases and no-thrash behavior.
- Fixed repeat-one jam timeline projection/alignment, native repeat continuity, prompt host discontinuity publication and stale-progress rejection. Preserve same-song media sources during jam updates and recover missed same-song playing commands.
- Start bounded next-body preparation before server readyIds; hydrate downloaded next audio while offline playback is still active. Retry exhausted transient preloads after backoff; fence stale hydration and tolerate optional storage failure.
- Ignore queued pause events when the current element is actually playing. Retain one browser audio element, Media Session intent, explicit pause and account output fencing.
- Reject truncated declared-length bodies in both preload and persistent audio downloads. Preserve audio-only/owner-scoped storage and existing schemas.
- Retained every accepted historical fix; restored only the wrapper executable bit lost by the uploaded ZIP. Wrapper contents, dependencies, CSS, endpoints, DOM hooks, schemas and operator configuration remain unchanged.
- Verification: original 138 tests and final 149 tests pass; typechecks, web/PWA and server bundles pass. A07/A15 physical locked playback, real providers/Discord/edge and Docker acceptance remain pending. No deployment performed.

---

# 20 November 2026 — approved BUG-021–024 / BUG-007 revision

- Fixed React/SVG event serialization at control callbacks and the typed remote/jam command boundary; retained Hermes BUG-018–020 fixes.
- Reworked browser audio transitions around one audio element, complete-body handoffs, intent-aware Media Session and idempotent lock-screen play/pause. Real Samsung validation remains pending.
- Added opt-in audio-only offline storage, selected budgets, recents, explicit personal-playlist downloads/updates/resume, pin-protected LRU admission, usage controls, offline authenticated entry, output fencing and logout purge. No general API/video caching or new SQLite schema/endpoints.
- Replaced the old opaque artwork cache only and compacted playlist import presentation while retaining modal scrolling; stopped terminal import polling.
- Added DOM/IndexedDB regression dependencies only. Existing runtime versions, shell wrapper content, Dockerfile, operator environment/compose/deployment settings, social/admin/Discord behavior and web/PWA-only scope are preserved.
- Verification: 138 tests; typechecks, web/PWA and server bundle pass. Physical Samsung/PWA/real-provider and Docker acceptance remain operator checks.

---

# Changelog

## Unreleased — BUG-007–012 and device synchronization — 2026-11-19

- BUG-007: corrected the incident interpretation from the supplied 48-event export: the next track started hidden, then stalled. Added contiguous-buffer handoff checks, queue-request coalescing, an eight-second no-progress deadline and two cancellable hidden-state retries preserving position. Real Samsung/edge cause remains acceptance-pending.
- BUG-010: fixed operation/request/media-state diagnostic fields, resolved-IP and traceable failure/audit stdout records, structured startup. Existing SQLite audit/progress functions retained by user decision; no app log files.
- BUG-011: Malaysian +60 canonical identity input/storage and digits-only wasphere delivery; consistent worker backups, collision/invalid preflight, transactional idempotent users/invites backfill and OTP invalidation.
- Added authenticated account-level playback synchronization, bounded owner state/commands/SSE, per-document identities, stale-write fencing and pause-confirmed transfers. Volume/appearance/video preference remain local; no forced takeover of unreachable output.
- BUG-009: added owner-bound Discord OAuth/PKCE, encrypted token lifecycle and an isolated authenticated C++ SDK service source. Vendor SDK compilation/headless operation/app eligibility and real profile acceptance remain unverified; feature gracefully hides without configuration.
- BUG-008: completed the reference evaluation and exact Hermes retirement instructions; actual platform deletion is deliberately a separate Hermes commit. BUG-012: delivered evidence-first Cloudflare/tunnel audit prompt with Azan approval and rollback gates.
- BUG-002 remains awaiting the user's import rerun; BUG-003 closed by user acceptance; BUG-005 provisionally accepted, wrapper content retained (executable archive metadata corrected). Original Hermes reports remain append-only.
- Added playback/Discord tables via backed-up worker migration; dependencies, CSS tokens and existing operator configs unchanged. See TEST-RESULTS.md and PRODUCTION-FIXES-IMPACT.md.

## Unreleased — targeted BUG-002–006 fixes — 2026-11-19

- BUG-002: original-ID validation, Unicode title/artist/duration/version ranking, ordered bounded resolver fallbacks and reviewable uncertain/provider failures. Added live progress, bounded report deltas/checkpoints and preserved restart reports; retries remain idempotent. The supplied source has no Takeout adapter; the reported failed export still needs demo reproduction.
- BUG-003: cold audio uses the same first-usable-byte primary/direct race as preparation, with bounded admission/timeouts and preserved Range/no-store. Browser preloading/handoff uses server-ready media, stale queues are cancelled, and shared subprocess cancellation respects other consumers.
- BUG-004: correlated request/trace/stage timings and available Cloudflare Ray IDs; bounded client telemetry/export, manual redirect/error classification, recent failure probes without re-resolution, radio/media retry and lifecycle recovery. The production incident cause remains verification-pending.
- BUG-005: user-approved wrapper-only deployment exception. Removed implicit success sleep, bounded/classified metadata retries, clean final stdout and signal forwarding. Explicit legacy delay compatibility is preserved; other operator files are unchanged.
- BUG-006: browser buffering before background transitions and lifecycle diagnostics/recovery, with synthetic hidden-state tests. No speculative public API caching, WAF exception, keep-alive header or Background Sync scheduler was added. Real locked-device/tunnel verification remains outstanding.
- BUG-001: original field report/mitigation retained. No claim that upstream URL semantics or the historical wrapper explanation were verified here.
- Validation: see TEST-RESULTS.md. SQLite schema, dependencies, CSS tokens and auth/native ownership boundaries are unchanged. Complete replacements and a clean patch are delivered in one source overlay.


## Unreleased — WIP demo package — 2026-11-18

### Phase 1 — Queue pre-caching

- Added server-controlled lookahead, full audio-byte caching, concurrent primary/direct candidate preparation and local Range playback for warm tracks.
- Shared audio/HD cache accounting, reservations, active-response leases and queue priority prevent lookahead from evicting nearer-needed/current media. Budget blockage stops a stable window; rapid skips replace/cancel old byte work and stale request revisions are ignored.
- Wired playlist, manual/optimistic, repeat-all and proactively filled radio queues to the same preparation path. Server defaults preserve existing device choices.
- Reviewed HERMES BUG-001. Warm cached audio avoids URL age and wrapper-delay resolution at the switch. Retained the operator's wrapper and its reported mitigation; cold live/provider behavior remains a demo check, not a claimed upstream root-cause fix.

### Phase 2 — Accounts and WhatsApp OTP

- Added opt-in hard login wall, invite-only per-user libraries and a once-only ADMIN_PHONE bootstrap, plus a container-compatible promotion/revocation CLI.
- Implemented the specified wasphere send contract without automatic ambiguous-result retries, hashed six-digit single-use OTPs, cooldown/rate/attempt limits and secure refresh-backed cookies with server logout.
- Selected SQLite WAL in a worker thread; added transactional, backed-up/idempotent shared-JSON ownership migration. Auth off retains the legacy JSON flow. No new dependency versions or deployment-file edits.
- Added session-scoped player persistence and media shutdown on observed session expiry. Hosted iOS audio uses same-origin WebView cookies; standalone native storage/bridge remain available.

### Phase 3 — Admin and operations

- Added admin-only persisted media/OTP settings, invites, roles, approval/disable controls, last-admin protection, cache usage, retained error/audit tail and heartbeat presence with IPs.
- Added explicit proxy IP/CIDR trust with no forwarded-header trust by default. The same resolved IP feeds OTP limits, presence and structured audit/error attribution.
- Restricted existing instance tool controls to admins when auth is enabled; device appearance settings remain available to everyone. Audit logging omits request queries, headers and provider credentials.

### Phase 4 — YouTube Music import

- Added per-user optional Google authorization-code/PKCE consent using only youtube.readonly, encrypted server-side refresh credentials and owner-bound callback state. Playback never receives these credentials.
- Added ordered playlist and album-as-playlist imports, likes, latest-60 history attempts, origin labels, bounded per-item reports, conservative title/artist matching and idempotent top-ups with batched mappings.
- Added default-off per-user daily sync, cancellation, disconnect/revocation and restart recovery. Reports refresh the library and render at most 100 rows per page.
- Public playlists/likes have API fallbacks. Albums/history depend on the private Music adapter; refusal/limits produce partial/unavailable reports. Subscriptions are skipped because Musike has no artist-follow model. Live provider acceptance is explicitly outstanding.

### Validation and delivery

See `TEST-RESULTS.md` and `ACCEPTANCE-CHECKLIST.md`. The source overlay includes full changed/new files, architecture, implementation mapping and operator setup notes. Operator-owned `.env`, compose and deployment files are excluded.


## 19 November 2026 — expanded web/PWA production revision

- Resolved BUG-008 in source: retired Electron/Capacitor applications and native build/installer wiring; repaired source Docker inputs and regenerated the pnpm lockfile without adding package versions.
- Updated BUG-007 mitigation with bounded complete next-track bytes, active-element Blob handoff, safe cancellation and one fresh foreground recovery; Samsung acceptance remains pending.
- Reviewed BUG-013 with real inbound liveness, bounded transfer recovery and user-triggered stale takeover; preserved old-epoch fencing and normal pause acknowledgements.
- Preserved the working BUG-014 Discord system CA fix; removed temporary SDK file logging and forwarded allowlisted numeric diagnostics to stdout.
- Implemented BUG-015 public playlist-link import with per-item progress, owner-scoped checkpoints, partial failure/retry and duplicate prevention.
- Implemented BUG-016 friend requests, groups, viewer/editor sharing, explicit copies, opt-in presence and versioned jam rooms above private device ownership.
- Resolved BUG-017 in source: paged admin playback visibility, guarded audited permanent deletion and direct Malaysian phone editing without OTP, as explicitly approved; sessions/challenges are revoked and UUID ownership stays stable.
- Kept earlier bug dispositions factual, historical Hermes reports intact and real provider/device/Docker acceptance separate from fixtures.

## 30 December 2026 • Private Android build
The owner authorized Android source alongside the web app. The bundled UI delegates playback to a Media3 service via an origin-restricted bridge. Existing server and production deployment files are unchanged. See HERMES_PCM0267.md for isolated assembly, private signing, owner-only acceptance checks, deferred Cast and device limitations. Earlier native retirement notes describe the pre-Android baseline.

## 30 December 2026 — Android build 3

- BUG-038. Apply system bar, cutout and keyboard clearance once across Android versions. Record changed inset values in the existing bounded journal.
- Declare notification permission and ask once during eligible Android 13+ playback. No change to Media3 controls, browser assets, APIs or storage schema.
- Retain the dated BUG-001 through BUG-037 dispositions. Live checks, including BUG-007/022, remain separate.

## 30 December 2026 — Android build 4

- Register the existing playback session with MediaSessionService before direct playback starts. Preserve build 3 screen spacing and permission handling. A07 notification panel report recorded in HERMES_FOUND_BUGS.md.
