import type { FastifyInstance } from "fastify";
import type { Accounts } from "./accounts.js";
import { fail } from "./accounts.js";
import type { LibraryChanges } from "./librarySummary.js";

interface Subscriber {
  changed: (change: LibraryChanges) => void;
  close: () => void;
}

/** Invalidation only. The authenticated API remains the source of the collection data. */
export function registerLibraryEvents(app: FastifyInstance, accounts: Accounts) {
  const owners = new Map<string, Set<Subscriber>>();
  let connections = 0;
  let revision = 0;
  accounts.onLibraryCommit = (owner, change) => {
    for (const subscriber of owners.get(owner) ?? []) subscriber.changed(change);
  };

  app.get("/api/library/updates", (request, reply) => {
    const owner = request.musikeUser?.id;
    const session = request.musikeSession;
    if (!owner || !session) throw fail(401, "Login required");
    const subscribers = owners.get(owner) ?? new Set<Subscriber>();
    if (connections >= 128 || subscribers.size >= 8) throw fail(429, "Library update capacity reached");

    let closed = false;
    let blocked = false;
    let pending: LibraryChanges | undefined = { all: true, playlists: [], favorites: true };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearInterval(heartbeat);
      subscribers.delete(subscriber);
      if (!subscribers.size) owners.delete(owner);
      connections--;
      if (!reply.raw.destroyed) reply.raw.end();
    };

    const write = (frame: string) => {
      if (closed || blocked || reply.raw.destroyed) return;
      blocked = !reply.raw.write(frame);
      if (blocked) reply.raw.once("drain", () => { blocked = false; schedule(); });
    };
    let checking = false;
    async function flush() {
      if (closed || blocked || checking) return;
      checking = true;
      try {
        const auth = await accounts.authenticate(request.headers.cookie);
        if (!auth || auth.user.id !== owner || auth.session !== session) return close();
        if (closed) return;
        const change = pending;
        pending = undefined;
        if (change) write(`data: ${JSON.stringify({ ...change, revision: ++revision })}\n\n`);
        else write(": heartbeat\n\n");
      } catch { close(); }
      finally {
        checking = false;
        if (pending) schedule();
      }
    }
    function schedule() {
      if (closed || blocked || checking || timer) return;
      timer = setTimeout(() => { timer = undefined; void flush(); }, 50);
      timer.unref();
    }
    const subscriber: Subscriber = {
      changed: change => {
        if (closed) return;
        const playlists = new Set([...(pending?.playlists ?? []), ...change.playlists]);
        const all = !!pending?.all || !!change.all || playlists.size > 64;
        pending = { all, playlists: all ? [] : [...playlists], favorites: !!pending?.favorites || change.favorites };
        schedule();
      },
      close,
    };

    subscribers.add(subscriber);
    owners.set(owner, subscribers);
    connections++;
    reply.raw.once("close", close);
    reply.hijack();
    reply.raw.writeHead(200, { ...reply.getHeaders(), "content-type": "text/event-stream", "cache-control": "no-store",
      "x-accel-buffering": "no" } as import("node:http").OutgoingHttpHeaders);
    heartbeat = setInterval(() => void flush(), 15000);
    heartbeat.unref();
    schedule();
  });

  app.addHook("preClose", async () => {
    for (const subscribers of owners.values()) for (const subscriber of subscribers) subscriber.close();
    accounts.onLibraryCommit = undefined;
  });

  return (owner: string) => {
    for (const subscriber of owners.get(owner) ?? []) subscriber.close();
  };
}
