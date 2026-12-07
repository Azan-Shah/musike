import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Accounts } from "../src/accounts.js";
import { PlaybackSync, type PlaybackSnapshot } from "../src/playbackSync.js";
import { config } from "../src/config.js";
import { createApp } from "../src/app.js";
import Fastify from "fastify";
import { registerPlayback } from "../src/playbackRoutes.js";

const track = { id: "testtrack01", title: "Fixture", artist: "Fixture", duration: 180, thumb: "", art: "", kind: "song" as const };
const snapshot = (position = 0): PlaybackSnapshot => ({ queue: [track], original: null, index: 0, position, duration: 180, status: "playing", shuffle: false, repeat: "off", autoRadio: false });
async function fixture() {
  const dir = await mkdtemp(path.join(tmpdir(), "musike-sync-")); const old = config.dataDir; config.dataDir = dir;
  const a = await Accounts.open({ adminPhone: "60120000001", secret: "sync-fixture-secret-".repeat(3) });
  const user = (await a.db.get("SELECT id FROM users"))!.id; const sync = new PlaybackSync(a);
  return { a, user, sync, cleanup: async () => { await sync.close(); await a.close(); config.dataDir = old; await rm(dir, { recursive: true, force: true }); } };
}
test("ownership, remote commands and pause-acknowledged transfer fence stale writers and preserve position", async () => {
  const f = await fixture();
  try {
    const first = await f.sync.register(f.user, "session-a", "client-aaa", "Computer");
    const second = await f.sync.register(f.user, "session-b", "client-bbb", "Phone");
    let owner = await f.sync.act(f.user, "session-a", first.deviceId, { type: "command", action: "playList", args: [[track], 0] });
    owner = await f.sync.act(f.user, "session-a", first.deviceId, { type: "snapshot", epoch: owner.epoch, seq: 1, snapshot: snapshot(42), ack: owner.command!.id });
    const pending = await f.sync.act(f.user, "session-b", second.deviceId, { type: "claim" });
    assert.equal(pending.active, first.deviceId); assert.equal(pending.transfer, second.deviceId);
    await assert.rejects(f.sync.act(f.user, "session-b", second.deviceId, { type: "snapshot", epoch: owner.epoch, seq: 2, snapshot: snapshot() }), /no longer owns/);
    const transferred = await f.sync.act(f.user, "session-a", first.deviceId, { type: "snapshot", epoch: owner.epoch, seq: 2, snapshot: { ...snapshot(44), status: "paused" }, pausedForTransfer: true });
    assert.equal(transferred.active, second.deviceId); assert.equal(transferred.snapshot.position, 44);
    await assert.rejects(f.sync.act(f.user, "session-a", first.deviceId, { type: "snapshot", epoch: owner.epoch, seq: 3, snapshot: snapshot(50) }), /no longer owns/);
    const phone = await f.sync.read(f.user, "session-b", second.deviceId); assert.equal(phone.command!.action, "resume");
    await f.sync.act(f.user, "session-b", second.deviceId, { type: "snapshot", epoch: phone.epoch, seq: 1, snapshot: snapshot(44), ack: phone.command!.id });
    await assert.rejects(f.sync.act(f.user, "session-b", second.deviceId, { type: "snapshot", epoch: phone.epoch, seq: 1, snapshot: snapshot(1) }), /Stale/);
  } finally { await f.cleanup(); }
});
test("sync devices and commands are owner/session scoped and reject unbounded queues", async () => {
  const f = await fixture();
  try {
    const d = await f.sync.register(f.user, "session", "client-aaa", "Computer");
    await assert.rejects(f.sync.read(f.user, "other-session", d.deviceId), /not registered/);
    await f.a.db.run("INSERT INTO users(id,phone,created_at) VALUES('other','+60120000002',1)");
    await assert.rejects(f.sync.read("other", "session", d.deviceId), /not registered/);
    await assert.rejects(f.sync.act(f.user, "session", d.deviceId, { type: "command", action: "playList", args: [Array(501).fill(track)] }), /maximum 500/);
    await assert.rejects(f.sync.act(f.user, "session", d.deviceId, { type: "command", action: "setVolume", args: [1] }), /Invalid playback command/);
    const renewed = await f.sync.register(f.user, "new-session", "client-aaa", "Computer"); assert.equal(renewed.deviceId, d.deviceId);
    await assert.rejects(f.sync.read(f.user, "session", d.deviceId), /not registered/);
  } finally { await f.cleanup(); }
});
test("unreachable transfer never grants output; pause-confirmed release makes ownership available", async () => {
  const f = await fixture();
  try {
    const a = await f.sync.register(f.user, "a", "client-aaa", "A"); const b = await f.sync.register(f.user, "b", "client-bbb", "B");
    const owner = await f.sync.act(f.user, "a", a.deviceId, { type: "claim" });
    await f.sync.act(f.user, "b", b.deviceId, { type: "claim" });
    assert.equal((await f.sync.read(f.user, "b", b.deviceId)).active, a.deviceId);
    const released = await f.sync.act(f.user, "a", a.deviceId, { type: "snapshot", epoch: owner.epoch, seq: 1, snapshot: { ...snapshot(), status: "paused" }, release: true, pausedForTransfer: true });
    assert.equal(released.active, b.deviceId);
  } finally { await f.cleanup(); }
});
test("sync routes remain behind the account wall and legacy auth-off behavior remains", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "musike-sync-http-")); const old = config.dataDir; config.dataDir = dir;
  const app = await createApp({ enabled: true, adminPhone: "60120000001", secret: "sync-fixture-secret-".repeat(3) });
  try {
    assert.equal((await app.inject({ url: "/api/playback/state?deviceId=private" })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: "/api/playback/devices", payload: { clientId: "client-aaa" } })).statusCode, 403);
  } finally { await app.close(); config.dataDir = old; await rm(dir, { recursive: true, force: true }); }
});

