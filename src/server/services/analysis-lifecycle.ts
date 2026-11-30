import "server-only";
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client";
import type { AnalysisStatus } from "../../generated/prisma/enums";
import { getDatabase } from "../db/client";
import { idSchema, predictionSchema } from "../validation/models";
import { failureCodeSchema, writeAudit } from "../audit/events";
import { RecordError, unavailableRecord } from "../records/errors";

export const ALLOWED_TRANSITIONS: Readonly<Record<AnalysisStatus, readonly AnalysisStatus[]>> = {
  AWAITING_MODEL: ["QUEUED"], QUEUED: ["PROCESSING", "FAILED"],
  PROCESSING: ["COMPLETED", "FAILED"], FAILED: ["QUEUED"], COMPLETED: [],
};
const revision = z.int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const resultSchema = z.strictObject({
  grade: predictionSchema.shape.grade.unwrap(), confidence: predictionSchema.shape.confidence.unwrap(),
  probabilities: predictionSchema.shape.probabilities.unwrap(),
});
const commandSchema = z.discriminatedUnion("to", [
  z.strictObject({ to: z.literal("QUEUED"), expectedRevision: revision, modelMetadataId: idSchema }),
  z.strictObject({ to: z.literal("PROCESSING"), expectedRevision: revision }),
  z.strictObject({ to: z.literal("FAILED"), expectedRevision: revision, failureCode: failureCodeSchema }),
  z.strictObject({ to: z.literal("COMPLETED"), expectedRevision: revision, modelMetadataId: idSchema, result: resultSchema }),
]);
export type TransitionCommand = z.infer<typeof commandSchema>;
const conflict = () => new RecordError(409, "ANALYSIS_STATE_CONFLICT", "The analysis state changed or this transition is not allowed.");

// No HTTP endpoint exposes this service. A future worker must retain the revision returned by each claim.
export function createAnalysisLifecycleService(database = getDatabase(), now: () => Date = () => new Date()) {
  return {
    async transition(ownerId: string, analysisId: string, input: TransitionCommand, actorId: string | null = null) {
      const owner = idSchema.parse(ownerId); const id = idSchema.parse(analysisId);
      const actor = actorId === null ? null : idSchema.parse(actorId);
      const command = commandSchema.parse(input);
      return database.$transaction(async (tx) => {
        const current = await tx.analysis.findFirst({ where: { id, ownerId: owner } });
        if (!current) throw unavailableRecord();
        if (current.revision !== command.expectedRevision || !ALLOWED_TRANSITIONS[current.status].includes(command.to)) throw conflict();
        const data: Prisma.AnalysisUpdateManyMutationInput = { status: command.to, revision: { increment: 1 } };
        if (command.to === "QUEUED") {
          const model = await tx.modelMetadata.findUnique({ where: { id: command.modelMetadataId } });
          if (!model) throw new RecordError(409, "MODEL_METADATA_UNAVAILABLE", "Registered model metadata is required.");
          Object.assign(data, { modelMetadataId: model.id, modelVersion: null, grade: null, confidence: null,
            probabilities: Prisma.DbNull, preprocessingVersion: null, probabilityCalibration: null, inferenceDurationMs: null, successfulAttemptId: null, failureMessage: null, startedAt: null, completedAt: null });
        } else if (command.to === "PROCESSING") {
          if (!current.modelMetadataId) throw conflict();
          data.startedAt = now();
        } else if (command.to === "COMPLETED") {
          if (!current.modelMetadataId || current.modelMetadataId !== command.modelMetadataId) throw conflict();
          const model = await tx.modelMetadata.findUniqueOrThrow({ where: { id: current.modelMetadataId } });
          Object.assign(data, command.result, { modelVersion: model.version, preprocessingVersion: model.preprocessingVersion, completedAt: now(), failureMessage: null });
        } else {
          Object.assign(data, { failureMessage: command.failureCode, completedAt: now(), grade: null, confidence: null, probabilities: Prisma.DbNull });
        }
        const changed = await tx.analysis.updateMany({ where: { id, ownerId: owner, status: current.status, revision: command.expectedRevision }, data });
        if (changed.count !== 1) throw conflict();
        await writeAudit(tx, { action: "ANALYSIS_TRANSITIONED", resourceType: "ANALYSIS", resourceId: id,
          ownerId: owner, actorId: actor, fromStatus: current.status, toStatus: command.to, revision: current.revision + 1,
          ...(command.to === "FAILED" ? { failureCode: command.failureCode } : {}) });
        return tx.analysis.findUniqueOrThrow({ where: { id } });
      });
    },
  };
}
