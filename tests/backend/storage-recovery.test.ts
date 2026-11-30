import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, readFile, writeFile, readdir, utimes, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { randomUUID, createHash } from "node:crypto";
import Database from "better-sqlite3";
import sharp from "sharp";
import type { Prisma } from "../../src/generated/prisma/client";
import type { PrivateImageStorage } from "../../src/server/storage/interface";
import { StorageError } from "../../src/server/storage/interface";
import { createDatabaseClient } from "../../src/server/db/client";
import { getBackendConfig } from "../../config/backend";
import { createLocalStorage, resolveStorageKey } from "../../src/server/storage/local";
import { createStorageKey } from "../../src/server/storage/keys";
import { createImageService } from "../../src/server/services/images";
import { createAnalysisService } from "../../src/server/services/analyses";
import { reconcileStorage, retryFileDeletions, type ReconciliationFinding } from "../../src/server/storage/cleanup";
import { createRecordsApi } from "../../src/server/records/http";
import { getAuthConfig } from "../../src/server/auth/config";
import { newSessionToken, tokenHash } from "../../src/server/auth/sessions";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-storage-"));
const config = getBackendConfig({ DATABASE_URL: `file:${path.join(directory, "test.db")}`, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") });
const db = createDatabaseClient(config.databaseUrl); const storage = createLocalStorage(config);
let pixels: Buffer;
const stale = new Date(Date.now() - 25 * 3600000);
const request = (bytes = pixels) => new Request("http://localhost/upload", { method: "POST", headers: { "Content-Type": "image/png" }, body: bytes as BodyInit });
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: config.databaseUrl, PRIVATE_UPLOAD_DIR: config.uploadDirectory }, stdio: "pipe" });
  pixels = await sharp({ create: { width: 3, height: 2, channels: 3, background: "red" } }).png().toBuffer();
});
after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });
async function owner() { return db.user.create({ data: { email: `${randomUUID()}@example.invalid`, displayName: "Private owner" } }); }
async function oldPublication(key: string) {
  await db.uploadPublication.updateMany({ where: { storageKey: key }, data: { createdAt: stale } });
  await utimes(resolveStorageKey(key, config), stale, stale);
}
function failingAudit(unknownOutcome = false) {
  return new Proxy(db, { get(target, key, receiver) {
    if (unknownOutcome && key === "imageAsset") return new Proxy(db.imageAsset, { get(delegate, name, delegateReceiver) {
      if (name === "findUnique") return async () => { throw new Error("private unavailable database"); };
      return Reflect.get(delegate, name, delegateReceiver);
    } });
    if (key === "$transaction") return <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => db.$transaction((tx) => work(new Proxy(tx, { get(transaction, name, transactionReceiver) {
      if (name === "auditEvent") return new Proxy(tx.auditEvent, { get(delegate, method, delegateReceiver) {
        if (method === "create") return async () => { throw new Error("private audit path"); };
        return Reflect.get(delegate, method, delegateReceiver);
      } });
      return Reflect.get(transaction, name, transactionReceiver);
    } })));
    return Reflect.get(target, key, receiver);
  } });
}

test("upload hashes exactly the stored normalized PNG, keeps hashes private and accepts non-retinal imagery", async () => {
  const user = await owner(); const image = await createImageService(db, storage).upload(user.id, request());
  assert.equal(image.checksumSha256, sha(await readFile(resolveStorageKey(image.storageKey, config))));
  assert.equal(image.byteSize, (await readFile(resolveStorageKey(image.storageKey, config))).length);
  assert.equal(await db.uploadPublication.count({ where: { storageKey: image.storageKey } }), 0);
  const token = newSessionToken(); await db.session.create({ data: { userId: user.id, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + 3600000) } });
  const settings = getAuthConfig({ APP_ORIGIN: "http://localhost:3000" });
  const api = createRecordsApi({ database: db, storage, config: () => settings, log: () => {} });
  const response = await api("imageList", new Request("http://localhost:3000/api/images", { headers: { Cookie: `${settings.cookieName}=${token}` } }));
  const body = await response.text(); assert(!body.includes("checksumSha256")); assert(!body.includes(image.checksumSha256!)); assert(!body.includes(config.uploadDirectory));
  const foreign = await owner();
  for (const id of [image.id, "../private", "..%2fprivate", "/etc/passwd", "..\\private"]) {
    const file = await createImageService(db, storage).file(foreign.id, id).catch(() => null); assert.equal(file, null);
  }
});

