import { android, reserve, send } from "../native/bridge";
import { useListPage } from "../hooks/useListPage";
import { ListPager } from "./ListPager";
import { syncOfflineLibrary } from "../stores/library";
import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n";
import { useOffline } from "../stores/offline";
import { useSession } from "../stores/session";
import { BUDGETS, MIB } from "../lib/offlineStore";
import { pauseDownloads, resumeDownloads, retryOfflineTrack, clearOfflineRecents, pinOfflinePlaylist, playlistRevision, refreshOffline, setOfflineBudget, unpinOfflinePlaylist } from "../lib/offlineDownloads";
import type { Playlist } from "../lib/types";

const size = (bytes: number) => `${(bytes / MIB).toFixed(1)} MiB`;
export function OfflineStorage() {
  const t = useT(); const f = t.offline; const state = useOffline(); const offline = useSession(s => !!s.offline);
  const progress = useMemo(() => {
    const individual = new Set(state.songs.map(song => song.id));
    return [...state.songs, ...state.progress.filter(item => !individual.has(item.id))];
  }, [state.songs, state.progress]);
  const completed = progress.filter(p => p.status === "ready").length;
  const failures = progress.filter(p => p.status === "failed").length;
  const progressPage = useListPage(progress, "download-progress");
  const [budget, setBudget] = useState(1024); const [working, setWorking] = useState(false);
  useEffect(() => { void refreshOffline(); const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("musike-offline") : null;
    if (channel) channel.onmessage = () => void refreshOffline();
    return () => channel?.close();
  }, []);
  useEffect(() => { if (state.summary) setBudget(state.summary.settings.budget / MIB); }, [state.summary?.settings.budget]);
  const run = async (work: () => Promise<unknown>) => { setWorking(true); try { await work(); } catch { useOffline.setState({ error: f.storageUnavailable }); } finally { setWorking(false); } };
  return <section className="my-4 flex flex-col gap-3 rounded-panel bg-surface-2 p-4 text-sm" aria-label={f.title}>
    <h2 className="font-semibold">{f.title}</h2>
    {android ? <>
      <p>Saved songs stay on this phone for other signed-in accounts. Recent cache clears on logout. Mobile data is allowed.</p>
      <label>Keep free <select className="bg-surface-1 px-3 py-2" defaultValue={reserve()/1024**3} onChange={e => localStorage.setItem("musike:reserve",e.target.value)}>
        {[1,2,5,10,15,20].map(n => <option key={n} value={n}>{n} GiB</option>)}
      </select></label>
      <button className="button-secondary" onClick={() => send("export")}>Export Android playback log</button>
    </> : <><p className="text-fg-2">{f.notice}</p>
    <label className="flex flex-wrap items-center gap-3">{f.budget}<select className="h-11 rounded-full bg-surface-1 px-4 ring-1 ring-line-strong" value={budget} disabled={working || offline} onChange={e => {
      const mib = Number(e.target.value); setBudget(mib); if (state.summary?.settings.enabled) void run(() => setOfflineBudget(mib, true));
    }}>{BUDGETS.map(n => <option value={n} key={n}>{n === 512 ? "512 MiB" : `${n / 1024} GiB`}</option>)}</select></label></>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="button-secondary" disabled={working || offline} onClick={() => void run(async () => { const enabled = !state.summary?.settings.enabled; await setOfflineBudget(budget, enabled); if (enabled) await syncOfflineLibrary(); })}>{state.summary?.settings.enabled ? f.disable : f.enable}</button>
      <button type="button" className="button-secondary" disabled={working} onClick={() => void run(clearOfflineRecents)}>{f.clear}</button>
      {state.busy && <button type="button" className="button-secondary" onClick={() => void run(pauseDownloads)}>{f.cancel}</button>}
      {!offline && !state.busy && (failures > 0 || state.summary?.settings.paused || state.summary?.pins.some(p => p.pending)) &&
        <button type="button" className="button-secondary" disabled={working} onClick={() => void run(() => resumeDownloads(true))}>
          {failures ? f.failedRetry : f.resumeAll}
        </button>}
    </div>
    <p>{f.audioUsage}: {size(state.summary?.bytes ?? 0)}{!android && " / " + size(state.summary?.settings.budget ?? budget * MIB)}</p>
    <p>{f.siteUsage}: {state.siteUsage === null ? "—" : size(state.siteUsage)}</p><p className="text-xs text-fg-2">{f.siteNote}</p>
    {state.summary?.settings.enabled && <p className="text-xs text-fg-2">{state.persistent ? f.persistence : f.temporary}</p>}
    {progress.length > 0 && <div role="status" className="flex flex-col gap-2">
      <p>{f.progress}: {completed}/{progress.length} ({Math.floor(completed * 100 / progress.length)}%) · {f.failed} {failures}</p>
      <ul className="scroll-area max-h-48 overflow-auto">{progressPage.items.map(p => <li key={p.id} className="flex flex-wrap justify-between gap-2 border-b border-line py-2">
        <span>{p.title}</span><span className="text-fg-2">{f[p.status]}{p.reason ? " · " + p.reason : ""} · {size(p.bytes)}{p.total ? ` / ${size(p.total)} (${Math.min(100, Math.floor(p.bytes / p.total * 100))}%)` : ""}</span>
        {!offline && p.status === "failed" && state.songs.some(song => song.id === p.id) && <button type="button" className="button-secondary" onClick={() => void run(() => retryOfflineTrack(p.id))}>{t.common.retry}</button>}
      </li>)}</ul>
      <ListPager {...progressPage} total={progress.length} />
    </div>}
    {state.error && <p role="alert" className="text-danger">{state.error}</p>}
  </section>;
}
export function OfflinePlaylistButton({ playlist }: { playlist: Playlist }) {
  const f = useT().offline;
  const summary = useOffline(s => s.summary);
  const busy = useOffline(s => s.busy);
  const offline = useSession(s => !!s.offline);
  const [working, setWorking] = useState(false);
  useEffect(() => { void refreshOffline(); }, [playlist.id]);
  const pin = summary?.pins.find(p => p.id === playlist.id);
  const entries = summary?.entries;
  const target = pin?.pending ?? playlist;
  const count = useMemo(() => {
    if (!pin) return 0;
    const ids = new Set(entries?.map(e => e.id));
    return target.tracks.reduce((n, track) => n + Number(ids.has(track.id)), 0);
  }, [entries, pin, target.tracks]);
  const updated = useMemo(() => pin && !pin.pending && playlistRevision(pin.playlist) !== playlistRevision(playlist), [pin, playlist]);
  const ready = pin && !pin.pending && count === target.tracks.length;
  const run = async (work: () => Promise<void>) => { setWorking(true); try { await work(); } catch { useOffline.setState({ error: f.incomplete }); } finally { setWorking(false); } };
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <button type="button" className="button-secondary" disabled={working || busy || offline || !playlist.tracks.length} onClick={() => void run(() => pinOfflinePlaylist(target))}>
      {updated ? f.update : pin?.pending ? f.resume : ready ? f.ready : f.download}
    </button>
    {pin && <><span className="text-fg-2" role="status">{updated ? f.updatesAvailable : ready ? f.ready : f.pending} · {count}/{target.tracks.length}</span>
      <button type="button" className="button-secondary" disabled={working} onClick={() => void run(() => unpinOfflinePlaylist(playlist.id))}>{f.remove}</button></>}
  </div>;
}
