import assert from "node:assert/strict";
import { test } from "node:test";
import "fake-indexeddb/auto";
import { build } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { offlineSettings, offlineSummary, purgeOfflineOwner } from "../../web/src/lib/offlineStore.ts";

const track = (n: number) => ({ id: String(n).padStart(11, "0"), title: `Fixture ${n}`, artist: "Fixture", duration: 3, thumb: "", art: "", kind: "video" });
const tick = () => new Promise(resolve => setImmediate(resolve));
async function harness() {
  const dir = await mkdtemp(path.join(tmpdir(), "musike-offline-")); const owner = crypto.randomUUID();
  const values = new Map<string, string>([["musike:user", owner]]); const local = new Map();
  const storage = (map: Map<string, string>) => ({ getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, v: string) => map.set(key, v), removeItem: (key: string) => map.delete(key) });
  const browser = new EventTarget(); const h: any = { offline: false, requests: [], fail: "" };
  const globals = { __offlineHarness: h, sessionStorage: storage(values), localStorage: storage(local), window: browser,
    navigator: { onLine: true, storage: { estimate: async () => ({ usage: 123 }), persisted: async () => true, persist: async () => true } },
    fetch: async (url: string, init: RequestInit) => { h.requests.push(url); if (h.transport) return h.transport(url, init); if (h.fail && url.includes(h.fail)) throw new Error("fixture offline"); return new Response("complete-audio", { headers: { "content-type": "audio/mp4" } }); } };
  const old = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const root = path.resolve("../web/src"); const mocks = new Map([
    [path.join(root, "i18n/index.ts"), 'export const getT=()=>({offline:{storageUnavailable:"storage",enableFirst:"enable",budgetFull:"budget",incomplete:"incomplete"}});'],
    [path.join(root, "stores/session.ts"), 'const h=globalThis.__offlineHarness;export const useSession={getState:()=>({offline:h.offline})};'],
  ]);
  const result = await build({ stdin: { contents: `export * from "${root}/lib/offlineDownloads.ts";export {useOffline} from "${root}/stores/offline.ts";`, resolveDir: root }, bundle: true, write: false, platform: "node", format: "esm",
    plugins: [{ name: "offline-platform", setup(p) { p.onLoad({ filter: /\.(ts|tsx)$/ }, args => mocks.has(args.path) ? { contents: mocks.get(args.path)!, loader: "ts" } : undefined); } }] });
  const file = path.join(dir, "offline.mjs"); await writeFile(file, result.outputFiles[0]!.text); const mod = await import(pathToFileURL(file).href);
  const settled = async () => { for (let n = 0; n < 6000; n++) { await new Promise(r=>setTimeout(r,1)); if (!mod.useOffline.getState().busy) return; } throw new Error("download did not settle"); };
  return { mod, h, owner, browser, settled, cleanup: async () => { mod.cancelOfflineDownloads(); await settled(); await purgeOfflineOwner(owner); for (const [key, value] of old) if (value) Object.defineProperty(globalThis, key, value); else delete (globalThis as any)[key]; await rm(dir, { recursive: true, force: true }); } };
}
test("download admission rejects partial, video, empty and HTML responses; video catalog items use audio-only URLs", async () => {
  const f = await harness();
  try {
    for (const [status, type, body] of [[206, "audio/mp4", "partial"], [200, "video/mp4", "video"], [200, "text/html", "challenge"], [200, "audio/mp4", ""]] as const) {
      await assert.rejects(f.mod.fetchCompleteAudio(track(1).id, new AbortController().signal, async () => new Response(body, { status, headers: { "content-type": type } })));
    }
    await assert.rejects(f.mod.fetchCompleteAudio(track(1).id, new AbortController().signal, async () => new Response("short", { headers: { "content-type": "audio/mp4", "content-length": "20" } })));
    const body = await f.mod.fetchCompleteAudio(track(1).id, new AbortController().signal);
    assert.equal(await body.text(), "complete-audio"); assert.match(f.h.requests[0], /\/audio$/);
    assert.ok(!f.h.requests[0].includes("/video"));
  } finally { await f.cleanup(); }
});
test("explicit playlist jobs resume without refetching complete bodies and logout removes the account cache", async () => {
  const f = await harness();
  try {
    await f.mod.rememberOfflineAccount(f.owner, "Fixture"); assert.equal(await f.mod.cachedOfflineAccount(), null);
    await f.mod.setOfflineBudget(512, true);
    const playlist = { id: "copy", name: "Personal copy", createdAt: 1, updatedAt: 1, tracks: [track(1), track(2)] };
    f.h.fail = track(2).id;
    await f.mod.pinOfflinePlaylist(playlist); await f.settled();
    assert.equal((await offlineSummary(f.owner)).entries.length, 1);
    assert.ok((await offlineSummary(f.owner)).pins[0].pending);
    assert.equal(f.mod.useOffline.getState().error, "incomplete");
    f.h.fail = ""; await f.mod.pinOfflinePlaylist(playlist); await f.settled();
    const ready = await offlineSummary(f.owner);
    assert.equal(ready.pins[0].pending, null); assert.equal(ready.entries.length, 2);
    assert.equal(f.h.requests.filter((u: string) => u.includes(track(1).id)).length, 1);
    assert.equal((await f.mod.cachedOfflineAccount()).phone, "");
    const url = await f.mod.offlineAudioUrl(track(1).id); assert.ok(url.startsWith("blob:")); URL.revokeObjectURL(url);
    await f.mod.setOfflineBudget(512, false); assert.ok(await f.mod.cachedOfflineAccount());
    await f.mod.logoutOfflineData(); assert.equal(await f.mod.cachedOfflineAccount(), null);
    assert.equal((await offlineSummary(f.owner)).bytes, 0); assert.equal((await offlineSummary(f.owner)).pins.length, 0);
  } finally { await f.cleanup(); }
});
test("last output eligibility survives a mirror tab but is revoked by a remote output or transfer", async () => {
  const f = await harness();
  try {
    await offlineSettings(f.owner, { enabled: true });
    await f.mod.rememberOutput(true, "output-a", "output-a");
    await f.mod.rememberOutput(false, "output-a", "mirror");
    assert.equal((await offlineSummary(f.owner)).settings.eligible, true);
    await f.mod.rememberOutput(false, "remote", "mirror");
    assert.equal((await offlineSummary(f.owner)).settings.eligible, false);
    await f.mod.rememberOutput(true, "output-a", "output-a");
    await f.mod.rememberOutput(false, "output-a", "mirror", true);
    assert.equal((await offlineSummary(f.owner)).settings.eligible, false);
  } finally { await f.cleanup(); }
});

