import { responseRequestId } from "../api/errors";

export class AccountRequestError extends Error {
  constructor(message: string, public status: number, public requestId?: string, public code?: string) { super(message); }
}
export const SESSION_EXPIRED_EVENT = "retinagrade:session-expired";
export const RECORDS_CHANGED_EVENT = "retinagrade:records-changed";
export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Sign in again to continue.";
export function accountEvent(name: string) { if (typeof window !== "undefined") window.dispatchEvent(new Event(name)); }
export const isSessionExpired = (error: unknown) => error instanceof AccountRequestError && error.status === 401;
export const isModelNotConfigured = (error: unknown) => error instanceof AccountRequestError && error.code === "MODEL_NOT_CONFIGURED";
function checkSession(response: Response, requestId?: string, code?: string) {
  if (response.status === 401) {
    accountEvent(SESSION_EXPIRED_EVENT);
    throw new AccountRequestError(SESSION_EXPIRED_MESSAGE, 401, requestId, code);
  }
}

export async function requestAnalysisReport(id: string): Promise<Blob> {
  const response = await fetch(`/api/analyses/${encodeURIComponent(id)}/report`, { credentials: "same-origin", cache: "no-store" });
  const requestId = responseRequestId(response, null);
  checkSession(response, requestId);
  if (!response.ok) throw new AccountRequestError("Report unavailable. Try again.", response.status, requestId);
  return response.blob();
}

export async function accountRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.method && init.method !== "GET") headers.set("X-CSRF-Protection", "1");
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", headers });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  const requestId = responseRequestId(response, data);
  const code = typeof data?.error?.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(data.error.code) ? data.error.code : undefined;
  checkSession(response, requestId, code);
  if (!response.ok) throw new AccountRequestError(typeof data?.error?.message === "string" ? data.error.message : "The request could not be completed. Try again.", response.status, requestId, code);
  if (response.status !== 204 && (!data || typeof data !== "object" || Array.isArray(data))) throw new AccountRequestError("The server response could not be confirmed. Try again.", 0, requestId);
  if (init.method && init.method !== "GET" && /^\/api\/(images|analyses)(\/|$)/.test(url)) accountEvent(RECORDS_CHANGED_EVENT);
  return data as T;
}
export const requestMessage = (error: unknown) => error instanceof AccountRequestError ? error.message : "Connection unavailable. Try again.";
