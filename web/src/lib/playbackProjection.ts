import type { Track } from "./types";
import type { QueueWindow } from "../../../server/src/playbackSync.js";

export interface SharedPlayback {
  queue: Track[]; original: Track[] | null; index: number; position: number; duration: number; status: "idle" | "loading" | "playing" | "paused" | "error";
  shuffle: boolean; repeat: "off" | "all" | "one"; autoRadio: boolean; queueWindow?: QueueWindow;
}

export function queueProjection(store: { getState: () => SharedPlayback & { queueContext?: string } }) {
  let previous: { source: Track[]; order: Track[] | null; queue: Track[]; original: Track[] | null; window: QueueWindow } | undefined;
  return (): SharedPlayback => {
    const s = store.getState();
    const offset = s.queue.length > 500 ? Math.max(0, s.index - 100) : 0;
    if (!previous || previous.source !== s.queue || previous.order !== s.original || previous.window.offset !== offset || previous.window.context !== s.queueContext) {
      const queue = s.queue.slice(offset, offset + 500);
      const counts = new Map<string, number>();
      for (const track of queue) counts.set(track.id, (counts.get(track.id) ?? 0) + 1);
      const original = s.original?.filter(track => {
        const count = counts.get(track.id) ?? 0;
        if (!count) return false;
        counts.set(track.id, count - 1);
        return true;
      }) ?? null;
      previous = { source: s.queue, order: s.original, queue, original, window: { revision: crypto.randomUUID(), offset, context: s.queueContext } };
    }
    return { queue: previous.queue, original: previous.original, queueWindow: previous.window,
      index: Math.max(0, Math.min(previous.queue.length - 1, s.index - offset)),
      position: s.position, duration: s.duration, status: s.status, shuffle: s.shuffle, repeat: s.repeat, autoRadio: s.autoRadio };
  };
}

export function currentQueuePosition(snapshot: SharedPlayback, index: number, revision?: string) {
  if (index < 0 || index >= snapshot.queue.length || (revision ? revision !== snapshot.queueWindow?.revision : snapshot.queueWindow?.offset)) return null;
  return index + (snapshot.queueWindow?.offset ?? 0);
}

