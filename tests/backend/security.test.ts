import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Prisma } from "../../src/generated/prisma/client";
import { createDatabaseClient } from "../../src/server/db/client";
import { createAuthService } from "../../src/server/auth/service";
import { createAuthApi } from "../../src/server/auth/http";
import { getAuthConfig, SESSION_SECONDS } from "../../src/server/auth/config";
import { AuthRateLimiter } from "../../src/server/auth/rate-limit";
import { tokenHash, validToken } from "../../src/server/auth/sessions";
import { verifyPassword } from "../../src/server/auth/password";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-security-"));
const databaseUrl = `file:${path.join(directory, "security.db")}`;
const database = createDatabaseClient(databaseUrl);
const config = getAuthConfig({ APP_ORIGIN: "http://localhost:3000" });
const now = () => new Date("2026-10-24T12:00:00Z");
const service = createAuthService(database, now);
const password = "original research passphrase";
const newPassword = "changed research passphrase";
const apiFor = (db = database, limiter = new AuthRateLimiter()) => createAuthApi({ database: db, config: () => config, now, limiter, log: () => {} });
const api = apiFor();
const cookie = (token: string) => `${config.cookieName}=${token}`;
const cookieOf = (response: Response) => response.headers.get("set-cookie")!.split(";")[0];
const rawToken = (value: string) => value.slice(value.indexOf("=") + 1);
function request(body: unknown, session?: string, overrides: Record<string, string> = {}, method = "POST") {
  return new Request(`${config.origin}/api/security`, { method, headers: { Origin: config.origin, "Content-Type": "application/json", "X-CSRF-Protection": "1", ...(session ? { Cookie: session } : {}), ...overrides }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
}
const me = (session: string) => api.me(request(undefined, session, {}, "GET"));
async function account() {
  const result = await service.register({ displayName: "Security test", email: `${randomUUID()}@example.invalid`, password });
  return { ...result, cookie: cookie(result.token) };
}
function latch() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}
function pausedTransaction() {
  const reached = latch(); const resume = latch();
  const db = new Proxy(database, { get(target, key, receiver) {
    if (key === "$transaction") return async <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => {
      reached.release(); await resume.promise; return database.$transaction(work);
    };
    return Reflect.get(target, key, receiver);
  } });
  return { db, reached: reached.promise, release: resume.release };
}

before(() => { execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: databaseUrl, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") }, stdio: "pipe" }); });
after(async () => { await database.$disconnect(); await rm(directory, { recursive: true, force: true }); });

test("password change validates current credentials, rotates this session and revokes other sessions only", async () => {
  const owner = await account(); const other = await account();
  const second = await service.login({ email: owner.user.email, password });
  const hashBefore = (await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash;
  const bad = await api.changePassword(request({ currentPassword: "wrong", newPassword }, owner.cookie));
  assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, "INVALID_CURRENT_PASSWORD");
  assert.equal(bad.headers.get("set-cookie"), null);
  assert.equal((await me(owner.cookie)).status, 200);
  assert.equal((await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash, hashBefore);
  const response = await api.changePassword(request({ currentPassword: password, newPassword }, owner.cookie));
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
  const replacement = cookieOf(response); const token = rawToken(replacement);
  assert(validToken(token)); assert.notEqual(token, owner.token);
  const body = await response.json();
  assert.deepEqual(Object.keys(body.user).sort(), ["id", "email", "displayName", "organization"].sort());
  for (const secret of [token, newPassword, password, "passwordHash", "tokenHash"]) assert(!JSON.stringify(body).includes(secret));
  for (const flag of ["HttpOnly", "SameSite=Lax", "Max-Age=28800", "Path=/"]) assert(response.headers.get("set-cookie")!.includes(flag));
  for (const old of [owner.cookie, cookie(second.token)]) assert.equal((await me(old)).status, 401);
  assert.equal((await me(replacement)).status, 200); assert.equal((await me(other.cookie)).status, 200);
  const row = await database.user.findUniqueOrThrow({ where: { id: owner.user.id } });
  assert.notEqual(row.passwordHash, hashBefore); assert(await verifyPassword(newPassword, row.passwordHash));
  const sessions = await database.session.findMany({ where: { userId: owner.user.id } });
  assert.equal(sessions.filter((session) => !session.revokedAt).length, 1);
  assert(sessions.every((session) => !validToken(session.tokenHash)));
  const current = sessions.find((session) => session.tokenHash === tokenHash(token))!;
  assert.equal(current.expiresAt.getTime() - now().getTime(), SESSION_SECONDS * 1000);
  assert.equal((await api.login(request({ email: owner.user.email, password }))).status, 401);
  assert.equal((await api.login(request({ email: owner.user.email, password: newPassword }))).status, 200);
});

test("logout-all revokes every owner session including this browser and preserves another account", async () => {
  const owner = await account(); const other = await account();
  const second = await service.login({ email: owner.user.email, password });
  const response = await api.logoutAll(request({}, owner.cookie));
  assert.equal(response.status, 204); assert.equal(await response.text(), "");
  assert(response.headers.get("set-cookie")!.includes("Max-Age=0"));
  for (const old of [owner.cookie, cookie(second.token)]) {
    assert.equal((await me(old)).status, 401);
    assert.equal((await api.profile(request({ displayName: "Forbidden" }, old))).status, 401);
  }
  assert.equal((await api.logoutAll(request({}, owner.cookie))).status, 401);
  assert.equal((await me(other.cookie)).status, 200);
  assert.equal(await database.session.count({ where: { userId: owner.user.id, revokedAt: null } }), 0);
  assert.equal((await api.login(request({ email: owner.user.email, password }))).status, 200);
});

test("new mutations reject missing/expired sessions, CSRF and unknown fields without changing credentials", async () => {
  const owner = await account();
  const before = (await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash;
  const csrfHeaders: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "null" }, { "X-CSRF-Protection": "" }, { "Sec-Fetch-Site": "cross-site" }];
  for (const operation of ["changePassword", "logoutAll"] as const) {
    const body = operation === "changePassword" ? { currentPassword: password, newPassword } : {};
    assert.equal((await api[operation](request(body))).status, 401);
    assert.equal((await api[operation](request(body, "retinagrade_session=invalid"))).status, 401);
    for (const headers of csrfHeaders) assert.equal((await api[operation](request(body, owner.cookie, headers))).status, 403);
    assert.equal((await api[operation](request(body, owner.cookie, { "Content-Type": "text/plain" }))).status, 415);
    assert.equal((await api[operation](request({ ...body, ownerId: "other" }, owner.cookie))).status, 400);
  }
  assert.equal((await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash, before);
  assert.equal((await me(owner.cookie)).status, 200);
  await database.session.update({ where: { tokenHash: tokenHash(owner.token) }, data: { expiresAt: now() } });
  for (const operation of ["changePassword", "logoutAll"] as const) assert.equal((await api[operation](request({}, owner.cookie))).status, 401);
});

test("normalized duplicate registrations create no duplicate user or session", async () => {
  const owner = await account();
  const count = await database.session.count({ where: { userId: owner.user.id } });
  const response = await api.register(request({ displayName: "Duplicate", email: ` ${owner.user.email.toUpperCase()} `, password }));
  assert.equal(response.status, 409); assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(await database.user.count({ where: { email: owner.user.email } }), 1);
  assert.equal(await database.session.count({ where: { userId: owner.user.id } }), count);
});

test("stale login verification cannot create a session after password change", async () => {
  const owner = await account(); const paused = pausedTransaction();
  const stale = apiFor(paused.db).login(request({ email: owner.user.email, password }));
  await paused.reached;
  const changed = await api.changePassword(request({ currentPassword: password, newPassword }, owner.cookie));
  assert.equal(changed.status, 200);
  paused.release();
  assert.equal((await stale).status, 401);
  assert.equal(await database.session.count({ where: { userId: owner.user.id, revokedAt: null } }), 1);
  assert.equal((await me(cookieOf(changed))).status, 200);
});

test("simultaneous password changes have one winner and a stale conflict never clears its cookie", async () => {
  const owner = await account(); const one = pausedTransaction(); const two = pausedTransaction();
  const first = apiFor(one.db).changePassword(request({ currentPassword: password, newPassword }, owner.cookie));
  const second = apiFor(two.db).changePassword(request({ currentPassword: password, newPassword: "another research passphrase" }, owner.cookie));
  await Promise.all([one.reached, two.reached]);
  one.release(); const winner = await first; assert.equal(winner.status, 200);
  two.release(); const loser = await second; assert.equal(loser.status, 409);
  assert.equal((await loser.json()).error.code, "AUTH_STATE_CHANGED");
  assert.equal(loser.headers.get("set-cookie"), null);
  assert.equal((await me(cookieOf(winner))).status, 200);
  assert.equal(await database.session.count({ where: { userId: owner.user.id, revokedAt: null } }), 1);
});

test("logout or expiry during password work prevents the credential update", async () => {
  for (const action of ["revoke", "expire"]) {
    const owner = await account(); const paused = pausedTransaction();
    const pending = apiFor(paused.db).changePassword(request({ currentPassword: password, newPassword }, owner.cookie));
    await paused.reached;
    if (action === "revoke") await service.logout(owner.token);
    else await database.session.update({ where: { tokenHash: tokenHash(owner.token) }, data: { expiresAt: now() } });
    paused.release(); assert.equal((await pending).status, 401);
    assert(await verifyPassword(password, (await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash));
  }
});

test("replacement-session database failure rolls back the password and every revocation", async () => {
  const owner = await account();
  await service.login({ email: owner.user.email, password });
  const hashBefore = (await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash;
  const sessionsBefore = await database.session.findMany({ where: { userId: owner.user.id }, orderBy: { id: "asc" } });
  const broken = new Proxy(database, { get(target, key, receiver) {
    if (key === "$transaction") return <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => database.$transaction((tx) => work(new Proxy(tx, { get(transaction, name, transactionReceiver) {
      if (name === "session") return new Proxy(tx.session, { get(delegate, method, delegateReceiver) {
        if (method === "create") return async () => { throw new Error("private database credential detail"); };
        return Reflect.get(delegate, method, delegateReceiver);
      } });
      return Reflect.get(transaction, name, transactionReceiver);
    } })));
    return Reflect.get(target, key, receiver);
  } });
  const response = await apiFor(broken).changePassword(request({ currentPassword: password, newPassword }, owner.cookie));
  assert.equal(response.status, 503); assert.equal(response.headers.get("set-cookie"), null);
  assert(!(await response.text()).includes("private database"));
  assert.equal((await database.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordHash, hashBefore);
  assert.deepEqual(await database.session.findMany({ where: { userId: owner.user.id }, orderBy: { id: "asc" } }), sessionsBefore);
  assert.equal((await me(owner.cookie)).status, 200);
});

test("security limits use account identity across tokens, reset with time, and include retry headers", async () => {
  const owner = await account(); let clock = 0;
  const limiter = new AuthRateLimiter(() => clock); const limited = apiFor(database, limiter);
  for (let i = 0; i < 5; i++) assert.equal((await limited.changePassword(request({ currentPassword: "", newPassword: "short" }, owner.cookie))).status, 400);
  const second = await service.login({ email: owner.user.email, password });
  const blocked = await limited.changePassword(request({ currentPassword: password, newPassword }, cookie(second.token), { "X-Forwarded-For": "fresh-address" }));
  assert.equal(blocked.status, 429); assert(Number(blocked.headers.get("retry-after")) > 0);
  clock = 15 * 60 * 1000;
  assert.equal((await limited.changePassword(request({ currentPassword: "", newPassword: "short" }, owner.cookie))).status, 400);
  const global = new AuthRateLimiter(); for (let i = 0; i < 30; i++) global.consume("changePassword:global", 30);
  assert.equal((await apiFor(database, global).changePassword(request({ currentPassword: password, newPassword }, owner.cookie))).status, 429);
  const all = new AuthRateLimiter(); for (let i = 0; i < 10; i++) all.account("logoutAll", owner.user.id);
  assert.equal((await apiFor(database, all).logoutAll(request({}, cookie(second.token)))).status, 429);
  assert.equal((await apiFor(database, all).logout(request({}, owner.cookie))).status, 204);
  assert.equal((await me(cookie(second.token))).status, 200);
});
