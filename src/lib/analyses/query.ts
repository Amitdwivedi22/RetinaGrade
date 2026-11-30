import { ANALYSIS_STATUSES, GRADES, type HistoryQuery } from "@/lib/analyses/types";

export const HISTORY_PAGE_SIZE = 8;
export const DEFAULT_HISTORY_QUERY: Readonly<HistoryQuery> = { q: "", status: "all", grade: "all", page: 1 };
export type HistorySearchParams = Record<string, string | string[] | undefined>;

export function parseHistoryQuery(params: HistorySearchParams): HistoryQuery {
  const first = (name: string) => {
    const value = params[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const status = first("status");
  const grade = first("grade");
  const page = Number(first("page"));
  return {
    q: first("q")?.trim() ?? "",
    status: ANALYSIS_STATUSES.find((value) => value === status) ?? "all",
    grade: grade === "ungraded" ? "ungraded" : GRADES.find((value) => String(value) === grade) ?? "all",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

export function historyHref(query: HistoryQuery, page = query.page): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status !== "all") params.set("status", query.status);
  if (query.grade !== "all") params.set("grade", String(query.grade));
  if (page > 1) params.set("page", String(page));
  return params.size ? `/demo/history?${params}` : "/demo/history";
}
