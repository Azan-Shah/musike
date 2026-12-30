import { android, send, freeSpace, reserve, mirror } from "../native/bridge";
import { loudnessOf, rememberLoudness, type LoudnessMeasurement, type Normalization } from "./audioNormalizationCore";
import type { Library, Playlist, Track } from "./types";

export const BUDGETS = [512, 1024, 2048] as const;
export const MIB = 1024 * 1024;
export const MAX_AUDIO = 64 * MIB;
export interface OfflineSettings { pendingSongs?: Track[]; paused?: boolean; deleted?: string[]; normalization?: Normalization; owner: string; enabled: boolean; budget: number; eligible: boolean; name: string; }
export interface AudioEntry { manual?: boolean; owner: string; id: string; track: Track; bytes: number; played: number; }
export interface OfflinePin { owner: string; id: string; playlist: Playlist; pending: Playlist | null; error: string; }
export interface OfflineSummary { settings: OfflineSettings; entries: AudioEntry[]; pins: OfflinePin[]; bytes: number; }
const defaults = (owner: string): OfflineSettings => ({ owner, enabled: android, budget: 1024 * MIB, eligible: false, name: "" });
const request = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error ?? new Error("Storage transaction aborted")); tx.onerror = () => {}; });
let opening: Promise<IDBDatabase> | undefined;
function db() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("Offline storage unavailable")); return; }
    const r = indexedDB.open("musike-offline", 2);
    r.onupgradeneeded = () => {
      for (const name of ["audio", "blobs", "pins"]) {
        if (r.result.objectStoreNames.contains(name)) continue;
        const s = r.result.createObjectStore(name, { keyPath: ["owner", "id"] });
        s.createIndex("owner", "owner");
        if (name === "audio") s.createIndex("recent", ["owner", "played"]);
      }
      if (!r.result.objectStoreNames.contains("settings")) r.result.createObjectStore("settings", { keyPath: "owner" });
      if (!r.result.objectStoreNames.contains("library")) r.result.createObjectStore("library", { keyPath: "owner" });
    };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = undefined; }; resolve(r.result); };
    r.onerror = () => { opening = undefined; reject(r.error); };
    r.onblocked = () => { opening = undefined; reject(new Error("Close other Musike tabs to update storage")); };
  });
}
async function transaction<T>(names: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => Promise<T>) {
  const tx = (await db()).transaction(names, mode); const complete = done(tx);
  try { const value = await run(tx); await complete; return value; }
  catch (error) { try { tx.abort(); } catch {} await complete.catch(() => {}); throw error; }
}
async function rows<T>(tx: IDBTransaction, store: string, owner: string): Promise<T[]> {
  return request(tx.objectStore(store).index("owner").getAll(IDBKeyRange.only(owner)));
}
export async function offlineSummary(owner: string): Promise<OfflineSummary> {
  return transaction(["settings", "audio", "pins"], "readonly", async tx => {
    const [settings, entries, pins] = await Promise.all([
      request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner)), rows<AudioEntry>(tx, "audio", owner), rows<OfflinePin>(tx, "pins", owner),
    ]);
    return { settings: settings ?? defaults(owner), entries: entries.sort((a, b) => b.played - a.played), pins, bytes: entries.reduce((n, e) => n + e.bytes, 0) };
  });
}
export async function offlineIdentity(owner: string) {
  return transaction(["settings", "audio"], "readonly", async tx => {
    const settings = await request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner));
    if (settings?.enabled) return settings;
    const hasAudio = await request(tx.objectStore("audio").index("owner").getKey(IDBKeyRange.only(owner)));
    return hasAudio ? settings ?? defaults(owner) : null;
  });
}
export async function offlineSettings(owner: string, patch?: Partial<Omit<OfflineSettings, "owner">>) {
  return transaction(["settings"], patch ? "readwrite" : "readonly", async tx => {
    const store = tx.objectStore("settings"); const previous: OfflineSettings = await request(store.get(owner)) ?? defaults(owner);
    if (!patch || Object.entries(patch).every(([key, value]) => previous[key as keyof OfflineSettings] === value)) return previous;
    const next = { ...previous, ...patch, owner };
    if (!BUDGETS.some(n => n * MIB === next.budget)) throw new Error("Invalid storage budget");
    store.put(next); return next;
  });
}
export async function allowOfflineTrack(owner: string, id: string) {
  return transaction(["settings"], "readwrite", async tx => {
    const store = tx.objectStore("settings");
    const settings = await request<OfflineSettings | undefined>(store.get(owner));
    if (!settings?.enabled) return false;
    if (settings.deleted?.includes(id)) store.put({ ...settings, deleted: settings.deleted.filter(key => key !== id) });
    return true;
  });
}
/** Persist only explicit requests. A completed song and its queue removal share one commit. */
export async function queueSong(owner: string, track: Track) {
  return transaction(["settings"], "readwrite", async tx => {
    const store = tx.objectStore("settings");
    const settings = await request<OfflineSettings | undefined>(store.get(owner));
    if (!settings?.enabled || settings.deleted?.includes(track.id)) return false;
    const pendingSongs = (settings.pendingSongs ?? []).filter(t => t.id !== track.id);
    if (pendingSongs.length >= 100) return false;
    store.put({ ...settings, paused: false, pendingSongs: [...pendingSongs, track] });
    return true;
  });
}
export async function finishSong(owner: string, id: string, protect: boolean) {
  return transaction(["settings", "audio"], "readwrite", async tx => {
    const store = tx.objectStore("settings");
    const settings = await request<OfflineSettings | undefined>(store.get(owner));
    if (!settings) return;
    const audio = tx.objectStore("audio");
    const row = await request<AudioEntry | undefined>(audio.get([owner, id]));
    if (protect && row) audio.put({ ...row, manual: true, played: Date.now() });
    store.put({ ...settings, pendingSongs: settings.pendingSongs?.filter(t => t.id !== id) });
  });
}
export async function unprotectSong(owner: string, id: string) {
  return transaction(["audio"], "readwrite", async tx => {
    const store = tx.objectStore("audio");
    const row = await request<AudioEntry | undefined>(store.get([owner, id]));
    if (row) store.put({ ...row, manual: false });
  });
}
export async function readOfflineAudio(owner: string, id: string): Promise<Blob | null> {
  return transaction(["blobs", "audio"], "readonly", async tx => {
    const entry = await request<AudioEntry | undefined>(tx.objectStore("audio").get([owner,id]));
    const record = await request<{ blob: Blob; loudness?: LoudnessMeasurement } | undefined>(tx.objectStore("blobs").get([owner, id]));
    return entry && record?.blob?.size && entry.bytes === record.blob.size && entry.bytes <= MAX_AUDIO && record.blob.type.startsWith("audio/") ? rememberLoudness(record.blob, record.loudness) : null;
  });
}

