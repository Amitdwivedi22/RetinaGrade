import "server-only";
import { writeAudit } from "../audit/events";
import { userDto } from "./dto";
import { Prisma } from "../../generated/prisma/client";
import { getDatabase } from "../db/client";
import { registerSchema, loginSchema, profilePatchSchema, changePasswordSchema } from "../../lib/auth/schema";
import { hashPassword, verifyPassword } from "./password";
import { AuthError } from "./errors";
import { newSessionToken, tokenHash, validToken } from "./sessions";
import { SESSION_SECONDS } from "./config";
import { logoutSchema } from "../validation/models";

export const safeUserSelect = { id: true, email: true, displayName: true, organization: true } as const;

export function createAuthService(database = getDatabase(), now: () => Date = () => new Date()) {
  const unauthenticated = () => new AuthError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.");
  const changed = () => new AuthError(409, "AUTH_STATE_CHANGED", "Account security changed. Sign in again before retrying.");
  async function revokePresented(tx: Prisma.TransactionClient, token?: string | null) {
    if (!validToken(token)) return;
    const session = await tx.session.findFirst({ where: { tokenHash: tokenHash(token), revokedAt: null }, select: { id: true, userId: true } });
    if (!session) return;
    const changed = await tx.session.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: now() } });
    if (changed.count) await writeAudit(tx, { action: "SESSION_REVOKED", resourceType: "SESSION", resourceId: session.id, ownerId: session.userId, actorId: session.userId });
  }
  async function issueSession(userId: string, verifiedPasswordHash: string, previousToken?: string | null) {
    const token = newSessionToken();
    const expiresAt = new Date(now().getTime() + SESSION_SECONDS * 1000);
    const user = await database.$transaction(async (tx) => {
      // Password verification runs outside the transaction. A concurrent
      // password change must invalidate that verification before session issue.
      const current = await tx.user.findFirst({ where: { id: userId, passwordHash: verifiedPasswordHash }, select: safeUserSelect });
      if (!current) throw new AuthError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
      await revokePresented(tx, previousToken);
      const session = await tx.session.create({ data: { userId, tokenHash: tokenHash(token), expiresAt } });
      await writeAudit(tx, { action: "SESSION_CREATED", resourceType: "SESSION", resourceId: session.id, ownerId: userId, actorId: userId });
      return current;
    });
    return { user: userDto(user), token, expiresAt };
  }
  return {
    async register(input: unknown, previousToken?: string | null) {
      const values = registerSchema.parse(input);
      const passwordHash = await hashPassword(values.password);
      const token = newSessionToken();
      const expiresAt = new Date(now().getTime() + SESSION_SECONDS * 1000);
      try {
        const user = await database.$transaction(async (tx) => {
          const created = await tx.user.create({ data: { email: values.email, displayName: values.displayName, passwordHash }, select: safeUserSelect });
          await revokePresented(tx, previousToken);
          const session = await tx.session.create({ data: { userId: created.id, tokenHash: tokenHash(token), expiresAt } });
          await writeAudit(tx, { action: "USER_REGISTERED", resourceType: "USER", resourceId: created.id, ownerId: created.id, actorId: created.id });
          await writeAudit(tx, { action: "SESSION_CREATED", resourceType: "SESSION", resourceId: session.id, ownerId: created.id, actorId: created.id });
          return created;
        });
        return { user, token, expiresAt };
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new AuthError(409, "REGISTRATION_FAILED", "Unable to create an account with those details.");
        throw error;
      }
    },
    async login(input: unknown, previousToken?: string | null) {
      const values = loginSchema.parse(input);
      const user = await database.user.findUnique({ where: { email: values.email }, select: { ...safeUserSelect, passwordHash: true } });
      const valid = await verifyPassword(values.password, user?.passwordHash ?? null);
      if (!user || !valid || !user.passwordHash) throw new AuthError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
      return issueSession(user.id, user.passwordHash, previousToken);
    },
    async session(token?: string | null) {
      if (!validToken(token)) return null;
      const session = await database.session.findUnique({ where: { tokenHash: tokenHash(token) }, select: { id: true, expiresAt: true, revokedAt: true, user: { select: safeUserSelect } } });
      if (!session || session.revokedAt || session.expiresAt.getTime() <= now().getTime()) return null;
      return { id: session.id, user: session.user };
    },
    async logout(token?: string | null) {
      if (validToken(token)) await database.$transaction((tx) => revokePresented(tx, token));
    },
    async logoutAll(token: string | null, input: unknown) {
      // Body validation is also enforced for direct service callers.
      logoutSchema.parse(input);
      if (!validToken(token)) throw unauthenticated();
      await database.$transaction(async (tx) => {
        const session = await tx.session.findFirst({ where: { tokenHash: tokenHash(token), revokedAt: null, expiresAt: { gt: now() } }, select: { userId: true } });
        if (!session) throw unauthenticated();
        await tx.session.updateMany({ where: { userId: session.userId, revokedAt: null }, data: { revokedAt: now() } });
        await writeAudit(tx, { action: "SESSIONS_REVOKED", resourceType: "USER", resourceId: session.userId, ownerId: session.userId, actorId: session.userId });
      });
    },
    async changePassword(token: string | null, input: unknown) {
      const values = changePasswordSchema.parse(input);
      if (!validToken(token)) throw unauthenticated();
      const snapshot = await database.session.findFirst({
        where: { tokenHash: tokenHash(token), revokedAt: null, expiresAt: { gt: now() } },
        select: { user: { select: { id: true, passwordHash: true } } },
      });
      if (!snapshot) throw unauthenticated();
      if (!await verifyPassword(values.currentPassword, snapshot.user.passwordHash)) throw new AuthError(400, "INVALID_CURRENT_PASSWORD", "Current password is incorrect.");
      const passwordHash = await hashPassword(values.newPassword);
      const replacementToken = newSessionToken();
      return database.$transaction(async (tx) => {
        const user = await tx.user.findUnique({ where: { id: snapshot.user.id }, select: { passwordHash: true } });
        // Report stale credential verification as a conflict, without clearing
        // a newer cookie issued by a winning concurrent password change.
        if (!user || user.passwordHash !== snapshot.user.passwordHash) throw changed();
        const session = await tx.session.findFirst({ where: { tokenHash: tokenHash(token), revokedAt: null, expiresAt: { gt: now() } }, select: { userId: true } });
        if (!session) throw unauthenticated();
        const updated = await tx.user.updateMany({ where: { id: session.userId, passwordHash: snapshot.user.passwordHash }, data: { passwordHash } });
        if (updated.count !== 1) throw changed();
        await tx.session.updateMany({ where: { userId: session.userId, revokedAt: null }, data: { revokedAt: now() } });
        const expiresAt = new Date(now().getTime() + SESSION_SECONDS * 1000);
        const replacement = await tx.session.create({ data: { userId: session.userId, tokenHash: tokenHash(replacementToken), expiresAt } });
        await writeAudit(tx, { action: "PASSWORD_CHANGED", resourceType: "USER", resourceId: session.userId, ownerId: session.userId, actorId: session.userId });
        await writeAudit(tx, { action: "SESSION_CREATED", resourceType: "SESSION", resourceId: replacement.id, ownerId: session.userId, actorId: session.userId });
        const updatedUser = await tx.user.findUniqueOrThrow({ where: { id: session.userId }, select: safeUserSelect });
        return { user: userDto(updatedUser), token: replacementToken, expiresAt };
      });
    },
    async updateProfile(token: string | null, input: unknown) {
      const values = profilePatchSchema.parse(input);
      if (!validToken(token)) throw new AuthError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.");
      // Recheck authorization in the update transaction, including a concurrent
      // logout, rather than trusting a page/layout's earlier session read.
      return database.$transaction(async (tx) => {
        const session = await tx.session.findFirst({ where: { tokenHash: tokenHash(token), revokedAt: null, expiresAt: { gt: now() } }, select: { userId: true } });
        if (!session) throw new AuthError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.");
        const user = await tx.user.update({ where: { id: session.userId }, data: values, select: safeUserSelect });
        await writeAudit(tx, { action: "PROFILE_UPDATED", resourceType: "USER", resourceId: user.id, ownerId: user.id, actorId: user.id });
        return user;
      });
    },
  };
}
