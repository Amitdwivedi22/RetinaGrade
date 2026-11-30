import "server-only";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { AuditAction, AuditResource, AnalysisStatus } from "../../generated/prisma/enums";
import { ANALYSIS_FAILURE_CODES } from "../../lib/account/analysis-policy";
import { requestContext } from "../http/context";

export const failureCodeSchema = z.enum(ANALYSIS_FAILURE_CODES);
const eventSchema = z.strictObject({
  action: z.enum(AuditAction), resourceType: z.enum(AuditResource), resourceId: z.string().min(1).max(128),
  actorId: z.string().min(1).max(128).nullable().optional(), ownerId: z.string().min(1).max(128).nullable().optional(),
  fromStatus: z.enum(AnalysisStatus).optional(), toStatus: z.enum(AnalysisStatus).optional(),
  revision: z.int().nonnegative().optional(), failureCode: failureCodeSchema.optional(),
});
export type AuditInput = z.infer<typeof eventSchema>;

// A transaction client is mandatory: a missing audit row must roll back its mutation.
// This deliberately accepts no arbitrary JSON, identity fields, result values, or secrets.
export async function writeAudit(tx: Prisma.TransactionClient, input: AuditInput) {
  const data = eventSchema.parse(input);
  const resource = data.action.startsWith("SESSION_") ? "SESSION"
    : data.action.startsWith("MODEL_") ? "MODEL" : data.action.startsWith("IMAGE_") ? "IMAGE"
    : data.action.startsWith("ANALYSIS_") ? "ANALYSIS" : "USER";
  if (data.resourceType !== resource) throw new Error("Invalid audit resource.");
  const candidate = requestContext.getStore()?.requestId;
  const requestId = candidate && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(candidate) ? candidate : undefined;
  await tx.auditEvent.create({ data: { ...data, requestId } });
}