export async function offlineAudioEntry(owner: string, id: string) {
  return transaction(["audio"], "readonly", tx => request<AudioEntry | undefined>(tx.objectStore("audio").get([owner, id])));
}
/** Only complete audio is committed. Budget decisions and eviction share the write transaction across tabs. */
export async function saveOfflineAudio(owner: string, track: Track, blob: Blob, played = 0, manual = false) {
  if (!blob.size || blob.size > MAX_AUDIO || !/^audio\//i.test(blob.type)) throw new Error("Invalid audio download");
  const removed: string[] = [];
  let keep = manual;
  const saved = await transaction(["audio", "blobs", "pins", "settings"], "readwrite", async tx => {
    const [settings, entries, pins] = await Promise.all([
      request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner)), rows<AudioEntry>(tx, "audio", owner), rows<OfflinePin>(tx, "pins", owner),
    ]);
    if (!settings?.enabled || settings.deleted?.includes(track.id)) return false;
    const protectedIds = new Set(pins.flatMap(p => [...p.playlist.tracks, ...(p.pending?.tracks ?? [])].map(t => t.id)));
    keep ||= protectedIds.has(track.id);
    protectedIds.add(track.id);
    const previous = entries.find(e => e.id === track.id);
    keep ||= !!previous?.manual;
    const before = entries.reduce((n,e) => n + e.bytes,0);
    const limit = android ? before + Math.floor((freeSpace - reserve()) / 2) : settings.budget;
    let bytes = entries.reduce((n, e) => n + e.bytes, 0) - (previous?.bytes ?? 0) + blob.size;
    let count = entries.length + (previous ? 0 : 1);
    for (const entry of entries.sort((a, b) => a.played - b.played)) {
      if (bytes <= limit && (android || count <= 2000)) break;
      if (entry.manual || protectedIds.has(entry.id)) continue;
      tx.objectStore("audio").delete([owner, entry.id]); tx.objectStore("blobs").delete([owner, entry.id]); bytes -= entry.bytes; count--; removed.push(entry.id);
    }
    if (bytes > limit || (!android && count > 2000)) throw new Error("budget");
    if (manual) tx.objectStore("settings").put({ ...settings, pendingSongs: settings.pendingSongs?.filter(t => t.id !== track.id) });
    tx.objectStore("audio").put({ owner, id: track.id, track, manual: manual || previous?.manual, bytes: blob.size, played: Math.max(played, previous?.played ?? 0) } satisfies AudioEntry);
    const loudness = loudnessOf(blob);
    tx.objectStore("blobs").put({ owner, id: track.id, blob, ...(loudness ? { loudness } : {}) });
    return true;
  });
  if (android && saved) {
    removed.forEach(id => send("delete", { id }));
    mirror(track.id, blob, keep);
  }
  return saved;
}
export async function touchOfflineAudio(owner: string, id: string) {
  return transaction(["audio"], "readwrite", async tx => { const s = tx.objectStore("audio"); const row = await request<AudioEntry | undefined>(s.get([owner, id])); if (row) s.put({ ...row, played: Date.now() }); });
}
export async function writeOfflinePin(pin: OfflinePin) {
  if (pin.playlist.tracks.length > 5000 || (pin.pending?.tracks.length ?? 0) > 5000) throw new Error("limit");
  return transaction(["pins", "settings"], "readwrite", async tx => {
    const settings = await request<OfflineSettings | undefined>(tx.objectStore("settings").get(pin.owner));
    const strip = (p: Playlist) => ({ ...p, tracks: p.tracks.filter(t => !settings?.deleted?.includes(t.id)) });
    pin = { ...pin, playlist: strip(pin.playlist), pending: pin.pending ? strip(pin.pending) : null };
    const pins = await rows<OfflinePin>(tx, "pins", pin.owner);
    if (!pins.some(p => p.id === pin.id) && pins.length >= 100) throw new Error("limit");
    tx.objectStore("pins").put(pin);
  });
}
export async function removeOfflinePin(owner: string, id: string) {
  return transaction(["pins"], "readwrite", async tx => { tx.objectStore("pins").delete([owner, id]); });
}
/** Lowering a budget never removes pins. Unpinned recents are trimmed oldest first. */
export async function trimOfflineAudio(owner: string, clearRecents = false) {
  return transaction(["settings", "audio", "blobs", "pins", "library"], "readwrite", async tx => {
    const [settings, entries, pins] = await Promise.all([request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner)), rows<AudioEntry>(tx, "audio", owner), rows<OfflinePin>(tx, "pins", owner)]);
    const protectedIds = new Set(pins.flatMap(p => [...p.playlist.tracks, ...(p.pending?.tracks ?? [])].map(t => t.id)));
    let bytes = entries.reduce((n, e) => n + e.bytes, 0);
    for (const entry of entries.sort((a, b) => a.played - b.played)) {
      if (!clearRecents && (android || bytes <= (settings?.budget ?? 0))) break;
      if (entry.manual || protectedIds.has(entry.id)) continue;
      tx.objectStore("audio").delete([owner, entry.id]); tx.objectStore("blobs").delete([owner, entry.id]); bytes -= entry.bytes; send("delete", { id: entry.id });
    }
  });
}
export async function purgeOfflineOwner(owner: string) {
  return transaction(["settings", "audio", "blobs", "pins", "library"], "readwrite", async tx => {
    if (android) {
      const pins = await rows<OfflinePin>(tx,"pins",owner);
      const pinned = new Set(pins.flatMap(p => [...p.playlist.tracks,...(p.pending?.tracks ?? [])].map(t=>t.id)));
      for (const entry of await rows<AudioEntry>(tx,"audio",owner)) {
        if (!entry.manual && !pinned.has(entry.id)) continue;
        const blob = await request(tx.objectStore("blobs").get([owner,entry.id]));
        if (!blob) continue;
        tx.objectStore("audio").put({ ...entry, played: 0, manual: true, owner: "@device" });
        tx.objectStore("blobs").put({ ...blob, owner: "@device" });
      }
    }
    for (const name of ["audio", "blobs", "pins"]) {
      const keys = await request(tx.objectStore(name).index("owner").getAllKeys(IDBKeyRange.only(owner)));
      for (const key of keys) tx.objectStore(name).delete(key);
    }
    tx.objectStore("settings").delete(owner); tx.objectStore("library").delete(owner);
  });
}

