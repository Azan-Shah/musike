import { useSession } from "../stores/session";
import { downloads as offlineJobs } from "../lib/offlineRuntime";
import { useOffline } from "../stores/offline";
import { toast } from "../stores/ui";
import { ClockIcon, DotsThreeIcon, HeartIcon, VideoCameraIcon } from "@phosphor-icons/react";
import { memo, useCallback, useMemo, type MouseEvent } from "react";
import { useListPage } from "../hooks/useListPage";
import { ListPager } from "./ListPager";
import { getT, useT } from "../i18n";
import { cn, formatTime } from "../lib/format";
import type { Track } from "../lib/types";
import { selectCurrent, usePlayer } from "../player/player";
import { useAppearance } from "../stores/appearance";
import { useLibrary } from "../stores/library";
import { useUi } from "../stores/ui";
import { Artwork } from "./Artwork";
import { Equalizer } from "./Brand";

interface RowProps {
  track: Track;
  position: number;
  onPlay: (position: number) => void;
  isFavorite: boolean;
  playlistId?: string;
  showAlbum: boolean;
  local?: "cached" | "keep";
  unavailable?: boolean;
  readOnly?: boolean;
}

const TrackRow = memo(function TrackRow({ track, position, onPlay, isFavorite, playlistId, showAlbum, local, unavailable, readOnly }: RowProps) {
  const isCurrent = usePlayer((s) => selectCurrent(s)?.id === track.id);
  const isPlaying = usePlayer((s) => selectCurrent(s)?.id === track.id && (s.status === "playing" || s.status === "loading"));
  const toggleFavorite = useLibrary((s) => s.toggleFavorite);
  const openMenu = useUi((s) => s.openMenu);
  const t = useT();

  const menuAt = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const fromButton = e.type === "click";
    openMenu({ track, playlistId, x: fromButton ? r.right - 256 : e.clientX, y: fromButton ? r.bottom + 6 : e.clientY });
  };

  return (
    <li
      onContextMenu={readOnly ? undefined : menuAt}
      className={cn(
        unavailable && "opacity-50",
        "group relative grid items-center gap-3 rounded-xl px-2 py-1.5 transition-colors duration-150 hover:bg-surface-2 md:px-3",
        showAlbum
          ? "grid-cols-[auto_1fr_auto] md:grid-cols-[28px_auto_1fr_auto_auto] lg:grid-cols-[28px_auto_minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]"
          : "grid-cols-[auto_1fr_auto] md:grid-cols-[28px_auto_1fr_auto_auto]",
      )}
    >
      <button
        type="button"
        onClick={() => onPlay(position)}
        aria-label={t.common.playX(track.title)}
        className="absolute inset-0 rounded-xl focus-visible:outline-offset-[-2px]"
      />

      <span className="pointer-events-none hidden justify-center font-mono text-[13px] text-fg-3 tabular-nums md:flex">
        {isCurrent ? <Equalizer live={isPlaying} /> : position + 1}
      </span>

      <div className="pointer-events-none relative">
        <Artwork src={track.thumb} className="size-11 rounded-[10px]" />
        {isCurrent && (
          <span className="absolute inset-0 grid place-items-center rounded-[10px] bg-black/45 md:hidden">
            <Equalizer live={isPlaying} />
          </span>
        )}
      </div>

      <div className="pointer-events-none min-w-0">
        <p className={cn("truncate text-[15px] leading-tight font-medium", isCurrent ? "text-accent-text" : "text-fg")}>
          {track.title}
        </p>
        {local && <span className="text-xs text-accent-text">{t.offline[local]}</span>}
        {unavailable && <span className="text-xs text-fg-3">{t.offline.notDownloaded}</span>}
        <p className="mt-0.5 flex items-center gap-1.5 truncate text-[13px] text-fg-2">
          {track.kind === "video" && <VideoCameraIcon size={13} className="shrink-0 text-fg-3" aria-label={t.common.video} />}
          <span className="truncate">{track.artist || t.common.youtube}</span>
        </p>
      </div>

      {showAlbum && <p className="pointer-events-none hidden truncate text-sm text-fg-2 lg:block">{track.album ?? ""}</p>}

      <div className="relative z-10 hidden items-center gap-1 md:flex">
        {!readOnly && <button
          type="button"
          onClick={() => void toggleFavorite(track)}
          aria-label={isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
          title={isFavorite ? t.common.removeFromFavorites : t.common.addToFavorites}
          className={cn(
            "grid size-8 place-items-center rounded-full transition-[opacity,transform] active:scale-90",
            isFavorite ? "text-accent-text" : "text-fg-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-fg",
          )}
        >
          <HeartIcon size={17} weight={isFavorite ? "fill" : "regular"} />
        </button>}
        <span className="pointer-events-none w-11 text-right font-mono text-[13px] text-fg-3 tabular-nums">
          {track.duration ? formatTime(track.duration) : ""}
        </span>
      </div>

      {!readOnly && <button
        type="button"
        onClick={menuAt}
        aria-label={t.trackList.moreFor(track.title)}
        title={t.trackList.more}
        className="relative z-10 grid size-9 place-items-center rounded-full text-fg-2 transition-[opacity,background-color] hover:bg-surface-3 hover:text-fg md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
      >
        <DotsThreeIcon size={22} weight="bold" />
      </button>}
    </li>
  );
});

