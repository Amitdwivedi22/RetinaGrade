import type { ApiLogEntry } from "../../src/server/http/context";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDatabaseClient } from "../../src/server/db/client";
import { createAuthApi, readJson } from "../../src/server/auth/http";
import { getAuthConfig, SESSION_SECONDS } from "../../src/server/auth/config";
import { AuthRateLimiter } from "../../src/server/auth/rate-limit";
import { newSessionToken, sessionCookie, tokenHash, validToken } from "../../src/server/auth/sessions";
import { hashPassword, verifyPassword } from "../../src/server/auth/password";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-auth-"));
const databaseUrl = `file:${path.join(directory, "auth.db")}`;
const database = createDatabaseClient(databaseUrl);
const config = getAuthConfig({ APP_ORIGIN: "http://localhost:3000", NODE_ENV: "development" });
let clock = new Date("2026-10-22T12:00:00Z");
const logs: ApiLogEntry[] = [];
const api = createAuthApi({ database, config: () => config, now: () => clock, limiter: new AuthRateLimiter(), log: (event) => logs.push(event) });
const credentials = { displayName: "Account One", email: "one@example.com", password: "a long research passphrase" };
let firstCookie: string;
let secondCookie: string;
let firstUserId: string;

function request(input?: unknown, cookie?: string, overrides: Record<string, string | null | undefined> = {}, method = "POST") {
  const headers = new Headers({ Origin: config.origin, "Content-Type": "application/json", "X-CSRF-Protection": "1" });
  if (cookie) headers.set("cookie", cookie);
  for (const [name, value] of Object.entries(overrides)) { if (value == null) headers.delete(name); else headers.set(name, value); }
  return new Request(`${config.origin}/api/test`, { method, headers, ...(method === "GET" ? {} : { body: typeof input === "string" ? input : JSON.stringify(input ?? {}) }) });
}
const cookieOf = (response: Response) => response.headers.get("set-cookie")!.split(";")[0];
const rawToken = (cookie: string) => cookie.slice(cookie.indexOf("=") + 1);

before(() => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: databaseUrl, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") }, stdio: "pipe" });
});
after(async () => { await database.$disconnect(); await rm(directory, { recursive: true, force: true }); });

test("scrypt salts differ, whitespace matters, and missing/corrupt hashes reject safely", async () => {
  const [one, two] = await Promise.all([hashPassword("  a long passphrase  "), hashPassword("  a long passphrase  ")]);
  assert.notEqual(one, two);
  assert(one.startsWith("scrypt$v1$131072$8$1$"));
  assert.equal(await verifyPassword("  a long passphrase  ", one), true);
  assert.equal(await verifyPassword("a long passphrase", one), false);
  assert.equal(await verifyPassword(credentials.password, null), false);
  assert.equal(await verifyPassword(credentials.password, "broken-private-hash"), false);
});

test("registration normalizes email, signs in, and stores only hashes", async () => {
  const response = await api.register(request({ ...credentials, email: " ONE@example.com " }));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = await response.json();
  assert.deepEqual(Object.keys(body.user).sort(), ["displayName", "email", "id", "organization"]);
  assert.equal(body.user.email, credentials.email);
  firstUserId = body.user.id;
  firstCookie = cookieOf(response);
  const token = rawToken(firstCookie);
  assert(validToken(token));
  assert(!JSON.stringify(body).includes(token));
  const cookie = response.headers.get("set-cookie")!;
  for (const attribute of ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=28800", "Expires="]) assert(cookie.includes(attribute));
  assert(!cookie.includes("Domain="));
  assert(!cookie.includes("Secure"));
  const user = await database.user.findUniqueOrThrow({ where: { id: firstUserId } });
  assert(user.passwordHash && user.passwordHash !== credentials.password);
  const session = await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(token) } });
  assert.notEqual(session.tokenHash, token);
  assert.equal(session.expiresAt.getTime() - clock.getTime(), SESSION_SECONDS * 1000);
  assert.equal((await api.me(request(undefined, firstCookie, {}, "GET"))).status, 200);
});

test("duplicate and racing registrations create no extra user/session", async () => {
  const before = await database.session.count();
  const duplicate = await api.register(request(credentials));
  assert.equal(duplicate.status, 409);
  assert.equal(await database.session.count(), before);
  const results = await Promise.all([1, 2].map(() => api.register(request({ ...credentials, email: "race@example.com" }))));
  assert.deepEqual(results.map((response) => response.status).sort(), [201, 409]);
  assert.equal(await database.user.count({ where: { email: "race@example.com" } }), 1);
  const race = await database.user.findUniqueOrThrow({ where: { email: "race@example.com" } });
  assert.equal(await database.session.count({ where: { userId: race.id } }), 1);
});

