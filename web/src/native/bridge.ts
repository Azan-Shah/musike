declare global {
  interface Window { MusikeAndroid?: { postMessage(data: string): void } }
}
export const android = typeof window !== "undefined" && !!window.MusikeAndroid;
export let deviceLabel = "";
let resolveLabel: (() => void) | undefined;
export const labelReady = android ? new Promise<void>(resolve => {
  resolveLabel = resolve;
  setTimeout(resolve, 1000); // Older wrappers may not implement the device operation.
}) : Promise.resolve();

export function send(op: string, body: object = {}) {
  if (android) window.MusikeAndroid!.postMessage(JSON.stringify({ ...body, op }));
}
export const reserve = () => (Number(localStorage.getItem("musike:reserve")) || 5) * 1024 ** 3;
export let freeSpace = 0;
if (android) {
  window.addEventListener("musike-native", event => {
    const data = (event as CustomEvent).detail;
    if (typeof data.device === "string") {
      deviceLabel = data.device.trim().slice(0, 40);
      resolveLabel?.();
    }
    if (data.free) freeSpace = data.free;
    if (data.expired) window.dispatchEvent(new Event("musike:unauthorized"));
  });
  send("device");
  send("space");
}
let transfers = Promise.resolve();
let epoch = 0;
export function clearNative() {
  epoch++;
  send("stop");
  send("clear");
}
export function mirror(id: string, blob: Blob, keep: boolean) {
  if (!android) return;
  const current = epoch;
  transfers = transfers.then(async () => {
    const step = 192 * 1024;
    for (let start = 0; start < blob.size; start += step) {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob.slice(start, start + step));
      });
      if (current !== epoch) return;
      send("chunk", { id, data, size: blob.size, first: !start, last: start + step >= blob.size, keep, reserve: reserve() });
    }
    send("space");
  }).catch(() => console.warn("Offline playback copy incomplete"));
}