test("cancelled partial audio never commits and an explicit resume can finish the pin", async () => {
  const f = await harness();
  try {
    await f.mod.setOfflineBudget(512, true);
    const playlist = { id: "cancel", name: "Interrupted", createdAt: 1, updatedAt: 1, tracks: [track(4)] };
    let started = false;
    f.h.transport = (_url: string, init: RequestInit) => new Response(new ReadableStream({ start(c) {
      c.enqueue(new TextEncoder().encode("partial")); started = true;
      init.signal!.addEventListener("abort", () => c.error(new DOMException("Stopped", "AbortError")), { once: true });
    } }), { headers: { "content-type": "audio/mp4" } });
    await f.mod.pinOfflinePlaylist(playlist);
    for (let n = 0; n < 100 && !started; n++) await tick();
    assert.equal(started, true); f.mod.cancelOfflineDownloads(); await f.settled();
    assert.equal((await offlineSummary(f.owner)).entries.length, 0);
    assert.ok((await offlineSummary(f.owner)).pins[0].pending);
    f.h.transport = null; await f.mod.pinOfflinePlaylist(playlist); await f.settled();
    assert.equal((await offlineSummary(f.owner)).entries.length, 1);
    assert.equal((await offlineSummary(f.owner)).pins[0].pending, null);
  } finally { await f.cleanup(); }
});