test("bad credentials and legacy users without hashes share the same response", async () => {
  await database.user.create({ data: { email: "legacy@example.com", displayName: "Legacy" } });
  const results = [];
  for (const values of [{ email: credentials.email, password: "incorrect" }, { email: "missing@example.com", password: "incorrect" }, { email: "legacy@example.com", password: credentials.password }]) {
    const response = await api.login(request(values));
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("set-cookie"), null);
    const body = await response.json();
    assert.equal(body.error.requestId, response.headers.get("x-request-id"));
    results.push({ code: body.error.code, message: body.error.message });
  }
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[1], results[2]);
});

test("login replaces the presented session; other account data remains isolated", async () => {
  const login = await api.login(request({ email: credentials.email, password: credentials.password }, firstCookie));
  assert.equal(login.status, 200);
  const replacement = cookieOf(login);
  assert.notEqual(replacement, firstCookie);
  assert.equal((await api.me(request(undefined, firstCookie, {}, "GET"))).status, 401);
  assert((await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(rawToken(firstCookie)) } })).revokedAt);
  firstCookie = replacement;
  const other = await api.register(request({ ...credentials, email: "two@example.com", displayName: "Account Two" }));
  assert.equal(other.status, 201);
  secondCookie = cookieOf(other);
  const patch = await api.profile(request({ displayName: " New account name ", organization: " Lab " }, firstCookie, {}, "PATCH"));
  assert.equal(patch.status, 200);
  assert.equal((await patch.json()).user.displayName, "New account name");
  const otherUser = (await (await api.me(request(undefined, secondCookie, {}, "GET"))).json()).user;
  assert.equal(otherUser.displayName, "Account Two");
  const persisted = await database.user.findUniqueOrThrow({ where: { id: firstUserId } });
  assert.equal(persisted.organization, "Lab");
  for (const forbidden of [{ email: "changed@example.com" }, { ownerId: otherUser.id }, { passwordHash: "injected" }]) {
    assert.equal((await api.profile(request(forbidden, firstCookie, {}, "PATCH"))).status, 400);
  }
  assert.equal((await api.profile(request({ displayName: "Intruder" }, undefined, {}, "PATCH"))).status, 401);
});

test("every mutation rejects CSRF attempts before changing state", async () => {
  const original = await database.session.count();
  for (const operation of ["register", "login", "logout", "profile", "changePassword", "logoutAll"] as const) {
    for (const overrides of [{ origin: null }, { origin: "null" }, { origin: "https://evil.example", host: "evil.example" }, { "x-csrf-protection": null }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }]) {
      const response = await api[operation](request(credentials, firstCookie, overrides));
      assert.equal(response.status, 403, operation);
      assert.equal(response.headers.get("set-cookie"), null);
    }
    assert.equal((await api[operation](request(credentials, firstCookie, { "content-type": "text/plain" }))).status, 415);
  }
  assert.equal(await database.session.count(), original);
  assert.equal((await api.me(request(undefined, firstCookie, {}, "GET"))).status, 200);
});

test("malformed/oversized JSON and invalid input are rejected without echoing values", async () => {
  assert.equal((await api.profile(request("{", firstCookie, {}, "PATCH"))).status, 400);
  const large = request({ organization: "x".repeat(17000) }, firstCookie, {}, "PATCH");
  assert.equal((await api.profile(large)).status, 413);
  const encoded = new TextEncoder().encode('"' + "x".repeat(17000) + '"');
  const stream = new ReadableStream({ start(controller) { controller.enqueue(encoded); controller.close(); } });
  const streaming = new Request(config.origin, { method: "POST", body: stream, duplex: "half" } as RequestInit & { duplex: "half" });
  await assert.rejects(readJson(streaming), (error: unknown) => (error as { status: number }).status === 413);
  const invalid = await api.register(request({ ...credentials, email: "private-invalid-value", password: "short" }));
  assert.equal(invalid.status, 400);
  const body = JSON.stringify(await invalid.json());
  assert(!body.includes("private-invalid-value"));
  assert(!body.includes('"short"'));
});

