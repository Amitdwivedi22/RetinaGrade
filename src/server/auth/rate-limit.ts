import "server-only";
import { createHash } from "node:crypto";
import { AuthError } from "./errors";

export class AuthRateLimiter {
  private buckets = new Map<string, { count: number; expires: number }>();
  constructor(private now: () => number = Date.now) {}
  consume(key: string, limit: number, window = 15 * 60 * 1000) {
    const now = this.now();
    for (const [id, bucket] of this.buckets) if (bucket.expires <= now) this.buckets.delete(id);
    const bucket = this.buckets.get(key);
    if ((!bucket && this.buckets.size >= 1000) || (bucket && bucket.count >= limit)) {
      throw new AuthError(429, "RATE_LIMITED", "Too many attempts. Please try again later.", Math.max(1, Math.ceil(((bucket?.expires ?? now + window) - now) / 1000)));
    }
    this.buckets.set(key, { count: (bucket?.count ?? 0) + 1, expires: bucket?.expires ?? now + window });
  }
  email(email: string) {
    this.consume(`login:${createHash("sha256").update(email).digest("hex")}`, 10);
  }
  account(operation: "changePassword" | "logoutAll", userId: string) {
    const key = createHash("sha256").update(userId).digest("hex");
    this.consume(`${operation}:account:${key}`, operation === "changePassword" ? 5 : 10);
  }
}

const shared = globalThis as unknown as { retinaGradeAuthLimiter?: AuthRateLimiter };
export const getAuthLimiter = () => shared.retinaGradeAuthLimiter ??= new AuthRateLimiter();
