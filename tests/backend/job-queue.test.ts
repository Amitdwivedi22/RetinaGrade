import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDatabaseClient } from "../../src/server/db/client";
import { claimJob, heartbeat, recoverOneExpiredJob } from "../../src/server/jobs/queue";

test("SQLite claims are exclusive and expired leases are fenced and recovered", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "retinagrade-jobs-"));
  const url = `file:${path.join(dir, "test.db")}`;
  const db = createDatabaseClient(url); const other = createDatabaseClient(url);
  try {
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    const user = await db.user.create({ data: { email: "queue-test@example.invalid", displayName: "Test" } });
    const image = await db.imageAsset.create({ data: { ownerId: user.id, storageKey: "test.png", originalName: "", mimeType: "image/png", byteSize: 1, width: 1, height: 1 } });
    const model = await db.modelMetadata.create({ data: { name: "test", version: "1", preprocessingVersion: "1", classMapping: ["0", "1", "2", "3", "4"] } });
    const analysis = await db.analysis.create({ data: { ownerId: user.id, imageAssetId: image.id, status: "QUEUED", modelMetadataId: model.id } });
    await db.analysisJob.create({ data: { analysisId: analysis.id, modelMetadataId: model.id } });
    const claims = await Promise.all([claimJob(db), claimJob(other)]);
    assert.equal(claims.filter(Boolean).length, 1);
    const claim = claims.find((value) => value !== null)!;
    assert.equal(await heartbeat(other, claim.id, "wrong"), 0);
    await db.analysisJob.update({ where: { id: claim.id }, data: { leaseExpiresAt: new Date(0) } });
    assert.equal(await heartbeat(db, claim.id, claim.token), 0);
    assert.equal(await recoverOneExpiredJob(other), true);
    assert.equal((await db.analysis.findUniqueOrThrow({ where: { id: analysis.id } })).status, "QUEUED");
    assert.equal((await db.analysisJob.findUniqueOrThrow({ where: { id: claim.id } })).attempts, 1);
  } finally { await db.$disconnect(); await other.$disconnect(); await rm(dir, { recursive: true, force: true }); }
});
