import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Prisma } from "../../src/generated/prisma/client";
import { createDatabaseClient } from "../../src/server/db/client";
import { createAnalysisService } from "../../src/server/services/analyses";
import { createAnalysisLifecycleService } from "../../src/server/services/analysis-lifecycle";
import { createModelMetadataService } from "../../src/server/services/model-metadata";
import { createRecordsApi } from "../../src/server/records/http";
import { getAuthConfig } from "../../src/server/auth/config";
import { newSessionToken, tokenHash } from "../../src/server/auth/sessions";
import { getBackendConfig } from "../../config/backend";
import { createLocalStorage, initializePrivateStorage, createStorageKey, resolveStorageKey } from "../../src/server/storage/local";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-analysis-"));
const config = getBackendConfig({ DATABASE_URL: `file:${path.join(directory, "test.db")}`, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") });
const db = createDatabaseClient(config.databaseUrl); const storage = createLocalStorage(config);
const settings = getAuthConfig({ APP_ORIGIN: "http://localhost:3000" });
const service = createAnalysisService(db, storage);
const api = createRecordsApi({ database: db, storage, config: () => settings, log: () => {} });
let pixels: Buffer;
function request(body: unknown = {}, cookie?: string, extra: Record<string, string> = {}, method = "POST", query = "") {
  return new Request(`${settings.origin}/api/analyses${query}`, { method,
    headers: { Origin: settings.origin, "X-CSRF-Protection": "1", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...extra },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });
}
async function fixture() {
  const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, displayName: "Analysis owner" } });
  const token = newSessionToken(); await db.session.create({ data: { userId: user.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 3600000) } });
  const key = createStorageKey("image/png"); await writeFile(resolveStorageKey(key, config), pixels, { mode: 0o600 });
  const image = await db.imageAsset.create({ data: { ownerId: user.id, storageKey: key, originalName: key, mimeType: "image/png", byteSize: pixels.length, width: 3, height: 2 } });
  return { user, image, token, cookie: `${settings.cookieName}=${token}` };
}
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: config.databaseUrl, PRIVATE_UPLOAD_DIR: config.uploadDirectory }, stdio: "pipe" });
  await initializePrivateStorage(config);
  pixels = await sharp({ create: { width: 3, height: 2, channels: 3, background: "blue" } }).png().toBuffer();
});
after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });

