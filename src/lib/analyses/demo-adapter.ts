import { DEMO_ANALYSES } from "@/lib/analyses/fixtures";
import { DEMO_RESULTS } from "@/lib/analyses/result-fixtures";
import { probabilitiesAreValid } from "@/lib/analyses/results";
import { GRADES, type Analysis, type AnalysisAdapter, type DemoResultFixture } from "@/lib/analyses/types";
import { HISTORY_PAGE_SIZE } from "@/lib/analyses/query";

export function createDemoAnalysisAdapter(records: readonly Analysis[], results: Readonly<Record<string, DemoResultFixture>> = {}): AnalysisAdapter {
  const sorted = [...records].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));

  return {
    async getDashboardSummary() {
      const completed = sorted.filter((record) => record.status === "completed");
      return {
        total: sorted.length,
        completed: completed.length,
        inProgress: sorted.filter(({ status }) => status === "queued" || status === "processing").length,
        failed: sorted.filter(({ status }) => status === "failed").length,
        gradeDistribution: GRADES.map((grade) => ({ grade, count: completed.filter((record) => record.grade === grade).length })),
        recent: sorted.slice(0, 5).map((record) => ({ ...record })),
      };
    },
    async listAnalyses(query) {
      const q = query.q.trim().toLowerCase();
      const filtered = sorted.filter((record) => {
        const matchesSearch = !q || record.id.toLowerCase().includes(q) || record.subjectRef.toLowerCase().includes(q);
        const matchesStatus = query.status === "all" || record.status === query.status;
        const matchesGrade = query.grade === "all" || (query.grade === "ungraded" ? record.grade === null : record.grade === query.grade);
        return matchesSearch && matchesStatus && matchesGrade;
      });
      const pageCount = Math.max(1, Math.ceil(filtered.length / HISTORY_PAGE_SIZE));
      const requestedPage = Number.isSafeInteger(query.page) && query.page > 0 ? query.page : 1;
      const page = Math.min(requestedPage, pageCount);
      return {
        items: filtered.slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE).map((record) => ({ ...record })),
        total: filtered.length,
        totalRecords: sorted.length,
        page,
        pageSize: HISTORY_PAGE_SIZE,
        pageCount,
      };
    },
    async getAnalysis(id) {
      const record = sorted.find((record) => record.id === id);
      return record ? { ...record } : null;
    },
    async getAnalysisDetail(id) {
      const record = sorted.find((record) => record.id === id);
      if (!record) return null;
      const base = { record: { ...record }, timestamp: record.createdAt, modelVersion: null, fixtureVersion: "demo-result-v1", originalImage: null };
      if (record.status === "queued" || record.status === "processing") return {
        ...base, state: "pending", probabilities: null, explanation: null,
        message: "This fictional record illustrates a pending layout. No image is being processed and this status will not update automatically.",
      };
      if (record.status === "failed") return {
        ...base, state: "failed", probabilities: null, explanation: null,
        message: "This fictional record illustrates a failed layout. No real analysis was attempted, and there is no model job to retry.",
      };
      const result = results[id];
      if (!result || !probabilitiesAreValid(result.probabilities) || result.probabilities.indexOf(Math.max(...result.probabilities)) !== record.grade) return {
        ...base, state: "unavailable", probabilities: null, explanation: null,
        message: "Detailed demo output is unavailable for this record. Its historical example grade remains visible, but there are no probabilities or model explanations to display.",
      };
      return { ...base, ...result, probabilities: [...result.probabilities] as typeof result.probabilities, state: "completed" };
    },
  };
}

export const demoAnalysisAdapter = createDemoAnalysisAdapter(DEMO_ANALYSES, DEMO_RESULTS);
