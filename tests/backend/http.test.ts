import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { withApiRequest } from "../../src/server/http/request";
import { requestContext, type ApiLogEntry } from "../../src/server/http/context";
import { captureLogger, logEvent } from "../../src/server/http/logging";
import { ApiError } from "../../src/server/http/errors";
import { readJson } from "../../src/server/http/json";
import { parseQuery } from "../../src/server/http/query";
import { paginationSchema, analysisQuerySchema, idParamsSchema, logoutSchema } from "../../src/server/validation/models";
import { createAuthApi } from "../../src/server/auth/http";
import { AuthError } from "../../src/server/auth/errors";
import { getServerConfig } from "../../src/server/env";
import { userDto } from "../../src/server/auth/dto";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

test("concurrent requests isolate IDs and deferred logging retains the originating context", async () => {
  const entries: ApiLogEntry[] = [];
  const deferred: ReturnType<typeof captureLogger>[] = [];
  const responses = await Promise.all([1, 2, 3].map(() => withApiRequest("records_imageFile", async (headers) => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    deferred.push(captureLogger());
    logEvent("image_temporary_cleanup_failed");
    return Response.json({ ok: true }, { headers });
  }, (entry) => entries.push(entry))));
  assert.equal(requestContext.getStore(), undefined);
  const ids = responses.map((response) => response.headers.get("x-request-id")!);
  assert.equal(new Set(ids).size, 3);
  assert(ids.every((id) => uuid.test(id)));
  assert.deepEqual(entries.map((entry) => entry.requestId).sort(), [...ids].sort());
  deferred.forEach((log) => log("image_stream_failed"));
  assert.deepEqual(entries.slice(3).map((entry) => entry.requestId).sort(), [...ids].sort());
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry).sort(), ["timestamp", "severity", "event", "operation", "requestId"].sort());
    assert.equal(entry.operation, "records_imageFile");
  }
});

test("untrusted request IDs and private diagnostics never enter error responses or logs", async () => {
  const entries: ApiLogEntry[] = [];
  const api = createAuthApi({ config: () => { throw new Error("secret file:/private/db cookie=private-token"); }, log: (entry) => entries.push(entry) });
  const response = await api.me(new Request("http://localhost/api/auth/me?email=private-email", { headers: { "X-Request-ID": "forged-client-id", cookie: "private-token" } }));
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.match(body.error.requestId, uuid);
  assert.equal(body.error.requestId, response.headers.get("x-request-id"));
  assert.equal(entries[0].requestId, body.error.requestId);
  assert.equal(entries[0].event, "auth_me_failed");
  assert.equal(entries[0].status, 503);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const serialized = JSON.stringify({ body, entries });
  for (const secret of ["private-token", "private-email", "file:", "forged-client-id", "secret"]) assert(!serialized.includes(secret));
});

test("known statuses, retry headers, field feedback and JSON framing survive common serialization", async () => {
  for (const status of [400, 401, 403, 404, 408, 409, 413, 415, 422, 429, 503]) {
    const response = await withApiRequest("records_imageList", async (headers) => {
      headers.set("Content-Type", "image/png"); headers.set("Content-Length", "999999");
      headers.set("Content-Disposition", "inline");
      throw new ApiError(status, "SAFE_CODE", "Safe message.", status === 429 ? 7 : undefined);
    }, () => {});
    const body = await response.json();
    assert.equal(response.status, status); assert.equal(body.error.code, "SAFE_CODE");
    assert.equal(body.error.message, "Safe message.");
    assert.equal(body.error.requestId, response.headers.get("x-request-id"));
    assert.match(response.headers.get("content-type")!, /application\/json/);
    assert.equal(response.headers.get("content-length"), null);
    assert.equal(response.headers.get("content-disposition"), null);
    assert.equal(response.headers.get("vary"), "Cookie");
    if (status === 429) assert.equal(response.headers.get("retry-after"), "7");
  }
  const response = await withApiRequest("auth_register", async () => {
    z.strictObject({ email: z.string().min(1, "Enter an email.") }).parse({ email: "", passwordHash: "private-value" });
    throw new Error("unreachable");
  });
  const body = await response.json();
  assert.equal(response.status, 400);
  assert.deepEqual(body.error.fieldErrors, { email: "Enter an email." });
  assert(!JSON.stringify(body).includes("private-value"));
});

