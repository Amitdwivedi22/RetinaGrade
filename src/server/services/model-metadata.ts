import "server-only";
import { z } from "zod";
import { getDatabase } from "../db/client";
import { writeAudit } from "../audit/events";
import { idSchema } from "../validation/models";

const version = z.string().trim().min(1).max(120);
const label = z.string().trim().min(1).max(80);
// Array positions correspond to grades 0 through 4; no clinical labels are invented.
export const modelMetadataSchema = z.strictObject({
  name: version, version, preprocessingVersion: version,
  classMapping: z.tuple([label, label, label, label, label]).refine((labels) => new Set(labels).size === 5, "Class labels must be distinct."),
  artifactSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
});
export function createModelMetadataService(database = getDatabase()) {
  return {
    // Registration records provenance supplied by a trusted server caller. It does not activate a model.
    async register(input: unknown, actorId: string | null = null) {
      const values = modelMetadataSchema.parse(input);
      const actor = actorId === null ? null : idSchema.parse(actorId);
      return database.$transaction(async (tx) => {
        const model = await tx.modelMetadata.create({ data: values });
        await writeAudit(tx, { action: "MODEL_REGISTERED", resourceType: "MODEL", resourceId: model.id, actorId: actor });
        return model;
      });
    },
  };
}
