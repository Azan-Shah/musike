import { android } from "../native/bridge";
import { normalizationOf, type Normalization } from "../lib/audioNormalizationCore";
import { getT } from "../i18n";
import { responseFailure, recordPlayback } from "../lib/playbackDiagnostics";
import { create } from "zustand";

export interface SessionUser { id: string; name: string; phone: string; role: "admin" | "user"; status: string; }
export interface SessionInfo { enabled: boolean; user: SessionUser | null; google: boolean; admin?: boolean; offline?: boolean; preferences?: { normalization: Normalization; revision?: number; theme?: "dark" | "light"; language?: "en" | "pt-BR"; appearance?: Partial<import("./appearance").Appearance> }; }
export const useSession = create<SessionInfo>(() => ({ enabled: false, user: null, google: false }));
export async function accountRequest<T>(url: string, body?: unknown, method?: string, signal?: AbortSignal): Promise<T> {
  if (useSession.getState().offline && url !== "/api/auth/me") throw new Error(getT().offline.onlineRequired);
  const timeout = AbortSignal.timeout(20_000);
  const response = await fetch(url, { credentials: "same-origin", redirect: "manual", signal: signal ? AbortSignal.any([signal, timeout]) : timeout, method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", "x-musike-request": "1" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).catch(() => { if (signal?.aborted) throw signal.reason; throw Object.assign(new Error(getT().features.connectionFailed), { network: true }); });
  if (response.status === 401) window.dispatchEvent(new Event("musike:unauthorized"));
  const failure = responseFailure(response);
  if (failure && !response.headers.get("content-type")?.includes("json")) {
    await response.body?.cancel(); recordPlayback("account.error", { reason: failure, status: response.status });
    if (android && (response.status === 403 || response.status >= 500)) throw Object.assign(new Error("Service unavailable. Check your network or region."), {network:true});
    throw new Error(failure === "authentication" || failure === "edge_challenge" ? getT().features.authExpired : getT().features.unexpectedResponse);
  }
  let data: any;
  try {
    data = await response.json();
  } catch {
    if (signal?.aborted) throw signal.reason;
    await response.body?.cancel(); recordPlayback("account.error", { reason: "unexpected_response", status: response.status });
    throw new Error(getT().features.unexpectedResponse);
  }
  if (!response.ok) {
    const error = new Error(data.error ?? `HTTP ${response.status}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return data as T;
}

/** Use the existing CSRF/auth request boundary; never accept a client-supplied owner. */
export async function setNormalization(value: Normalization) {
  const session = useSession.getState(); const owner = session.user?.id;
  const normalization = normalizationOf(value);
  if (session.offline) throw new Error(getT().offline.onlineRequired);
  if (!session.enabled) {
    localStorage.setItem("musike:normalization", normalization);
    useSession.setState({ preferences: { normalization } }); return;
  }
  const preferences = await accountRequest<{ normalization: Normalization; revision: number }>("/api/account/preferences", { normalization }, "PATCH");
  if (useSession.getState().user?.id === owner && !useSession.getState().offline && (preferences.revision ?? 0) >= (useSession.getState().preferences?.revision ?? 0)) {
    useSession.setState({ preferences });
  }
}
