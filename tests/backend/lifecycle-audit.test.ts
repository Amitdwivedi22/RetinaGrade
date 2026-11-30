import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Prisma } from "../../src/generated/prisma/client";
import type { AnalysisStatus } from "../../src/generated/prisma/enums";
import { createDatabaseClient } from "../../src/server/db/client";
import { createAnalysisService } from "../../src/server/services/analyses";
import { createImageService } from "../../src/server/services/images";
import { createAnalysisLifecycleService, ALLOWED_TRANSITIONS, type TransitionCommand } from "../../src/server/services/analysis-lifecycle";
import { createModelMetadataService } from "../../src/server/services/model-metadata";
import { createAuthService } from "../../src/server/auth/service";
import { writeAudit, type AuditInput } from "../../src/server/audit/events";
import { requestContext } from "../../src/server/http/context";
import { getBackendConfig } from "../../config/backend";
import { createLocalStorage } from "../../src/server/storage/local";
import { createDashboardService } from "../../src/server/services/dashboard";

const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-lifecycle-"));
const config = getBackendConfig({ DATABASE_URL: `file:${path.join(directory, "test.db")}`, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") });
const db = createDatabaseClient(config.databaseUrl);
const lifecycle = createAnalysisLifecycleService(db);
const analyses = createAnalysisService(db);
const result = { grade: 2, confidence: 0.8, probabilities: [0.05, 0.05, 0.8, 0.05, 0.05] as [number, number, number, number, number] };
let modelId: string;
before(async () => {
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: config.databaseUrl, PRIVATE_UPLOAD_DIR: config.uploadDirectory }, stdio: "pipe" });
  modelId = (await createModelMetadataService(db).register({ name: "Test fixture only", version: "1", preprocessingVersion: "fixture-1", classMapping: ["Grade 0", "Grade 1", "Grade 2", "Grade 3", "Grade 4"] })).id;
});
after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });
async function fixture() {
  const user = await db.user.create({ data: { email: `${randomUUID()}@example.invalid`, displayName: "Never audit this profile" } });
  const image = await db.imageAsset.create({ data: { ownerId: user.id, storageKey: `${randomUUID()}.png`, originalName: "private-original.png", mimeType: "image/png", byteSize: 10, width: 2, height: 2 } });
  const analysis = await analyses.create(user.id, { imageAssetId: image.id, subjectRef: "private-subject", clientRequestId: randomUUID() });
  return { user, image, analysis };
}
const command = (to: Exclude<AnalysisStatus, "AWAITING_MODEL">, expectedRevision: number): TransitionCommand => to === "QUEUED" ? { to, expectedRevision, modelMetadataId: modelId } : to === "COMPLETED" ? { to, expectedRevision, modelMetadataId: modelId, result } : to === "FAILED" ? { to, expectedRevision, failureCode: "INFERENCE_FAILED" } : { to, expectedRevision };
function auditFailureDatabase() {
  return new Proxy(db, { get(target, key, receiver) {
    if (key === "$transaction") return <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => db.$transaction((tx) => work(new Proxy(tx, { get(transaction, name, transactionReceiver) {
      if (name === "auditEvent") return new Proxy(tx.auditEvent, { get(delegate, method, delegateReceiver) {
        if (method === "create") return async () => { throw new Error("injected private audit failure"); };
        return Reflect.get(delegate, method, delegateReceiver);
      } });
      return Reflect.get(transaction, name, transactionReceiver);
    } })));
    return Reflect.get(target, key, receiver);
  } });
}