test("an individual request queued during a playlist download is retained and protected independently of playlist pins", async () => {
  const f = await harness(); let release!: () => void; let started = false;
  try {
    await f.mod.setOfflineBudget(512, true);
    f.h.transport = async (url: string) => {
      if (url.includes(track(1).id)) { started = true; await new Promise<void>(resolve => { release = resolve; }); }
      return new Response("complete", { headers: { "content-type": "audio/mp4" } });
    };
    await f.mod.pinOfflinePlaylist({ id: "one", name: "Pinned", createdAt: 1, updatedAt: 1, tracks: [track(1)] });
    for (let n = 0; n < 100 && !started; n++) await tick(); assert.equal(started, true);
    await f.mod.downloadOfflineTrack(track(2)); release();
    for (let n = 0; n < 300; n++) { await tick(); if ((await offlineSummary(f.owner)).entries.length === 2) break; }
    await f.settled(); const summary = await offlineSummary(f.owner);
    assert.equal(summary.entries.length, 2); assert.equal(summary.pins.length, 1);
    assert.deepEqual(summary.pins[0].playlist.tracks.map(t => t.id), [track(1).id]);
    assert.equal(f.h.requests.filter((url: string) => url.includes(track(2).id)).length, 1);
  } finally { release?.(); await f.cleanup(); }
});

test("download reports exact incremental bytes and Favourites retains explicit pin/update semantics", async () => {
  const f = await harness();
  try {
    const seen: [number, number | null][] = [];
    const response = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2])); controller.enqueue(new Uint8Array([3, 4, 5])); controller.close(); } }), { headers: { "content-type": "audio/mp4", "content-length": "5" } });
    const body = await f.mod.fetchCompleteAudio(track(1).id, new AbortController().signal, async () => response(), (bytes: number, total: number | null) => seen.push([bytes, total]));
    assert.equal(body.size, 5); assert.deepEqual(seen, [[2, 5], [5, 5]]);
    await f.mod.setOfflineBudget(512, true);
    const favourites = { id: "favorites", name: "Favourites", createdAt: 0, updatedAt: 0, tracks: [track(1)] };
    await f.mod.pinOfflinePlaylist(favourites); await f.settled();
    assert.equal((await offlineSummary(f.owner)).pins[0].pending, null);
    assert.equal(f.mod.useOffline.getState().progress[0].status, "ready");
    const before = f.h.requests.length;
    const updated = { ...favourites, tracks: [track(1), track(2)] };
    assert.notEqual(f.mod.playlistRevision(updated), f.mod.playlistRevision(favourites)); assert.equal(f.h.requests.length, before);
    await f.mod.pinOfflinePlaylist(updated); await f.settled();
    assert.equal((await offlineSummary(f.owner)).entries.length, 2);
    assert.equal(f.h.requests.filter((url: string) => url.includes(track(1).id)).length, 1);
  } finally { await f.cleanup(); }
});

test("a deduplicated song waits for connectivity and a failed song remains retryable", async () => {
  const f = await harness();
  const network = navigator as unknown as { onLine: boolean };
  try {
    await f.mod.setOfflineBudget(512, true);
    network.onLine = false;
    await Promise.all([f.mod.downloadOfflineTrack(track(1)), f.mod.downloadOfflineTrack(track(1))]);
    assert.equal(f.mod.useOffline.getState().songs.length, 1);
    assert.equal(f.mod.useOffline.getState().songs[0].status, "queued");
    assert.equal(f.h.requests.length, 0);

    f.h.fail = track(1).id;
    network.onLine = true;
    f.browser.dispatchEvent(new Event("online")); await f.settled();
    assert.equal(f.h.requests.length, 1);
    assert.equal(f.mod.useOffline.getState().songs[0].status, "failed");
    assert.equal((await offlineSummary(f.owner)).entries.length, 0);

    f.h.fail = "";
    await f.mod.retryOfflineTrack(track(1).id); await f.settled();
    assert.equal(f.mod.useOffline.getState().songs[0].status, "ready");
    assert.equal((await offlineSummary(f.owner)).entries[0]?.id, track(1).id);
    await f.mod.downloadOfflineTrack(track(1)); await f.settled();
    assert.equal(f.h.requests.length, 2, "the existing committed body is reused");
    assert.equal((await offlineSummary(f.owner)).pins.length, 0);
  } finally { await f.cleanup(); }
});

