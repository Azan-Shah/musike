import assert from "node:assert/strict";
import { test } from "node:test";
import { shuffled } from "../../web/src/lib/format.ts";
import { playbackCommand } from "../../web/src/lib/playbackCommands.ts";
import { cleanCommand } from "../src/playbackSync.js";

test("shuffle rejects the biased tail and never mutates the source", () => {
  const original = Object.getOwnPropertyDescriptor(crypto, "getRandomValues");
  const values = [0xffffffff, 0, 1];
  try {
    Object.defineProperty(crypto, "getRandomValues", { configurable: true, value: (word: Uint32Array) => { word[0] = values.shift()!; return word; } });
    const source = [1,2,3];
    assert.deepEqual(shuffled(source), [3,2,1]);
    assert.deepEqual(source, [1,2,3]); assert.equal(values.length, 0);
  } finally {
    if (original) Object.defineProperty(crypto, "getRandomValues", original);
    else Reflect.deleteProperty(crypto, "getRandomValues");
  }
});

test("command round trip distinguishes a collection start from tapping its first song", () => {
  const tracks = [{ id:"testtrack01", title:"One", artist:"Test", kind:"song", duration:120, thumb:"", art:"" }];
  for (const args of [[tracks], [tracks, 0]]) {
    const encoded = playbackCommand("playList", args);
    assert.equal(cleanCommand(encoded.action, encoded.args).args.length, args.length);
  }
});
