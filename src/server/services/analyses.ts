import "server-only";
import { openStoredImage } from "../storage/availability";
import { writeAudit } from "../audit/events";
import { getDatabase } from "../db/client";
import { isAnalysisActive, isAnalysisRetryEligible } from "../../lib/account/analysis-policy";
import { requireAnalysisExecution } from "./model";
import { createAnalysisSchema, idSchema, paginationSchema, analysisFiltersSchema, retryAnalysisSchema } from "../validation/models";
import { analysisInclude } from "../records/dto";
import { RecordError, unavailableRecord } from "../records/errors";
import type { PrivateImageStorage } from "../storage/interface";
import type { AccountHistoryQuery } from "../../lib/account/types";
import { Prisma } from "../../generated/prisma/client";

// ownerId is supplied only by authenticated server callers.
export function createAnalysisService(database = getDatabase(), storage?: PrivateImageStorage) {
  return {
    async create(ownerId: string, input: unknown) {
      const owner = idSchema.parse(ownerId);
      const values = createAnalysisSchema.parse(input);
      const compareReplay = (existing: Prisma.AnalysisGetPayload<{ include: typeof analysisInclude }>) => {
        if (existing.imageAssetId !== values.imageAssetId || existing.subjectRef !== (values.subjectRef ?? null)) throw new RecordError(409, "REQUEST_CONFLICT", "This request was already used for a different record.");
        return existing;
      };
      if (values.clientRequestId) {
        const existing = await database.analysis.findUnique({ where: { ownerId_clientRequestId: { ownerId: owner, clientRequestId: values.clientRequestId } }, include: analysisInclude });
        if (existing) return compareReplay(existing);
      }
      const source = await database.imageAsset.findFirst({ where: { id: values.imageAssetId, ownerId: owner } });
      if (!source) throw unavailableRecord();
      // Filesystem work must not hold a SQLite transaction open. Recheck the owned row below.
      if (storage) { const file = await openStoredImage(storage, source); file.stream.destroy(); }
      const create = () => database.$transaction(async (tx) => {
        if (values.clientRequestId) {
          const existing = await tx.analysis.findUnique({ where: { ownerId_clientRequestId: { ownerId: owner, clientRequestId: values.clientRequestId } }, include: analysisInclude });
          if (existing) return compareReplay(existing);
        }
        const image = await tx.imageAsset.findFirst({ where: { id: values.imageAssetId, ownerId: owner } });
        if (!image) throw unavailableRecord();
        const analysis = await tx.analysis.create({ data: { ownerId: owner, imageAssetId: image.id, subjectRef: values.subjectRef ?? null, clientRequestId: values.clientRequestId, status: "AWAITING_MODEL" }, include: analysisInclude });
        await writeAudit(tx, { action: "ANALYSIS_CREATED", resourceType: "ANALYSIS", resourceId: analysis.id, ownerId: owner, actorId: owner });
        return analysis;
      });
      // Resolve a concurrent winner or lost commit acknowledgment without blindly creating again.
      try { return await create(); } catch (error) {
        if (values.clientRequestId && !(error instanceof RecordError)) {
          let existing;
          try { existing = await database.analysis.findUnique({ where: { ownerId_clientRequestId: { ownerId: owner, clientRequestId: values.clientRequestId } }, include: analysisInclude }); }
          catch { throw error; }
          if (existing) return compareReplay(existing);
        }
        throw error;
      }
    },
    async findById(ownerId: string, analysisId: string) {
      const owner = idSchema.parse(ownerId);
      return database.analysis.findFirst({ where: { id: idSchema.parse(analysisId), ownerId: owner, image: { ownerId: owner } }, include: analysisInclude });
    },
    async list(ownerId: string, page: number, pageSize: number, filters: Partial<Pick<AccountHistoryQuery, "q" | "status" | "sort">> & { imageAssetId?: string } = {}) {
      const owner = { ownerId: idSchema.parse(ownerId) };
      const bounds = paginationSchema.parse({ page, pageSize });
      const filter = analysisFiltersSchema.parse(filters);
      const direction = filter.sort === "oldest" ? "asc" as const : "desc" as const;
      const order = filter.sort === "oldest" ? Prisma.sql`"createdAt" ASC, "id" ASC` : Prisma.sql`"createdAt" DESC, "id" DESC`;
      // instr gives literal substring matching: '%' and '_' are not wildcards.
      // SQLite lower() case-folds ASCII; no user text is interpolated as SQL.
      const imagePredicate = filter.imageAssetId ? Prisma.sql`AND "imageAssetId" = ${filter.imageAssetId}` : Prisma.empty;
      const predicate = Prisma.sql`"ownerId" = ${owner.ownerId} ${imagePredicate} AND (${filter.q} = '' OR instr(lower("id"), lower(${filter.q})) > 0 OR instr(lower(coalesce("subjectRef", '')), lower(${filter.q})) > 0) ${filter.status === "all" ? Prisma.empty : Prisma.sql`AND "status" = ${filter.status}`}`;
      return database.$transaction(async (tx) => {
        if (filter.imageAssetId) {
          const image = await tx.imageAsset.findFirst({ where: { ...owner, id: filter.imageAssetId }, select: { id: true } });
          if (!image) throw unavailableRecord();
        }
        const totalRecords = await tx.analysis.count({ where: { ...owner, imageAssetId: filter.imageAssetId } });
        const counts = await tx.$queryRaw<{ count: bigint }[]>(Prisma.sql`SELECT COUNT(*) AS count FROM "Analysis" WHERE ${predicate}`);
        const total = Number(counts[0].count);
        const pageCount = Math.max(1, Math.ceil(total / bounds.pageSize));
        const actualPage = Math.min(bounds.page, pageCount);
        const ids = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "Analysis" WHERE ${predicate} ORDER BY ${order} LIMIT ${bounds.pageSize} OFFSET ${(actualPage - 1) * bounds.pageSize}`);
        const items = await tx.analysis.findMany({ where: { ...owner, id: { in: ids.map((row) => row.id) } }, include: analysisInclude, orderBy: [{ createdAt: direction }, { id: direction }] });
        return { items, total, totalRecords, page: actualPage, pageSize: bounds.pageSize, pageCount };
      });
    },
    async retry(ownerId: string, analysisId: string, input: unknown): Promise<never> {
      const owner = idSchema.parse(ownerId); const id = idSchema.parse(analysisId);
      retryAnalysisSchema.parse(input);
      const analysis = await database.analysis.findFirst({ where: { id, ownerId: owner, image: { ownerId: owner } }, select: { status: true } });
      if (!analysis) throw unavailableRecord();
      if (!isAnalysisRetryEligible(analysis.status)) throw new RecordError(409, "ANALYSIS_RETRY_NOT_ALLOWED", "Only failed analysis records are eligible for retry.");
      await database.$transaction(async (tx) => {
        const current = await tx.analysis.findFirst({ where: { id, ownerId: owner, status: "FAILED" } });
        if (!current) throw new RecordError(409, "ANALYSIS_RETRY_NOT_ALLOWED", "Only failed analysis records are eligible for retry.");
        await writeAudit(tx, { action: "ANALYSIS_RETRY_REQUESTED", resourceType: "ANALYSIS", resourceId: id, ownerId: owner, actorId: owner });
      });
      return requireAnalysisExecution();
    },
    async delete(ownerId: string, analysisId: string) {
      const owner = idSchema.parse(ownerId); const id = idSchema.parse(analysisId);
      await database.$transaction(async (tx) => {
        const current = await tx.analysis.findFirst({ where: { id, ownerId: owner }, include: { explanation: true } });
        if (!current) throw unavailableRecord();
        if (isAnalysisActive(current.status)) throw new RecordError(409, "ANALYSIS_ACTIVE", "Queued or processing analyses cannot be deleted.");
        if (current.explanation) await tx.fileDeletion.upsert({ where: { storageKey: current.explanation.storageKey }, create: { storageKey: current.explanation.storageKey }, update: {} });
        const result = await tx.analysis.deleteMany({ where: { id, ownerId: owner, revision: current.revision, status: current.status } });
        if (!result.count) throw new RecordError(409, "ANALYSIS_STATE_CONFLICT", "The analysis state changed. Refresh before deleting.");
        await writeAudit(tx, { action: "ANALYSIS_DELETED", resourceType: "ANALYSIS", resourceId: id, ownerId: owner, actorId: owner });
      });
    },
  };
}
