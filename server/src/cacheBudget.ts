import { readdir, rename, stat, rm } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { playbackStage } from "./playbackDiagnostics.js";

interface CacheFile { file: string; size: number; used: number; id: string; media: boolean; }
const leases = new Map<string, number>();
const windows = new Map<string, { at: number; ids: string[] }>();
const reservations = new Map<string, number>();
let files = new Map<string, CacheFile>();
let directory = "";
let scannedAt = -Infinity;
let revision = 0;
let scanning: Promise<void> | undefined;
let chain: Promise<unknown> = Promise.resolve();

function locked<T>(work: () => Promise<T>): Promise<T> {
  const started = performance.now();
  const job = chain.then(() => {
    const ms = performance.now() - started;
    if (ms >= 2) playbackStage("cache.wait", { ms });
    return work();
  });
  chain = job.catch(() => {});
  return job;
}

/** Unknown cache mutations invalidate the inventory. Known writes update only their affected files. */
export function mutateCache<T>(work: () => Promise<T>, affected?: string[]) {
  return locked(async () => {
    try { return await work(); }
    finally {
      revision++;
      if (!affected) scannedAt = -Infinity;
      else for (const file of affected) {
        try {
          const entry = await inspect(file);
          if (entry) files.set(file, entry);
          else files.delete(file);
        } catch { scannedAt = -Infinity; }
      }
    }
  });
}

/** Streams acquire leases through the eviction lock before checking/opening the path. */
export const acquireFileLease = (file: string) => locked(async () => leaseFile(file));
export function needWindow(client: string, ids: string[]) {
  if (!windows.has(client) && windows.size >= 64) windows.delete(windows.keys().next().value!);
  windows.set(client, { at: Date.now(), ids });
}
export function releaseWindow(client: string) { windows.delete(client); }