test("exclusive publication conflicts never overwrite or delete an existing object", async () => {
  const user = await owner(); const key = createStorageKey("image/png");
  await writeFile(resolveStorageKey(key, config), "preserved private bytes", { mode: 0o600 });
  let removals = 0;
  const collision = { ...storage, remove: async (value: string) => { removals++; await storage.remove(value); } };
  await assert.rejects(createImageService(db, collision, () => key).upload(user.id, request()), (e: unknown) => e instanceof StorageError && e.code === "CONFLICT");
  assert.equal(await readFile(resolveStorageKey(key, config), "utf8"), "preserved private bytes"); assert.equal(removals, 0);
  assert.equal(await db.uploadPublication.count({ where: { storageKey: key } }), 0);
});

test("ambiguous publication remains journaled and is recoverable after the offline grace period", async () => {
  const user = await owner(); const key = createStorageKey("image/png");
  const ambiguous: PrivateImageStorage = { ...storage, publish: async (file, objectKey) => { await storage.publish(file, objectKey); throw new StorageError("UNAVAILABLE"); } };
  await assert.rejects(createImageService(db, ambiguous, () => key).upload(user.id, request()));
  assert.equal(await db.uploadPublication.count({ where: { storageKey: key } }), 1); assert(await storage.stat(key));
  await oldPublication(key);
  const dry = await reconcileStorage(db, storage); assert.equal(dry.removedObjects, 0); assert(await storage.stat(key));
  const applied = await reconcileStorage(db, storage, { offline: true, apply: true });
  assert(applied.clearedPublications >= 1); assert.equal(await storage.stat(key), null); assert.equal(await db.uploadPublication.count({ where: { storageKey: key } }), 0);
});

test("failed compensation preserves its journal and an uncertain database outcome never removes a published object", async () => {
  for (const uncertain of [false, true]) {
    const user = await owner(); const key = createStorageKey("image/png"); let removed = 0;
    const failing = { ...storage, remove: async () => { removed++; throw new StorageError("UNAVAILABLE"); } };
    await assert.rejects(createImageService(failingAudit(uncertain), failing, () => key).upload(user.id, request()));
    assert.equal(removed, uncertain ? 0 : 1); assert(await storage.stat(key));
    assert.equal(await db.imageAsset.count({ where: { storageKey: key } }), 0); assert.equal(await db.uploadPublication.count({ where: { storageKey: key } }), 1);
    await oldPublication(key); await reconcileStorage(db, storage, { offline: true, apply: true }); assert.equal(await storage.stat(key), null);
  }
});

test("a lost transaction acknowledgment returns the committed owned image without compensation", async () => {
  const user = await owner(); let removed = 0;
  const lost = new Proxy(db, { get(target, key, receiver) {
    if (key === "$transaction") return async <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => {
      const value = await db.$transaction(work);
      if (value && typeof value === "object" && "ownerId" in value) throw new Error("lost commit acknowledgment");
      return value;
    };
    return Reflect.get(target, key, receiver);
  } });
  const image = await createImageService(lost, { ...storage, remove: async (key) => { removed++; await storage.remove(key); } }).upload(user.id, request());
  assert.equal(removed, 0); assert(await storage.stat(image.storageKey));
  assert.equal(await db.auditEvent.count({ where: { action: "IMAGE_CREATED", resourceId: image.id } }), 1);
});

