import { useVisiblePoll } from "../hooks/useVisiblePoll";
import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { accountRequest, useSession } from "../stores/session";
import { useLibrary } from "../stores/library";
import { Modal } from "./Modal";
interface Report { id: string; status: string; destination: string | null; summary: { title: string; processed: number; total: number; added: number; already: number; skipped: number; failed: number; capped: boolean; message?: string };
  entries: { position: number; title: string; status: string; reason?: string }[]; }
const input = "h-11 w-full rounded-full bg-surface-1 px-4 text-sm ring-1 ring-line-strong";
export function PlaylistImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT(); const c = t.collaboration; const playlists = useLibrary(s => s.playlists);
  const [url, setUrl] = useState(""); const [destination, setDestination] = useState(""); const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [offset, setOffset] = useState(0);
  const owner = useSession(s => s.user?.id);
  const refreshed = useRef("");
  const action = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => action.current?.abort(), [open, owner]);
  useVisiblePoll(open && owner && !busy ? `${owner}:${report?.id ?? ""}:${offset}` : undefined, 2000, async signal => {
    const path = report ? `/api/playlist-imports/${report.id}?offset=${offset}` : "/api/playlist-imports";
    try {
      const next = await accountRequest<Report | null>(path, undefined, undefined, signal);
      if (signal.aborted) return false;
      setReport(next);
      const active = next && ["running", "queued"].includes(next.status);
      if (active) refreshed.current = "";
      if (next && !active && refreshed.current !== next.id) {
        refreshed.current = next.id;
        void useLibrary.getState().refresh({ all: false, playlists: next.destination ? [next.destination] : [], favorites: false }).catch(() => {});
      }
      return !next || !!active;
    } catch (error) {
      if (!signal.aborted) setError((error as Error).message);
      return true;
    }
  });
  const act = async (path: string, body: unknown) => {
    const request = new AbortController();
    action.current?.abort();
    action.current = request;
    setBusy(true);
    setError("");
    try {
      const result = await accountRequest<{ id?: string }>(path, body, undefined, request.signal);
      if (result.id && !request.signal.aborted) {
        const next = await accountRequest<Report>(`/api/playlist-imports/${result.id}`, undefined, undefined, request.signal);
        if (!request.signal.aborted) { setOffset(0); setReport(next); }
      }
    } catch (error) {
      if (!request.signal.aborted) setError((error as Error).message);
    } finally {
      if (action.current === request) { action.current = undefined; setBusy(false); }
    }
  };
  const active = report && ["running", "queued"].includes(report.status);
  return <Modal open={open} onClose={onClose} title={t.offline.importTitle}><div className="flex min-w-0 flex-col gap-3">
    <label className="flex flex-col gap-2 text-sm">{t.offline.url}<input type="url" className={input} value={url} onChange={e => setUrl(e.target.value)} /></label>
    <label className="flex flex-col gap-2 text-sm">{t.offline.destination}<select className={input} value={destination} onChange={e => setDestination(e.target.value)}><option value="">{t.offline.newPlaylist}</option>{playlists.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    <button type="button" className="button-secondary" disabled={busy || !!active || !url} onClick={() => void act("/api/playlist-imports", { url, destination: destination || undefined })}>{t.offline.startImport}</button>
    {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    {report && <><h3 className="font-medium">{report.summary.title}</h3><p className="text-sm" role="status">{c.status[report.status as keyof typeof c.status] ?? report.status} · {report.summary.processed}/{report.summary.total}</p>
      <p className="text-sm text-fg-2">{t.features.imported}: {report.summary.added} · {t.features.already}: {report.summary.already} · {c.skipped}: {report.summary.skipped} · {c.failed}: {report.summary.failed}</p>
      {report.summary.message && <p className="text-sm text-fg-2">{t.offline.importRecovery[report.summary.message as keyof typeof t.offline.importRecovery]}</p>}
      {report.summary.capped && <p className="text-sm text-fg-2">{c.importCapped}</p>}
      <ul className="scroll-area max-h-64 overflow-auto text-sm">{report.entries.map(e => <li key={e.position} className="flex flex-wrap justify-between gap-2 border-b border-line py-2 break-words"><span>{e.position + 1}. {e.title}</span><span className="text-fg-2">{e.status === "resolving" ? t.offline.resolving : c.status[e.status as keyof typeof c.status] ?? e.status}{e.reason && ` · ${e.reason === "provider-unavailable" ? t.features.originFailure : t.offline.unavailable}`}</span></li>)}</ul>
      <div className="flex flex-wrap gap-2"><button type="button" className="button-secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 100))}>{c.previous}</button><button type="button" className="button-secondary" disabled={offset + 100 >= report.summary.total} onClick={() => setOffset(offset + 100)}>{c.next}</button>
        <button type="button" className="button-secondary" disabled={busy} onClick={() => void act(`/api/playlist-imports/${report.id}/${active ? "cancel" : "resume"}`, {})}>{active ? t.common.cancel : c.resume}</button></div>
    </>}
  </div></Modal>;
}
