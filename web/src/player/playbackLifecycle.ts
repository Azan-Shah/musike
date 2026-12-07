import { recoverableFailure } from "../lib/playbackRecovery";
import type { FailureKind } from "../lib/playbackDiagnostics";

/** An async source or media event is usable only while its generation owns the player. */
export class PlaybackSource {
  generation = 0;
  loaded: { id: string; kind: "audio" | "video"; quality: "sd" | "hd" } | null = null;
  pendingSeek = 0;
  loadingAt = Date.now();
  private blobUrl: string | null = null;

  advance() {
    return ++this.generation;
  }

  replaceBlob(url: string | null = null) {
    if (this.blobUrl && this.blobUrl !== url) URL.revokeObjectURL(this.blobUrl);
    this.blobUrl = url;
    return url;
  }
}

/** Retry and foreground recovery fences for the current track. */
export class PlaybackRecovery {
  failure: FailureKind | undefined;
  paused = false;
  unlockPending = false;
  hiddenBlocked = false;
  private trackId = "";
  private retries = 0;
  private unlockUsed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  get retrying() { return this.timer !== undefined; }

  begin(id: string, retry: boolean) {
    if (this.trackId !== id) {
      this.trackId = id;
      this.retries = 0;
      this.unlockUsed = false;
    }
    if (!retry) this.unlockPending = false;
    this.paused = false;
    this.hiddenBlocked = false;
  }

  scheduleRetry(work: () => void) {
    if (this.retries >= 2) return false;
    this.cancelRetry();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      work();
    }, 500 * ++this.retries);
    return true;
  }

  cancelRetry() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  tryForeground() {
    if (this.unlockUsed || !recoverableFailure(this.failure)) return false;
    this.unlockUsed = true;
    this.unlockPending = false;
    this.retries = 0;
    return true;
  }
}
