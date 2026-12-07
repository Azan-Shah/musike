import type { LibraryChanges } from "../../../server/src/librarySummary.js";
import { useLibrary } from "../stores/library";

const all: LibraryChanges = { all: true, playlists: [], favorites: true };

/** Serialize refreshes and merge bursts while the previous snapshot is loading. */
export function startLibraryUpdates(live: boolean) {
  let stopped = false;
  let running = false;
  let pending: LibraryChanges | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function enqueue(change: LibraryChanges, delay = 100) {
    if (stopped) return;
    const playlists = new Set([...(pending?.playlists ?? []), ...change.playlists]);
    const reset = !!pending?.all || !!change.all || playlists.size > 64;
    pending = { all: reset, playlists: reset ? [] : [...playlists], favorites: !!pending?.favorites || change.favorites };
    if (!running && !timer) timer = setTimeout(() => { timer = undefined; void flush(); }, delay);
  }
  async function flush() {
    if (stopped || !pending) return;
    const change = pending;
    pending = undefined;
    running = true;
    try { await useLibrary.getState().refresh(change); }
    catch { pending = all; }
    finally {
      running = false;
      if (pending) enqueue(pending, useLibrary.getState().refreshFailed ? 4000 : 100);
    }
  }
  const fullyRefresh = () => enqueue(all);
  const visible = () => {
    if (!document.hidden && (useLibrary.getState().refreshFailed || (live && (!events || events.readyState !== EventSource.OPEN)))) fullyRefresh();
  };
  const events = live && typeof EventSource !== "undefined" ? new EventSource("/api/library/updates") : undefined;
  if (events) {
    events.onmessage = (message) => {
      try {
        const change = JSON.parse(message.data) as LibraryChanges;
        if (Array.isArray(change.playlists) && typeof change.favorites === "boolean") enqueue(change);
      } catch { fullyRefresh(); }
    };
  }
  const unsubscribe = useLibrary.subscribe((state, previous) => {
    if (state.refreshFailed && !previous.refreshFailed) enqueue(all, 3000);
  });
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("online", fullyRefresh);
  return () => {
    stopped = true;
    clearTimeout(timer);
    events?.close();
    unsubscribe();
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("online", fullyRefresh);
  };
}
