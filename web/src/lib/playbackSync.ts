import { android, deviceLabel, labelReady } from "../native/bridge";
import { recordPlayback } from "./playbackDiagnostics";
import { playbackCommand } from "./playbackCommands";
import { downloads as offlineJobs } from "./offlineRuntime";
import { create } from "zustand";
import { accountRequest } from "../stores/session";
import { getT } from "../i18n";
import { toast } from "../stores/ui";
import type { Track } from "./types";
import type { usePlayer } from "../player/player";

import { currentQueuePosition, queueProjection, type SharedPlayback } from "./playbackProjection";
export type { SharedPlayback } from "./playbackProjection";

interface View { takeoverAvailable?: boolean; positionUpdates?: true; deviceId: string; active: string | null; epoch: number; revision: number; updatedAt: number; snapshot: SharedPlayback;
  devices: { id: string; name: string; online: boolean }[]; command: { id: string; action: string; args: unknown[]; queueRevision?: string } | null; transfer: string | null; }
export const usePlaybackDevices = create<{ enabled: boolean; connected: boolean; view: View | null; error: string }>(() => ({ enabled: false, connected: false, view: null, error: "" }));
let allowed = true;
let preserving = false;
export function preserveOfflineSource(on: boolean) { preserving = on; }
let offlineResume: { owner: string; snapshot: SharedPlayback } | undefined;
export function stageOfflineResume(owner: string, snapshot: SharedPlayback) { offlineResume = { owner, snapshot }; }
let jamControl: ((action: string, args: unknown[]) => unknown) | null = null;
let jamHost = false;
export const setJamControl = (control: typeof jamControl, host = false) => { jamControl = control; jamHost = host; };
export const advanceJamCycle = () => { if (jamHost) jamControl?.("next", []); };
let alignJam: ((snapshot: SharedPlayback) => void) | null = null;
export const alignJamPlayback = (snapshot: SharedPlayback) => alignJam?.(snapshot);
export const playbackInJam = () => jamControl !== null;
export const playbackCanOutput = () => allowed;
export const setOfflineOutput = (on: boolean) => { allowed = on; };
let claim: ((takeover?: boolean) => Promise<void>) | null = null;
let release: (() => Promise<void>) | null = null;
export const claimPlayback = (takeover = false) => claim?.(takeover);
export const releasePlayback = () => release?.() ?? Promise.resolve();
type Player = SharedPlayback & { suspendOutput: () => void; resumeOutput: (snapshot: SharedPlayback) => void; [key: string]: unknown };
type Store = typeof usePlayer;
const actions = ["playList", "playTrack", "playNext", "addToQueue", "removeAt", "jumpTo", "clearUpcoming", "startRadio", "toggle", "next", "prev", "seek", "toggleShuffle", "cycleRepeat", "setAutoRadio"];
// sessionStorage is cloned by some new-tab flows. An output identity belongs to this
// live document, so two tabs can never receive the same output grant accidentally.
const documentClientId = crypto.randomUUID();
const positional = (action: string) => action === "jumpTo" || action === "removeAt";
type RestoreIntent = { epoch: number; position: number; play: boolean };

