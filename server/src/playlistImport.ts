import { randomUUID } from "node:crypto";
import { fail, type Accounts } from "./accounts.js";
import { sanitizeTrack } from "./library.js";
import { TaskQueue, waitForSignal } from "./taskQueue.js";
import { resolveStreams, ytdlpPlaylist } from "./ytdlp.js";
import { HttpError, type Track } from "./types.js";

export function playlistId(input: unknown) {
  if (typeof input !== "string" || input.length > 2048) throw fail(400, "Enter a YouTube playlist URL");
  let url: URL; try { url = new URL(input); } catch { throw fail(400, "Invalid playlist URL"); }
  const id = url.searchParams.get("list") ?? "";
  if (url.protocol !== "https:" || url.username || url.password || url.port || !["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname) ||
    !["/playlist", "/watch"].includes(url.pathname) || !/^[\w-]{10,150}$/.test(id)) throw fail(400, "Enter a supported YouTube playlist URL");
  return id;
}
type Options = { extract?: typeof ytdlpPlaylist; resolve?: (track: Track, signal: AbortSignal) => Promise<Track>; limit?: number };
type Summary = { title: string; total: number; processed: number; added: number; already: number; skipped: number; failed: number; capped: boolean; message?: "legacy-metadata-unverified" | "destination-removed" | "destination-ambiguous" };
type Checkpoint = Summary & { extracted?: true; creating?: true };
type Outcome = "added" | "already" | "skipped" | "failed";
type ResolvedEntry = { position: number; source: Record<string, unknown>; status: Outcome; reason?: string; playable?: Track };
const COMMIT_SIZE = 20;
const COMMIT_DELAY = 2000;
const settled = (status: string): status is Outcome => ["added", "already", "skipped", "failed"].includes(status);
const fresh = (): Summary => ({ title: "YouTube playlist", total: 0, processed: 0, added: 0, already: 0, skipped: 0, failed: 0, capped: false });
/** Durable item checkpoints make interrupted imports resumable without duplicating library tracks. */
export class PlaylistImport {
  private queue = new TaskQueue(2, 20, 60000);
  private jobs = new Map<string, { controller: AbortController; work: Promise<void> }>();
  private stopped = false;
  readonly limit: number;
  constructor(readonly accounts: Accounts, private options: Options = {}) { this.limit = Math.floor(Math.max(1, Math.min(5000, options.limit ?? (Number(process.env.MUSIKE_IMPORT_MAX_ITEMS) || 1000)))); }
  async recover() { await this.accounts.db.run("UPDATE playlist_imports SET status='interrupted' WHERE status IN ('running','queued')"); }
  async start(user: string, input: { url?: unknown; destination?: unknown }) {
    const source = playlistId(input.url);
    return this.accounts.lock(`playlist-import:${user}`, async () => {
      if (this.stopped) throw fail(503, "Import service is stopping");
      const active = await this.accounts.db.get("SELECT id FROM playlist_imports WHERE user_id=? AND status IN ('queued','running')", [user]);
      if (active) return { id: active.id as string };
      if (this.jobs.size >= 22) throw fail(429, "Import queue is full");
      const lib = await this.accounts.library(user).getLibrary();
      const existing = input.destination ? lib.playlists.find(p => p.id === input.destination) : lib.playlists.find(p => p.origin?.provider === "youtube" && p.origin.sourceId === source);
      if (input.destination && !existing) throw fail(404, "Destination playlist not found");
      const id = randomUUID();
      await this.accounts.db.batch([
        { sql: "DELETE FROM playlist_imports WHERE user_id=? AND status NOT IN ('running','queued') AND id NOT IN (SELECT id FROM playlist_imports WHERE user_id=? ORDER BY created_at DESC LIMIT 19)", params: [user, user] },
        { sql: "INSERT INTO playlist_imports VALUES(?,?,?,?,'queued',?,?,?)", params: [id, user, source, existing?.id ?? null, this.accounts.now(), this.accounts.now(), JSON.stringify(fresh())] },
      ]);
      this.launch(user, id); return { id };
    });
  }
  private launch(user: string, id: string) {
    const controller = new AbortController();
    const work = this.queue.run(() => this.run(user, id, controller.signal), controller.signal).catch(async () => {
      await this.accounts.db.run("UPDATE playlist_imports SET status=?,updated_at=? WHERE id=? AND user_id=?", [controller.signal.aborted ? "cancelled" : "interrupted", this.accounts.now(), id, user]).catch(() => {});
    }).finally(() => this.jobs.delete(id));
    this.jobs.set(id, { controller, work });
  }
  async status(user: string, id?: string, offset = 0) {
    const row = id ? await this.accounts.db.get("SELECT * FROM playlist_imports WHERE user_id=? AND id=?", [user, id]) : await this.accounts.db.get("SELECT * FROM playlist_imports WHERE user_id=? ORDER BY created_at DESC LIMIT 1", [user]);
    if (!row) { if (id) throw fail(404, "Import not found"); return null; }
    const entries = await this.accounts.db.all("SELECT position,json,status FROM playlist_import_entries WHERE run_id=? AND position>=? ORDER BY position LIMIT 100", [row.id, offset]);
    const { extracted: _extracted, creating: _creating, ...summary } = JSON.parse(row.summary) as Checkpoint;
    return { id: row.id as string, status: row.status as string, destination: row.destination_id as string | null, summary,
      entries: entries.map(e => {
        const raw = JSON.parse(e.json);
        return { position: e.position as number, title: raw?.title || "Unavailable item",
          status: e.status === "adding" ? "resolving" : e.status as string, reason: raw?.importReason as string | undefined };
      }) };
  }
  async resume(user: string, id: string) {
    return this.accounts.lock(`playlist-import:${user}`, async () => {
      const row = await this.status(user, id); if (this.jobs.has(id)) return { id };
      if (this.stopped || this.jobs.size >= 22) throw fail(503, "Import service is busy");
      if (await this.accounts.db.get("SELECT id FROM playlist_imports WHERE user_id=? AND status IN ('queued','running')", [user])) throw fail(409, "Another import is active");
      await this.accounts.db.batch([{ sql: "UPDATE playlist_import_entries SET status='pending' WHERE run_id=? AND status IN ('failed','resolving')", params: [id] },
        { sql: "UPDATE playlist_imports SET status='queued' WHERE id=? AND user_id=?", params: [id, user] }]);
      this.launch(user, row!.id); return { id };
    });
  }
  async cancel(user: string, id: string) { await this.status(user, id); const job = this.jobs.get(id); job?.controller.abort(); await job?.work; return { ok: true }; }
  async cancelUser(user: string) { const rows = await this.accounts.db.all("SELECT id FROM playlist_imports WHERE user_id=? AND status IN ('running','queued')", [user]); for (const row of rows) { const job = this.jobs.get(row.id); job?.controller.abort(); await job?.work; } }
  private async run(user: string, id: string, signal: AbortSignal) {
    const db = this.accounts.db; const row = await db.get("SELECT * FROM playlist_imports WHERE id=? AND user_id=?", [id, user]); if (!row) return;
    let summary: Checkpoint = JSON.parse(row.summary);
    let destination = row.destination_id as string | null;
    const origin = { provider: "youtube", sourceId: row.source_id as string, kind: "playlist" } as const;
    const library = this.accounts.library(user);
    const checkpoint = "UPDATE playlist_imports SET destination_id=?,summary=?,updated_at=? WHERE id=? AND user_id=?";
    const args = () => [destination, JSON.stringify(summary), this.accounts.now(), id, user];
    const getEntries = () => db.all("SELECT position,json,status FROM playlist_import_entries WHERE run_id=? ORDER BY position", [id]);
    await db.run("UPDATE playlist_imports SET status='running' WHERE id=? AND user_id=?", [id, user]);
    let entries = await getEntries();
    if (!summary.extracted) {
      const freshExtraction = !entries.length;
      if (!freshExtraction) {
        // Older interrupted runs may have committed entries before their summary or destination.
        if (!destination) {
          const matches = (await library.getLibrary()).playlists.filter(p =>
            p.origin?.provider === origin.provider && p.origin.sourceId === origin.sourceId && p.origin.kind === origin.kind);
          if (matches.length > 1) {
            summary.message = "destination-ambiguous";
            await db.run(checkpoint, args());
            throw fail(409, "More than one previous destination exists");
          }
          destination = matches[0]?.id ?? null;
        }
        if (summary.total !== entries.length) {
          summary.total = entries.length;
          summary.message = "legacy-metadata-unverified";
          try {
            const source = await (this.options.extract ?? ytdlpPlaylist)(row.source_id, entries.length + 1, signal);
            if (source.entries.length >= entries.length && entries.every((entry, i) => JSON.parse(entry.json)?.id === source.entries[i]?.id)) {
              summary.title = source.title;
              summary.capped = source.entries.length > entries.length;
              delete summary.message;
            }
          } catch { signal.throwIfAborted(); }
          if (summary.message && destination) {
            const prior = (await library.getLibrary()).playlists.find(p => p.id === destination);
            if (prior) summary.title = prior.name;
          }
        }
      } else {
        const source = await (this.options.extract ?? ytdlpPlaylist)(row.source_id, this.limit + 1, signal);
        signal.throwIfAborted();
        summary = { ...fresh(), title: source.title, total: Math.min(source.entries.length, this.limit), capped: source.entries.length > this.limit };
        entries = source.entries.slice(0, this.limit).map((entry, position) => ({ position, json: JSON.stringify(entry ?? {}), status: "pending" }));
      }
      signal.throwIfAborted();
      if (!destination) { destination = randomUUID(); summary.creating = true; }
      summary.extracted = true;
      const unsaved = freshExtraction ? entries : [];
      await db.batch([
        { sql: checkpoint, params: args() },
        ...unsaved.map(entry => ({ sql: "INSERT INTO playlist_import_entries VALUES(?,?,?,'pending')",
          params: [id, entry.position, entry.json] })),
      ]);
    }

    signal.throwIfAborted();
    if (summary.creating && destination) {
      await library.createPlaylist(summary.title, [], origin, destination);
      delete summary.creating;
      await db.run(checkpoint, args());
    }
    const dest = destination;
    if (!dest || !(await library.getLibrary()).playlists.some(p => p.id === dest)) {
      summary.message = "destination-removed";
      await db.run(checkpoint, args());
      throw fail(404, "Destination playlist was removed");
    }
    if (summary.message === "destination-ambiguous" || summary.message === "destination-removed") delete summary.message;

    summary.processed = summary.added = summary.already = summary.skipped = summary.failed = 0;
    for (const entry of entries) {
      if (settled(entry.status)) { summary.processed++; summary[entry.status]++; }
    }
    await db.run(checkpoint, args());

    const staged: ResolvedEntry[] = [];
    const planned = new Set<string>();
    const stopped = new AbortController();
    const resolving = AbortSignal.any([signal, stopped.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let writing: Promise<void> | undefined;

    async function commit(batch: ResolvedEntry[]) {
      signal.throwIfAborted();
      const adding = batch.filter(item => item.playable);
      if (adding.length) {
        await db.batch(adding.map(item => ({
          sql: "UPDATE playlist_import_entries SET status='adding',json=? WHERE run_id=? AND position=?",
          params: [JSON.stringify({ ...item.source, importTrack: item.playable }), id, item.position],
        })));
        signal.throwIfAborted();
      }
      try {
        if (adding.length) await library.addToPlaylist(dest!, adding.map(item => item.playable!));
        else await library.getPlaylist(dest!);
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) {
          summary.message = "destination-removed";
          await db.run(checkpoint, args());
        }
        throw error;
      }
      for (const item of batch) {
        summary.processed++;
        summary[item.status]++;
      }
      await db.batch([
        ...batch.map(item => ({
          sql: "UPDATE playlist_import_entries SET status=?,json=? WHERE run_id=? AND position=?",
          params: [item.status, JSON.stringify({ ...item.source, importReason: item.reason }), id, item.position],
        })),
        { sql: checkpoint, params: args() },
      ]);
      for (const item of adding) planned.delete(item.playable!.id);
    }

    async function flush() {
      clearTimeout(timer);
      timer = undefined;
      while (writing) await writing;
      resolving.throwIfAborted();
      if (!staged.length) return;
      const job = commit(staged.splice(0, COMMIT_SIZE));
      writing = job;
      try { await job; }
      catch (error) { stopped.abort(error); throw error; }
      finally { if (writing === job) writing = undefined; }
    }

    try {
      for (const entry of entries) {
        resolving.throwIfAborted();
        if (settled(entry.status)) continue;
        const raw = JSON.parse(entry.json);
        const { importTrack, ...source } = raw ?? {};
        let playable: Track | undefined = entry.status === "adding" ? sanitizeTrack(importTrack) : undefined;
        let status: Outcome = "added";
        let reason: string | undefined;
        if (!playable) {
          await db.run("UPDATE playlist_import_entries SET status='resolving' WHERE run_id=? AND position=?", [id, entry.position]);
          let playlist;
          try { playlist = await library.getPlaylist(dest); }
          catch (error) {
            if (error instanceof HttpError && error.status === 404) {
              summary.message = "destination-removed";
              await db.run(checkpoint, args());
            }
            throw error;
          }
          try {
            const track = sanitizeTrack({ ...source, artist: source.channel || source.uploader, thumb: source.id ? `https://i.ytimg.com/vi/${source.id}/hqdefault.jpg` : "", kind: "video" });
            if (["private", "premium_only", "subscriber_only"].includes(source.availability) || /^(\[Private video\]|\[Deleted video\])$/.test(track.title)) {
              status = "skipped";
              reason = "unavailable-original";
            } else if (planned.has(track.id) || playlist.tracks.some(t => t.id === track.id)) status = "already";
            else {
              const deadline = AbortSignal.any([resolving, AbortSignal.timeout(30_000)]);
              playable = await waitForSignal(this.options.resolve
                ? this.options.resolve(track, deadline)
                : resolveStreams(track.id, deadline).then(r => ({ ...track, title: r.title, duration: r.duration })), deadline);
            }
          } catch (error) {
            resolving.throwIfAborted();
            const code = (error as { status?: number; statusCode?: number }).status ?? (error as { statusCode?: number }).statusCode;
            status = code === 400 || code === 403 || code === 404 ? "skipped" : "failed";
            reason = error instanceof HttpError && code === 400 ? "invalid-or-unavailable-item" : "provider-unavailable";
          }
        }
        resolving.throwIfAborted();
        if (playable) planned.add(playable.id);
        staged.push({ position: entry.position, source, status, reason, playable });
        if (staged.length >= COMMIT_SIZE) await flush();
        else timer ??= setTimeout(() => void flush().catch(() => {}), COMMIT_DELAY);
      }
      while (staged.length || writing) await flush();
    } finally {
      clearTimeout(timer);
      await writing?.catch(() => {});
    }
    resolving.throwIfAborted();
    const partial = summary.failed || summary.skipped || summary.capped || summary.message;
    await db.run("UPDATE playlist_imports SET status=?,updated_at=? WHERE id=? AND user_id=?", [partial ? "partial" : "done", this.accounts.now(), id, user]);
  }
  async close() { this.stopped = true; this.queue.close(); for (const j of this.jobs.values()) j.controller.abort(); await Promise.allSettled([...this.jobs.values()].map(j => j.work)); }
}