test("staging disposal failure is recoverable without touching the committed image", async () => {
  const user = await owner(); const leaked: string[] = [];
  const failing: PrivateImageStorage = { ...storage, temporary: async () => {
    const file = await storage.temporary(); leaked.push(file.path);
    return { ...file, dispose: async () => { throw new Error("private staging failure"); } };
  } };
  const image = await createImageService(db, failing).upload(user.id, request()); assert(leaked.length >= 2);
  for (const file of leaked) await utimes(file, stale, stale);
  const summary = await reconcileStorage(db, storage, { offline: true, apply: true }); assert(summary.removedTemporary >= 2);
  assert(await storage.stat(image.storageKey)); for (const file of leaked) await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("missing, corrupt and unknown-checksum objects are reported without changing records or files", async () => {
  const user = await owner(); const service = createImageService(db, storage);
  const missing = await service.upload(user.id, request()); const mismatch = await service.upload(user.id, request()); const legacy = await service.upload(user.id, request());
  await storage.remove(missing.storageKey);
  const original = await readFile(resolveStorageKey(mismatch.storageKey, config)); const damaged = Buffer.from(original); damaged[damaged.length - 1] ^= 1;
  await writeFile(resolveStorageKey(mismatch.storageKey, config), damaged);
  await db.imageAsset.update({ where: { id: legacy.id }, data: { checksumSha256: null } });
  const before = await db.imageAsset.findMany({ orderBy: { id: "asc" } }); const filesBefore = (await readdir(config.uploadDirectory)).sort();
  const findings: ReconciliationFinding[] = []; const summary = await reconcileStorage(db, storage, { emit: (finding) => { findings.push(finding); } });
  assert(summary.missingObjects >= 1); assert(summary.checksumMismatches >= 1); assert(summary.unknownChecksums >= 1);
  assert(findings.some((f) => f.code === "MISSING_OBJECT" && f.imageId === missing.id)); assert(findings.some((f) => f.code === "CHECKSUM_MISMATCH" && f.imageId === mismatch.id));
  assert(!JSON.stringify(findings).includes(config.uploadDirectory));
  assert.deepEqual(await db.imageAsset.findMany({ orderBy: { id: "asc" } }), before); assert.deepEqual((await readdir(config.uploadDirectory)).sort(), filesBefore);
  assert.deepEqual(await readFile(resolveStorageKey(mismatch.storageKey, config)), damaged);
});

test("explicit backfill validates existing content, preserves bytes, audits once, and refuses corrupt data", async () => {
  const user = await owner(); const service = createImageService(db, storage); const legacy = await service.upload(user.id, request()); const corrupt = await service.upload(user.id, request());
  await db.imageAsset.updateMany({ where: { id: { in: [legacy.id, corrupt.id] } }, data: { checksumSha256: null } });
  const stored = await readFile(resolveStorageKey(legacy.storageKey, config));
  await writeFile(resolveStorageKey(corrupt.storageKey, config), Buffer.alloc(corrupt.byteSize, 0));
  await assert.rejects(reconcileStorage(db, storage, { backfillChecksums: true })); await assert.rejects(reconcileStorage(db, storage, { apply: true }));
  await reconcileStorage(failingAudit(), storage, { offline: true, apply: true, backfillChecksums: true });
  assert.equal((await db.imageAsset.findUniqueOrThrow({ where: { id: legacy.id } })).checksumSha256, null);
  assert.equal(await db.auditEvent.count({ where: { action: "IMAGE_CHECKSUM_BACKFILLED", resourceId: legacy.id } }), 0);
  const first = await reconcileStorage(db, storage, { offline: true, apply: true, backfillChecksums: true }); assert(first.backfilledChecksums >= 1);
  assert.equal((await db.imageAsset.findUniqueOrThrow({ where: { id: legacy.id } })).checksumSha256, sha(stored));
  assert.equal((await db.imageAsset.findUniqueOrThrow({ where: { id: corrupt.id } })).checksumSha256, null);
  assert.deepEqual(await readFile(resolveStorageKey(legacy.storageKey, config)), stored);
  await reconcileStorage(db, storage, { offline: true, apply: true, backfillChecksums: true });
  assert.equal(await db.auditEvent.count({ where: { action: "IMAGE_CHECKSUM_BACKFILLED", resourceId: legacy.id } }), 1);
});

test("size mismatches are rejected before download and analysis creation; permission failures are not missing", async () => {
  const user = await owner(); const image = await createImageService(db, storage).upload(user.id, request());
  await writeFile(resolveStorageKey(image.storageKey, config), "wrong size");
  await assert.rejects(createImageService(db, storage).file(user.id, image.id), (e: unknown) => (e as { status: number }).status === 503);
  await assert.rejects(createAnalysisService(db, storage).create(user.id, { imageAssetId: image.id }), (e: unknown) => (e as { status: number }).status === 503);
  const failures = await reconcileStorage(db, { ...storage, stat: async () => { throw new StorageError("UNAVAILABLE"); } });
  assert.equal(failures.missingObjects, 0); assert(failures.unreadableObjects > 0);
});

test("traversal, symbolic links, recent files, and references in every analysis state are protected", async () => {
  for (const key of ["../secret.png", "/etc/passwd", "..\\secret.png", "nested/image.png", "%2e%2e%2fsecret", `${randomUUID()}.png/../x`]) {
    await assert.rejects(storage.open(key)); await assert.rejects(storage.stat(key)); await assert.rejects(storage.remove(key)); await assert.rejects(storage.removeTemporary(key));
  }
  const user = await owner(); const image = await createImageService(db, storage).upload(user.id, request());
  const outside = path.join(directory, "outside"); await writeFile(outside, "never remove");
  const linkKey = createStorageKey("image/png"); await symlink(outside, resolveStorageKey(linkKey, config));
  await assert.rejects(storage.open(linkKey)); await assert.rejects(storage.stat(linkKey));
  const recent = createStorageKey("image/png"); await writeFile(resolveStorageKey(recent, config), pixels, { mode: 0o600 });
  await utimes(resolveStorageKey(image.storageKey, config), stale, stale);
  for (const status of ["AWAITING_MODEL", "QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const) {
    await db.analysis.create({ data: { ownerId: user.id, imageAssetId: image.id, status } });
    await assert.rejects(createImageService(db, storage).delete(user.id, image.id));
  }
  await reconcileStorage(db, storage, { offline: true, apply: true });
  assert(await storage.stat(image.storageKey)); assert(await storage.stat(recent)); assert.equal(await readFile(outside, "utf8"), "never remove");
});

test("deletion acknowledgment failure remains retryable after the object is already absent", async () => {
  const user = await owner(); const image = await createImageService(db, storage).upload(user.id, request());
  const failedAck = new Proxy(db, { get(target, key, receiver) {
    if (key === "fileDeletion") return new Proxy(db.fileDeletion, { get(delegate, name, delegateReceiver) {
      if (name === "deleteMany") return async () => { throw new Error("private acknowledgment failure"); };
      return Reflect.get(delegate, name, delegateReceiver);
    } });
    return Reflect.get(target, key, receiver);
  } });
  assert.equal(await createImageService(failedAck, storage).delete(user.id, image.id), true);
  assert.equal(await storage.stat(image.storageKey), null); assert.equal(await db.fileDeletion.count({ where: { storageKey: image.storageKey } }), 1);
  await retryFileDeletions(db, storage); assert.equal(await db.fileDeletion.count({ where: { storageKey: image.storageKey } }), 0);
});

test("read-only inventory does not initialize a missing storage directory", async () => {
  const absent = createLocalStorage({ ...config, uploadDirectory: path.join(directory, "missing-directory") });
  assert.equal(await absent.stat(createStorageKey("image/png")), null);
  await assert.rejects(async () => { for await (const entry of absent.inventory()) void entry; });
  await assert.rejects(readdir(path.join(directory, "missing-directory")), { code: "ENOENT" });
});

test("storage migration preserves populated images and audit history and rolls back a partial failure", async () => {
  const migration = await readFile("prisma/migrations/20261025010000_private_storage_recovery/migration.sql", "utf8");
  const file = path.join(directory, "old-schema.db"); const old = new Database(file);
  try {
    for (const name of ["20261021000000_initial_backend", "20261022000000_private_images", "20261025000000_database_integrity"]) old.exec(await readFile(`prisma/migrations/${name}/migration.sql`, "utf8"));
    old.exec(`INSERT INTO User VALUES ('old','old@example.invalid','Keep',NULL,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
      INSERT INTO ImageAsset VALUES ('image','old','${randomUUID()}.png','private.png','image/png',3,2,2,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);
      INSERT INTO AuditEvent(id,action,resourceType,resourceId,actorId,ownerId) VALUES ('audit','IMAGE_CREATED','IMAGE','image','old','old');`);
    const before = old.prepare("SELECT * FROM ImageAsset").all(); const audit = old.prepare("SELECT * FROM AuditEvent").all();
    const schemaBefore = old.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all();
    assert.throws(() => old.exec(migration.replace('DROP TABLE "AuditEvent";', 'DROP TABLE "AuditEvent"; SELECT * FROM deliberately_missing_table;')));
    if (old.inTransaction) old.exec("ROLLBACK"); old.pragma("foreign_keys=ON");
    assert.deepEqual(old.prepare("SELECT * FROM ImageAsset").all(), before); assert.deepEqual(old.prepare("SELECT * FROM AuditEvent").all(), audit);
    assert.deepEqual(old.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all(), schemaBefore);
    old.exec(migration); assert.deepEqual(old.prepare("SELECT * FROM AuditEvent").all(), audit);
    const upgraded = old.prepare("SELECT * FROM ImageAsset").get() as Record<string, unknown>;
    assert.equal(upgraded.checksumSha256, null); const { checksumSha256: ignored, ...original } = upgraded; void ignored;
    assert.deepEqual(original, before[0]);
    assert.throws(() => old.exec("UPDATE ImageAsset SET checksumSha256='invalid'"));
    assert.equal((old.pragma("foreign_key_check") as unknown[]).length, 0);
  } finally { old.close(); }
});


test("reconciliation CLI is report-only by default, validates flags, and keeps legacy offline cleanup non-destructive", async () => {
  const key = createStorageKey("image/png"); await writeFile(resolveStorageKey(key, config), pixels, { mode: 0o600 }); await utimes(resolveStorageKey(key, config), stale, stale);
  const environment = { ...process.env, DATABASE_URL: config.databaseUrl, PRIVATE_UPLOAD_DIR: config.uploadDirectory };
  const run = (script: string, args: string[] = []) => spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", script, ...args], { env: environment, encoding: "utf8", timeout: 30000 });
  const before = await db.imageAsset.findMany({ orderBy: { id: "asc" } });
  const dry = run("scripts/storage-reconcile.ts");
  assert(dry.stdout.includes('"type":"summary"')); assert(!dry.stdout.includes(config.uploadDirectory)); assert(await storage.stat(key));
  assert.deepEqual(await db.imageAsset.findMany({ orderBy: { id: "asc" } }), before);
  const invalid = run("scripts/storage-reconcile.ts", ["--apply"]); assert.equal(invalid.status, 1); assert(!invalid.stdout.includes('"type":"summary"'));
  const legacy = run("scripts/storage-cleanup.ts", ["--offline"]); assert.equal(legacy.status, 0); assert(legacy.stderr.includes("now reports only")); assert(await storage.stat(key));
});

test("recent publication reservations and referenced images are protected even when objects are old", async () => {
  const key = createStorageKey("image/png"); await writeFile(resolveStorageKey(key, config), pixels, { mode: 0o600 }); await utimes(resolveStorageKey(key, config), stale, stale);
  await db.uploadPublication.create({ data: { storageKey: key, checksumSha256: sha(pixels) } });
  await reconcileStorage(db, storage, { offline: true, apply: true }); assert(await storage.stat(key));
  assert.equal(await db.uploadPublication.count({ where: { storageKey: key } }), 1);
  const user = await owner(); const image = await createImageService(db, storage).upload(user.id, request());
  await db.uploadPublication.create({ data: { storageKey: image.storageKey, checksumSha256: image.checksumSha256!, createdAt: stale } });
  await db.analysis.create({ data: { ownerId: user.id, imageAssetId: image.id, status: "PROCESSING" } });
  await reconcileStorage(db, storage, { offline: true, apply: true });
  assert(await storage.stat(image.storageKey)); assert.equal(await db.uploadPublication.count({ where: { storageKey: image.storageKey } }), 0);
});

test("business services and reconciliation work with object streams independent of local object paths", async () => {
  const objects = new Map<string, { bytes: Buffer; modifiedAt: Date }>();
  const memory: PrivateImageStorage = {
    temporary: storage.temporary, removeTemporary: storage.removeTemporary,
    async publish(file, key) { if (objects.has(key)) throw new StorageError("CONFLICT"); objects.set(key, { bytes: await readFile(file.path), modifiedAt: new Date() }); },
    async open(key) { const object = objects.get(key); if (!object) throw new StorageError("NOT_FOUND"); return { stream: Readable.from(object.bytes), byteSize: object.bytes.length }; },
    async stat(key) { const object = objects.get(key); return object ? { key, byteSize: object.bytes.length, modifiedAt: object.modifiedAt } : null; },
    async *inventory() { for (const [key, object] of objects) yield { kind: "object", key, byteSize: object.bytes.length, modifiedAt: object.modifiedAt }; },
    async remove(key) { objects.delete(key); },
  };
  const user = await owner(); const image = await createImageService(db, memory).upload(user.id, request());
  assert.equal(image.checksumSha256, sha(objects.get(image.storageKey)!.bytes));
  const file = await createImageService(db, memory).file(user.id, image.id); const chunks = [];
  for await (const chunk of file.stream) chunks.push(chunk); assert.deepEqual(Buffer.concat(chunks), objects.get(image.storageKey)!.bytes);
  const orphan = createStorageKey("image/png"); objects.set(orphan, { bytes: pixels, modifiedAt: stale });
  await reconcileStorage(db, memory, { offline: true, apply: true }); assert(!objects.has(orphan)); assert(objects.has(image.storageKey));
  assert.equal(await createImageService(db, memory).delete(user.id, image.id), false); assert(!objects.has(image.storageKey));
});


test("recovery validates adapter inventory and database keys before any destructive adapter call", async () => {
  const bad = "../must-not-touch"; let invalidCalls = 0; let removals = 0;
  const probe: PrivateImageStorage = { ...storage,
    async stat(key) { if (key === bad) { invalidCalls++; throw new Error("must not inspect invalid keys"); } return storage.stat(key); },
    async remove() { removals++; }, async removeTemporary() { removals++; return true; },
    async *inventory() { yield { kind: "object", key: bad, byteSize: 1, modifiedAt: stale }; yield { kind: "temporary", key: bad, byteSize: 1, modifiedAt: stale }; },
  };
  const publication = await db.uploadPublication.create({ data: { storageKey: bad, checksumSha256: "a".repeat(64), createdAt: stale } });
  const deletion = await db.fileDeletion.create({ data: { storageKey: bad } });
  try {
    const summary = await reconcileStorage(db, probe, { offline: true, apply: true }); assert.equal(summary.unsafeEntries, 2);
    const cleanup = await retryFileDeletions(db, probe); assert(cleanup.pending >= 1);
    assert.equal(invalidCalls, 0); assert.equal(removals, 0);
    assert(await db.uploadPublication.findUnique({ where: { id: publication.id } }));
  } finally { await db.uploadPublication.delete({ where: { id: publication.id } }); await db.fileDeletion.delete({ where: { id: deletion.id } }); }
});


test("referenced explanation survives reconciliation and deletion is durably scheduled", async () => {
  const user = await owner(); const image = await createImageService(db, storage).upload(user.id, request());
  const analysis = await createAnalysisService(db, storage).create(user.id, { imageAssetId: image.id });
  const key = createStorageKey("image/png"); const stage = await storage.temporary();
  await writeFile(stage.path, pixels); await storage.publish(stage, key); await stage.dispose();
  await db.explanationArtifact.create({ data: { analysisId: analysis.id, storageKey: key, checksumSha256: sha(pixels), width: 3, height: 2, byteSize: pixels.length, method: "test" } });
  await utimes(resolveStorageKey(key, config), stale, stale);
  await db.fileDeletion.create({ data: { storageKey: key } });
  await retryFileDeletions(db, storage); assert(await storage.stat(key));
  await reconcileStorage(db, storage, { offline: true, apply: true }); assert(await storage.stat(key));
  await assert.rejects(createAnalysisService(db, storage).delete((await owner()).id, analysis.id));
  await assert.rejects(createAnalysisService(failingAudit(), storage).delete(user.id, analysis.id));
  assert(await db.explanationArtifact.findUnique({ where: { analysisId: analysis.id } }));
  await createAnalysisService(db, storage).delete(user.id, analysis.id);
  assert(await db.fileDeletion.findUnique({ where: { storageKey: key } }));
  const broken = { ...storage, remove: async () => { throw new StorageError("UNAVAILABLE"); } };
  await retryFileDeletions(db, broken); assert(await storage.stat(key));
  await retryFileDeletions(db, storage); assert.equal(await storage.stat(key), null);
  assert(await storage.stat(image.storageKey));
});