interface ListProps {
  listKey?: object | string;
  tracks: Track[];
  /** Full list to queue when a row is played, if `tracks` is only a preview of it. */
  context?: Track[];
  onSelect?: (track: Track) => void;
  playlistId?: string;
  showAlbum?: boolean;
  header?: boolean;
  downloads?: boolean;
}

export const TrackList = memo(function TrackList({ tracks, context, onSelect, playlistId, listKey, showAlbum: albumWanted = true, header = true, downloads: requestedDownloads = false }: ListProps) {
  const downloads = !!offlineJobs && requestedDownloads;
  const offline = useSession(s => !!s.offline);
  const entries = useOffline(s => s.summary?.entries);
  const pins = useOffline(s => s.summary?.pins);
  const saved = useMemo(() => {
    const ids = new Set(entries?.filter(e => e.manual).map(e => e.id));
    for (const pin of pins ?? []) {
      for (const track of pin.playlist.tracks) ids.add(track.id);
      for (const track of pin.pending?.tracks ?? []) ids.add(track.id);
    }
    return ids;
  }, [entries, pins]);
  const available = useMemo(() => new Set(entries?.map(e => e.id)), [entries]);
  const playList = usePlayer((s) => s.playList);
  const favoriteIds = useLibrary(s => s.favoriteIds);
  const page = useListPage(tracks, listKey);
  const queue = context ?? tracks;
  const onPlay = useCallback((position: number) => {
    const track = tracks[position]; if (!track) return;
    if ((offline || downloads) && !available.has(track.id)) {
      if (offline) toast(getT().offline.notDownloaded, "error");
      else void offlineJobs?.downloadOfflineTrack(track).then(() => toast(getT().offline.downloadQueued)).catch(error => toast(error.message, "error"));
      return;
    }
    if (onSelect) { onSelect(track); return; }
    const playable = offline || downloads ? queue.filter(track => available.has(track.id)) : queue;
    if (offline || downloads) { usePlayer.getState().setPreferVideo(false); usePlayer.getState().setAutoRadio(false); }
    playList(playable, Math.max(0, playable.findIndex(item => item.id === track.id)));
  }, [playList, queue, tracks, available, offline, downloads, onSelect]);
  const t = useT();
  // Pages ask for the album column where it makes sense; Settings can turn it off everywhere.
  const showAlbum = useAppearance((s) => s.albumColumn) && albumWanted;
  return (
    <div>
      {header && (
        <div
          className={cn(
            "mb-1 hidden items-center gap-3 border-b border-line px-3 pb-2 text-xs font-medium tracking-wide text-fg-3 md:grid",
            showAlbum
              ? "md:grid-cols-[28px_44px_1fr_auto_auto] lg:grid-cols-[28px_44px_minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]"
              : "md:grid-cols-[28px_44px_1fr_auto_auto]",
          )}
        >
          <span className="text-center font-mono">#</span>
          <span />
          <span>{t.trackList.title}</span>
          {showAlbum && <span className="hidden lg:block">{t.trackList.album}</span>}
          <span className="flex w-[84px] justify-end pr-0.5">
            <ClockIcon size={15} aria-label={t.trackList.duration} />
          </span>
          <span className="w-9" />
        </div>
      )}
      <ul className="flex flex-col">
        {page.items.map((t, i) => (
          <TrackRow
            key={`${t.id}-${page.start + i}`}
            track={t}
            position={page.start + i}
            playlistId={playlistId}
            showAlbum={showAlbum}
            local={available.has(t.id) ? saved.has(t.id) ? "keep" : "cached" : undefined}
            unavailable={(offline || downloads) && !available.has(t.id)}
            readOnly={offline}
            onPlay={onPlay}
            isFavorite={favoriteIds.has(t.id)}
          />
        ))}
      </ul>
      <ListPager {...page} total={tracks.length} />
    </div>
  );
});

export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
  const t = useT();
  return (
    <ul data-route-loading aria-label={t.common.loading} className="flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-2 py-1.5 md:px-3">
          <span className="hidden w-7 md:block" />
          <span className="skeleton size-11 rounded-[10px]" />
          <span className="flex flex-1 flex-col gap-2">
            <span className={cn("skeleton h-3.5 rounded-full", i % 2 ? "w-3/5" : "w-2/3")} />
            <span className={cn("skeleton h-3 rounded-full", i % 2 ? "w-1/3" : "w-1/4")} />
          </span>
        </li>
      ))}
    </ul>
  );
}