test("a transient failure does not block the remaining playlist and only missing audio retries", async () => {
  const f = await harness();
  try {
    await f.mod.setOfflineBudget(512, true);
    let attempts = 0;
    f.h.transport = async (url: string) => url.includes(track(2).id) && ++attempts === 1
      ? new Response(null, { status: 503 })
      : new Response("audio", { headers: { "content-type": "audio/mp4" } });
    await f.mod.pinOfflinePlaylist({ id: "batch", name: "Batch", createdAt: 1, updatedAt: 1, tracks: [track(1),track(2),track(3)] });
    await f.settled();
    assert.deepEqual(f.h.requests.map((url: string) => url.split("/")[3]), [1,2,3,2].map(i => track(i).id));
    const summary = await offlineSummary(f.owner);
    assert.equal(summary.entries.length, 3);
    assert.equal(summary.pins[0].pending, null);
  } finally { await f.cleanup(); }
});

test("manual pause survives worker restart, explicit audio is protected until released", async () => {
  const f = await harness();
  try {
    await f.mod.setOfflineBudget(512, true);
    f.h.offline = false;
    Object.assign(navigator, { onLine: false });
    await f.mod.downloadOfflineTrack(track(1));
    await f.mod.pauseDownloads();
    Object.assign(navigator, { onLine: true });
    await f.mod.resumeDownloads(); await f.settled();
    assert.equal(f.h.requests.length, 0);
    await f.mod.resumeDownloads(true); await f.settled();
    assert.equal(f.h.requests.length, 1);
    await f.mod.clearOfflineRecents();
    const summary = await offlineSummary(f.owner);
    assert.equal(summary.entries[0]?.manual, true);
    assert.equal(summary.settings.pendingSongs?.length, 0);
    await f.mod.releaseDownload(track(1).id); await f.mod.clearOfflineRecents();
    assert.equal((await offlineSummary(f.owner)).entries.length, 0);
  } finally { await f.cleanup(); }
});

test("HTTP 200 with Content-Range is not a complete download", async () => {
  const f = await harness();
  try {
    await assert.rejects(f.mod.fetchCompleteAudio(track(1).id, new AbortController().signal, async () =>
      new Response("abc", { headers: { "content-type": "audio/mp4", "content-range": "bytes 0-2/4" } })));
  } finally { await f.cleanup(); }
});

test("bounded retries exhaust on the fourth attempt and a permanent failure never blocks later items", async () => {
  const f = await harness();
  try {
    await f.mod.setOfflineBudget(512, true);
    const attempts = new Map<string, number>();
    f.h.transport = async (url: string) => {
      const id = url.split("/")[3]!;
      attempts.set(id,(attempts.get(id) ?? 0) + 1);
      if (id === track(1).id) throw new TypeError("network");
      if (id === track(2).id) return new Response(null, {status:404});
      return new Response("audio", {headers:{"content-type":"audio/mp4"}});
    };
    await f.mod.pinOfflinePlaylist({id:"partial",name:"Partial",createdAt:1,updatedAt:1,tracks:[track(1),track(2),track(3)]});
    await f.settled();
    assert.deepEqual(Array.from(attempts.values()),[4,1,1]);
    assert.ok((await offlineSummary(f.owner)).pins[0]?.pending);
    assert.deepEqual(f.mod.useOffline.getState().progress.map((p:any)=>p.status),["failed","failed","ready"]);
    f.h.transport = null;
    await f.mod.resumeDownloads(true); await f.settled();
    assert.equal((await offlineSummary(f.owner)).pins[0]?.pending,null);
    assert.equal(f.h.requests.filter((url:string)=>url.includes(track(3).id)).length,1);
  } finally { await f.cleanup(); }
});
