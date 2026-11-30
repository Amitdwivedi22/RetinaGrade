import type { ApiLogEntry } from "../../src/server/http/context";
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, readdir, readFile, writeFile, utimes, symlink, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createDatabaseClient } from "../../src/server/db/client";
import { getBackendConfig } from "../../config/backend";
import { getAuthConfig } from "../../src/server/auth/config";
import { newSessionToken, tokenHash } from "../../src/server/auth/sessions";
import { createRecordsApi } from "../../src/server/records/http";
import { createLocalStorage, createStorageKey, resolveStorageKey } from "../../src/server/storage/local";
import { retryFileDeletions, reconcileStorage, reconcileOffline } from "../../src/server/storage/cleanup";
import { IMAGE_LIMITS, UPLOAD_CONFIG } from "../../src/lib/upload/config";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-records-"));
const environment = { ...process.env, DATABASE_URL: `file:${path.join(directory, "test.db")}`, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") };
const config = getBackendConfig(environment);
const database = createDatabaseClient(config.databaseUrl);
const storage = createLocalStorage(config);
const origin = "http://localhost:3000";
const authConfig = () => getAuthConfig({ APP_ORIGIN: origin });
const events: ApiLogEntry[] = [];
const api = createRecordsApi({ database, storage, config: authConfig, log: (event) => events.push(event) });
let ownerId: string;
let cookie: string;
let otherCookie: string;
let png: Buffer;
let jpeg: Buffer;
const headers = (session = cookie) => ({ Cookie: session, Origin: origin, "X-CSRF-Protection": "1" });
function upload(bytes: Buffer | ReadableStream<Uint8Array>, mime = "image/png", extra = {}, session = cookie) {
  return new Request(`${origin}/api/images`, { method: "POST", headers: { ...headers(session), "Content-Type": mime, ...extra }, body: bytes as BodyInit, duplex: "half" } as RequestInit);
}
function request(route: string, method = "GET", body?: unknown, session = cookie, extra = {}) {
  return new Request(`${origin}${route}`, { method, headers: { ...headers(session), "Content-Type": "application/json", ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
async function image() {
  const response = await api("imageUpload", upload(png));
  assert.equal(response.status, 201, await response.clone().text());
  return (await response.json()).image;
}
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: environment, stdio: "pipe" });
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: environment, stdio: "pipe" });
  const owner = await database.user.create({ data: { email: "owner@records.example", displayName: "Owner" } });
  const other = await database.user.create({ data: { email: "other@records.example", displayName: "Other" } });
  ownerId = owner.id;
  for (const [user, assign] of [[owner, (value: string) => { cookie = value; }], [other, (value: string) => { otherCookie = value; }]] as const) {
    const token = newSessionToken();
    await database.session.create({ data: { userId: user.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 3600000) } });
    assign(`${authConfig().cookieName}=${token}`);
  }
  png = await sharp({ create: { width: 30, height: 20, channels: 4, background: "red" } }).png().toBuffer();
  jpeg = await sharp({ create: { width: 30, height: 20, channels: 3, background: "blue" } }).jpeg().withMetadata({ orientation: 6 }).withExif({ IFD0: { Artist: "private person" } }).toBuffer();
  assert.equal((await sharp(jpeg).metadata()).orientation, 6);
});
after(async () => { await database.$disconnect(); await rm(directory, { recursive: true, force: true }); });

