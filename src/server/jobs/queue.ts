import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../../generated/prisma/client";
import { writeAudit } from "../audit/events";

async function retryBusy<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (attempt >= 3 || !message.includes("SQLITE_BUSY")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1) + Math.random() * 20));
    }
  }
}

// Use canonical UTC ISO timestamps, matching the SQLite adapter.
export async function claimJob(db: PrismaClient) {
  const token = randomUUID(); const attempt = randomUUID();
  return retryBusy(() => db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; analysisId: string }[]>(Prisma.sql`
      UPDATE "AnalysisJob" SET "state"='RUNNING', "attempts"="attempts"+1,
        "leaseToken"=${token}, "attemptId"=${attempt},
        "heartbeatAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        "leaseExpiresAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now','+60 seconds'),
        "updatedAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE "id"=(SELECT "id" FROM "AnalysisJob" WHERE "state"='READY'
        AND "availableAt"<=strftime('%Y-%m-%dT%H:%M:%fZ','now') AND "attempts"<"maxAttempts"
        ORDER BY "availableAt", "id" LIMIT 1) AND "state"='READY'
      RETURNING "id", "analysisId"`);
    if (!rows.length) return null;
    const analysis = await tx.analysis.findUniqueOrThrow({ where: { id: rows[0].analysisId } });
    if (analysis.status !== "QUEUED") throw new Error("Invalid job state");
    const changed = await tx.analysis.updateMany({ where: { id: analysis.id, status: "QUEUED", revision: analysis.revision }, data: { status: "PROCESSING", startedAt: new Date(), revision: { increment: 1 } } });
    if (changed.count !== 1) throw new Error("Claim conflict");
    await writeAudit(tx, { action: "ANALYSIS_TRANSITIONED", resourceType: "ANALYSIS", resourceId: analysis.id, ownerId: analysis.ownerId, fromStatus: "QUEUED", toStatus: "PROCESSING", revision: analysis.revision + 1 });
    return { id: rows[0].id, analysisId: analysis.id, token, attempt, revision: analysis.revision + 1 };
  }));
}

export async function heartbeat(db: PrismaClient, id: string, token: string) {
  return db.$executeRaw(Prisma.sql`UPDATE "AnalysisJob" SET "heartbeatAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now'), "leaseExpiresAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now','+60 seconds'), "updatedAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE "id"=${id} AND "state"='RUNNING' AND "leaseToken"=${token} AND "leaseExpiresAt">strftime('%Y-%m-%dT%H:%M:%fZ','now')`);
}

// Expiry recovery serializes with heartbeats and completion using a conditional write.
export async function recoverOneExpiredJob(db: PrismaClient) {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; analysisId: string; attempts: number; maxAttempts: number }[]>(Prisma.sql`
      UPDATE "AnalysisJob" SET "state"=CASE WHEN "attempts">="maxAttempts" THEN 'FAILED' ELSE 'READY' END,
        "leaseToken"=NULL, "leaseExpiresAt"=NULL, "heartbeatAt"=NULL, "failureCode"='INTERRUPTED',
        "availableAt"=CASE WHEN "attempts"=1 THEN strftime('%Y-%m-%dT%H:%M:%fZ','now','+5 seconds') ELSE strftime('%Y-%m-%dT%H:%M:%fZ','now','+30 seconds') END,
        "updatedAt"=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE "id"=(SELECT "id" FROM "AnalysisJob" WHERE "state"='RUNNING'
        AND "leaseExpiresAt"<=strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY "leaseExpiresAt", "id" LIMIT 1)
        AND "state"='RUNNING' AND "leaseExpiresAt"<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      RETURNING "id", "analysisId", "attempts", "maxAttempts"`);
    if (!rows.length) return false;
    const job = rows[0]; const current = await tx.analysis.findUniqueOrThrow({ where: { id: job.analysisId } });
    if (current.status !== "PROCESSING") throw new Error("Invalid recovery state");
    const terminal = job.attempts >= job.maxAttempts;
    const status = terminal ? "FAILED" as const : "QUEUED" as const;
    const changed = await tx.analysis.updateMany({ where: { id: current.id, status: "PROCESSING", revision: current.revision }, data: { status, revision: { increment: 1 }, failureMessage: terminal ? "INTERRUPTED" : null, completedAt: terminal ? new Date() : null } });
    if (changed.count !== 1) throw new Error("Recovery conflict");
    await writeAudit(tx, { action: "ANALYSIS_TRANSITIONED", resourceType: "ANALYSIS", resourceId: current.id, ownerId: current.ownerId, fromStatus: "PROCESSING", toStatus: status, revision: current.revision + 1, ...(terminal ? { failureCode: "INTERRUPTED" as const } : {}) });
    return true;
  });
}
