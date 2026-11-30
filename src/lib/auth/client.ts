import type { AccountUser } from "./schema";
import { responseRequestId } from "../api/errors";

export class AccountRequestError extends Error {
  constructor(public status: number, message: string, public fieldErrors: Record<string, string> = {}, public requestId?: string) { super(message); }
}

export async function mutateAccount(url: string, method: "POST" | "PATCH", values: unknown): Promise<{ user: AccountUser } | null> {
  let response: Response;
  try {
    response = await fetch(url, { method, credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1" }, body: JSON.stringify(values) });
  } catch {
    throw new AccountRequestError(0, "Could not confirm the request. Check your connection and reload to verify your account.");
  }
  if (response.status === 204 && response.ok) return null;
  const body = await response.json().catch(() => null);
  const requestId = responseRequestId(response, body);
  if (!response.ok) {
    const fields: Record<string, string> = {};
    for (const field of ["displayName", "email", "password", "organization", "currentPassword", "newPassword"]) {
      if (typeof body?.error?.fieldErrors?.[field] === "string") fields[field] = body.error.fieldErrors[field];
    }
    throw new AccountRequestError(response.status, typeof body?.error?.message === "string" ? body.error.message : "Unable to complete this request. Please try again.", fields, requestId);
  }
  const user = body?.user;
  if (!user || typeof user.id !== "string" || typeof user.email !== "string" || typeof user.displayName !== "string" || (user.organization !== null && typeof user.organization !== "string")) throw new AccountRequestError(0, "The server response could not be confirmed. Reload to check your account.", {}, requestId);
  return { user: { id: user.id, email: user.email, displayName: user.displayName, organization: user.organization } };
}
