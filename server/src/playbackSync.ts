import { playbackStage } from "./playbackDiagnostics.js";
import { randomUUID } from "node:crypto";
import type { Accounts } from "./accounts.js";
import { fail } from "./accounts.js";
import { sanitizeTrack } from "./library.js";
import type { Track } from "./types.js";

export interface QueueWindow { revision: string; offset: number; context?: string; }
export interface PlaybackSnapshot {
  queue: Track[]; original: Track[] | null; index: number; position: number; duration: number;
  status: "idle" | "loading" | "playing" | "paused" | "error"; shuffle: boolean; repeat: "off" | "all" | "one"; autoRadio: boolean; queueWindow?: QueueWindow;
}
export interface PlaybackCommand { id: string; action: string; args: unknown[]; at: number; queueRevision?: string; }
export interface SyncView {
  deviceId: string; active: string | null; epoch: number; revision: number; updatedAt: number; snapshot: PlaybackSnapshot;
  positionUpdates?: true;
  takeoverAvailable: boolean; devices: { id: string; name: string; online: boolean }[]; command: PlaybackCommand | null; transfer: string | null;
}
type Device = { id: string; session: string; instance?: string; name: string; seen: number; bucketAt: number; count: number; listeners: Set<(view: SyncView) => void> };
type RoomState = { active: string | null; epoch: number; revision: number; updatedAt: number; snapshot: PlaybackSnapshot;
  commands: PlaybackCommand[]; transfer: string | null; transferAt: number; seq: number; savedAt: number; };
type Room = { state: RoomState; devices: Map<string, Device>; saving?: boolean };
/** The last accepted reference is reused for position-only snapshots. */
const queueJson = new WeakMap<Track[], string>();
function queueContents(queue: Track[]) {
  let contents = queueJson.get(queue);
  if (contents === undefined) { contents = JSON.stringify(queue); queueJson.set(queue, contents); }
  return contents;
}
const empty = (): PlaybackSnapshot => ({ queue: [], original: null, index: 0, position: 0, duration: 0, status: "idle", shuffle: false, repeat: "off", autoRadio: true });
const finite = (v: unknown, max: number) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;
function tracks(value: unknown): Track[] {
  if (!Array.isArray(value) || value.length > 500) throw fail(400, "Invalid playback queue (maximum 500)");
  return value.map(sanitizeTrack);
}
const validRevision = (value: unknown): value is string => typeof value === "string" && /^[\w-]{8,80}$/.test(value);
export function cleanSnapshot(value: unknown): PlaybackSnapshot {
  const s = value as PlaybackSnapshot;
  if (!s || typeof s !== "object" || !finite(s.position, 604800) || !finite(s.duration, 604800) || !Number.isInteger(s.index) ||
    !["idle", "loading", "playing", "paused", "error"].includes(s.status) || !["off", "all", "one"].includes(s.repeat) ||
    typeof s.shuffle !== "boolean" || typeof s.autoRadio !== "boolean") throw fail(400, "Invalid playback state");
  const queue = tracks(s.queue); const original = s.original === null ? null : tracks(s.original);
  if (s.index < 0 || s.index >= Math.max(1, queue.length)) throw fail(400, "Invalid playback index");
  const window = s.queueWindow;
  if (window !== undefined && (!window || !validRevision(window.revision) || !Number.isSafeInteger(window.offset) || window.offset < 0 ||
    (window.context !== undefined && !validRevision(window.context)))) {
    throw fail(400, "Invalid playback queue window");
  }
  return { queue, original, index: s.index, position: s.position, duration: s.duration, status: s.status, shuffle: s.shuffle,
    repeat: s.repeat, autoRadio: s.autoRadio, ...(window && { queueWindow: { revision: window.revision, offset: window.offset, ...(window.context && { context: window.context }) } }) };
}
export function cleanCommand(action: unknown, args: unknown): { action: string; args: unknown[] } {
  if (typeof action !== "string" || !Array.isArray(args)) throw fail(400, "Invalid playback command");
  if (["toggle", "next", "prev", "clearUpcoming", "toggleShuffle", "cycleRepeat"].includes(action) && !args.length) return { action, args: [] };
  if (["playTrack", "playNext", "addToQueue", "startRadio"].includes(action) && args.length === 1) return { action, args: [sanitizeTrack(args[0])] };
  if (action === "playList" && args.length <= 2 && Array.isArray(args[0])) {
    const queue = tracks(args[0]); const index = args[1] ?? 0;
    if (!queue.length || !Number.isInteger(index) || (index as number) < 0 || (index as number) >= queue.length) throw fail(400, "Invalid playback index");
    return { action, args: args.length === 1 ? [queue] : [queue, index] };
  }
  if (["jumpTo", "removeAt"].includes(action) && args.length === 1 && Number.isInteger(args[0]) && finite(args[0], 499)) return { action, args };
  if (action === "seek" && args.length === 1 && finite(args[0], 604800)) return { action, args };
  if (action === "setAutoRadio" && args.length === 1 && typeof args[0] === "boolean") return { action, args };
  throw fail(400, "Invalid playback command");
}

