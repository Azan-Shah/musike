import { create } from "zustand";
import type { OfflineSummary } from "../lib/offlineStore";
export interface DownloadProgress { reason?: string; id: string; title: string; status: "queued" | "downloading" | "ready" | "failed"; bytes: number; total: number | null; }
export const useOffline = create<{ progress: DownloadProgress[]; songs: DownloadProgress[]; summary: OfflineSummary | null; busy: boolean; error: string; siteUsage: number | null; persistent: boolean | null }>(() => ({ progress: [], songs: [], summary: null, busy: false, error: "", siteUsage: null, persistent: null }));