function queueRanks() {
  const ranks = new Map<string, number>();
  const now = Date.now();
  for (const [client, window] of windows) {
    if (now - window.at > 90_000) { windows.delete(client); continue; }
    window.ids.forEach((id, rank) => ranks.set(id, Math.min(ranks.get(id) ?? Infinity, rank)));
  }
  return ranks;
}
export function leaseFile(file: string): () => void {
  leases.set(file, (leases.get(file) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const count = (leases.get(file) ?? 1) - 1;
    if (count) leases.set(file, count);
    else leases.delete(file);
  };
}

async function inspect(file: string): Promise<CacheFile | null> {
  try {
    const info = await stat(file);
    const name = path.basename(file);
    return info.isFile() ? { file, size: info.size, used: info.mtimeMs, id: name.slice(0, 11),
      media: /\.(?:720\.mp4|audio\.bin)$/.test(name) } : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function scan(dir: string, active: Set<string>) {
  const names = await readdir(dir).catch(error => {
    if (error.code === "ENOENT") return [] as string[];
    throw error;
  });
  const managed = names.filter(name => {
    if (/^[A-Za-z0-9_-]{11}\.(?:audio\.(?:bin|json)|720\.mp4)$/.test(name)) return true;
    const partial = /^([A-Za-z0-9_-]{11}\.[0-9a-f-]{36})\.part$/.exec(name);
    return !!partial && !active.has(partial[1]);
  });
  const found = new Map<string, CacheFile>();
  for (let offset = 0; offset < managed.length; offset += 16) {
    const batch = await Promise.all(managed.slice(offset, offset + 16).map(name => inspect(path.join(dir, name))));
    for (const entry of batch) if (entry) found.set(entry.file, entry);
  }
  return found;
}

/** Reconcile outside the lease lock and discard a scan superseded by an internal write. */
async function reconcile(force = false) {
  if (!force && directory === config.cacheDir && Date.now() - scannedAt < 30_000) return;
  do {
    scanning ??= (async () => {
      const snapshot = await locked(async () => ({ dir: config.cacheDir, revision, active: new Set(reservations.keys()) }));
      const started = performance.now();
      const found = await scan(snapshot.dir, snapshot.active);
      await locked(async () => {
        if (revision !== snapshot.revision || config.cacheDir !== snapshot.dir) return;
        const sameDirectory = directory === snapshot.dir;
        if (sameDirectory) {
          for (const entry of found.values()) entry.used = Math.max(entry.used, files.get(entry.file)?.used ?? 0);
        }
        files = found;
        directory = snapshot.dir;
        scannedAt = Date.now();
      });
      playbackStage("cache.scan", { ms: performance.now() - started, items: found.size });
    })().finally(() => { scanning = undefined; });
    await scanning;
  } while (directory !== config.cacheDir || scannedAt === -Infinity);
}

export function noteCacheHit(file: string) {
  const entry = files.get(file);
  if (entry) entry.used = Date.now();
}

async function removeFile(file: string) {
  try {
    await rm(file, { force: true });
    files.delete(file);
    revision++;
  } catch (error) {
    scannedAt = -Infinity;
    throw error;
  }
}
function sizeOnDisk() {
  let bytes = 0;
  for (const file of files.values()) bytes += file.size;
  return bytes;
}
function totalAccounted() {
  let total = sizeOnDisk();
  for (const amount of reservations.values()) total += amount;
  return total;
}
async function makeSpace(bytes: number, requester: string, reserved = 0, replacing = 0) {
  let used = totalAccounted() - replacing - reserved;
  if (used + bytes <= config.cacheMaxBytes) return true;

  const ranks = queueRanks();
  const threshold = requester ? ranks.get(requester) ?? Infinity : 0;
  const candidates = [...files.values()].filter(file => file.media && file.id !== requester && !leases.has(file.file))
    .map(file => ({ ...file, rank: ranks.get(file.id) ?? Infinity }))
    .filter(file => file.rank !== 0 && (file.rank === Infinity || file.rank > threshold))
    .sort((a, b) => a.rank === b.rank ? a.used - b.used : a.rank > b.rank ? -1 : 1);
  for (const file of candidates) {
    const latest = queueRanks();
    const rank = latest.get(file.id) ?? Infinity;
    const boundary = requester ? latest.get(requester) ?? Infinity : 0;
    if (leases.has(file.file) || rank === 0 || (rank !== Infinity && rank <= boundary)) continue;
    await removeFile(file.file);
    used -= file.size;
    if (file.file.endsWith(".audio.bin")) {
      const meta = file.file.replace(/\.bin$/, ".json");
      used -= files.get(meta)?.size ?? 0;
      await removeFile(meta);
    }
    if (used + bytes <= config.cacheMaxBytes) return true;
  }
  return false;
}

/** The reservation covers staged bytes until they are either promoted or removed. */
export async function reserveBytes(key: string, bytes: number, id: string, fallback = bytes) {
  if (!Number.isSafeInteger(bytes) || !Number.isSafeInteger(fallback) || fallback < 1 || fallback > bytes || fallback > config.cacheMaxBytes) return 0;
  await reconcile();
  return locked(async () => {
    if (!await makeSpace(fallback, id)) return 0;
    const available = Math.min(bytes, config.cacheMaxBytes - totalAccounted());
    if (available) {
      if (!reservations.has(key)) revision++;
      reservations.set(key, (reservations.get(key) ?? 0) + available);
    }
    return available;
  });
}
export const releaseBytes = (key: string) => locked(async () => {
  if (reservations.delete(key)) revision++;
});

/** Recheck actual bytes before publishing either audio or an HD rendition. */
export async function publishCache(id: string, moves: { from: string; to: string }[], reservation?: string, valid?: () => Promise<boolean>) {
  await reconcile();
  return locked(async () => {
    if (valid && !await valid()) return false;
    const entries = await Promise.all(moves.map(async move => {
      const source = await inspect(move.from);
      if (!source) throw new Error("Media cache input disappeared");
      return { ...move, entry: { ...source, file: move.to, used: Date.now(), media: /\.(?:720\.mp4|audio\.bin)$/.test(move.to) } };
    }));
    const bytes = entries.reduce((total, move) => total + move.entry.size, 0);
    const replacing = entries.reduce((total, move) => total + (files.get(move.to)?.size ?? 0), 0);
    if (bytes > config.cacheMaxBytes || !await makeSpace(bytes, id, reservation ? reservations.get(reservation) ?? 0 : 0, replacing)) return false;
    const promoted: string[] = [];
    try {
      for (const move of entries) {
        await rename(move.from, move.to);
        files.set(move.to, move.entry);
        promoted.push(move.to);
      }
      if (reservation) reservations.delete(reservation);
      return true;
    } catch (error) {
      scannedAt = -Infinity;
      await Promise.allSettled(promoted.flatMap(file => file.endsWith(".audio.bin") ?
        [removeFile(file), removeFile(file.replace(/\.bin$/, ".json"))] : [removeFile(file)]));
      throw error;
    } finally { revision++; }
  });
}

export async function trimCache() {
  await reconcile(true);
  await locked(() => makeSpace(0, ""));
}
export async function cacheUsage() {
  await reconcile();
  return { bytes: sizeOnDisk(), budget: config.cacheMaxBytes, files: [...files.values()].filter(file => file.media).length };
}
