import { android, clearNative } from "../native/bridge";
import { claimDeviceDownloads } from "./offlineStore";
import { recordPlayback } from "./playbackDiagnostics";
import { normalizationOf, rememberResponseLoudness, type Normalization } from "./audioNormalizationCore";
import { getT } from "../i18n";
import { useOffline, type DownloadProgress } from "../stores/offline";
import { useSession } from "../stores/session";
import type { Library, Playlist, Track } from "./types";
import { BUDGETS, MAX_AUDIO, MIB, queueSong, finishSong, unprotectSong, allowOfflineTrack, offlineIdentity, offlineSettings, offlineSummary, readOfflineLibrary, saveOfflineLibrary, purgeOfflineOwner, offlineAudioEntry, readOfflineAudio, removeOfflineTrack, removeOfflinePin, saveOfflineAudio, touchOfflineAudio, trimOfflineAudio, writeOfflinePin } from "./offlineStore";

const OWNER = "musike:offline-owner";
export const offlineOwner = () => { try { return sessionStorage.getItem("musike:user") || null; } catch { return null; } };
let generation = 0;
let controller: AbortController | null = null;
let recent: Track | null = null;
const requested = new Map<string, Track>();
type SongJob = { track: Track; progress: DownloadProgress; queuedAt: number; traceId: string };
const songJobs = new Map<string, SongJob>();
let songOwner: string | null = null;
let explicitActive: string | undefined;
const preparedWrites = new Map<string, Promise<void>>();
function songProgress(track: Track, patch: Partial<DownloadProgress>) {
  let job = songJobs.get(track.id);
  if (!job || patch.status === "queued" && job.progress.status !== "queued") {
    job = { track, queuedAt: Date.now(), traceId: crypto.randomUUID(),
      progress: { id: track.id, title: track.title, bytes: 0, total: null, status: "queued" } };
    songJobs.set(track.id, job);
    recordPlayback("download.queued", { videoId: track.id, traceId: job.traceId });
  }
  job.progress = { ...job.progress, ...patch };
  if (songJobs.size > 100) {
    const finished = [...songJobs].find(([, job]) => job.progress.status === "ready" || job.progress.status === "failed");
    if (finished) songJobs.delete(finished[0]);
  }
  useOffline.setState({ songs: [...songJobs.values()].map(job => job.progress) });
}
const pendingPins = new Map<string, Playlist>();
let running = false;
const notify = (message = "changed") => { if (typeof BroadcastChannel !== "undefined") { const channel = new BroadcastChannel("musike-offline"); channel.postMessage(message); channel.close(); } };
let refreshRevision = 0;
export async function refreshOffline() {
  const owner = offlineOwner(); if (!owner) return;
  const revision = ++refreshRevision;
  const current = () => revision === refreshRevision && owner === offlineOwner();
  try {
    const [summary, estimate, persistent] = await Promise.all([
      offlineSummary(owner), navigator.storage?.estimate().catch(() => null), navigator.storage?.persisted?.().catch(() => false),
    ]);
    if (current()) useOffline.setState({ summary, siteUsage: estimate?.usage ?? null, persistent: persistent ?? false });
  } catch { if (current()) useOffline.setState({ error: getT().offline.storageUnavailable }); }
}
export function forgetOfflineAccount() { if (android) clearNative(); cancelOfflineDownloads(); localStorage.removeItem(OWNER); }
export async function rememberOfflineAccount(id: string, name: string, normalization?: Normalization) {
  try {
    if (offlineOwner() !== id) return;
    if (android) await claimDeviceDownloads(id);
    await offlineSettings(id, { name, normalization: normalizationOf(normalization) });
    if (offlineOwner() === id) localStorage.setItem(OWNER, id);
  } catch {}
}
export async function cachedOfflineAccount() {
  try {
    const owner = localStorage.getItem(OWNER); if (!owner) return null;
    const settings = await offlineIdentity(owner);
    if (!settings) return null;
    return { id: owner, normalization: normalizationOf(settings.normalization), name: settings.name, phone: "", role: "user" as const, status: "active" };
  } catch { return null; }
}
export async function rememberOutput(eligible: boolean, active?: string | null, deviceId?: string, transfer = false) {
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined") return;
  try {
    const key = `musike:output-device:${owner}`;
    if (eligible && deviceId) localStorage.setItem(key, deviceId);
    if (!eligible && !transfer && active && active === localStorage.getItem(key)) return;
    await offlineSettings(owner, { eligible });
  } catch {}
}
export async function setOfflineBudget(mib: number, enabled: boolean) {
  const owner = offlineOwner(); if (!owner || !BUDGETS.includes(mib as typeof BUDGETS[number])) return;
  cancelOfflineDownloads();
  await offlineSettings(owner, { enabled, budget: mib * MIB });
  if (enabled) { await navigator.storage?.persist?.().catch(() => false); await resumeDownloads(); }
  await trimOfflineAudio(owner); await refreshOffline(); notify();
}
export function cancelOfflineDownloads() {
  generation++;
  controller?.abort();
  controller = null;
  recent = null;
  pendingPins.clear();
  requested.clear();
  unreadable.clear();
  songJobs.clear();
  songOwner = null;
  explicitActive = undefined;
  useOffline.setState({ progress: [], songs: [] });
}
export function pauseOfflineNetwork() {
  controller?.abort();
  recent = null;
  pendingPins.clear();
}
/** No range response, opaque response, HTML or video MIME can become a downloaded song. */
export async function fetchCompleteAudio(id: string, signal: AbortSignal, transport: typeof fetch = fetch, progress?: (bytes: number, total: number | null) => void, traceId?: string): Promise<Blob> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("audio");
  const response = await transport(`/api/stream/${id}/audio`, { credentials: "same-origin", redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
    ...(traceId && { headers: { "x-musike-trace": traceId } }) });
  const type = response.headers.get("content-type") ?? "";
  const length = Number(response.headers.get("content-length"));
  if (response.status === 401) window.dispatchEvent(new Event("musike:unauthorized"));
  if (response.status !== 200 || response.redirected || response.headers.has("content-range") ||
      !type.toLowerCase().startsWith("audio/") || !response.body || length > MAX_AUDIO) {
    await response.body?.cancel().catch(() => {});
    if (response.status >= 500 || [408, 429].includes(response.status)) throw new Error("transient");
    throw new Error(length > MAX_AUDIO ? "limit" : response.status >= 400 ? "unavailable" : "audio");
  }
  const reader = response.body.getReader(); const chunks: Uint8Array<ArrayBuffer>[] = []; let bytes = 0;
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; progress?.(bytes, length > 0 ? length : null); if (bytes > MAX_AUDIO) throw new Error("limit"); chunks.push(new Uint8Array(value)); }
  } finally { await reader.cancel().catch(() => {}); }
  if (!bytes || length > 0 && bytes !== length || signal.aborted) throw new Error("incomplete");
  return rememberResponseLoudness(new Blob(chunks, { type }), response);
}
// A decode failure must not keep sending the player back to the same Blob.
// Keep the old bytes until a validated full replacement commits.
const unreadable = new Set<string>();
export function markUnreadable(track: Track) {
  const owner = offlineOwner();
  if (!owner) return;
  if (unreadable.size >= 100) unreadable.delete(unreadable.values().next().value!);
  unreadable.add(owner + ":" + track.id);
}
export async function offlineAudioBlob(id: string) {
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined") return null;
  if (unreadable.has(owner + ":" + id)) return null;
  try { return await readOfflineAudio(owner, id); } catch { return null; }
}
export async function offlineAudioUrl(id: string) {
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined") return null;
  try { const blob = await offlineAudioBlob(id); return blob ? URL.createObjectURL(blob) : null; } catch { return null; }
}
/** Explicit click queues a bounded, protected audio download; it never starts playback. */
export async function downloadOfflineTrack(track: Track) {
  const owner = offlineOwner(); if (!owner || useSession.getState().offline) throw new Error(getT().offline.onlineRequired);
  if (songOwner && songOwner !== owner) cancelOfflineDownloads();
  songOwner = owner;
  const stamp = generation;
  const enabled = await allowOfflineTrack(owner, track.id);
  if (stamp !== generation || owner !== offlineOwner()) return;
  if (!enabled) throw new Error(getT().offline.enableFirst);
  if (requested.has(track.id) || explicitActive === track.id) return;
  if (requested.size >= 100) throw new Error(getT().offline.downloadQueueFull);
  if (!await queueSong(owner, track)) throw new Error(getT().offline.downloadQueueFull);
  if (stamp !== generation || owner !== offlineOwner() || requested.has(track.id) || explicitActive === track.id) return;
  requested.set(track.id, track);
  songProgress(track, { status: "queued", bytes: 0, total: null });
  void drain();
}
export async function retryOfflineTrack(id: string) {
  const job = songJobs.get(id);
  if (job && songOwner === offlineOwner()) await downloadOfflineTrack(job.track);
}
export async function snapshotOfflineLibrary(library: Library) {
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined" || useSession.getState().offline) return;
  try { await saveOfflineLibrary(owner, library); }
  catch { if (offlineOwner() === owner) useOffline.setState({ error: getT().offline.metadataUnavailable }); }
}
export async function offlineLibrarySnapshot(): Promise<Library> {
  const owner = offlineOwner(); if (!owner) return { favorites: [], history: [], playlists: [] };
  const stored = await readOfflineLibrary(owner);
  if (stored) return stored;
  const summary = await offlineSummary(owner);
  return { favorites: [], history: summary.entries.map(e => e.track), playlists: summary.pins.map(p => p.pending ?? p.playlist) };
}
export function cacheRecentAudio(track: Track) {
  const owner = offlineOwner(); if (!owner || useSession.getState().offline) return;
  recent = track; void drain();
}
export async function retainPreloadedAudio(track: Track, blob: Blob) {
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined") return;
  const key = `${owner}:${track.id}`;
  if ((songOwner === owner && explicitActive === track.id) || preparedWrites.has(key) || preparedWrites.size >= 3) return;
  const work = (async () => {
    try {
      if (await saveOfflineAudio(owner, track, blob) && owner === offlineOwner()) { unreadable.delete(key); void refreshOffline(); notify(); }
    } catch { /* Playback never waits for persistence. */ }
  })();
  preparedWrites.set(key, work);
  try { await work; } finally { if (preparedWrites.get(key) === work) preparedWrites.delete(key); }
}
export async function touchDownloadedAudio(id: string) {
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined") return;
  try { await touchOfflineAudio(owner, id); } catch {}
}
export async function pinOfflinePlaylist(playlist: Playlist) {
  const owner = offlineOwner(); if (!owner || useSession.getState().offline) return;
  const stamp = generation;
  const summary = await offlineSummary(owner);
  if (stamp !== generation || owner !== offlineOwner()) return;
  if (!summary.settings.enabled) { useOffline.setState({ error: getT().offline.enableFirst }); return; }
  const old = summary.pins.find(p => p.id === playlist.id);
  const target = new Set(playlist.tracks.map(track => track.id));
  await offlineSettings(owner, { paused: false, deleted: (summary.settings.deleted ?? []).filter(id => !target.has(id)) });
  await writeOfflinePin({ owner, id: playlist.id, playlist: old?.playlist ?? { ...playlist, tracks: [] }, pending: playlist, error: "" });
  if (stamp !== generation || owner !== offlineOwner()) return;
  pendingPins.set(playlist.id, playlist); recent = null; await refreshOffline(); void drain();
}
export async function unpinOfflinePlaylist(id: string) {
  const owner = offlineOwner(); if (!owner) return;
  cancelOfflineDownloads(); await removeOfflinePin(owner, id); await trimOfflineAudio(owner); await refreshOffline(); notify();
}
export async function clearOfflineRecents() {
  const owner = offlineOwner(); if (!owner) return;
  cancelOfflineDownloads(); await trimOfflineAudio(owner, true); await refreshOffline(); notify();
}
export async function logoutOfflineData() {
  if (android) clearNative();
  const owner = offlineOwner(); cancelOfflineDownloads();
  // Remove the offline entry point before cleanup; a failed deletion never permits offline login.
  localStorage.removeItem(OWNER); sessionStorage.removeItem("musike:user");
  if (owner) { localStorage.removeItem(`musike:output-device:${owner}`); localStorage.removeItem(`musike:player:${owner}`); await purgeOfflineOwner(owner); }
  useOffline.setState({ summary: null }); notify(`logout:${owner}`);
}
const offlineNetworkUnavailable = () => !!useSession.getState().offline || navigator.onLine === false;
async function drain() {
  if (running || offlineNetworkUnavailable()) return;
  const owner = offlineOwner(); if (!owner || typeof indexedDB === "undefined") return;
  running = true; const stamp = generation; useOffline.setState({ busy: true, error: "" });
  const current = () => stamp === generation && owner === offlineOwner();
  const items = new Map<string, DownloadProgress>();
  let batch = false;
  let activeId: string | undefined;
  let explicit: Track | undefined;
  let job: SongJob | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSummaryAt = Date.now();
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!current()) return;
    if (explicit) {
      const result = items.get(explicit.id);
      if (result) songProgress(explicit, result);
    } else if (batch) useOffline.setState({ progress: [...items.values()] });
  }
  function progress(id: string, patch: Partial<DownloadProgress>) {
    const item = items.get(id);
    if (!current() || !item) return;
    items.set(id, { ...item, ...patch });
    timer ??= setTimeout(flush, 120);
  }
  try {
    const settings = await offlineSettings(owner);
    if (!current() || offlineNetworkUnavailable()) return;
    if (!settings.enabled || settings.paused) { cancelOfflineDownloads(); return; }
    const playlist = pendingPins.values().next().value;
    batch = !!playlist;
    if (playlist) pendingPins.delete(playlist.id);
    explicit = playlist || songOwner !== owner ? undefined : requested.values().next().value;
    if (!playlist && songOwner && songOwner !== owner) requested.clear();
    if (explicit) {
      explicitActive = explicit.id;
      job = songJobs.get(explicit.id);
      requested.delete(explicit.id);
    }
    const track = explicit ?? recent; if (!explicit) recent = null;
    const tracks = playlist?.tracks ?? (track ? [track] : []);
    for (const item of tracks) items.set(item.id, { id: item.id, title: item.title, status: "queued", bytes: 0, total: null });
    flush();
    let round = tracks;
    let failed = false;
    for (let attempt = 0; round.length && attempt <= 3; attempt++) {
      const retry: Track[] = [];
      if (attempt) {
        controller = new AbortController();
        const signal = controller.signal;
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, 500 * 2 ** (attempt - 1));
          signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        if (!current() || signal.aborted) return;
      }
      for (const item of round) {
        if (!current() || offlineNetworkUnavailable()) return;
        activeId = item.id;
        controller = new AbortController();
        const signal = controller.signal;
        try {
          await preparedWrites.get(owner + ":" + item.id);
          if (!current() || signal.aborted) return;
          const cached = await offlineAudioEntry(owner, item.id);
          const local = cached && await offlineAudioBlob(item.id);
          if (!current() || signal.aborted) return;
          let bytes: number;
          if (local) {
            if (explicit) await finishSong(owner, item.id, true);
            else if (!playlist) await touchOfflineAudio(owner, item.id);
            bytes = local.size;
          } else {
            progress(item.id, { status: "downloading", bytes: 0, total: null, reason: undefined });
            if (explicit) flush();
            let firstByte = true;
            const started = Date.now();
            const blob = await fetchCompleteAudio(item.id, signal, fetch, (bytes, total) => {
              if (firstByte && bytes && job && current()) {
                firstByte = false;
                recordPlayback("download.first_byte", { videoId: item.id, traceId: job.traceId, ms: Date.now() - started });
              }
              progress(item.id, { bytes, total });
            }, job?.traceId);
            if (!current() || signal.aborted) return;
            if (!await saveOfflineAudio(owner, item, blob, playlist ? 0 : Date.now(), !!explicit)) throw new Error("budget");
            unreadable.delete(owner + ":" + item.id);
            bytes = blob.size;
          }
          if (!current()) return;
          progress(item.id, { status: "ready", bytes, total: bytes, reason: undefined });
          if (playlist && Date.now() - lastSummaryAt >= 1000) { await refreshOffline(); lastSummaryAt = Date.now(); }
          if (job) recordPlayback("download.ready", { videoId: item.id, traceId: job.traceId, ms: Date.now() - job.queuedAt,
            reason: local ? "stored" : "committed" });
        } catch (error) {
          if (!current() || signal.aborted || offlineNetworkUnavailable()) return;
          const e = error as Error;
          const timeout = e.name === "TimeoutError" || e.name === "AbortError";
          const network = e.name === "TypeError" || e.name === "NetworkError" || e.message === "transient";
          if (attempt < 3 && (timeout || network || e.message === "incomplete")) {
            retry.push(item);
            progress(item.id, { status: "queued", bytes: 0, total: null });
            continue;
          }
          failed = true;
          const f = getT().offline;
          const reason = e.message === "budget" || e.name === "QuotaExceededError" ? f.budgetFull :
            timeout ? f.timeout : network ? f.network : e.message === "limit" ? f.tooLarge :
            e.message === "unavailable" ? f.unavailableAudio : e.message === "audio" || e.message === "incomplete" ?
            f.invalid : e.name.endsWith("Error") && e.name !== "Error" ? f.storageUnavailable : f.incomplete;
          progress(item.id, { status: "failed", reason });
          useOffline.setState({ error: reason });
          recordPlayback("download.failed", { videoId: item.id, traceId: job?.traceId, reason: timeout ? "timeout" :
            network ? "network" : e.message === "budget" ? "budget" : "incomplete" });
          if (explicit) await finishSong(owner, item.id, false);
        }
      }
      round = retry;
    }
    if (playlist && current() && !failed) await writeOfflinePin({ owner, id: playlist.id, playlist, pending: null, error: "" });
  } catch {
    if (current()) {
      if (activeId) progress(activeId, { status: "failed", reason: getT().offline.storageUnavailable });
      useOffline.setState({ error: getT().offline.storageUnavailable });
    }
  } finally {
    flush();
    running = false;
    explicitActive = undefined;
    controller = null;
    useOffline.setState({ busy: false });
    if (current()) { void refreshOffline(); notify(); }
    if (recent || pendingPins.size || requested.size) void drain();
  }
}
globalThis.window?.addEventListener?.("online", () => { if (requested.size) void drain(); });
useSession.subscribe?.((state, previous) => {
  if (state.user?.id !== previous.user?.id) {
    cancelOfflineDownloads();
    useOffline.setState({ summary: null, error: "" });
  } else if (state.offline && !previous.offline) pauseOfflineNetwork();
});