test("retry enforces every status and preserves record, failure, predictions, revisions and audit history", async () => {
  const f = await fixture();
  await createModelMetadataService(db).register({ name: "Not an execution service", version: "1", preprocessingVersion: "fixture", classMapping: ["0", "1", "2", "3", "4"] });
  for (const status of ["AWAITING_MODEL", "QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const) {
    const record = await db.analysis.create({ data: { ownerId: f.user.id, imageAssetId: f.image.id, status, failureMessage: status === "FAILED" ? "INFERENCE_FAILED" : null, revision: 7, startedAt: new Date("2026-01-01Z"), completedAt: new Date("2026-01-02Z") } });
    const before = await db.analysis.findUniqueOrThrow({ where: { id: record.id } }); const auditCount = await db.auditEvent.count();
    for (let i = 0; i < 2; i++) {
      const response = await api("analysisRetry", request({}, f.cookie), record.id);
      assert.equal(response.status, status === "FAILED" ? 503 : 409);
      const body = await response.json(); assert.equal(body.error.code, status === "FAILED" ? "MODEL_NOT_CONFIGURED" : "ANALYSIS_RETRY_NOT_ALLOWED");
      assert.equal(body.error.requestId, response.headers.get("x-request-id")); assert.equal(response.headers.get("cache-control"), "private, no-store"); assert.equal(response.headers.get("vary"), "Cookie");
      assert.equal(response.headers.get("retry-after"), null); assert(!JSON.stringify(body).includes("storageKey")); assert(!JSON.stringify(body).includes(directory));
    }
    assert.deepEqual(await db.analysis.findUniqueOrThrow({ where: { id: record.id } }), before); assert.equal(await db.auditEvent.count(), auditCount + (status === "FAILED" ? 2 : 0));
  }
});

test("retry independently checks authentication, CSRF, ownership and strict bounded JSON", async () => {
  const f = await fixture(); const other = await fixture(); const record = await db.analysis.create({ data: { ownerId: f.user.id, imageAssetId: f.image.id, status: "FAILED" } });
  assert.equal((await api("analysisRetry", request(), record.id)).status, 401);
  const forbidden: Record<string, string>[] = [{ Origin: "https://foreign.example" }, { "X-CSRF-Protection": "" }, { "Sec-Fetch-Site": "cross-site" }];
  for (const extra of forbidden) assert.equal((await api("analysisRetry", request({}, f.cookie, extra), record.id)).status, 403);
  assert.equal((await api("analysisRetry", request({}, f.cookie, { "Content-Type": "text/plain" }), record.id)).status, 415);
  for (const body of [{ status: "QUEUED" }, { newAttempt: true }, [], null]) assert.equal((await api("analysisRetry", request(body, f.cookie), record.id)).status, 400);
  assert.equal((await api("analysisRetry", request({ extra: "x".repeat(17000) }, f.cookie), record.id)).status, 413);
  const malformed = new Request(settings.origin, { method: "POST", headers: { Origin: settings.origin, Cookie: f.cookie, "X-CSRF-Protection": "1", "Content-Type": "application/json" }, body: "{" });
  assert.equal((await api("analysisRetry", malformed, record.id)).status, 400);
  const foreign = await (await api("analysisRetry", request({}, other.cookie), record.id)).json(); const missing = await (await api("analysisRetry", request({}, other.cookie), "missing")).json();
  assert.deepEqual({ code: foreign.error.code, message: foreign.error.message }, { code: missing.error.code, message: missing.error.message });
  assert.equal(foreign.error.code, "NOT_FOUND");
  for (const data of [{ expiresAt: new Date(0) }, { expiresAt: new Date(Date.now() + 3600000), revokedAt: new Date() }]) {
    await db.session.update({ where: { tokenHash: tokenHash(f.token) }, data }); assert.equal((await api("analysisRetry", request({}, f.cookie), record.id)).status, 401);
  }
});

test("failure projections allowlist codes and never expose legacy failure text", async () => {
  const f = await fixture();
  for (const failure of ["INPUT_UNAVAILABLE", "MODEL_UNAVAILABLE", "INFERENCE_FAILED", "INTERRUPTED", "private path /credentials/token secret"]) {
    const record = await db.analysis.create({ data: { ownerId: f.user.id, imageAssetId: f.image.id, status: "FAILED", failureMessage: failure } });
    const detail = await api("analysisGet", request({}, f.cookie, {}, "GET"), record.id); const body = await detail.json();
    assert.equal(body.analysis.failureCode, failure.startsWith("private") ? null : failure);
    assert(!JSON.stringify(body).includes("failureMessage")); assert(!JSON.stringify(body).includes("/credentials"));
    await api("analysisRetry", request({}, f.cookie), record.id);
    assert.equal((await db.analysis.findUniqueOrThrow({ where: { id: record.id } })).failureMessage, failure);
  }
  const list = await (await api("analysisList", request({}, f.cookie, {}, "GET"))).json(); assert.equal(list.items.length, 5); assert.equal(list.items.filter((row: { failureCode: string | null }) => row.failureCode === null).length, 1);
});

test("history sorts both directions with stable ties, combined filters and bounded pagination", async () => {
  const f = await fixture(); const foreign = await fixture(); const ids: string[] = [];
  for (let i = 0; i < 6; i++) {
    const row = await service.create(f.user.id, { imageAssetId: f.image.id, subjectRef: i < 5 ? `LITERAL_%_${i}` : "other" }); ids.push(row.id);
  }
  await service.create(foreign.user.id, { imageAssetId: foreign.image.id, subjectRef: "LITERAL_%_FOREIGN" });
  await db.analysis.updateMany({ where: { ownerId: f.user.id }, data: { createdAt: new Date("2026-01-01Z") } });
  await db.analysis.update({ where: { id: ids[0] }, data: { status: "FAILED", failureMessage: "INTERRUPTED" } });
  const ascending = [...ids].sort();
  for (const sort of ["oldest", "newest"] as const) {
    const expected = sort === "oldest" ? ascending : [...ascending].reverse();
    const first = await service.list(f.user.id, 1, 2, { sort }); const second = await service.list(f.user.id, 2, 2, { sort });
    assert.deepEqual(first.items.map((r) => r.id), expected.slice(0, 2)); assert.deepEqual(second.items.map((r) => r.id), expected.slice(2, 4));
    assert.equal(first.total, 6); assert.equal(first.totalRecords, 6); assert.equal(first.pageCount, 3);
    const filtered = await service.list(f.user.id, 999, 2, { q: "literal_%_", status: "FAILED", sort });
    assert.equal(filtered.total, 1); assert.equal(filtered.items[0].id, ids[0]); assert.equal(filtered.page, 1);
  }
  const empty = await service.list(f.user.id, 999, 2, { q: "no matches", sort: "oldest" }); assert.equal(empty.total, 0); assert.equal(empty.page, 1); assert.equal(empty.totalRecords, 6);
  for (const query of ["?sort=grade", "?sort=oldest&sort=newest", "?page=0", "?pageSize=101", "?unknown=1", "?q=" + "x".repeat(129)]) assert.equal((await api("analysisList", request({}, f.cookie, {}, "GET", query))).status, 400);
  for (const [page, pageSize, filters] of [[0, 20, {}], [1, 101, {}], [1, 20, { sort: "id DESC; DROP TABLE Analysis" }], [1, 20, { q: "x".repeat(129) }]] as const) await assert.rejects(service.list(f.user.id, page, pageSize, filters as never));
});

test("creation idempotency is normalized, scoped, audited once and released by deletion", async () => {
  const f = await fixture(); const other = await fixture(); const key = randomUUID();
  const original = await service.create(f.user.id, { imageAssetId: f.image.id, subjectRef: " REF ", clientRequestId: key });
  assert.equal(original.status, "AWAITING_MODEL"); for (const value of [original.grade, original.confidence, original.probabilities, original.modelVersion]) assert.equal(value, null);
  const repeat = await service.create(f.user.id, { imageAssetId: f.image.id, subjectRef: "REF", clientRequestId: key }); assert.equal(repeat.id, original.id);
  await assert.rejects(service.create(f.user.id, { imageAssetId: f.image.id, subjectRef: "different", clientRequestId: key }), (e: unknown) => (e as { code: string }).code === "REQUEST_CONFLICT");
  const otherRecord = await service.create(other.user.id, { imageAssetId: other.image.id, clientRequestId: key }); assert.notEqual(otherRecord.id, original.id);
  await assert.rejects(service.create(other.user.id, { imageAssetId: f.image.id }));
  assert.equal(await db.auditEvent.count({ where: { action: "ANALYSIS_CREATED", resourceId: original.id } }), 1);
  await service.delete(f.user.id, original.id); const recreated = await service.create(f.user.id, { imageAssetId: f.image.id, subjectRef: "REF", clientRequestId: key }); assert.notEqual(recreated.id, original.id);
  const one = await service.create(f.user.id, { imageAssetId: f.image.id }); const two = await service.create(f.user.id, { imageAssetId: f.image.id }); assert.notEqual(one.id, two.id);
});

test("separate-client duplicate submissions and lost acknowledgments resolve to one owned record", async () => {
  const f = await fixture(); const second = createDatabaseClient(config.databaseUrl); const payload = { imageAssetId: f.image.id, clientRequestId: randomUUID() };
  try {
    const outcomes = await Promise.allSettled([service.create(f.user.id, payload), createAnalysisService(second, storage).create(f.user.id, payload)]);
    const resolved = await service.create(f.user.id, payload);
    assert.equal(await db.analysis.count({ where: { ownerId: f.user.id, clientRequestId: payload.clientRequestId } }), 1);
    for (const outcome of outcomes) if (outcome.status === "fulfilled") assert.equal(outcome.value.id, resolved.id);
    assert.equal(await db.auditEvent.count({ where: { action: "ANALYSIS_CREATED", resourceId: resolved.id } }), 1);
  } finally { await second.$disconnect(); }
  const lost = new Proxy(db, { get(target, key, receiver) {
    if (key === "$transaction") return async <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => { await db.$transaction(work); throw new Error("lost acknowledgment"); };
    return Reflect.get(target, key, receiver);
  } });
  const key = randomUUID(); const recovered = await createAnalysisService(lost, storage).create(f.user.id, { imageAssetId: f.image.id, clientRequestId: key });
  assert.equal(recovered.clientRequestId, key); assert.equal(await db.auditEvent.count({ where: { action: "ANALYSIS_CREATED", resourceId: recovered.id } }), 1);
});

test("deletion rejects active states, foreign access, stale revisions and rolls back audit failure", async () => {
  const f = await fixture(); const other = await fixture();
  for (const status of ["QUEUED", "PROCESSING"] as const) {
    const row = await db.analysis.create({ data: { ownerId: f.user.id, imageAssetId: f.image.id, status } });
    assert.equal((await api("analysisDelete", request({}, other.cookie), row.id)).status, 404);
    assert.equal((await api("analysisDelete", request({}, f.cookie), row.id)).status, 409); assert(await db.analysis.findUnique({ where: { id: row.id } }));
  }
  const row = await service.create(f.user.id, { imageAssetId: f.image.id });
  for (const mode of ["stale", "audit"] as const) {
    const controlled = new Proxy(db, { get(target, key, receiver) {
      if (key === "$transaction") return <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => db.$transaction((tx) => work(new Proxy(tx, { get(transaction, name, transactionReceiver) {
        if (mode === "stale" && name === "analysis") return new Proxy(tx.analysis, { get(delegate, method, delegateReceiver) {
          if (method === "deleteMany") return async () => ({ count: 0 }); return Reflect.get(delegate, method, delegateReceiver);
        } });
        if (mode === "audit" && name === "auditEvent") return new Proxy(tx.auditEvent, { get(delegate, method, delegateReceiver) {
          if (method === "create") return async () => { throw new Error("private audit failure"); }; return Reflect.get(delegate, method, delegateReceiver);
        } });
        return Reflect.get(transaction, name, transactionReceiver);
      } })));
      return Reflect.get(target, key, receiver);
    } });
    await assert.rejects(createAnalysisService(controlled).delete(f.user.id, row.id)); assert(await db.analysis.findUnique({ where: { id: row.id } }));
  }
  await service.delete(f.user.id, row.id); assert(await db.imageAsset.findUnique({ where: { id: f.image.id } }));
  assert.equal((await api("analysisDelete", request({}, f.cookie), row.id)).status, 404);
});

test("a concurrent lifecycle claim cannot leave an active record deleted", async () => {
  const f = await fixture(); const row = await service.create(f.user.id, { imageAssetId: f.image.id }); const second = createDatabaseClient(config.databaseUrl);
  const model = await createModelMetadataService(db).register({ name: randomUUID(), version: "fixture", preprocessingVersion: "fixture", classMapping: ["0", "1", "2", "3", "4"] });
  try {
    const results = await Promise.allSettled([service.delete(f.user.id, row.id), createAnalysisLifecycleService(second).transition(f.user.id, row.id, { to: "QUEUED", expectedRevision: 0, modelMetadataId: model.id })]);
    const current = await db.analysis.findUnique({ where: { id: row.id } });
    if (results[1].status === "fulfilled") { assert(current); assert.equal(current.status, "QUEUED"); assert.equal(results[0].status, "rejected"); }
    if (results[0].status === "fulfilled") assert.equal(current, null);
    assert(await db.imageAsset.findUnique({ where: { id: f.image.id } }));
  } finally { await second.$disconnect(); }
});
