import { useSession } from "../stores/session";
import { cachedOfflineAccount } from "./offlineDownloads";
import { offlineSettings } from "./offlineStore";
import { playbackCanOutput, playbackInJam, usePlaybackDevices, preserveOfflineSource } from "./playbackSync";
import { usePlayer } from "../player/player";

const delays = [3000, 5000, 10000, 15000, 30000];
let lease: { owner: string; release: () => void } | undefined;
export function releaseOfflineLease() {
  lease?.release();
  lease = undefined;
  preserveOfflineSource(false);
}
export function holdsOfflineLease(owner: string) { return lease?.owner === owner; }

// Acquire before unmounting the online coordinator so an authorized source need not be reloaded.
export function watchConnection(owner: string) {
  let live = true, checking = false, failures = 0;
  const current = () => live && useSession.getState().user?.id === owner && !useSession.getState().offline;
  const lost = async () => {
    const account = await cachedOfflineAccount();
    if (!current() || account?.id !== owner) return;
    const enter = () => {
      if (!current()) return;
      useSession.setState({ offline: true, user: account, google: false, admin: false });
    };
    const view = usePlaybackDevices.getState().view;
    if (!navigator.locks || !playbackCanOutput() || playbackInJam() || !view || view.active !== view.deviceId ||
        view.transfer || !(await offlineSettings(owner)).eligible) { enter(); return; }
    await navigator.locks.request("musike-offline-output:" + owner, { ifAvailable: true }, async lock => {
      if (!current()) return;
      const latest = usePlaybackDevices.getState().view;
      if (!lock || !playbackCanOutput() || playbackInJam() || latest?.epoch !== view.epoch || latest.transfer) { enter(); return; }
      const held = new Promise<void>(release => { lease = { owner, release }; });
      const player = usePlayer.getState();
      preserveOfflineSource(player.mediaKind === "audio");
      enter();
      await held;
    });
  };
  const check = async () => {
    if (checking || !current()) return;
    checking = true;
    try {
      if (navigator.onLine === false) await lost();
      else if (await reachable()) failures = 0;
      else if (++failures >= 2) await lost();
    } catch { /* Optional storage failure does not grant offline access. */ }
    finally { checking = false; }
  };
  // Browser loss should win even if a slow health probe is in flight.
  const disconnected = () => {
    if (checking && current() && navigator.onLine === false) void lost().catch(() => {});
    else void check();
  };
  const timer = setInterval(check, 10000);
  window.addEventListener("offline", disconnected);
  if (navigator.onLine === false) void check();
  return () => { live = false; clearInterval(timer); window.removeEventListener("offline", disconnected); };
}

async function reachable() {
  try {
    const r = await fetch("/api/health", { credentials: "same-origin", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (r.status === 401 || r.status === 403) { window.dispatchEvent(new Event("musike:unauthorized")); return false; }
    if (!r.ok || !r.headers.get("content-type")?.includes("application/json")) { await r.body?.cancel(); return false; }
    return (await r.json()).ok === true;
  } catch { return false; }
}

export function retryConnection(reconnect: () => Promise<void>) {
  let stopped = false, busy = false, attempt = 0;
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => { timer = setTimeout(check, delays[Math.min(attempt++, delays.length - 1)]); };
  const check = async () => {
    if (stopped || busy) return;
    clearTimeout(timer);
    busy = true;
    try { if (await reachable() && !stopped) await reconnect(); }
    finally { busy = false; if (!stopped) schedule(); }
  };
  const wake = () => { attempt = 0; void check(); };
  schedule();
  window.addEventListener("online", wake);
  window.addEventListener("pageshow", wake);
  return () => { stopped = true; clearTimeout(timer); window.removeEventListener("online", wake); window.removeEventListener("pageshow", wake); };
}