export async function pauseDownloads() {
  const owner = offlineOwner();
  cancelOfflineDownloads();
  if (owner) { await offlineSettings(owner, { paused: true }); await refreshOffline(); }
}
export async function resumeDownloads(manual = false) {
  const owner = offlineOwner();
  if (!owner || offlineNetworkUnavailable()) return;
  const stamp = generation;
  const summary = await offlineSummary(owner);
  if (!summary.settings.enabled || (summary.settings.paused && !manual)) {
    if (stamp === generation && owner === offlineOwner()) await refreshOffline();
    return;
  }
  if (manual) await offlineSettings(owner, { paused: false });
  if (stamp !== generation || owner !== offlineOwner() || offlineNetworkUnavailable()) return;
  for (const pin of summary.pins) if (pin.pending) pendingPins.set(pin.id, pin.pending);
  songOwner = owner;
  for (const track of summary.settings.pendingSongs ?? []) {
    if (explicitActive === track.id || requested.has(track.id)) continue;
    requested.set(track.id, track);
    songProgress(track, { status: "queued", bytes: 0, total: null });
  }
  if (manual) for (const { track, progress } of [...songJobs.values()]) {
    if (progress.status === "failed" && stamp === generation && owner === offlineOwner()) await downloadOfflineTrack(track);
  }
  if (requested.size || pendingPins.size) void drain();
  await refreshOffline();
}
export async function releaseDownload(id: string) {
  const owner = offlineOwner();
  if (owner) { await unprotectSong(owner, id); await refreshOffline(); notify(); }
}

/** Pending snapshots resume as captured. Changing the target requires an explicit update. */
export const playlistRevision = (p: Playlist) => JSON.stringify([p.name, p.tracks.map(t => [t.id, t.title, t.artist])]);

/** Only this browser installation is purged; no other device download receives a tombstone. */
export async function deleteLocalAudio(id: string) {
  const owner = offlineOwner(); if (!owner) return;
  cancelOfflineDownloads(); await removeOfflineTrack(owner, id); await refreshOffline(); notify();
}