export async function offlineEnabled(owner: string) {
  return transaction(["settings"], "readonly", async tx =>
    !!(await request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner)))?.enabled);
}

const checkLibrarySize = (library: Library) => {
  if (new Blob([JSON.stringify(library)]).size > 8 * MIB) throw new Error("metadata_limit");
};

/** Private metadata snapshot only; it cannot authorize login or output. */
export async function saveOfflineLibrary(owner: string, library: Library) {
  checkLibrarySize(library);
  return transaction(["settings", "library"], "readwrite", async tx => {
    const settings = await request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner));
    if (settings?.enabled) tx.objectStore("library").put({ owner, library });
  });
}
/** Recent playback updates the existing local snapshot without fetching private track lists again. */
export async function saveOfflineHistory(owner: string, history: Track[]) {
  return transaction(["settings", "library"], "readwrite", async tx => {
    const settings = await request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner));
    if (!settings?.enabled) return;
    const store = tx.objectStore("library");
    const row = await request<{ library: Library } | undefined>(store.get(owner));
    if (!row) return;
    const deleted = new Set(settings.deleted);
    const library = { ...row.library, history: history.filter(track => !deleted.has(track.id)) };
    checkLibrarySize(library);
    store.put({ owner, library });
  });
}
export async function readOfflineLibrary(owner: string): Promise<Library | null> {
  return transaction(["library"], "readonly", async tx => (await request<{ library: Library } | undefined>(tx.objectStore("library").get(owner)))?.library ?? null);
}