test("PNG/JPEG uploads are fully normalized, private, metadata-free, and generated-name only", async () => {
  for (const [bytes, mime] of [[png, "image/png"], [jpeg, "image/jpeg"]] as const) {
    const response = await api("imageUpload", upload(bytes, mime));
    assert.equal(response.status, 201);
    const { image } = await response.json();
    const record = await database.imageAsset.findUniqueOrThrow({ where: { id: image.id } });
    assert.equal(record.ownerId, ownerId);
    assert.match(record.storageKey, /^[a-f0-9-]{36}\.png$/);
    assert.equal(image.storageKey, undefined);
    assert.equal(image.ownerId, undefined);
    assert.equal(record.originalName, record.storageKey);
    const metadata = await sharp(resolveStorageKey(record.storageKey, config)).metadata();
    assert.equal(metadata.format, "png");
    assert.equal(metadata.exif, undefined); assert.equal(metadata.xmp, undefined); assert.equal(metadata.icc, undefined);
    assert.equal(metadata.width, mime === "image/jpeg" ? 20 : 30);
    assert.equal(metadata.height, mime === "image/jpeg" ? 30 : 20);
    assert.equal((await stat(resolveStorageKey(record.storageKey, config))).mode & 0o777, 0o600);
    const served = await api("imageFile", request(`/api/images/${image.id}/file`), image.id);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get("cache-control"), "private, no-store");
    assert.equal(served.headers.get("vary"), "Cookie");
    assert.equal(served.headers.get("x-content-type-options"), "nosniff");
    assert.equal(served.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(served.headers.get("content-type"), "image/png");
    const servedBytes = Buffer.from(await served.arrayBuffer());
    assert.equal(servedBytes.length, image.byteSize);
    assert(!servedBytes.includes(Buffer.from("private person")));
  }
  assert(!(await readdir(config.uploadDirectory)).some((name) => name.startsWith(".tmp-")));
});

test("rejected inputs leave neither records nor temporary files", async () => {
  const before = await database.imageAsset.count();
  for (const [bytes, mime, status] of [
    [Buffer.alloc(0), "image/png", 422], [Buffer.from("not an image"), "image/png", 422],
    [png, "image/jpeg", 422], [png, "image/svg+xml", 415],
    [png.subarray(0, png.length - 10), "image/png", 422], [jpeg.subarray(0, jpeg.length - 25), "image/jpeg", 422],
  ] as const) assert.equal((await api("imageUpload", upload(bytes, mime))).status, status);
  assert.equal(await database.imageAsset.count(), before);
  assert(!(await readdir(config.uploadDirectory)).some((name) => name.startsWith(".tmp-")));
});

// Patch a small PNG's IHDR with correct CRC, without allocating huge pixel buffers.
function crc32(bytes: Buffer) { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }
function dimensions(width: number, height: number) { const bytes = Buffer.from(png); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20); bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29); return bytes; }
test("dimension and pixel-count limits reject before full pixel decode", async () => {
  for (const bytes of [dimensions(8193, 1), dimensions(5001, 5000)]) assert.equal((await api("imageUpload", upload(bytes))).status, 422);
});
test("animated PNG is rejected even when the decoder could load a default frame", async () => {
  const chunk = Buffer.alloc(20); chunk.writeUInt32BE(8, 0); chunk.write("acTL", 4); chunk.writeUInt32BE(2, 8); chunk.writeUInt32BE(crc32(chunk.subarray(4, 16)), 16);
  const animated = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  const response = await api("imageUpload", upload(animated)); assert.equal(response.status, 422); assert.equal((await response.json()).error.code, "ANIMATION_UNSUPPORTED");
});
test("claimed and actual request byte limits are enforced with cleanup", async () => {
  assert.equal((await api("imageUpload", upload(png, "image/png", { "Content-Length": String(UPLOAD_CONFIG.maxSizeBytes + 1) }))).status, 413);
  let chunks = 0;
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { if (chunks++ < 11) controller.enqueue(new Uint8Array(1024 * 1024)); else controller.close(); } });
  assert.equal((await api("imageUpload", upload(stream))).status, 413);
  assert(!(await readdir(config.uploadDirectory)).some((name) => name.startsWith(".tmp-")));
});
test("anonymous, expired, and cross-user access is denied for every operation", async () => {
  const saved = await image();
  const created = await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id }));
  const analysisId = (await created.json()).analysis.id;
  for (const session of ["", `${authConfig().cookieName}=invalid`]) {
    for (const operation of ["imageList", "imageGet", "imageFile", "imageDelete", "analysisList", "analysisGet", "analysisDelete", "analysisCreate", "imageUpload", "dashboardSummary", "model"] as const) {
      const response = await api(operation, operation === "imageUpload" ? upload(png, "image/png", {}, session) : request("/api/records", operation.endsWith("Delete") ? "DELETE" : operation === "analysisCreate" ? "POST" : "GET", undefined, session), operation.startsWith("image") ? saved.id : analysisId);
      assert.equal(response.status, 401);
    }
  }
  const foreignFile = await api("imageFile", request("/file", "GET", undefined, otherCookie), saved.id);
  const missingFile = await api("imageFile", request("/file", "GET", undefined, otherCookie), "missing");
  assert.equal(foreignFile.status, 404);
  const foreignError = (await foreignFile.json()).error;
  const missingError = (await missingFile.json()).error;
  assert.equal(foreignError.requestId, foreignFile.headers.get("x-request-id"));
  assert.equal(missingError.requestId, missingFile.headers.get("x-request-id"));
  assert.notEqual(foreignError.requestId, missingError.requestId);
  assert.deepEqual({ code: foreignError.code, message: foreignError.message }, { code: missingError.code, message: missingError.message });
  for (const [operation, id] of [["imageGet", saved.id], ["imageDelete", saved.id], ["analysisGet", analysisId], ["analysisDelete", analysisId]] as const) assert.equal((await api(operation, request("/record", operation.endsWith("Delete") ? "DELETE" : "GET", undefined, otherCookie), id)).status, 404);
  assert.equal((await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id }, otherCookie))).status, 404);
  for (const op of ["imageList", "analysisList"] as const) assert.equal((await (await api(op, request("/list", "GET", undefined, otherCookie))).json()).total, 0);
  const token = newSessionToken(); await database.session.create({ data: { userId: ownerId, tokenHash: tokenHash(token), expiresAt: new Date(0) } });
  assert.equal((await api("imageList", request("/images", "GET", undefined, `${authConfig().cookieName}=${token}`))).status, 401);
});

