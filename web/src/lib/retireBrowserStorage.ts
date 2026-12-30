// Older tabs used the database name as their logout channel.
export const legacyChannel = ["musike", "offline"].join("-");
const marker = "musike:web-purge-1";

async function unregisterWorkers() {
  if (!navigator.serviceWorker) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map(worker => worker.unregister()));
}

async function clearCaches() {
  if ("caches" in window) await Promise.all((await caches.keys()).map(key => caches.delete(key)));
}

async function deleteDownloads() {
  if (!("indexedDB" in window)) return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(legacyChannel);
    request.onsuccess = () => resolve();
    request.onerror = request.onblocked = () => reject();
  });
}

export async function retireBrowserStorage(native: boolean) {
  if (native) return;
  try {
    if (localStorage.getItem(marker)) return;
  } catch { /* Still attempt cleanup if the marker is unavailable. */ }
  try {
    await Promise.all([unregisterWorkers(), clearCaches(), deleteDownloads()]);
    localStorage.removeItem("musike:offline-owner");
    localStorage.setItem(marker, "1");
  } catch { /* A blocked database or storage failure retries at next startup. */ }
}
