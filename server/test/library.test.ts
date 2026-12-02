import assert from "node:assert/strict";
import { test } from "node:test";
import * as lib from "../src/library.js";
import type { Track } from "../src/types.js";

const track = (n: number): Track => ({
  id: String(n).padStart(11, "0"), title: `Song ${n}`, artist: "Artist", duration: n, thumb: "", art: "", kind: "song",
});

test("cold concurrent mutations share one read and retain both tracks", async () => {
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const writes: string[] = [];
  lib.useLibraryStorage({ read: async () => { reads++; await gate; return null; }, write: async (json) => { writes.push(json); } });
  const first = lib.addFavorite(track(1));
  const second = lib.addFavorite(track(2));
  release();
  await Promise.all([first, second]);
  assert.equal(reads, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(JSON.parse(writes.at(-1)!).favorites.map((t: Track) => t.id), [track(2).id, track(1).id]);
});

test("one failed save is reported without poisoning future writes", async () => {
  let attempts = 0;
  let saved = "";
  lib.useLibraryStorage({ read: async () => null, write: async (json) => {
    if (++attempts === 1) throw new Error("disk full");
    saved = json;
  } });
  await assert.rejects(lib.addFavorite(track(1)), /disk full/);
  await lib.addFavorite(track(2));
  assert.equal(attempts, 2);
  assert.deepEqual(JSON.parse(saved).favorites.map((t: Track) => t.id), [track(2).id]);
});

test("failed initial read can be retried", async () => {
  let attempts = 0;
  lib.useLibraryStorage({ read: async () => { if (++attempts === 1) throw new Error("offline"); return null; }, write: async () => {} });
  await assert.rejects(lib.getLibrary(), /offline/);
  assert.equal((await lib.getLibrary()).favorites.length, 0);
});

test("bulk playlist addition deduplicates existing and incoming tracks, preserving order", async () => {
  lib.useLibraryStorage({ read: async () => null, write: async () => {} });
  const p = await lib.createPlaylist("Mix", [track(1)]);
  const committed = await lib.addToPlaylist(p.id, [track(1), track(2), track(2), track(3)]);
  assert.deepEqual(committed.tracks.map((t) => t.id), [1, 2, 3].map((n) => track(n).id));
});

test("merge matches newly appended playlists by case-insensitive name", async () => {
  lib.useLibraryStorage({ read: async () => null, write: async () => {} });
  const result = await lib.importLibrary({ playlists: [
    { id: "playlist-one", name: "Mix", tracks: [track(1)] },
    { id: "playlist-two", name: "MIX", tracks: [track(2)] },
  ] }, "merge");
  assert.equal(result.playlistsAdded, 1);
  assert.equal(result.playlistsMerged, 1);
  assert.equal((await lib.getLibrary()).playlists[0].tracks.length, 2);
});

test("filtered pagination uses matching totals and preserves collection order", async () => {
  lib.useLibraryStorage({ read: async () => null, write: async () => {} });
  const p = await lib.createPlaylist("Mix", Array.from({ length: 120 }, (_, n) => track(n)));
  const page = await lib.getTrackPage("playlist", p.id, 100, 20);
  assert.equal(page.total, 120);
  assert.equal(page.tracks.length, 20);
  assert.equal(page.tracks[0].id, track(100).id);
  assert.equal(page.hasMore, false);
  const filtered = await lib.getTrackPage("playlist", p.id, 0, 5, "song 11");
  assert.equal(filtered.total, 11);
  assert.equal(filtered.hasMore, true);
  await assert.rejects(lib.getTrackPage("playlist", "missing", 0, 10), /Playlist not found/);
});

test("version one replacement preserves large valid Favorites and rejects malformed shape", async () => {
  const library = lib.createLibrary({ read: async () => null, write: async () => {} });
  const favorites = Array.from({ length: 5001 }, (_, id) => track(id));
  const result = await library.importLibrary({ playlists: [], history: [], favorites }, "replace");
  assert.equal(result.favoritesAdded, favorites.length);
  await assert.rejects(library.importLibrary({ favorites: null }, "replace"), /Musike backup/);
  assert.equal((await library.getLibrary()).favorites.length, favorites.length);
});

test("Replace preview lists row positions and the write requires confirmation for skipped entries", async () => {
  const history = Array.from({ length: 61 }, (_, index) => track(index + 1));
  const input = { favorites: [track(90), track(90), {}], playlists: [null, { name: "Picks", tracks: [track(3), null] }], history };
  const preview = lib.previewLibraryBackup(input);
  assert.deepEqual(preview.issues, [
    { collection: "playlists", row: 1, reason: "invalid" },
    { collection: "playlists", playlist: { row: 2, name: "Picks" }, row: 2, reason: "invalid" },
    { collection: "favorites", playlist: undefined, row: 2, reason: "duplicate" },
    { collection: "favorites", playlist: undefined, row: 3, reason: "invalid" },
    { collection: "history", playlist: undefined, row: 61, reason: "historyLimit" },
  ]);
  assert.ok(preview.usable);
  assert.equal(preview.history, 60);

  let writes = 0;
  const library = lib.createLibrary({ read: async () => JSON.stringify({ favorites: [track(1)], playlists: [], history: [] }),
    write: async () => { writes++; } });
  await assert.rejects(library.importLibrary(input, "replace"), /confirm replacement/);
  assert.equal(writes, 0);
  assert.equal((await library.getFavorites())[0]?.id, track(1).id);
  const restored = await library.importLibrary(input, "replace", true);
  assert.equal(restored.skipped, preview.issues.length);
  assert.equal((await library.getFavorites())[0]?.id, track(90).id);
  const unusable = { favorites: [], history: [], playlists: [{ name: "Invalid tracks only", tracks: [null] }] };
  assert.equal(lib.previewLibraryBackup(unusable).usable, false);
  await assert.rejects(library.importLibrary(unusable, "replace", true), /Musike backup/);
  assert.equal(writes, 1);
  await library.importLibrary({ favorites: [], playlists: [], history: [] }, "replace", true);
  assert.equal((await library.getFavorites()).length, 0);
});
