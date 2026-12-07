import { useEffect, useEffectEvent } from "react";

/** The next read is scheduled after the current one settles. Visibility and scope cancel old reads. */
export function useVisiblePoll(scope: string | undefined, interval: number, load: (signal: AbortSignal) => Promise<boolean>) {
  const poll = useEffectEvent(load);
  useEffect(() => {
    if (!scope) return;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      request?.abort();
      request = undefined;
      clearTimeout(timer);
    };
    async function refresh() {
      stop();
      if (document.hidden) return;
      const next = new AbortController();
      request = next;
      let repeat = true;
      try { repeat = await poll(next.signal); }
      catch { /* The caller owns its error state. */ }
      if (!next.signal.aborted && repeat) timer = setTimeout(() => void refresh(), interval);
    }
    const visible = () => { if (document.hidden) stop(); else void refresh(); };
    void refresh();
    document.addEventListener("visibilitychange", visible);
    return () => { stop(); document.removeEventListener("visibilitychange", visible); };
  }, [scope, interval]);
}