/** One application process owns these bounded rooms. SQLite is accessed only via async worker RPC. */
export class PlaybackSync {
  private rooms = new Map<string, Room>();
  private stopped = false;
  onChange?: (user: string, snapshot: PlaybackSnapshot) => void;
  constructor(readonly accounts: Accounts, private now = Date.now) {}
  private live(d?: Device) { return !!d && this.now() - d.seen < 45000; }
  /** A stale output remains fenced until the user explicitly takes over. SSE writes prove no client activity. */
  private async reconcile(user: string, room: Room) {
    const { state } = room;
    for (const [id, device] of room.devices) {
      if (id !== state.active && this.now() - device.seen > 180000 && !device.listeners.size) room.devices.delete(id);
    }
    if (state.transfer && this.now() - state.transferAt > 10000) {
      await this.changed(user, room, { ...state, transfer: null });
    }
  }
  private async room(user: string): Promise<Room> {
    let room = this.rooms.get(user); if (room) return room;
    for (const [owner, old] of this.rooms) {
      if (!old.saving && ![...old.devices.values()].some((d) => d.listeners.size || this.now() - d.seen < 180000)) this.rooms.delete(owner);
    }
    if (this.stopped || this.rooms.size >= 128) throw fail(503, "Playback synchronization is busy");
    const row = await this.accounts.db.get("SELECT json FROM playback_state WHERE user_id=?", [user]);
    const saved = row ? JSON.parse(row.json) : null;
    room = { devices: new Map(), state: { active: saved?.active ?? null, epoch: (saved?.epoch ?? 0) + 1, revision: saved?.revision ?? 0, updatedAt: this.now(),
      snapshot: saved ? { ...cleanSnapshot(saved.snapshot), status: "paused" } : empty(), commands: [], transfer: null, transferAt: 0, seq: 0, savedAt: 0 } };
    this.rooms.set(user, room); return room;
  }
  private view(room: Room, id: string): SyncView {
    const { active, epoch, revision, updatedAt, snapshot, commands, transfer } = room.state;
    const command = active === id && commands[0] && this.now() - commands[0].at < 15000 ? commands[0] : null;
    return { deviceId: id, active, epoch, revision, updatedAt, snapshot, command, transfer, positionUpdates: true,
      takeoverAvailable: !!active && !this.live(room.devices.get(active)),
      devices: [...room.devices.values()].map((device) => ({ id: device.id, name: device.name, online: this.live(device) })) };
  }
  private enqueueResume(state: RoomState, play = true) {
    if (state.snapshot.queue.length) state.commands.push({ id: randomUUID(), action: "resume", args: play ? [] : [false], at: this.now() });
  }
  private async save(user: string, state: RoomState) {
    const { active, epoch, revision, snapshot } = state;
    await this.accounts.db.run("INSERT INTO playback_state(user_id,json,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET json=excluded.json,updated_at=excluded.updated_at",
      [user, JSON.stringify({ active, epoch, revision, snapshot }), this.now()]);
    state.savedAt = this.now();
  }
  private async changed(user: string, room: Room, next: RoomState, durable = true, notify = true, beforePublish?: () => void) {
    next.revision++;
    next.updatedAt = this.now();
    if (durable || this.now() - next.savedAt >= 5000) {
      room.saving = true;
      try { await this.save(user, next); }
      finally { room.saving = false; }
    }
    room.state = next;
    beforePublish?.();
    for (const device of room.devices.values()) for (const send of device.listeners) send(this.view(room, device.id));
    if (notify && next.active && this.live(room.devices.get(next.active))) this.onChange?.(user, next.snapshot);
  }
  async register(user: string, session: string, clientId: unknown, name: unknown, instance?: unknown, restore?: unknown) {
    if (typeof clientId !== "string" || !/^[\w-]{8,80}$/.test(clientId)) throw fail(400, "Invalid client identity");
    if (instance !== undefined && (typeof instance !== "string" || !/^[\w-]{8,80}$/.test(instance))) throw fail(400, "Invalid document identity");
    return this.accounts.lock(`playback:${user}`, async () => {
      const room = await this.room(user); await this.reconcile(user, room); const id = this.accounts.box.hash(`${user}:${clientId}`);
      const state = room.state;
      const device = room.devices.get(id);
      if (!device && room.devices.size >= 8) throw fail(429, "Too many playback devices");
      const registered: Device = device ?? { id, session, name: "Browser", seen: this.now(), bucketAt: this.now(), count: 0, listeners: new Set() };
      const updateDevice = () => {
        registered.session = session;
        registered.seen = this.now();
        if (typeof instance === "string") registered.instance = instance;
        if (typeof name === "string") registered.name = name.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40) || "Browser";
        room.devices.set(id, registered);
      };
      // A document replacement keeps the installation, but starts a new epoch.
      if (typeof instance === "string" && device?.instance !== instance && state.active === id) {
        const hint = restore as { epoch?: unknown; position?: unknown; play?: unknown } | undefined;
        const sameGrant = hint?.epoch === state.epoch && finite(hint.position, 604800) && typeof hint.play === "boolean";
        const play = sameGrant ? hint?.play === true : ["playing", "loading"].includes(state.snapshot.status);
        const position = sameGrant ? hint!.position as number : state.snapshot.position;
        const next: RoomState = { ...state, epoch: state.epoch + 1, seq: 0, transfer: null, commands: [],
          snapshot: { ...state.snapshot, position, status: "paused" } };
        this.enqueueResume(next, play);
        await this.changed(user, room, next, true, true, updateDevice);
      } else updateDevice();
      return this.view(room, id);
    });
  }
  private installedDevice(user: string, session: string, id: string) {
    const room = this.rooms.get(user); const d = room?.devices.get(id);
    if (!room || !d || d.session !== session) throw fail(404, "Playback device not registered");
    return { room, device: d };
  }
  async read(user: string, session: string, id: string, touch = true) {
    const { room, device } = this.installedDevice(user, session, id);
    if (touch) device.seen = this.now();
    return this.view(room, id);
  }
  async subscribe(user: string, session: string, id: string, send: (view: SyncView) => void) {
    const { room, device } = this.installedDevice(user, session, id);
    if (device.listeners.size >= 2) throw fail(429, "Too many playback connections");
    device.seen = this.now();
    device.listeners.add(send); send(this.view(room, id)); return () => {
      device.listeners.delete(send);
      if (!device.listeners.size) {
        device.seen = Math.min(device.seen, this.now() - 45000);
        // A closed connection is positive evidence; publish liveness without rewriting the playback timeline.
        for (const other of room.devices.values()) for (const notify of other.listeners) notify(this.view(room, other.id));
      }
    };
  }
  async act(user: string, session: string, id: string, input: Record<string, unknown>) {
    return this.accounts.lock(`playback:${user}`, async () => {
      await this.read(user, session, id); const room = this.rooms.get(user)!;
      const device = room.devices.get(id)!;
      await this.reconcile(user, room);
      if (this.now() - device.bucketAt >= 60000) { device.bucketAt = this.now(); device.count = 0; }
      if (++device.count > 120) throw fail(429, "Playback command rate limit reached");
      if (input.type === "ping") return this.view(room, id);
      const next: RoomState = { ...room.state, commands: [...room.state.commands] };
      if (input.type === "claim") {
        if (input.forLocalStart === true && next.active) return this.view(room, id);
        // A pending transfer whose old device never acknowledged blocks claims and
        // commands with 409s forever (retries used to reset its clock). Expire it so
        // a fresh claim can start over instead of surfacing "Take over" for a
        // handshake that already failed.
        if (next.active && next.active !== id && !this.live(room.devices.get(next.active))) {
          if (input.takeover !== true) throw fail(409, "Previous output is unreachable. Use Take over playback.");
          next.active = id; next.snapshot = { ...next.snapshot, status: "paused" }; next.epoch++; next.seq = 0; next.commands = []; next.transfer = null;
          this.enqueueResume(next);
          await this.changed(user, room, next); return this.view(room, id);
        }
        if (next.transfer && next.transfer !== id) throw fail(409, "Another playback transfer is pending");
        if (next.active && next.active !== id) {
          // Re-claiming an already-pending transfer must NOT reset its clock, or the
          // expiry above can never fire while the old device ignores the handshake.
          if (next.transfer !== id) { next.transfer = id; next.transferAt = this.now(); } // The old device must actually pause and acknowledge before a grant.
        } else if (!next.active) {
          // A refresh may reclaim its own just-released grant. It never transfers another output.
          if (input.restorePlay !== undefined && (typeof input.restorePlay !== "boolean" || input.restoreEpoch !== next.epoch - 1)) {
            throw fail(409, "Playback output changed");
          }
          next.active = id; next.epoch++; next.seq = 0;
          if (input.forLocalStart !== true) this.enqueueResume(next, input.restorePlay !== false);
        }
        await this.changed(user, room, next); return this.view(room, id);
      }
      if (input.type === "position") {
        if (next.active !== id || input.epoch !== next.epoch) throw fail(409, "Playback device no longer owns output");
        if (!Number.isSafeInteger(input.seq) || (input.seq as number) <= next.seq) throw fail(409, "Stale playback update");
        if (next.transfer || !next.snapshot.queueWindow || input.queueRevision !== next.snapshot.queueWindow.revision) throw fail(409, "Playback queue changed");
        if (!finite(input.position, 604800) || !finite(input.duration, 604800)) throw fail(400, "Invalid playback state");
        next.seq = input.seq as number;
        next.snapshot = { ...next.snapshot, position: input.position as number, duration: input.duration as number };
        await this.changed(user, room, next, false);
        return this.view(room, id);
      }
      if (input.type === "snapshot") {
        playbackStage("sync.snapshot", { items: Array.isArray((input.snapshot as PlaybackSnapshot | undefined)?.queue) ?
          (input.snapshot as PlaybackSnapshot).queue.length : 0 });
        if (next.active !== id || input.epoch !== next.epoch) throw fail(409, "Playback device no longer owns output");
        if (!Number.isSafeInteger(input.seq) || (input.seq as number) <= next.seq) throw fail(409, "Stale playback update");
        const snapshot = cleanSnapshot(input.release === true ? { ...next.snapshot, position: (input.snapshot as { position?: unknown })?.position, status: "paused" } : input.snapshot); next.seq = input.seq as number;
        const queueChanged = queueContents(snapshot.queue) !== queueContents(next.snapshot.queue);
        if (!queueChanged) snapshot.queue = next.snapshot.queue;
        const statusChanged = snapshot.status !== next.snapshot.status;
        next.snapshot = snapshot;
        if (input.ack && next.commands[0]?.id === input.ack) next.commands.shift();
        if ((input.pausedForTransfer === true || input.release === true) && next.transfer && ["paused", "idle"].includes(snapshot.status)) {
          next.active = next.transfer; next.transfer = null; next.epoch++; next.seq = 0; next.commands = [];
          next.commands.push({ id: randomUUID(), action: "resume", args: [], at: this.now() });
        } else if (input.release === true && ["paused", "idle"].includes(snapshot.status)) {
          next.active = null; next.epoch++; next.seq = 0; next.commands = [];
        }
        await this.changed(user, room, next, queueChanged || statusChanged || input.pausedForTransfer === true || input.release === true || !!input.ack);
        return this.view(room, id);
      }
      if (input.type === "command") {
        const command = cleanCommand(input.action, input.args);
        const positional = command.action === "jumpTo" || command.action === "removeAt";
        const queueRevision = positional ? next.snapshot.queueWindow?.revision : undefined;
        if (positional && input.queueRevision !== undefined && input.queueRevision !== queueRevision) throw fail(409, "Playback queue changed");
        if (next.transfer) throw fail(409, "Wait for playback transfer");
        if (next.active && this.now() - (room.devices.get(next.active)?.seen ?? 0) >= 45000) throw fail(409, "The active device is offline");
        next.commands = next.commands.filter((c) => this.now() - c.at < 15000);
        if (!next.active) { next.active = id; next.epoch++; next.seq = 0; }
        if (next.commands.length >= 20) throw fail(429, "Too many playback commands");
        next.commands.push({ ...command, ...(queueRevision && { queueRevision }), id: randomUUID(), at: this.now() });
        await this.changed(user, room, next); return this.view(room, id);
      }
      throw fail(400, "Invalid synchronization action");
    });
  }
  hasPendingJam(user: string) { return this.rooms.get(user)?.state.commands.some(c => c.action === "jam" || c.action === "resume") ?? false; }
  async applyJam(user: string, snapshot: PlaybackSnapshot) {
    return this.accounts.lock(`playback:${user}`, async () => {
      const room = await this.room(user);
      const clean = cleanSnapshot(snapshot);
      const previous = room.state.snapshot;
      if (clean.queueWindow && clean.queueWindow.revision === previous.queueWindow?.revision &&
          queueContents(clean.queue) !== queueContents(previous.queue)) {
        clean.queueWindow = { ...clean.queueWindow, revision: randomUUID() };
      }
      const commands = room.state.active ? [{ id: randomUUID(), action: "jam", args: [clean], at: this.now() }] : [];
      await this.changed(user, room, { ...room.state, snapshot: clean, commands }, true, false);
    });
  }
  current(user: string) {
    const room = this.rooms.get(user); if (!room) return null;
    const { active, snapshot } = room.state;
    const device = active ? room.devices.get(active) : null;
    return { outputOnline: this.live(device ?? undefined), track: snapshot.queue[snapshot.index] ?? null, status: this.live(device ?? undefined) ? snapshot.status : "paused", device: device?.name ?? null, online: [...room.devices.values()].some(d => this.live(d)) };
  }
  async dropUser(user: string) { await this.accounts.lock(`playback:${user}`, async () => { this.rooms.delete(user); }); }
  async close() {
    this.stopped = true;
    for (const [user, room] of this.rooms) await this.accounts.lock(`playback:${user}`, () => this.save(user, room.state));
    this.rooms.clear();
  }
}
