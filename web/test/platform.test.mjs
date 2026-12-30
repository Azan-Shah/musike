import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { retireBrowserStorage } from "../src/lib/retireBrowserStorage.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

test("only a completed browser retirement is marked, and native storage is untouched", async t => {
  const calls = [];
  const values = new Map([["musike:theme", "light"]]);
  let blocked = true;
  const globals = {
    window: globalThis,
    localStorage: {
      getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
    navigator: { serviceWorker: { getRegistrations: async () => [{ unregister: () => calls.push("worker") }] } },
    caches: { keys: async () => ["old", "artwork"], delete: key => calls.push(key) },
    indexedDB: { deleteDatabase(name) {
      calls.push(name);
      const request = {};
      queueMicrotask(() => blocked ? request.onblocked() : request.onsuccess());
      return request;
    } },
  };
  for (const [key, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key]);
  }
  await retireBrowserStorage(true);
  assert.deepEqual(calls, []);
  await retireBrowserStorage(false);
  assert.equal(values.has("musike:web-purge-1"), false);
  calls.length = 0;
  blocked = false;
  await retireBrowserStorage(false);
  await retireBrowserStorage(false);
  assert.equal(values.get("musike:web-purge-1"), "1");
  assert.equal(values.get("musike:theme"), "light");
  assert.deepEqual(calls.sort(), ["artwork", "musike-offline", "old", "worker"]);
});

test("the native bridge waits for the device reply and bounds the label", async t => {
  const page = new EventTarget();
  const ops = [];
  page.MusikeAndroid = { postMessage: raw => ops.push(JSON.parse(raw).op) };
  globalThis.window = page;
  t.after(() => { delete globalThis.window; });
  const bridge = await import("../src/native/bridge.ts");
  assert.ok(ops.includes("device"));
  const label = "SM-A075F " + "x".repeat(42);
  setImmediate(() => page.dispatchEvent(new CustomEvent("musike-native", { detail: { device: label } })));
  await bridge.labelReady;
  assert.equal(bridge.deviceLabel, label.slice(0, 40));
});

for (const mode of ["production", "android"]) {
  test(`${mode} assets respect the platform boundary and Android CSP`, async () => {
    const { output } = await build({ root, mode, logLevel: "error", build: { write: false } });
    const chunks = output.filter(item => item.type === "chunk");
    const modules = chunks.flatMap(chunk => Object.keys(chunk.modules)).join("\n").replaceAll("\\", "/");
    const js = chunks.map(item => item.code).join("\n");
    for (const name of ["lib/offlineDownloads.ts", "lib/offlineStore.ts", "lib/connectivity.ts",
      "views/OfflineLibrary.tsx", "components/OfflineStorage.tsx"]) {
      assert.equal(modules.includes("/src/" + name), mode === "android", name);
    }
    for (const token of ["musike-offline", "/api/health", "musike:reserve", "/offline"]) {
      assert.equal(js.includes(token), mode === "android", token);
    }
    assert.equal(js.includes("musike:web-purge-1"), mode === "production");
    assert.ok(!output.some(asset => /webmanifest|workbox|^sw\.js/.test(asset.fileName)));
    const html = output.find(item => item.fileName === "index.html").source;
    assert.doesNotMatch(html, /apple-mobile-web-app|apple-touch-icon|rel="manifest"/);
    const inline = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const digest = createHash("sha256").update(inline).digest("base64");
    const kotlin = await readFile(root + "../android/app/src/main/java/live/machan/music/Main.kt", "utf8");
    assert.ok(kotlin.includes(`'sha256-${digest}'`));
  });
}