test("cookie expiry alone is insufficient: the server rejects expired, malformed, and duplicate tokens", async () => {
  const expiresAt = (await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(rawToken(secondCookie)) } })).expiresAt;
  const savedClock = clock;
  clock = new Date(expiresAt.getTime() - 1);
  assert.equal((await api.me(request(undefined, secondCookie, {}, "GET"))).status, 200);
  clock = expiresAt;
  const expired = await api.me(request(undefined, secondCookie, {}, "GET"));
  assert.equal(expired.status, 401);
  assert(expired.headers.get("set-cookie")!.includes("Max-Age=0"));
  assert.equal((await api.profile(request({ displayName: "Expired" }, secondCookie, {}, "PATCH"))).status, 401);
  clock = savedClock;
  for (const cookie of ["retinagrade_session=malformed", `${firstCookie}; ${firstCookie}`, ""]) assert.equal((await api.me(request(undefined, cookie, {}, "GET"))).status, 401);
});

test("logout revokes even a replayed browser token and is idempotent", async () => {
  const response = await api.logout(request({}, firstCookie));
  assert.equal(response.status, 204);
  assert(response.headers.get("set-cookie")!.includes("Max-Age=0"));
  assert.equal((await api.me(request(undefined, firstCookie, {}, "GET"))).status, 401);
  assert.equal((await api.profile(request({ displayName: "After logout" }, firstCookie, {}, "PATCH"))).status, 401);
  assert.equal((await api.logout(request({}, firstCookie))).status, 204);
  assert.equal((await api.logout(request({}))).status, 204);
  assert((await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(rawToken(firstCookie)) } })).revokedAt);
});

test("rate limiting is bounded, expires, and cannot be bypassed with forwarding headers", async () => {
  let time = 0;
  const limiter = new AuthRateLimiter(() => time);
  const limited = createAuthApi({ database, config: () => config, limiter });
  for (let index = 0; index < 10; index++) assert.equal((await limited.login(request({ email: "limit@example.com", password: "" }, undefined, { "x-forwarded-for": String(index) }))).status, 400);
  const exceeded = await limited.login(request({ email: "limit@example.com", password: "" }));
  assert.equal(exceeded.status, 429);
  assert.equal(exceeded.headers.get("retry-after"), "900");
  time = 900001;
  assert.equal((await limited.login(request({ email: "limit@example.com", password: "" }))).status, 400);
  for (let index = 0; index < 10; index++) assert.equal((await limited.register(request({}))).status, 400);
  assert.equal((await limited.register(request({}))).status, 429);
  const bounded = new AuthRateLimiter(() => time);
  for (let index = 0; index < 1000; index++) bounded.consume(String(index), 1);
  assert.throws(() => bounded.consume("new-key", 1), (error: unknown) => (error as { status: number }).status === 429);
  assert.throws(() => bounded.consume("1", 1));
});

test("hashing concurrency is capped before allocating more scrypt work", async () => {
  const results = await Promise.allSettled([1, 2, 3].map(() => hashPassword(credentials.password)));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 2);
  const rejected = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
  assert.equal(rejected.reason.status, 503);
});

test("production cookies are secure, tokens are unique, and failures/logs remain sanitized", async () => {
  const secure = getAuthConfig({ APP_ORIGIN: "https://retinagrade.example", NODE_ENV: "production" });
  const cookie = sessionCookie(secure, newSessionToken(), new Date(clock.getTime() + SESSION_SECONDS * 1000));
  assert(cookie.startsWith("__Host-retinagrade_session="));
  assert(cookie.includes("; Secure"));
  assert(sessionCookie(secure, null).includes("Max-Age=0"));
  assert.throws(() => getAuthConfig({ APP_ORIGIN: "http://retinagrade.example", NODE_ENV: "production" }));
  assert.throws(() => getAuthConfig({ APP_ORIGIN: "https://retinagrade.example/path" }));
  const tokens = Array.from({ length: 64 }, newSessionToken);
  assert(tokens.every(validToken));
  assert.equal(new Set(tokens).size, tokens.length);
  const broken = createDatabaseClient(`file:${path.join(directory, "secret-missing", "private.db")}`);
  try {
    const unavailable = createAuthApi({ database: broken, config: () => config, log: (event) => logs.push(event) });
    const response = await unavailable.me(request(undefined, `${config.cookieName}=${newSessionToken()}`, {}, "GET"));
    assert.equal(response.status, 503);
    assert(!JSON.stringify(await response.json()).includes(directory));
    assert.deepEqual(logs.map((entry) => entry.event), ["auth_me_failed"]);
  } finally { await broken.$disconnect(); }
});