async function isolatedAccount() {
  const user = await database.user.create({ data: { email: `${randomUUID()}@integration.example`, displayName: "Integration account" } });
  const token = newSessionToken();
  await database.session.create({ data: { userId: user.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 3600000) } });
  return { user, token, cookie: `${authConfig().cookieName}=${token}` };
}

test("dashboard counts, empty states and recent records reflect only the signed-in owner's database", async () => {
  const account = await isolatedAccount();
  async function summary() {
    const response = await api("dashboardSummary", request("/api/dashboard/summary", "GET", undefined, account.cookie));
    assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store"); assert.equal(response.headers.get("vary"), "Cookie");
    return (await response.json()).summary;
  }
  assert.deepEqual(await summary(), { pendingCount: 0, predictionCount: 0, gradeCounts: [0, 0, 0, 0, 0], imageCount: 0, analysisCount: 0, statusCounts: { AWAITING_MODEL: 0, QUEUED: 0, PROCESSING: 0, COMPLETED: 0, FAILED: 0 }, recentAnalyses: [] });
  const saved = (await (await api("imageUpload", upload(png, "image/png", {}, account.cookie))).json()).image;
  assert.equal((await summary()).imageCount, 1); assert.equal((await summary()).analysisCount, 0);
  const ids: string[] = [];
  for (let index = 0; index < 7; index++) {
    const { analysis } = await (await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id, subjectRef: `OWNED-${index}` }, account.cookie))).json();
    ids.push(analysis.id);
  }
  // Controlled statuses test aggregation without manufacturing any predictions.
  await database.analysis.update({ where: { id: ids[0] }, data: { status: "PROCESSING" } });
  await database.analysis.update({ where: { id: ids[1] }, data: { status: "COMPLETED" } });
  await database.analysis.update({ where: { id: ids[2] }, data: { status: "FAILED" } });
  await database.analysis.updateMany({ where: { ownerId: account.user.id }, data: { createdAt: new Date("2026-01-01T00:00:00Z") } });
  const result = await summary();
  assert.equal(result.analysisCount, 7); assert.equal(result.imageCount, 1);
  assert.deepEqual(result.statusCounts, { AWAITING_MODEL: 4, QUEUED: 0, PROCESSING: 1, COMPLETED: 1, FAILED: 1 });
  assert.deepEqual(result.recentAnalyses.map((row: { id: string }) => row.id), [...ids].sort().reverse().slice(0, 5));
  assert(!JSON.stringify(result).includes("storageKey")); assert(!JSON.stringify(result).includes("ownerId"));
  await api("analysisDelete", request("/record", "DELETE", undefined, account.cookie), ids[6]);
  assert.equal((await summary()).analysisCount, 6);
});