/** Injected into the real player once AuthGate has established the owner. No server imports. */
function startCoordinator(store: Store, snapshot: () => SharedPlayback, instanceId: string, clientId: string = documentClientId) {
  const restoreKey = `musike:resume-output:${clientId}`;
  let restore: RestoreIntent | undefined;
  try {
    const raw = sessionStorage.getItem(restoreKey);
    if (raw && raw !== "yes") {
      const value = JSON.parse(raw) as RestoreIntent;
      if (Number.isSafeInteger(value.epoch) && Number.isFinite(value.position) && typeof value.play === "boolean") restore = value;
    }
  } catch { /* A blocked or stale storage entry does not authorize playback. */ }
  let pendingShuffle: boolean | undefined;
  let stopped = false; let applying = false; let view: View | null = null; let seq = 0; let lastEpoch = -1;
  let controller: AbortController | null = null; let reconnect: ReturnType<typeof setTimeout> | null = null;
  let chain = Promise.resolve(); let lastCommand = ""; let transferAck = ""; let publishing = false; let dirty = false; let sentAt = 0;
  let lastPacketAt = Date.now();
  let ackRetryAt = 0;
  let queuedCommand = "";
  let transferAckAt = 0; let claimStarted = 0;
  const originals = new Map(actions.map((name) => [name, (store.getState() as unknown as Player)[name] as (...args: unknown[]) => unknown]));
  const fail = (error: unknown) => {
    if (!stopped) usePlaybackDevices.setState({ error: (error as Error).message || getT().features.syncFailure });
  };
  const perform = (work: () => Promise<void>) => { chain = chain.then(() => { if (!stopped) return work(); }).catch(fail); return chain; };
  const post = (body: Record<string, unknown>) => accountRequest<View>("/api/playback/sync", { deviceId: view!.deviceId, ...body });
  const receive = (next: View) => {
    if (stopped || view && next.revision < view.revision) return;
    // The player restores shuffle using track object membership. JSON transport loses
    // those shared references, so reconnect the original order to this queue's objects.
    if (view?.snapshot.queueWindow && next.snapshot.queueWindow?.revision === view.snapshot.queueWindow.revision) {
      next = { ...next, snapshot: { ...next.snapshot, queue: view.snapshot.queue, original: view.snapshot.original } };
    } else if (next.snapshot.original) {
      const byId = new Map<string, Track[]>();
      for (const track of next.snapshot.queue) {
        const group = byId.get(track.id);
        if (group) group.push(track);
        else byId.set(track.id, [track]);
      }
      next = { ...next, snapshot: { ...next.snapshot, original: next.snapshot.original
        .map(track => byId.get(track.id)?.shift()).filter((track): track is Track => !!track) } };
    }
    if (!view && !next.active && !next.snapshot.queue.length && store.getState().shuffle) pendingShuffle = true;
    const wasAllowed = allowed; view = next; allowed = next.active === next.deviceId;
    void offlineJobs?.rememberOutput(allowed && !next.transfer, next.active, next.deviceId, !!next.transfer);
    if (lastEpoch !== next.epoch) { seq = 0; lastEpoch = next.epoch; lastCommand = ""; }
    applying = true;
    if (!wasAllowed && allowed && claimStarted) { recordPlayback("sync.transfer_granted", { ms: Date.now() - claimStarted }); claimStarted = 0; }
    if (wasAllowed && !allowed) store.getState().suspendOutput();
    if (next.active) pendingShuffle = undefined;
    if (!allowed || !wasAllowed) store.setState({ ...next.snapshot, shuffle: pendingShuffle ?? next.snapshot.shuffle, queueContext: next.snapshot.queueWindow?.context ?? store.getState().queueContext, statusText: null, buffered: 0 });
    applying = false;
    usePlaybackDevices.setState({ view: next, connected: true, error: "" });
    if (allowed && next.transfer) {
      if (!transferAck) {
        transferAck = next.transfer;
        transferAckAt = Date.now();
        applying = true; store.getState().suspendOutput(); applying = false;
        void publish(undefined, true).finally(() => { transferAck = ""; });
      }
      return;
    }
    const command = next.command;
    if (allowed && command && command.id !== lastCommand && command.id !== queuedCommand) {
      queuedCommand = command.id;
      const receivedAt = Date.now();
      recordPlayback("sync.command_received", { reason: command.action });
      void perform(async () => {
        if (!allowed || view?.transfer || view?.command?.id !== command.id) return;
        lastCommand = command.id;
        applying = true;
        try {
          if (command.action === "resume") store.getState().resumeOutput({ ...next.snapshot, status: command.args[0] === false ? "paused" : "playing" });
          else if (command.action === "jam") store.getState().resumeOutput(command.args[0] as SharedPlayback);
          else if (positional(command.action)) {
            const index = currentQueuePosition(snapshot(), Number(command.args[0]), command.queueRevision);
            if (index !== null) await originals.get(command.action)?.(index);
          } else await originals.get(command.action)?.(...command.args);
          if (command.action === "seek" || command.action === "jam") recordPlayback("sync.command_applied", { reason: command.action, ms: Date.now() - receivedAt });
        } finally { applying = false; }
        ackRetryAt = Date.now() + 1500;
        await publishNow(command.id);
      }).finally(() => { if (queuedCommand === command.id) queuedCommand = ""; });
    }
  };
  async function publishNow(ack?: string, pausedForTransfer = false) {
    if (!view || !allowed || stopped) return;
    const epoch = view.epoch;
    const current = snapshot();
    // The transfer grant requires the old device's state to read paused/idle, but
    // suspendOutput only flips the store status via an async audio event — an
    // immediate ack would snapshot "playing" and the grant would be refused until
    // some later retry (or never). The pause is already requested, so report it.
    if (pausedForTransfer) current.status = "paused";
    const previous = view.snapshot;
    const compact = view.positionUpdates && !view.transfer && !ack && !pausedForTransfer && current.queueWindow &&
      current.queueWindow.revision === previous.queueWindow?.revision && current.index === previous.index &&
      current.status === previous.status && current.shuffle === previous.shuffle &&
      current.repeat === previous.repeat && current.autoRadio === previous.autoRadio;
    const message = compact ?
      { type: "position", epoch, seq: ++seq, queueRevision: current.queueWindow!.revision, position: current.position, duration: current.duration } :
      { type: "snapshot", epoch, seq: ++seq, snapshot: current, ack, pausedForTransfer };
    recordPlayback("sync.publish", { operation: message.type });
    const result = await post(message);
    sentAt = Date.now(); receive(result);
  }
  function publish(ack?: string, pausedForTransfer = false): Promise<void> {
    return perform(() => publishNow(ack, pausedForTransfer));
  }
  const patches: Partial<Player> = {};
  for (const [name, original] of originals) patches[name] = (...args: unknown[]) => {
    if (applying) return original(...args);
    if (stopped) return;
    if (name === "seek") recordPlayback("sync.seek_requested", { position: Number(args[0]) });
    if (jamControl) { try { const command = playbackCommand(name, args); return jamControl(command.action, command.args); } catch (error) { fail(error); return; } }
    if (!view) { toast(getT().features.syncConnecting, "error"); return; }
    if (allowed && !view.transfer) {
      const result = original(...args);
      if (name === "seek") { recordPlayback("sync.seek_sent", { position: Number(args[0]) }); dirty = false; void publish(); }
      return result;
    }
    try {
      const command = playbackCommand(name, args);
      const queueRevision = positional(name) ? view.snapshot.queueWindow?.revision : undefined;
      const localStart = (name === "playList" || name === "toggleShuffle") && !view.active && !view.transfer;
      return perform(async () => {
        if (localStart && !view?.active) {
          if (name === "toggleShuffle") { original(); pendingShuffle = store.getState().shuffle; return; }
          const shuffle = store.getState().shuffle;
          receive(await post({ type: "claim", forLocalStart: true }));
          if (allowed) store.setState({ shuffle });
        }
        if (localStart && allowed && !view?.transfer) { await original(...args); return; }
        receive(await post({ type: "command", ...command, queueRevision }));
      });
    } catch (error) { fail(error); }
  };
  allowed = false; store.getState().suspendOutput(); store.setState(patches as Partial<ReturnType<Store["getState"]>>);
  usePlaybackDevices.setState({ enabled: true, connected: false });
  const unsubscribe = store.subscribe((state, previous) => {
    if (applying || !allowed) return;
    const restarted = state.position + 1.2 < previous.position;
    const changed = restarted || state.queue !== previous.queue || state.index !== previous.index || state.status !== previous.status || state.shuffle !== previous.shuffle || state.repeat !== previous.repeat || state.autoRadio !== previous.autoRadio;
    if (changed || state.position !== previous.position) dirty = true;
    if (changed && !publishing) { publishing = true; queueMicrotask(() => { publishing = false; if (dirty) { dirty = false; void publish(); } }); }
  });
  alignJam = (target) => {
    if (stopped || !allowed || view?.transfer || applying) return;
    const state = store.getState();
    // A full command already handles track changes. Polling corrects drift without repeatedly reloading audio.
    if (state.queue[state.index]?.id !== target.queue[target.index]?.id || target.status === "playing" && state.status === "paused") {
      applying = true; try { store.getState().resumeOutput(target); } finally { applying = false; } return;
    }
    if (target.status === "paused" && ["playing", "loading"].includes(state.status)) {
      applying = true; try { store.getState().suspendOutput(); store.setState({ ...target, status: "paused" }); } finally { applying = false; } return;
    }
    const difference = Math.abs(state.position - target.position);
    const drift = target.repeat === "one" && target.duration > 0
      ? Math.min(difference % target.duration, target.duration - difference % target.duration) : difference;
    if (target.status === "playing" && state.status === "playing" && drift > 1.2) {
      applying = true; try { originals.get("seek")?.(target.position); } finally { applying = false; }
    }
  };
  claim = (takeover = false) => perform(async () => { claimStarted = Date.now(); recordPlayback("sync.transfer_requested", { reason: takeover ? "stale" : "normal" }); if (view) receive(await post({ type: "claim", takeover })); });
  release = () => perform(async () => {
    if (!view || !allowed) return;
    applying = true; store.getState().suspendOutput(); applying = false;
    receive(await post({ type: "snapshot", epoch: view.epoch, seq: ++seq, snapshot: snapshot(), release: true }));
  });
  async function connect() {
    if (stopped) return;
    reconnect = null;
    try {
      if (android) await labelReady;
      if (stopped) return;
      const registered = await accountRequest<View>("/api/playback/devices", { clientId, name: deviceName(), instanceId, restore });
      if (stopped) return;
      const handoff = offlineResume;
      if (handoff && handoff.owner === sessionStorage.getItem("musike:user")) {
        const grant = !registered.active && !registered.transfer && handoff.snapshot.status === "playing"
          ? await accountRequest<View>("/api/playback/sync", { deviceId: registered.deviceId, type: "claim", forLocalStart: true })
          : registered;
        if (stopped) return;
        offlineResume = undefined;
        restore = undefined;
        if (grant.active === grant.deviceId && !grant.transfer && !jamControl && (!grant.command || grant.command.action === "resume")) {
          receive({ ...grant, command: null });
          store.getState().resumeOutput(handoff.snapshot);
          if (grant.command) lastCommand = grant.command.id;
          await publish(grant.command?.id);
          if (stopped) return;
        } else receive(grant);
      } else receive(registered);
      if (restore && !registered.active && registered.epoch === restore.epoch + 1) {
        try { receive(await post({ type: "claim", restorePlay: restore.play, restoreEpoch: restore.epoch })); }
        catch (error) { fail(error); }
      }
      restore = undefined;
      try { sessionStorage.removeItem(restoreKey); } catch { /* Optional storage. */ }
      controller = new AbortController();
      const response = await fetch(`/api/playback/updates?deviceId=${encodeURIComponent(registered.deviceId)}`, { credentials: "same-origin", redirect: "manual", signal: controller.signal });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) throw new Error(getT().features.syncFailure);
      lastPacketAt = Date.now();
      const reader = response.body!.getReader(); const decoder = new TextDecoder(); let pending = "";
      try {
        while (!stopped) {
          const { done, value } = await reader.read(); if (done) break; lastPacketAt = Date.now(); pending += decoder.decode(value, { stream: true });
          if (pending.length > 2 * 1024 * 1024) throw new Error(getT().features.syncFailure);
          let end: number;
          while ((end = pending.indexOf("\n\n")) >= 0) {
            const part = pending.slice(0, end); pending = pending.slice(end + 2);
            if (!part.startsWith("data: ")) continue;
            // A single malformed frame must not tear down the whole sync connection.
            try { receive(JSON.parse(part.slice(6))); } catch {}
          }
        }
      } finally { await reader.cancel().catch(() => {}); }
    } catch (error) { if (!stopped) fail(error); }
    finally { if (!stopped) { usePlaybackDevices.setState({ connected: false }); reconnect = setTimeout(() => void connect(), 3000); } }
  }
  const timer = setInterval(() => {
    if (dirty && allowed && Date.now() - sentAt >= 5000) { dirty = false; void publish(); }
    if (view?.transfer && allowed && !transferAck && Date.now() - transferAckAt >= 5000) receive(view);
    const ack = view?.command?.id;
    if (allowed && ack && ack === lastCommand && !queuedCommand && !view?.transfer && Date.now() >= ackRetryAt) {
      ackRetryAt = Date.now() + 1500;
      void perform(async () => { if (view?.command?.id === ack && !view.transfer) await publishNow(ack); });
    }
    if (view && Date.now() - sentAt >= 15000) { sentAt = Date.now(); void perform(async () => receive(await post({ type: "ping" }))); }
    if (Date.now() - lastPacketAt > 45000) controller?.abort();
  }, 1000);
  const resume = () => {
    if (!stopped && !usePlaybackDevices.getState().connected) {
      if (reconnect) { clearTimeout(reconnect); reconnect = null; void connect(); } else controller?.abort();
    }
  };
  addEventListener("online", resume);
  const pagehide = () => {
    if (!view || !allowed) return;
    const state = store.getState();
    const position = state.position;
    if (!view.transfer) {
      const intent: RestoreIntent = { epoch: view.epoch, position, play: state.wantsPlayback?.() ?? ["playing", "loading"].includes(state.status) };
      try { sessionStorage.setItem(restoreKey, JSON.stringify(intent)); } catch { /* Optional storage. */ }
    }
    applying = true; state.suspendOutput(); applying = false;
    void fetch("/api/playback/sync", { method: "POST", credentials: "same-origin", keepalive: true, headers: { "content-type": "application/json", "x-musike-request": "1" },
      body: JSON.stringify({ deviceId: view.deviceId, type: "snapshot", epoch: view.epoch, seq: ++seq, snapshot: { position }, release: true }) }).catch(() => {});
  };
  void connect();
  return () => {
    if (!preserving) pagehide();
    stopped = true; alignJam = null; jamControl = null; claim = null; release = null; clearInterval(timer); if (reconnect) clearTimeout(reconnect); controller?.abort(); unsubscribe(); removeEventListener("online", resume);
    applying = true; if (!preserving) store.getState().suspendOutput(); store.setState(Object.fromEntries(originals)); allowed = true;
    usePlaybackDevices.setState({ enabled: false, connected: false, view: null, error: "" });
  };
}