test("empty and streamed successes have IDs; health preserves its public legacy body", async () => {
  const empty = await withApiRequest("auth_logout", async (headers) => new Response(null, { status: 204, headers }));
  assert.equal(empty.status, 204); assert.equal(await empty.text(), "");
  assert.match(empty.headers.get("x-request-id")!, uuid);
  assert.equal(empty.headers.get("cache-control"), "private, no-store");
  const stream = await withApiRequest("records_imageFile", async (headers) => {
    headers.set("Content-Type", "image/png");
    return new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.close(); } }), { headers });
  });
  assert.equal(stream.headers.get("content-type"), "image/png");
  assert.deepEqual([...new Uint8Array(await stream.arrayBuffer())], [1, 2, 3]);
  assert.match(stream.headers.get("x-request-id")!, uuid);
  const failed = await withApiRequest("health", async () => { throw new Error("private database path"); }, () => {});
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get("cache-control"), "no-store");
  assert.deepEqual(await failed.json(), { status: "error", database: "unavailable" });
  assert.match(failed.headers.get("x-request-id")!, uuid);
});

test("logging failures cannot replace an API response and config failures are unavailable, not input errors", async () => {
  const response = await withApiRequest("auth_me", async () => { throw new AuthError(503, "AUTH_UNAVAILABLE", "Try again."); }, () => { throw new Error("broken sink"); });
  assert.equal(response.status, 503);
  const old = process.env.DATABASE_URL;
  try {
    process.env.DATABASE_URL = "invalid-secret-database";
    const result = await withApiRequest("records_imageList", async () => { getServerConfig(); throw new Error("unreachable"); }, () => {});
    assert.equal(result.status, 503);
    assert(!JSON.stringify(await result.json()).includes("invalid-secret"));
  } finally { if (old === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = old; }
});

test("query, parameter and bounded JSON validation retain existing limits", async () => {
  const query = (value: string) => new Request(`http://localhost/api/analyses${value}`);
  assert.deepEqual(parseQuery(query(""), paginationSchema), { page: 1, pageSize: 20 });
  for (const value of ["?page=0", "?page=100001", "?page=NaN", "?pageSize=101", "?page=1&page=2", "?unknown=1"]) assert.throws(() => parseQuery(query(value), paginationSchema));
  for (const value of ["?status=queued", `?q=${"x".repeat(129)}`]) assert.throws(() => parseQuery(query(value), analysisQuerySchema));
  assert.equal(idParamsSchema.safeParse({ id: " " }).success, false);
  assert.equal(idParamsSchema.safeParse({ id: "x".repeat(129) }).success, false);
  assert.equal(logoutSchema.safeParse({ ownerId: "someone" }).success, false);
  assert.deepEqual(idParamsSchema.parse({ id: " owned " }), { id: "owned" });
  await assert.rejects(readJson(new Request("http://localhost", { method: "POST", body: "{" })), (error: unknown) => error instanceof ApiError && error.status === 400);
  await assert.rejects(readJson(new Request("http://localhost", { method: "POST", body: "x".repeat(16385) })), (error: unknown) => error instanceof ApiError && error.status === 413);
  const row = { id: "id", email: "safe@example.invalid", displayName: "Name", organization: null, passwordHash: "private-hash", tokenHash: "private-token" };
  assert.deepEqual(Object.keys(userDto(row)).sort(), ["id", "email", "displayName", "organization"].sort());
});