test("all allowed and forbidden lifecycle edges are enforced with conditional revisions", async () => {
  for (const from of Object.keys(ALLOWED_TRANSITIONS) as AnalysisStatus[]) {
    for (const to of ["QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const) {
      const f = await fixture();
      await db.analysis.update({ where: { id: f.analysis.id }, data: { status: from, modelMetadataId: modelId } });
      const work = lifecycle.transition(f.user.id, f.analysis.id, command(to, 0));
      if (ALLOWED_TRANSITIONS[from].includes(to)) {
        const updated = await work; assert.equal(updated.status, to); assert.equal(updated.revision, 1);
      } else await assert.rejects(work, (error: unknown) => (error as { status: number }).status === 409);
    }
  }
});

test("failure retry retains audit history, clears state, and rejects stale attempt completion", async () => {
  const f = await fixture();
  for (const [to, revision] of [["QUEUED", 0], ["PROCESSING", 1], ["FAILED", 2], ["QUEUED", 3], ["PROCESSING", 4]] as const) await lifecycle.transition(f.user.id, f.analysis.id, command(to, revision));
  await assert.rejects(lifecycle.transition(f.user.id, f.analysis.id, command("COMPLETED", 2)), /state changed/);
  const current = await db.analysis.findUniqueOrThrow({ where: { id: f.analysis.id } });
  assert.equal(current.failureMessage, null); assert.equal(current.grade, null); assert.equal(current.probabilities, null); assert.equal(current.completedAt, null); assert(current.startedAt);
  const done = await lifecycle.transition(f.user.id, f.analysis.id, command("COMPLETED", 5));
  assert.equal(done.revision, 6); assert.equal(done.grade, 2); assert(done.completedAt); assert.equal(done.modelVersion, "1"); assert.equal(done.preprocessingVersion, "fixture-1");
  const events = await db.auditEvent.findMany({ where: { resourceId: f.analysis.id, action: "ANALYSIS_TRANSITIONED" }, orderBy: { revision: "asc" } });
  assert.deepEqual(events.map((e) => e.revision), [1, 2, 3, 4, 5, 6]); assert.equal(events[2].failureCode, "INFERENCE_FAILED");
  for (const secret of [f.user.email, f.user.displayName, "private-subject", "private-original.png", "probabilities"]) assert(!JSON.stringify(events).includes(secret));
  await assert.rejects(lifecycle.transition(f.user.id, f.analysis.id, command("QUEUED", 6)));
});

test("requeue clears stale prediction provenance", async () => {
  const f = await fixture();
  await db.analysis.update({ where: { id: f.analysis.id }, data: { status: "FAILED", preprocessingVersion: "stale", modelVersion: "old", probabilityCalibration: "uncalibrated", inferenceDurationMs: 42, successfulAttemptId: randomUUID() } });
  const queued = await lifecycle.transition(f.user.id, f.analysis.id, command("QUEUED", 0));
  assert.equal(queued.preprocessingVersion, null); assert.equal(queued.modelVersion, null); assert.equal(queued.probabilityCalibration, null); assert.equal(queued.inferenceDurationMs, null); assert.equal(queued.successfulAttemptId, null);
});

test("missing metadata, partial results, wrong owners and arbitrary fields cannot mutate lifecycle", async () => {
  const f = await fixture(); const other = await fixture();
  await assert.rejects(lifecycle.transition(other.user.id, f.analysis.id, command("QUEUED", 0)), /unavailable/);
  await assert.rejects(lifecycle.transition(f.user.id, f.analysis.id, { to: "QUEUED", expectedRevision: 0, modelMetadataId: "missing" }));
  await assert.rejects(lifecycle.transition(f.user.id, f.analysis.id, { ...command("QUEUED", 0), grade: 4 } as unknown as TransitionCommand));
  await lifecycle.transition(f.user.id, f.analysis.id, command("QUEUED", 0)); await lifecycle.transition(f.user.id, f.analysis.id, command("PROCESSING", 1));
  for (const invalid of [{ grade: null }, { confidence: null }, { probabilities: null }, { probabilities: [1, 0] }, { confidence: Number.NaN }]) {
    await assert.rejects(lifecycle.transition(f.user.id, f.analysis.id, { to: "COMPLETED", expectedRevision: 2, modelMetadataId: modelId, result: { ...result, ...invalid } } as TransitionCommand));
  }
  await assert.rejects(lifecycle.transition(f.user.id, f.analysis.id, { to: "COMPLETED", expectedRevision: 2, modelMetadataId: "different", result }));
  assert.equal((await db.analysis.findUniqueOrThrow({ where: { id: f.analysis.id } })).revision, 2);
  for (const patch of [{ status: "QUEUED" }, { grade: 2 }, { modelMetadataId: modelId }, { revision: 1 }, { ownerId: other.user.id }]) await assert.rejects(analyses.create(f.user.id, { imageAssetId: f.image.id, ...patch }));
});

test("concurrent claims have one winner and active analyses cannot be deleted", async () => {
  const f = await fixture();
  await lifecycle.transition(f.user.id, f.analysis.id, command("QUEUED", 0));
  await assert.rejects(analyses.delete(f.user.id, f.analysis.id), (e: unknown) => (e as { status: number }).status === 409);
  const outcomes = await Promise.allSettled([1, 2].map(() => lifecycle.transition(f.user.id, f.analysis.id, command("PROCESSING", 1))));
  assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
  await assert.rejects(analyses.delete(f.user.id, f.analysis.id));
  await lifecycle.transition(f.user.id, f.analysis.id, command("FAILED", 2));
  await analyses.delete(f.user.id, f.analysis.id);
  assert(await db.imageAsset.findUnique({ where: { id: f.image.id } }));
  assert.equal(await db.auditEvent.count({ where: { resourceId: f.analysis.id, action: "ANALYSIS_DELETED" } }), 1);
});

test("queue counts and filtered history support QUEUED without fabricating inference", async () => {
  const f = await fixture(); await lifecycle.transition(f.user.id, f.analysis.id, command("QUEUED", 0));
  const summary = await createDashboardService(db).summary(f.user.id);
  assert.equal(summary.statusCounts.QUEUED, 1); assert.equal(summary.analysisCount, 1);
  const history = await analyses.list(f.user.id, 1, 10, { status: "QUEUED", q: "" }); assert.equal(history.total, 1);
  assert.equal(history.items[0].grade, null); assert.equal(history.items[0].modelVersion, null);
});

test("model versions are unique, immutable and cannot be deleted while referenced", async () => {
  const registry = createModelMetadataService(db); const values = { name: "Immutable test fixture", version: "1", preprocessingVersion: "test", classMapping: ["0", "1", "2", "3", "4"] };
  const model = await registry.register(values); await assert.rejects(registry.register(values));
  await assert.rejects(registry.register({ ...values, version: "2", artifactSha256: "bad" }));
  await assert.rejects(registry.register({ ...values, version: "2", classMapping: ["x", "x", "x", "x", "x"] }));
  await assert.rejects(db.modelMetadata.update({ where: { id: model.id }, data: { version: "2" } }));
  const f = await fixture(); await lifecycle.transition(f.user.id, f.analysis.id, { to: "QUEUED", expectedRevision: 0, modelMetadataId: model.id });
  await assert.rejects(db.modelMetadata.delete({ where: { id: model.id } }));
});

test("audit failure rolls back transitions, deletes, model registration and creation", async () => {
  const f = await fixture(); const broken = auditFailureDatabase();
  const before = await db.analysis.findUniqueOrThrow({ where: { id: f.analysis.id } });
  await assert.rejects(createAnalysisLifecycleService(broken).transition(f.user.id, f.analysis.id, command("QUEUED", 0)));
  assert.deepEqual(await db.analysis.findUniqueOrThrow({ where: { id: f.analysis.id } }), before);
  await assert.rejects(createAnalysisService(broken).delete(f.user.id, f.analysis.id)); assert(await db.analysis.findUnique({ where: { id: f.analysis.id } }));
  const count = await db.analysis.count(); await assert.rejects(createAnalysisService(broken).create(f.user.id, { imageAssetId: f.image.id })); assert.equal(await db.analysis.count(), count);
  const models = await db.modelMetadata.count(); await assert.rejects(createModelMetadataService(broken).register({ name: "rollback", version: "1", preprocessingVersion: "test", classMapping: ["0", "1", "2", "3", "4"] })); assert.equal(await db.modelMetadata.count(), models);
});

test("audit failure compensates uploaded files and rolls back image deletion/outbox", async () => {
  const f = await fixture(); const broken = auditFailureDatabase(); const storage = createLocalStorage(config);
  const images = createImageService(broken, storage); const pixels = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
  await assert.rejects(images.upload(f.user.id, new Request("http://localhost/upload", { method: "POST", headers: { "Content-Type": "image/png" }, body: pixels })));
  assert.equal((await readdir(config.uploadDirectory)).length, 0);
  await analyses.delete(f.user.id, f.analysis.id);
  const pending = await db.fileDeletion.count(); await assert.rejects(images.delete(f.user.id, f.image.id));
  assert(await db.imageAsset.findUnique({ where: { id: f.image.id } })); assert.equal(await db.fileDeletion.count(), pending);
});

test("account mutations audit atomically, omit secrets, retain request IDs and survive user deletion", async () => {
  const password = "private original audit passphrase"; const changedPassword = "private changed audit passphrase";
  const service = createAuthService(db); const email = `${randomUUID()}@example.invalid`;
  const requestId = randomUUID();
  const account = await requestContext.run({ requestId, operation: "auth_register" }, () => service.register({ email, displayName: "private profile", password }));
  const login = await service.login({ email, password }, account.token);
  await service.updateProfile(login.token, { displayName: "private changed profile" });
  const changed = await service.changePassword(login.token, { currentPassword: password, newPassword: changedPassword });
  await service.logoutAll(changed.token, {});
  const lastLogin = await service.login({ email, password: changedPassword }); await service.logout(lastLogin.token);
  const count = await db.auditEvent.count(); await service.logout(lastLogin.token); await service.logout(); assert.equal(await db.auditEvent.count(), count);
  const events = await db.auditEvent.findMany({ where: { ownerId: account.user.id } });
  const actions = new Set(events.map((event) => event.action));
  for (const action of ["USER_REGISTERED", "SESSION_CREATED", "SESSION_REVOKED", "PROFILE_UPDATED", "PASSWORD_CHANGED", "SESSIONS_REVOKED"]) assert(actions.has(action as typeof events[number]["action"]));
  assert(events.some((event) => event.requestId === requestId));
  for (const secret of [password, changedPassword, email, account.token, login.token, "private profile", "tokenHash", "passwordHash"]) assert(!JSON.stringify(events).includes(secret));
  await db.user.delete({ where: { id: account.user.id } });
  const retained = await db.auditEvent.findMany({ where: { id: { in: events.map((event) => event.id) } } });
  assert.equal(retained.length, events.length); assert(retained.every((event) => event.ownerId === null && event.actorId === null));
  await assert.rejects(db.$transaction((tx) => writeAudit(tx, { action: "IMAGE_CREATED", resourceType: "IMAGE", resourceId: "id", password } as AuditInput)));
});

test("audit errors roll back registration, login, logout, profile, password change and logout-all", async () => {
  const good = createAuthService(db); const broken = createAuthService(auditFailureDatabase());
  const password = "audit rollback test passphrase"; const email = `${randomUUID()}@example.invalid`;
  const users = await db.user.count(); await assert.rejects(broken.register({ email, displayName: "Rollback", password })); assert.equal(await db.user.count(), users);
  const account = await good.register({ email, displayName: "Rollback", password });
  const userBefore = await db.user.findUniqueOrThrow({ where: { id: account.user.id } });
  const sessionsBefore = await db.session.findMany({ where: { userId: account.user.id } });
  for (const work of [() => broken.login({ email, password }, account.token), () => broken.logout(account.token), () => broken.updateProfile(account.token, { displayName: "Forbidden" }), () => broken.changePassword(account.token, { currentPassword: password, newPassword: "another audit rollback passphrase" }), () => broken.logoutAll(account.token, {})]) {
    await assert.rejects(work());
    assert.deepEqual(await db.user.findUniqueOrThrow({ where: { id: account.user.id } }), userBefore);
    assert.deepEqual(await db.session.findMany({ where: { userId: account.user.id } }), sessionsBefore);
  }
});


test("independent database clients cannot both claim one revision", async () => {
  const f = await fixture(); await lifecycle.transition(f.user.id, f.analysis.id, command("QUEUED", 0));
  const second = createDatabaseClient(config.databaseUrl);
  try {
    const outcomes = await Promise.allSettled([lifecycle.transition(f.user.id, f.analysis.id, command("PROCESSING", 1)), createAnalysisLifecycleService(second).transition(f.user.id, f.analysis.id, command("PROCESSING", 1))]);
    assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
    assert.equal((await db.analysis.findUniqueOrThrow({ where: { id: f.analysis.id } })).revision, 2);
    assert.equal(await db.auditEvent.count({ where: { resourceId: f.analysis.id, action: "ANALYSIS_TRANSITIONED", toStatus: "PROCESSING" } }), 1);
  } finally { await second.$disconnect(); }
});
