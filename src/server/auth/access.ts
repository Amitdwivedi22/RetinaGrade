import "server-only";
import { logEvent } from "../http/logging";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getAuthConfig } from "./config";
import { createAuthService } from "./service";

// React cache deduplicates this read within one server render only. Never put
// session validity in a cross-request or Next.js `use cache` scope.
export const currentUser = cache(async () => {
  await connection();
  const jar = await cookies();
  try {
    const tokens = jar.getAll(getAuthConfig().cookieName);
    if (tokens.length !== 1) return null;
    return (await createAuthService().session(tokens[0].value))?.user ?? null;
  } catch {
    logEvent("auth_session_read_failed");
    throw new Error("Your account is temporarily unavailable. Please try again later.");
  }
});

export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}
