import "server-only";
import { getDatabase } from "../db/client";
import { idSchema } from "../validation/models";
import { analysisDto, analysisInclude } from "../records/dto";
import type { AccountDashboardSummary } from "../../lib/account/types";

export function createDashboardService(database = getDatabase()) {
  return {
    async summary(ownerId: string): Promise<AccountDashboardSummary> {
      const where = { ownerId: idSchema.parse(ownerId) };
      return database.$transaction(async (tx) => {
        const imageCount = await tx.imageAsset.count({ where });
        const grouped = await tx.analysis.groupBy({ by: ["status"], where, _count: { _all: true } });
        const statusCounts = { AWAITING_MODEL: 0, QUEUED: 0, PROCESSING: 0, COMPLETED: 0, FAILED: 0 };
        for (const group of grouped) statusCounts[group.status] = group._count._all;
        const recent = await tx.analysis.findMany({ where, include: analysisInclude, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 5 });
        const predictions = await tx.analysis.groupBy({ by: ["grade"], where: { ...where, status: "COMPLETED", grade: { not: null } }, _count: { _all: true } });
        const gradeCounts = [0, 0, 0, 0, 0];
        for (const group of predictions) if (group.grade !== null && group.grade >= 0 && group.grade <= 4) gradeCounts[group.grade] = group._count._all;
        const pendingCount = statusCounts.AWAITING_MODEL + statusCounts.QUEUED + statusCounts.PROCESSING;
        const predictionCount = gradeCounts.reduce((sum, count) => sum + count, 0);
        return { pendingCount, predictionCount, gradeCounts, imageCount, analysisCount: Object.values(statusCounts).reduce((sum, count) => sum + count, 0), statusCounts, recentAnalyses: recent.map(analysisDto) };
      });
    },
  };
}
