import { ACCOUNT_STATUSES, ACCOUNT_SORTS, type AccountHistoryQuery } from "./types";

export const ACCOUNT_HISTORY_PAGE_SIZE = 10;
// Browser URLs are normalized; the API validates its own inputs strictly.
export function parseAccountHistoryQuery(params: Pick<URLSearchParams, "get">): AccountHistoryQuery {
  const status = params.get("status");
  const page = Number(params.get("page"));
  return { q: (params.get("q") ?? "").trim().slice(0, 128), status: ACCOUNT_STATUSES.find((value) => value === status) ?? "all", sort: ACCOUNT_SORTS.find((value) => value === params.get("sort")) ?? "newest", page: Number.isSafeInteger(page) && page >= 1 && page <= 100000 ? page : 1 };
}
export function accountHistoryHref(query: AccountHistoryQuery, page = query.page) {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status !== "all") params.set("status", query.status);
  if (query.sort === "oldest") params.set("sort", query.sort);
  if (page > 1) params.set("page", String(page));
  return params.size ? `/history?${params}` : "/history";
}
export function analysisListUrl(query: AccountHistoryQuery) {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(ACCOUNT_HISTORY_PAGE_SIZE) });
  if (query.q) params.set("q", query.q);
  if (query.status !== "all") params.set("status", query.status);
  if (query.sort === "oldest") params.set("sort", query.sort);
  return `/api/analyses?${params}`;
}
