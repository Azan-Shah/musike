import { android } from "../native/bridge";

// Vite supplies the target. Standalone source fixtures exercise the shared modules.
// Keep WEB_ONLY directly on each dynamic import so Vite prunes the chunk before linking.
export const offlineCapable = !import.meta.env?.WEB_ONLY && (!import.meta.env?.ANDROID_BUILD || android);

// Resolve before AuthGate so cold starts and account changes see the same worker.
export const downloads = !import.meta.env?.WEB_ONLY && offlineCapable ? await import("./offlineDownloads") : null;