test("playback SSE admission returns an HTTP error before sending stream headers", async () => {
  const f = await fixture();
  const app = Fastify();
  const session = "fixture-session";
  app.addHook("onRequest", async req => {
    req.musikeUser = { id: f.user } as NonNullable<typeof req.musikeUser>;
    req.musikeSession = session;
  });
  const sync = registerPlayback(app, f.a)!;
  const view = await sync.register(f.user, session, "fixture-browser", "Browser");
  const first = await sync.subscribe(f.user, session, view.deviceId, () => {});
  const second = await sync.subscribe(f.user, session, view.deviceId, () => {});
  try {
    const response = await app.inject({ url: `/api/playback/updates?deviceId=${view.deviceId}` });
    assert.equal(response.statusCode, 429);
    assert.match(response.headers["content-type"] ?? "", /^application\/json/);
  } finally {
    first();
    second();
    await app.close();
    await f.cleanup();
  }
});

test("refresh restores paused intent with the same grant and after a release", async () => {
  const f = await fixture();
  try {
    const device = await f.sync.register(f.user, "a", "installation-a", "Phone", "document-old");
    const grant = await f.sync.act(f.user, "a", device.deviceId, { type: "claim" });
    await f.sync.act(f.user, "a", device.deviceId, { type: "snapshot", epoch: grant.epoch, seq: 1,
      snapshot: { ...snapshot(14), status: "paused" } });
    const refreshed = await f.sync.register(f.user, "a", "installation-a", "Phone", "document-new",
      { epoch: grant.epoch, position: 18, play: false });
    assert.deepEqual(refreshed.command?.args, [false]);
    assert.equal(refreshed.snapshot.position, 18);

    const released = await f.sync.act(f.user, "a", device.deviceId, { type: "snapshot", epoch: refreshed.epoch, seq: 1,
      release: true, snapshot: { position: 20 } });
    assert.equal(released.active, null);
    await assert.rejects(f.sync.act(f.user, "a", device.deviceId, { type: "claim", restorePlay: false, restoreEpoch: grant.epoch }), /output changed/);
    const reclaimed = await f.sync.act(f.user, "a", device.deviceId, { type: "claim", restorePlay: false, restoreEpoch: refreshed.epoch });
    assert.deepEqual(reclaimed.command?.args, [false]);
    assert.equal(reclaimed.snapshot.position, 20);
  } finally { await f.cleanup(); }
});

test("failed sync persistence preserves grant, sequence and commands for a retry", async () => {
  const f = await fixture();
  const run = f.a.db.run.bind(f.a.db);
  let failWrite = false;
  f.a.db.run = (sql, params) => failWrite && sql.startsWith("INSERT INTO playback_state")
    ? Promise.reject(new Error("fixture disk failure")) : run(sql, params);
  try {
    const device = await f.sync.register(f.user, "session", "fixture-client", "Browser");
    failWrite = true;
    await assert.rejects(f.sync.act(f.user, "session", device.deviceId, { type: "claim" }), /fixture disk failure/);
    assert.equal((await f.sync.read(f.user, "session", device.deviceId)).active, null);
    failWrite = false;
    const claimed = await f.sync.act(f.user, "session", device.deviceId, { type: "claim" });
    const window = { revision: "queue-test-1", offset: 0, context: "playlist-run-1" };
    const command = await f.sync.act(f.user, "session", device.deviceId, { type: "command", action: "next", args: [] });
    const packet = { type: "snapshot", epoch: claimed.epoch, seq: 1, snapshot: { ...snapshot(), queueWindow: window }, ack: command.command!.id };
    failWrite = true;
    await assert.rejects(f.sync.act(f.user, "session", device.deviceId, packet), /fixture disk failure/);
    assert.equal((await f.sync.read(f.user, "session", device.deviceId)).command?.id, command.command!.id);
    failWrite = false;
    const retry = await f.sync.act(f.user, "session", device.deviceId, packet);
    assert.equal(retry.command, null);
    const tick = { type: "position", epoch: claimed.epoch, seq: 2, position: 21, duration: 180, queueRevision: window.revision };
    await assert.rejects(f.sync.act(f.user, "session", device.deviceId, { ...tick, queueRevision: "old-revision" }), /queue changed/);
    const afterTick = await f.sync.act(f.user, "session", device.deviceId, tick);
    assert.equal(afterTick.snapshot.queue, retry.snapshot.queue);
    assert.equal(afterTick.snapshot.position, 21);
    assert.deepEqual(afterTick.snapshot.queueWindow, window);
  } finally { failWrite = false; await f.cleanup(); }
});
