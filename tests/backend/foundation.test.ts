import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getBackendConfig } from "../../config/backend";
import { createDatabaseClient } from "../../src/server/db/client";
import { createAnalysisService } from "../../src/server/services/analyses";
import { checkDatabaseHealth } from "../../src/server/services/health";
import { createStorageKey, initializePrivateStorage, resolveStorageKey } from "../../src/server/storage/local";
import { createAnalysisSchema, imageMetadataSchema, predictionSchema, sessionMetadataSchema, userProfileSchema } from "../../src/server/validation/models";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-backend-"));
const environment = { ...process.env, DATABASE_URL: `file:${path.join(directory, "test.db")}`, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") };
const config = getBackendConfig(environment);
const database = createDatabaseClient(config.databaseUrl);
const analyses = createAnalysisService(database);
let ownerId: string;
let otherOwnerId: string;
let imageId: string;

before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: environment, stdio: "pipe" });
  // A repeated deployment must be safe and leave the same schema in place.
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: environment, stdio: "pipe" });
  const owner = await database.user.create({ data: userProfileSchema.parse({ email: " OWNER@example.com ", displayName: "Researcher" }) });
  const other = await database.user.create({ data: { email: "other@example.com", displayName: "Other researcher" } });
  ownerId = owner.id;
  otherOwnerId = other.id;
  const image = await database.imageAsset.create({ data: {
    ownerId,
    storageKey: createStorageKey("image/png"),
    ...imageMetadataSchema.parse({ originalName: "test.png", mimeType: "image/png", byteSize: 100, width: 32, height: 32 }),
  } });
  imageId = image.id;
});

after(async () => {
  await database.$disconnect();
  await rm(directory, { recursive: true, force: true });
});

test("fresh migrations create all models, enforce unique emails, and persist timestamps", async () => {
  const user = await database.user.findUniqueOrThrow({ where: { id: ownerId } });
  assert.equal(user.email, "owner@example.com");
  assert.equal(user.passwordHash, null);
  assert(user.createdAt instanceof Date && user.updatedAt instanceof Date);
  await assert.rejects(database.user.create({ data: { email: user.email, displayName: "Duplicate" } }));
  assert.equal(await database.session.count(), 0);
  assert.equal(await database.imageAsset.count(), 1);
});

test("analysis creation persists an owned awaiting record with every prediction absent", async () => {
  const record = await analyses.create(ownerId, { imageAssetId: imageId, subjectRef: " RESEARCH-001 " });
  assert.equal(record.ownerId, ownerId);
  assert.equal(record.subjectRef, "RESEARCH-001");
  assert.equal(record.status, "AWAITING_MODEL");
  for (const field of ["grade", "confidence", "probabilities", "modelVersion", "failureMessage", "startedAt", "completedAt"] as const) assert.equal(record[field], null);
  assert.equal((await analyses.findById(ownerId, record.id))?.id, record.id);
  assert.equal(await analyses.findById(otherOwnerId, record.id), null);
  assert.equal(await analyses.findById(ownerId, "missing"), null);
  await assert.rejects(analyses.create(otherOwnerId, { imageAssetId: imageId }), /record is unavailable/);
  await assert.rejects(analyses.create(ownerId, { imageAssetId: imageId, status: "COMPLETED", grade: 0 }));
});

test("database foreign keys prevent orphan or cross-owner records and unsafe deletes", async () => {
  await assert.rejects(database.analysis.create({ data: { ownerId: otherOwnerId, imageAssetId: imageId } }));
  await assert.rejects(database.analysis.create({ data: { ownerId, imageAssetId: "missing" } }));
  await assert.rejects(database.imageAsset.delete({ where: { id: imageId } }));
  await assert.rejects(database.user.delete({ where: { id: ownerId } }));
});

