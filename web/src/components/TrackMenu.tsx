import type { Track } from "../lib/types";
import { Modal } from "./Modal";
import { downloads as offlineJobs } from "../lib/offlineRuntime";
import { toast } from "../stores/ui";
import {
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  HeartIcon,
  ListPlusIcon,
  PlayIcon,
  PlaylistIcon,
  QueueIcon,
  RadioIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MD, useMediaQuery } from "../hooks/useMediaQuery";
import { useT } from "../i18n";
import { cn } from "../lib/format";
import { usePlayer } from "../player/player";
import { useLibrary } from "../stores/library";
import { useSession } from "../stores/session";
import { useOffline } from "../stores/offline";
import { useUi } from "../stores/ui";
import { Artwork } from "./Artwork";

function Item({ icon, children, onClick, danger, disabled }: { icon: ReactNode; children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] transition-colors md:py-2 md:text-sm",
        "hover:bg-surface-3 focus-visible:bg-surface-3 disabled:opacity-60",
        danger ? "text-danger" : "text-fg",
      )}
    >
      <span className={cn("shrink-0", danger ? "text-danger" : "text-fg-2")}>{icon}</span>
      {children}
    </button>
  );
}

export function TrackMenu() {
  const menu = useUi((s) => s.menu);
  const close = useUi((s) => s.closeMenu);
  const openAddToPlaylist = useUi((s) => s.openAddToPlaylist);
  const isFavorite = useLibrary((s) => (menu ? s.favoriteIds.has(menu.track.id) : false));
  const canDownload = useSession(s => !!offlineJobs && !!s.user && !s.offline);
  const manual = useOffline(s => menu && s.summary?.entries.some(e => e.id === menu.track.id && e.manual));
  const songStatus = useOffline(s => menu ? s.songs.find(item => item.id === menu.track.id)?.status : undefined);
  const downloadPending = songStatus === "queued" || songStatus === "downloading";
  const isMd = useMediaQuery(MD);
  const box = useRef<HTMLDivElement>(null);
  const t = useT();
  const [deleteTarget, setDeleteTarget] = useState<Track | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu || !isMd || !box.current) return;
    const { width, height } = box.current.getBoundingClientRect();
    setPos({
      left: Math.min(menu.x, window.innerWidth - width - 12),
      top: menu.y + height > window.innerHeight - 12 ? Math.max(12, menu.y - height) : menu.y,
    });
  }, [menu, isMd]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [menu, close]);

  const run = (fn: () => void) => () => {
    fn();
    close();
  };

  const content = menu && (
    <div role="menu" aria-label={t.trackMenu.actionsFor(menu.track.title)} data-escape-closes className="flex flex-col">
      {menu.track.origin && <p role="presentation" className="px-3 py-2 text-xs text-fg-2">{t.features.origin}</p>}
      <Item icon={<PlayIcon size={18} />} onClick={run(() => usePlayer.getState().playTrack(menu.track))}>
        {t.trackMenu.playNow}
      </Item>
      <Item icon={<QueueIcon size={18} />} onClick={run(() => usePlayer.getState().playNext(menu.track))}>
        {t.trackMenu.playNext}
      </Item>
      <Item icon={<ListPlusIcon size={18} />} onClick={run(() => usePlayer.getState().addToQueue(menu.track))}>
        {t.trackMenu.addToQueue}
      </Item>
      <Item icon={<RadioIcon size={18} />} onClick={run(() => void usePlayer.getState().startRadio(menu.track))}>
        {t.trackMenu.startRadio}
      </Item>
      <div className="mx-3 my-1 h-px bg-line" />
      <Item
        icon={<HeartIcon size={18} weight={isFavorite ? "fill" : "regular"} className={isFavorite ? "text-accent-text" : ""} />}
        onClick={run(() => void useLibrary.getState().toggleFavorite(menu.track))}
      >
        {isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
      </Item>
      <Item icon={<PlaylistIcon size={18} />} onClick={() => openAddToPlaylist([menu.track])}>
        {t.trackMenu.addToPlaylist}
      </Item>
      {canDownload && manual && <Item icon={<DownloadSimpleIcon size={18} />} onClick={run(() => {
        void offlineJobs?.releaseDownload(menu.track.id).catch(() => toast(t.offline.storageUnavailable, "error"));
      })}>{t.offline.release}</Item>}
      {canDownload && !manual && (
        <Item icon={<DownloadSimpleIcon size={18} />} disabled={downloadPending} onClick={run(() => {
          void offlineJobs?.downloadOfflineTrack(menu.track).then(() => toast(t.offline.downloadQueued)).catch(error => toast(error.message, "error"));
        })}>
          {songStatus === "queued" || songStatus === "downloading" ? t.offline[songStatus]
            : songStatus === "failed" ? t.offline.retrySong : t.offline.downloadSong}
        </Item>
      )}
      {menu.playlistId && (
        <Item
          danger
          icon={<TrashIcon size={18} />}
          onClick={run(() => void useLibrary.getState().removeFromPlaylist(menu.playlistId!, menu.track.id))}
        >
          {t.trackMenu.removeFromPlaylist}
        </Item>
      )}
      <Item danger icon={<TrashIcon size={18} />} onClick={run(() => setDeleteTarget(menu.track))}>{t.offline.deleteTrack}</Item>
      <div className="mx-3 my-1 h-px bg-line" />
      <Item
        icon={<ArrowSquareOutIcon size={18} />}
        onClick={run(() => window.open(`https://www.youtube.com/watch?v=${menu.track.id}`, "_blank", "noopener"))}
      >
        {t.trackMenu.openYoutube}
      </Item>
    </div>
  );

  return createPortal(
    <><AnimatePresence>
      {menu && (
        <div className="fixed inset-0 z-50" onContextMenu={(e) => e.preventDefault()}>
          <motion.div
            className={cn("absolute inset-0", isMd ? "bg-transparent" : "bg-scrim")}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={close}
          />
          {isMd ? (
            <motion.div
              ref={box}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={pos}
              className="absolute w-64 origin-top-left rounded-2xl border border-line-strong bg-surface-2 p-1.5 shadow-[0_16px_48px_rgb(0_0_0/0.45)]"
            >
              {content}
            </motion.div>
          ) : (
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="island safe-bottom absolute inset-x-0 bottom-0 rounded-b-none"
            >
              <div className="island-core p-2">
                <div className="mx-auto mt-1 mb-2 h-1 w-9 rounded-full bg-surface-4" />
                <div className="flex items-center gap-3 px-3 pb-3">
                  <Artwork src={menu.track.thumb} className="size-12 rounded-[10px]" />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{menu.track.title}</p>
                    <p className="truncate text-sm text-fg-2">{menu.track.artist}</p>
                  </div>
                </div>
                <div className="mx-3 mb-1 h-px bg-line" />
                {content}
              </div>
            </motion.div>
          )}
        </div>
      )}
    </AnimatePresence>
      <Modal open={!!deleteTarget} onClose={() => { if (!deleting) setDeleteTarget(null); }} title={t.offline.deleteTrack}>
        <p className="text-sm text-fg-2">{deleteTarget?.title}</p>
        <p className="mt-2 text-sm text-fg-2">{offlineJobs ? t.offline.deleteConfirm : t.offline.deleteOnlineConfirm}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="button-secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>{t.common.cancel}</button>
          <button type="button" className="h-11 rounded-full bg-danger px-6 text-sm font-semibold text-white" disabled={deleting} onClick={() => {
            if (!deleteTarget || deleting) return;
            const id = deleteTarget.id; setDeleting(true);
            void useLibrary.getState().deleteTrack(id).then(async () => {
              dispatchEvent(new CustomEvent("musike:track-deleted", { detail: id }));
              await offlineJobs?.deleteLocalAudio(id); setDeleteTarget(null);
            }).catch(e => toast(e.message, "error")).finally(() => setDeleting(false));
          }}>{t.collection.delete}</button>
        </div>
      </Modal>
    </>,
    document.body,
  );
}