test("model API is authenticated, honest about unavailable capabilities, and rejects expired sessions", async () => {
  const account = await isolatedAccount();
  const response = await api("model", request("/api/model", "GET", undefined, account.cookie));
  assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { model: { connected: false, message: "Model not connected", version: null, predictionsAvailable: false, heatmapsAvailable: false } });
  await database.session.update({ where: { tokenHash: tokenHash(account.token) }, data: { expiresAt: new Date(0) } });
  for (const operation of ["model", "dashboardSummary", "analysisList"] as const) assert.equal((await api(operation, request("/api/test", "GET", undefined, account.cookie))).status, 401);
});

test("history combines literal case-insensitive search, status, owner scope and deterministic pagination", async () => {
  const account = await isolatedAccount(); const foreign = await isolatedAccount();
  const saved = (await (await api("imageUpload", upload(png, "image/png", {}, account.cookie))).json()).image;
  const foreignImage = (await (await api("imageUpload", upload(png, "image/png", {}, foreign.cookie))).json()).image;
  for (const ref of ["SEARCH_ALPHA_01", "search_beta", "search100%", "unrelated", null]) await api("analysisCreate", request("/analyses", "POST", { imageAssetId: saved.id, ...(ref ? { subjectRef: ref } : {}) }, account.cookie));
  await api("analysisCreate", request("/analyses", "POST", { imageAssetId: foreignImage.id, subjectRef: "SEARCH_ALPHA_FOREIGN" }, foreign.cookie));
  const rows = await database.analysis.findMany({ where: { ownerId: account.user.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  await database.analysis.update({ where: { id: rows.find((row) => row.subjectRef === "search_beta")!.id }, data: { status: "FAILED" } });
  async function list(query: string) { const response = await api("analysisList", request(`/api/analyses?${query}`, "GET", undefined, account.cookie)); assert.equal(response.status, 200); return response.json(); }
  const all = await list("q=SeArCh&pageSize=1"); assert.equal(all.total, 3); assert.equal(all.totalRecords, 5); assert.equal(all.pageCount, 3); assert.equal(all.items.length, 1);
  const second = await list("q=SeArCh&pageSize=1&page=2"); assert.notEqual(second.items[0].id, all.items[0].id);
  const failed = await list("q=search&status=FAILED"); assert.equal(failed.total, 1); assert.equal(failed.items[0].subjectRef, "search_beta");
  assert.equal((await list("q=%25")).total, 1); assert.equal((await list("q=_")).total, 2);
  const matchId = await list(`q=${rows[0].id.toUpperCase()}`); assert.equal(matchId.total, 1); assert.equal(matchId.items[0].id, rows[0].id);
  const none = await list("q=not-present&page=999"); assert.equal(none.page, 1); assert.equal(none.pageCount, 1); assert.equal(none.totalRecords, 5); assert.equal(none.total, 0);
  const last = await list("q=search&pageSize=1&page=999"); assert.equal(last.page, 3);
  assert.equal((await list("q=%27%20OR%201%3D1--")).total, 0);
  for (const query of ["status=queued", "status=INVALID", "q=" + "a".repeat(129), "grade=0", "page=1&page=2"]) assert.equal((await api("analysisList", request(`/api/analyses?${query}`, "GET", undefined, account.cookie))).status, 400);
});

test("deleting the final matching record clamps history and updates dashboard without deleting its image", async () => {
  const account = await isolatedAccount();
  const saved = (await (await api("imageUpload", upload(png, "image/png", {}, account.cookie))).json()).image;
  const ids: string[] = [];
  for (let index = 0; index < 2; index++) ids.push((await (await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id }, account.cookie))).json()).analysis.id);
  const page = await (await api("analysisList", request("/api/analyses?page=2&pageSize=1", "GET", undefined, account.cookie))).json();
  assert.equal(page.page, 2);
  await api("analysisDelete", request("/record", "DELETE", undefined, account.cookie), page.items[0].id);
  const clamped = await (await api("analysisList", request("/api/analyses?page=2&pageSize=1", "GET", undefined, account.cookie))).json(); assert.equal(clamped.page, 1); assert.equal(clamped.total, 1);
  await api("analysisDelete", request("/record", "DELETE", undefined, account.cookie), clamped.items[0].id);
  const summary = await (await api("dashboardSummary", request("/summary", "GET", undefined, account.cookie))).json(); assert.equal(summary.summary.analysisCount, 0); assert.equal(summary.summary.imageCount, 1);
  await api("imageDelete", request("/image", "DELETE", undefined, account.cookie), saved.id);
  const empty = await (await api("dashboardSummary", request("/summary", "GET", undefined, account.cookie))).json(); assert.equal(empty.summary.imageCount, 0);
});