export async function removeOfflineTrack(owner: string, id: string) {
  send("delete", { id });
  return transaction(["settings", "audio", "blobs", "pins", "library"], "readwrite", async tx => {
    const settings = await request<OfflineSettings | undefined>(tx.objectStore("settings").get(owner));
    if (settings) tx.objectStore("settings").put({ ...settings, pendingSongs: settings.pendingSongs?.filter(t => t.id !== id), deleted: [...new Set([...(settings.deleted ?? []), id])].slice(-2000) });
    tx.objectStore("audio").delete([owner, id]); tx.objectStore("blobs").delete([owner, id]);
    const strip = (p: Playlist): Playlist => ({ ...p, tracks: p.tracks.filter(t => t.id !== id) });
    for (const pin of await rows<OfflinePin>(tx, "pins", owner)) tx.objectStore("pins").put({ ...pin, playlist: strip(pin.playlist), pending: pin.pending ? strip(pin.pending) : null });
    const cached = await request<{ owner: string; library: Library } | undefined>(tx.objectStore("library").get(owner));
    if (cached) tx.objectStore("library").put({ owner, library: { favorites: cached.library.favorites.filter(t => t.id !== id), history: cached.library.history.filter(t => t.id !== id), playlists: cached.library.playlists.map(strip) } });
  });
}

// Move only saved audio across logins. No account snapshot, playlist or history is shared.
export async function claimDeviceDownloads(owner: string) {
  if (!android) return;
  await transaction(["audio","blobs"],"readwrite",async tx => {
    for (const entry of await rows<AudioEntry>(tx,"audio","@device")) {
      const key = ["@device",entry.id];
      const blob = await request(tx.objectStore("blobs").get(key));
      if (!blob) continue;
      tx.objectStore("audio").put({ ...entry,owner });
      tx.objectStore("blobs").put({ ...blob,owner });
      tx.objectStore("audio").delete(key);
      tx.objectStore("blobs").delete(key);
      mirror(entry.id,blob.blob,true);
    }
  });
}