/** Browser data is best effort; no invented phone model or operator-editable alias. */
export function deviceName() {
  if (android && deviceLabel) return deviceLabel;
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Web";
  const model = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]+)?\)/.exec(ua)?.[1]?.trim();
  return model && model !== "K" && !/^(?:wv|Mobile)$/i.test(model) ? `${model} ${browser} ${os}`.slice(0, 40) : `${browser} ${os}`;
}

/** One coordinator/output per account + browser installation. Other tabs mirror via bounded messages. */
export function startPlaybackSync(store: Store) {
  let dispose: (() => void) | undefined = attachPlaybackSync(store, offlineResume ? crypto.randomUUID() : documentClientId);
  const hide = () => { dispose?.(); dispose = undefined; };
  const show = (event: PageTransitionEvent) => {
    if (event.persisted && !dispose) dispose = attachPlaybackSync(store, crypto.randomUUID());
  };
  if (!android) addEventListener("pagehide", hide);
  addEventListener("pageshow", show);
  return () => {
    hide();
    removeEventListener("pagehide", hide);
    removeEventListener("pageshow", show);
  };
}

function attachPlaybackSync(store: Store, instanceId: string) {
  const project = queueProjection(store);
  let owner: string | null = null; let installation = "";
  try {
    owner = sessionStorage.getItem("musike:user");
    if (owner && navigator.locks && typeof BroadcastChannel !== "undefined") {
      const key = `musike:device:${owner}`;
      installation = localStorage.getItem(key) ?? "pending";
    }
  } catch { /* Without durable storage/locks retain independent fenced document identities. */ }
  if (!installation) return startCoordinator(store, project, instanceId);
  const channel = new BroadcastChannel(`musike:device:${owner}`);
  const originals = new Map(actions.map(name => [name, store.getState()[name as keyof ReturnType<Store["getState"]>]]));
  let stopped = false; let leader = false; let dispose: (() => void) | undefined;
  let mirrored: SharedPlayback | undefined;
  let releaseLock: (() => void) | undefined; const controller = new AbortController();
  allowed = false; store.getState().suspendOutput();
  const send = (data: unknown) => { if (!stopped) channel.postMessage(data); };
  const mirror = Object.fromEntries(actions.map(name => [name, (...args: unknown[]) => {
    try {
      const queueRevision = positional(name) ? mirrored?.queueWindow?.revision : undefined;
      send({ type: "command", ...playbackCommand(name, args), queueRevision });
    } catch { /* A stale menu action can be retried after the next broadcast. */ }
  }]));
  store.setState(mirror);
  claim = (takeover = false) => { send({ type: "claim", takeover }); return Promise.resolve(); };
  release = () => { send({ type: "release" }); return Promise.resolve(); };
  const broadcast = () => {
    const devices = usePlaybackDevices.getState();
    const snapshot = playbackCanOutput() ? project() : devices.view?.snapshot ?? project();
    send({ type: "state", devices, snapshot });
  };
  channel.onmessage = event => {
    if (stopped) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (leader) {
      if (data.type === "hello") broadcast();
      if (data.type === "deleted" && typeof data.id === "string" && /^[\w-]{11}$/.test(data.id)) dispatchEvent(new CustomEvent("musike:track-deleted", { detail: data.id }));
      if (data.type === "claim") void claimPlayback(data.takeover === true);
      if (data.type === "release") void releasePlayback();
      if (data.type === "command") {
        try {
          const c = playbackCommand(data.action, data.args);
          const state = usePlaybackDevices.getState().view;
          if (positional(c.action) && !playbackInJam()) {
            const output = playbackCanOutput();
            const snapshot = output ? project() : state?.snapshot;
            const index = snapshot && currentQueuePosition(snapshot, Number(c.args[0]), data.queueRevision);
            if (index == null) { broadcast(); return; }
            if (output) c.args = [index];
          }
          (store.getState() as unknown as Record<string, (...args: unknown[]) => unknown>)[c.action]?.(...c.args);
        } catch { /* Malformed or obsolete mirror message. */ }
      }
    } else if (data.type === "state") {
      offlineResume = undefined; // A different tab holds the installation lock.
      const snapshot = data.snapshot as SharedPlayback;
      if (mirrored?.queueWindow && snapshot.queueWindow?.revision === mirrored.queueWindow.revision) {
        snapshot.queue = mirrored.queue;
        snapshot.original = mirrored.original;
      }
      mirrored = snapshot;
      allowed = false; store.setState({ ...snapshot, queueContext: snapshot.queueWindow?.context ?? store.getState().queueContext, buffered: 0, statusText: null });
      usePlaybackDevices.setState(data.devices);
    }
  };
  const deleted = (event: Event) => { if (!leader) send({ type: "deleted", id: (event as CustomEvent<string>).detail }); };
  addEventListener("musike:track-deleted", deleted);
  send({ type: "hello" });
  void navigator.locks.request(`musike-device:${owner}`, { signal: controller.signal }, async () => {
    if (stopped) return;
    leader = true; store.setState(Object.fromEntries(originals));
    const key = `musike:device:${owner}`;
    try { installation = localStorage.getItem(key) ?? crypto.randomUUID(); localStorage.setItem(key, installation); }
    catch { installation = documentClientId; }
    dispose = startCoordinator(store, project, instanceId, installation);
    const unsubscribe = usePlaybackDevices.subscribe(broadcast);
    let lastSent = Date.now();
    const playerSubscription = store.subscribe((s, old) => {
      if (s.queue !== old.queue || s.index !== old.index || s.status !== old.status || Math.abs(s.position - old.position) > 1.2 || Date.now() - lastSent >= 1000) { lastSent = Date.now(); broadcast(); }
    });
    const timer = setInterval(() => {
      if (Date.now() - lastSent < 1000) return;
      lastSent = Date.now();
      broadcast();
    }, 1000);
    await new Promise<void>(resolve => { releaseLock = resolve; });
    clearInterval(timer); playerSubscription(); unsubscribe(); dispose?.(); dispose = undefined; leader = false;
  }).catch(() => {});
  const stop = () => {
    if (stopped) return; stopped = true;
    if (leader) { dispose?.(); dispose = undefined; }
    controller.abort(); releaseLock?.(); channel.close();
    store.setState(Object.fromEntries(originals)); allowed = preserving;
    removeEventListener("musike:track-deleted", deleted);
  };
  return stop;
}