test("dashboard database failures produce a sanitized error instead of fabricated zero counts", async () => {
  const broken = new Proxy(database, { get(target, key, receiver) { if (key === "$transaction") return async () => { throw new Error("private database connection diagnostic"); }; return Reflect.get(target, key, receiver); } });
  const failures: ApiLogEntry[] = [];
  const failing = createRecordsApi({ database: broken, storage, config: authConfig, log: (event) => failures.push(event) });
  const response = await failing("dashboardSummary", request("/api/dashboard/summary")); assert.equal(response.status, 503);
  const body = await response.text(); assert(!body.includes("diagnostic")); assert(!body.includes("imageCount")); assert.deepEqual(failures.map((entry) => entry.event), ["records_dashboardSummary_unavailable"]);
});
test("all mutations require same-origin CSRF protection", async () => {
  for (const operation of ["imageUpload", "imageDelete", "analysisCreate", "analysisDelete"] as const) {
    for (const overrides of [{ Origin: "https://evil.example" }, { "X-CSRF-Protection": "" }, { "Sec-Fetch-Site": "cross-site" }]) {
      assert.equal((await api(operation, request("/record", operation.endsWith("Delete") ? "DELETE" : "POST", {}, cookie, overrides), "missing")).status, 403);
    }
  }
});
test("analysis creation is awaiting-model, nullable, strict, and retry-safe", async () => {
  const saved = await image();
  const payload = { imageAssetId: saved.id, subjectRef: " RESEARCH-001 ", clientRequestId: randomUUID() };
  const first = await api("analysisCreate", request("/api/analyses", "POST", payload)); assert.equal(first.status, 201);
  const { analysis } = await first.json();
  assert.equal(analysis.status, "AWAITING_MODEL"); assert.equal(analysis.grade, null); assert.equal(analysis.confidence, null); assert.equal(analysis.probabilities, null);
  const row = await database.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
  assert.equal(row.modelVersion, null); assert.equal(row.startedAt, null); assert.equal(row.completedAt, null);
  assert.equal(analysis.subjectRef, "RESEARCH-001");
  const replay = await api("analysisCreate", request("/api/analyses", "POST", payload)); assert.equal((await replay.json()).analysis.id, analysis.id);
  assert.equal((await api("analysisCreate", request("/api/analyses", "POST", { ...payload, subjectRef: "changed" }))).status, 409);
  for (const extra of [{ status: "COMPLETED" }, { grade: 4 }, { confidence: 0.9 }, { ownerId: "other" }]) assert.equal((await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id, ...extra }))).status, 400);
  const detail = await api("analysisGet", request("/record"), analysis.id); assert.equal((await detail.json()).analysis.id, analysis.id);
});
test("deletion conflicts preserve dependencies; analysis deletion retains source", async () => {
  const saved = await image();
  const { analysis } = await (await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id }))).json();
  assert.equal((await api("imageDelete", request("/image", "DELETE"), saved.id)).status, 409);
  assert.equal((await api("analysisDelete", request("/analysis", "DELETE"), analysis.id)).status, 204);
  assert.equal((await api("analysisGet", request("/analysis"), analysis.id)).status, 404);
  const file = await api("imageFile", request("/file"), saved.id); assert.equal(file.status, 200); await file.arrayBuffer();
  const row = await database.imageAsset.findUniqueOrThrow({ where: { id: saved.id } });
  assert.equal((await api("imageDelete", request("/image", "DELETE"), saved.id)).status, 204);
  await assert.rejects(readFile(resolveStorageKey(row.storageKey, config)), { code: "ENOENT" });
  assert.equal((await api("imageFile", request("/file"), saved.id)).status, 404);
  assert.equal((await api("imageDelete", request("/image", "DELETE"), saved.id)).status, 404);
});
test("concurrent record retries and create/delete races preserve ownership and foreign keys", async () => {
  const saved = await image(); const payload = { imageAssetId: saved.id, clientRequestId: randomUUID() };
  const attempts = await Promise.all([api("analysisCreate", request("/analyses", "POST", payload)), api("analysisCreate", request("/analyses", "POST", payload))]);
  for (const result of attempts) assert([201, 503].includes(result.status));
  const retry = await api("analysisCreate", request("/analyses", "POST", payload)); assert.equal(retry.status, 201);
  assert.equal(await database.analysis.count({ where: { ownerId, clientRequestId: payload.clientRequestId } }), 1);
  const racing = await image();
  const results = await Promise.all([api("analysisCreate", request("/analyses", "POST", { imageAssetId: racing.id })), api("imageDelete", request("/image", "DELETE"), racing.id)]);
  for (const result of results) assert([201, 204, 404, 409, 503].includes(result.status));
  const count = await database.analysis.count({ where: { imageAssetId: racing.id } });
  if (count) assert(await database.imageAsset.findUnique({ where: { id: racing.id } }));
  assert.equal(await database.$queryRawUnsafe('SELECT COUNT(*) AS count FROM "Analysis" a LEFT JOIN "ImageAsset" i ON a."imageAssetId" = i.id WHERE i.id IS NULL').then((rows) => Number((rows as { count: number }[])[0].count)), 0);
});
test("failed file deletion is durable and revokes access before cleanup retry", async () => {
  const saved = await image();
  const failing = createRecordsApi({ database, config: authConfig, storage: { ...storage, remove: async () => { throw new Error("sensitive storage path"); } } });
  const response = await failing("imageDelete", request("/image", "DELETE"), saved.id);
  assert.equal(response.status, 202); assert.equal((await response.json()).deletionPending, true);
  assert.equal((await api("imageFile", request("/file"), saved.id)).status, 404);
  assert.equal(await database.fileDeletion.count(), 1);
  const result = await retryFileDeletions(database, storage); assert.equal(result.removed, 1); assert.equal(result.remaining, 0);
  assert.equal((await retryFileDeletions(database, storage)).removed, 0);
});
test("storage and database failures clean staged/published files and return sanitized errors", async () => {
  const before = (await readdir(config.uploadDirectory)).sort();
  const failedPublish = createRecordsApi({ database, config: authConfig, log: (event) => events.push(event), storage: { ...storage, publish: async () => { throw new Error("secret filesystem path"); } } });
  const response = await failedPublish("imageUpload", upload(png)); assert.equal(response.status, 503); assert(!(await response.text()).includes("secret"));
  // Force a real foreign-key failure after successful file publication.
  const { createImageService } = await import("../../src/server/services/images");
  await assert.rejects(createImageService(database, storage).upload("nonexistent-owner", upload(png)));
  assert.deepEqual((await readdir(config.uploadDirectory)).sort(), before);
  assert(events.every((entry) => /^[a-zA-Z_]+$/.test(entry.event)));
});
test("missing and symlinked stored files are unavailable without leaking paths", async () => {
  const saved = await image(); const row = await database.imageAsset.findUniqueOrThrow({ where: { id: saved.id } });
  await rm(resolveStorageKey(row.storageKey, config));
  const missing = await api("imageFile", request("/file"), saved.id); assert.equal(missing.status, 503); assert(!(await missing.text()).includes(directory));
  await symlink(path.join(directory, "outside"), resolveStorageKey(row.storageKey, config));
  await writeFile(path.join(directory, "outside"), "private target");
  const response = await api("imageFile", request("/file"), saved.id); assert.equal(response.status, 503); assert(!(await response.text()).includes("private target"));
});
test("pagination is bounded and does not expose storage paths or ownership", async () => {
  for (const operation of ["imageList", "analysisList"] as const) {
    const response = await api(operation, request("/list?page=1&pageSize=2")); const body = await response.json(); assert.equal(body.items.length, 2); assert.equal(body.pageSize, 2);
    const json = JSON.stringify(body); assert(!json.includes("storageKey")); assert(!json.includes("ownerId")); assert(!json.includes(directory));
    for (const query of ["?page=0", "?pageSize=101", "?unknown=1"]) assert.equal((await api(operation, request(`/list${query}`))).status, 400);
  }
});
test("parameter and filter failures use correlated errors while DTOs retain only public fields", async () => {
  for (const id of [" ", "x".repeat(129)]) {
    const response = await api("analysisGet", request("/api/analyses/invalid"), Promise.resolve({ id }));
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.error.code, "INVALID_INPUT");
    assert.equal(body.error.requestId, response.headers.get("x-request-id"));
  }
  for (const query of ["?page=1&page=2", "?page=100001", "?status=queued", `?q=${"x".repeat(129)}`]) {
    const response = await api("analysisList", request(`/api/analyses${query}`));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.requestId, response.headers.get("x-request-id"));
  }
  const saved = await image();
  assert.deepEqual(Object.keys(saved).sort(), ["id", "filename", "mimeType", "byteSize", "width", "height", "createdAt", "analysisCount"].sort());
  const response = await api("analysisCreate", request("/api/analyses", "POST", { imageAssetId: saved.id }));
  const { analysis } = await response.json();
  assert.deepEqual(Object.keys(analysis).sort(), ["id", "imageAssetId", "subjectRef", "status", "failureCode", "grade", "confidence", "probabilities", "createdAt", "image"].sort());
  assert.equal(analysis.status, "AWAITING_MODEL");
  assert.equal(analysis.grade, null);
  assert.equal(analysis.confidence, null);
  assert.equal(analysis.probabilities, null);
});
test("offline reconciliation removes only stale unreferenced files and temporary files", async () => {
  const stale = Date.now() - 25 * 3600000;
  const key = createStorageKey("image/png"); const recentKey = createStorageKey("image/png");
  await mkdir(config.uploadDirectory, { recursive: true });
  await writeFile(resolveStorageKey(key, config), png); await utimes(resolveStorageKey(key, config), new Date(stale), new Date(stale));
  await writeFile(resolveStorageKey(recentKey, config), png);
  const temporary = await storage.temporary(); await utimes(temporary.path, new Date(stale), new Date(stale));
  const saved = await image(); const row = await database.imageAsset.findUniqueOrThrow({ where: { id: saved.id } }); await utimes(resolveStorageKey(row.storageKey, config), new Date(stale), new Date(stale));
  const dry = await reconcileOffline(database, config); assert.equal(dry.removedObjects + dry.removedTemporary, 0);
  const applied = await reconcileStorage(database, storage, { offline: true, apply: true });
  assert.equal(applied.removedObjects + applied.removedTemporary, 2);
  await assert.rejects(readFile(resolveStorageKey(key, config)), { code: "ENOENT" });
  assert((await readFile(resolveStorageKey(recentKey, config))).length);
  assert((await readFile(resolveStorageKey(row.storageKey, config))).length);
});
test("concurrent upload capacity is bounded and aborted readers release staging files", async () => {
  const controllers: ReadableStreamDefaultController<Uint8Array>[] = [];
  const pending = Array.from({ length: IMAGE_LIMITS.concurrentUploads }, () => api("imageUpload", upload(new ReadableStream({ start(controller) { controllers.push(controller); } }))));
  // Wait until the streams have reached staging rather than using a fixed delay.
  for (let i = 0; i < 100 && (await readdir(config.uploadDirectory)).filter((name) => name.startsWith(".tmp-")).length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await api("imageUpload", upload(png))).status, 429);
  for (const controller of controllers) controller.error(new Error("client aborted"));
  await Promise.all(pending);
  assert(!(await readdir(config.uploadDirectory)).some((name) => name.startsWith(".tmp-")));
  assert.equal((await api("imageUpload", upload(png))).status, 201);
});

test("image history scopes counts, filters and pages to the requested owned image", async () => {
  const first = await image();
  const second = await image();
  const list = async (suffix: string) => (await api("analysisList", request("/analyses?" + suffix))).json();
  assert.equal((await list("imageAssetId=" + first.id)).totalRecords, 0);
  for (const [imageAssetId, subjectRef] of [[first.id, "one"], [first.id, "two"], [second.id, "one"]]) {
    assert.equal((await api("analysisCreate", request("/analyses", "POST", { imageAssetId, subjectRef }))).status, 201);
  }
  const filtered = await list(`imageAssetId=${first.id}&q=one&status=AWAITING_MODEL`);
  assert.equal(filtered.totalRecords, 2);
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].imageAssetId, first.id);
  const page = await list(`imageAssetId=${first.id}&page=2&pageSize=1&sort=oldest`);
  assert.equal(page.pageCount, 2);
  assert.equal(page.items[0].imageAssetId, first.id);
  assert.equal((await api("analysisList", request("/analyses?imageAssetId="))).status, 400);
  assert.equal((await api("analysisList", request("/analyses?imageAssetId=missing"))).status, 404);
});