test("all statuses allow null predictions and SQL checks reject invalid scalar outputs", async () => {
  for (const status of ["AWAITING_MODEL", "QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const) {
    const record = await database.analysis.create({ data: { ownerId, imageAssetId: imageId, status } });
    assert.equal(record.grade, null);
    assert.equal(record.probabilities, null);
  }
  const record = await analyses.create(ownerId, { imageAssetId: imageId });
  await assert.rejects(database.$executeRaw`UPDATE "Analysis" SET "status" = 'BOGUS' WHERE "id" = ${record.id}`);
  await assert.rejects(database.$executeRaw`UPDATE "Analysis" SET "grade" = 5 WHERE "id" = ${record.id}`);
  await assert.rejects(database.$executeRaw`UPDATE "Analysis" SET "confidence" = 1.1 WHERE "id" = ${record.id}`);
  await database.analysis.update({ where: { id: record.id }, data: { grade: 0, confidence: 0, probabilities: [1, 0, 0, 0, 0] } });
  assert.deepEqual((await analyses.findById(ownerId, record.id))?.probabilities, [1, 0, 0, 0, 0]);
});

test("sessions store unique hashes and cascade when an otherwise unreferenced user is removed", async () => {
  const user = await database.user.create({ data: { email: "session@example.com", displayName: "Session test" } });
  const session = sessionMetadataSchema.parse({ tokenHash: "a".repeat(64), expiresAt: new Date(Date.now() + 60_000) });
  await database.session.create({ data: { userId: user.id, ...session } });
  await assert.rejects(database.session.create({ data: { userId: user.id, ...session } }));
  await database.user.delete({ where: { id: user.id } });
  assert.equal(await database.session.count({ where: { userId: user.id } }), 0);
});

test("validation rejects invalid metadata, predictions, and caller-controlled analysis fields", () => {
  const metadata = { originalName: "test.png", mimeType: "image/png", byteSize: 1, width: 32, height: 32 };
  for (const invalid of [{ byteSize: 0 }, { byteSize: 128 * 1024 * 1024 + 1 }, { mimeType: "image/gif" }, { width: -1 }, { width: 8193 }, { width: 5001, height: 5000 }]) {
    assert.equal(imageMetadataSchema.safeParse({ ...metadata, ...invalid }).success, false);
  }
  const prediction = { grade: 0, confidence: 1, probabilities: [1, 0, 0, 0, 0], modelVersion: "test-only" };
  assert.equal(predictionSchema.safeParse(prediction).success, true);
  for (const invalid of [{ grade: 5 }, { confidence: Number.NaN }, { probabilities: [0.5, 0.5] }, { probabilities: [0.5, 0, 0, 0, 0] }]) {
    assert.equal(predictionSchema.safeParse({ ...prediction, ...invalid }).success, false);
  }
  assert.equal(predictionSchema.safeParse({ grade: null, confidence: null, probabilities: null, modelVersion: null }).success, true);
  assert.equal(createAnalysisSchema.safeParse({ imageAssetId: imageId, ownerId }).success, false);
  assert.equal(sessionMetadataSchema.safeParse({ tokenHash: "raw-token", expiresAt: new Date() }).success, false);
});

test("storage stays private and accepts only generated flat keys", async () => {
  await initializePrivateStorage(config);
  const key = createStorageKey("image/png");
  assert.equal(path.dirname(resolveStorageKey(key, config)), config.uploadDirectory);
  for (const invalid of ["../test.png", "/test.png", "nested/test.png", "..\\test.png", "test.png"]) {
    assert.throws(() => resolveStorageKey(invalid, config));
  }
  assert.throws(() => getBackendConfig({ ...environment, PRIVATE_UPLOAD_DIR: "public/uploads" }));
  assert.throws(() => getBackendConfig({ ...environment, DATABASE_URL: "file:./public/data.db" }));
  assert.throws(() => getBackendConfig({ ...environment, DATABASE_URL: "https://example.com/db" }));
  assert.throws(() => getBackendConfig({ ...environment, DATABASE_URL: "file::memory:" }));
  const relative = getBackendConfig({ DATABASE_URL: "file:./.data/test.db", PRIVATE_UPLOAD_DIR: ".data/uploads" }, directory);
  assert.equal(relative.databasePath, path.join(directory, ".data/test.db"));
  const symlinkDirectory = path.join(directory, "linked-uploads");
  await symlink(config.uploadDirectory, symlinkDirectory);
  await assert.rejects(initializePrivateStorage({ ...config, uploadDirectory: symlinkDirectory, publicDirectory: config.uploadDirectory }), /public assets/);
});

test("health reports actual connectivity and never serializes private diagnostics", async () => {
  const healthy = await checkDatabaseHealth(() => database.$queryRaw`SELECT 1`);
  assert.deepEqual(healthy, { httpStatus: 200, body: { status: "ok", database: "connected" } });
  const failed = await checkDatabaseHealth(async () => { throw new Error("secret-token file:/private/database.db"); });
  assert.deepEqual(failed, { httpStatus: 503, body: { status: "error", database: "unavailable" } });
  const inaccessible = createDatabaseClient(`file:${path.join(directory, "missing", "db.sqlite")}`);
  try {
    assert.equal((await checkDatabaseHealth(() => inaccessible.$queryRaw`SELECT 1`)).httpStatus, 503);
  } finally {
    await inaccessible.$disconnect();
  }
});
