import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";

const { DEMO_ANALYSES } = loadSource("src/lib/analyses/fixtures.ts");
const { createDemoAnalysisAdapter, demoAnalysisAdapter } = loadSource("src/lib/analyses/demo-adapter.ts");
const { parseHistoryQuery, historyHref, DEFAULT_HISTORY_QUERY } = loadSource("src/lib/analyses/query.ts");
const query = (changes = {}) => ({ ...DEFAULT_HISTORY_QUERY, ...changes });
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));

async function pageData(route, props = {}) {
  const Page = loadSource(`src/app/(demo)/demo/${route}/page.tsx`).default;
  const page = Page(props);
  const boundary = page.props.children.find((child) => child?.type === React.Suspense);
  return boundary.props.children.type(boundary.props.children.props);
}

test("fixtures are immutable fictional examples with consistent grade/status pairs", () => {
  assert.equal(DEMO_ANALYSES.length, 24);
  assert.equal(new Set(DEMO_ANALYSES.map(({ id }) => id)).size, 24);
  assert(Object.isFrozen(DEMO_ANALYSES));
  for (const record of DEMO_ANALYSES) {
    assert(Object.isFrozen(record));
    assert.match(record.id, /^DEMO-AN-\d{3}$/);
    assert.match(record.subjectRef, /^DEMO-SUB-\d{3}$/);
    assert.equal(new Date(record.createdAt).toISOString(), record.createdAt);
    assert.deepEqual(Object.keys(record).sort(), ["createdAt", "grade", "id", "status", "subjectRef"]);
    if (record.status === "completed") assert([0, 1, 2, 3, 4].includes(record.grade));
    else assert.equal(record.grade, null);
  }
});

test("summary counts, recent records, and chart agree with the complete dataset", async () => {
  const summary = await demoAnalysisAdapter.getDashboardSummary();
  assert.equal(summary.total, 24);
  assert.equal(summary.completed, 18);
  assert.equal(summary.inProgress, 4);
  assert.equal(summary.failed, 2);
  assert.equal(summary.total, summary.completed + summary.inProgress + summary.failed);
  assert.equal(summary.gradeDistribution.reduce((sum, bucket) => sum + bucket.count, 0), summary.completed);
  for (const bucket of summary.gradeDistribution) assert.equal(bucket.count, DEMO_ANALYSES.filter((record) => record.grade === bucket.grade).length);
  const first = await demoAnalysisAdapter.listAnalyses(query());
  assert.deepEqual(summary.recent.map(({ id }) => id), first.items.slice(0, 5).map(({ id }) => id));
});

test("search trims and matches either ID or subject reference without case sensitivity", async () => {
  const byId = await demoAnalysisAdapter.listAnalyses(query({ q: "  demo-an-024  " }));
  assert.equal(byId.total, 1);
  assert.equal(byId.items[0].id, "DEMO-AN-024");
  const bySubject = await demoAnalysisAdapter.listAnalyses(query({ q: "demo-sub-001" }));
  assert.equal(bySubject.total, DEMO_ANALYSES.filter(({ subjectRef }) => subjectRef === "DEMO-SUB-001").length);
  assert(bySubject.items.every(({ subjectRef }) => subjectRef === "DEMO-SUB-001"));
});

test("status and grade filters combine with search, including Grade 0 and ungraded", async () => {
  const completed = await demoAnalysisAdapter.listAnalyses(query({ status: "completed" }));
  assert.equal(completed.total, 18);
  const zero = await demoAnalysisAdapter.listAnalyses(query({ q: "demo-sub", status: "completed", grade: 0 }));
  assert.equal(zero.total, 5);
  assert(zero.items.every(({ grade, status }) => grade === 0 && status === "completed"));
  const ungraded = await demoAnalysisAdapter.listAnalyses(query({ grade: "ungraded" }));
  assert.equal(ungraded.total, 6);
  assert(ungraded.items.every(({ grade }) => grade === null));
  assert.equal((await demoAnalysisAdapter.listAnalyses(query({ status: "completed", grade: "ungraded" }))).total, 0);
  assert.equal((await demoAnalysisAdapter.listAnalyses(query({ status: "failed", grade: 2 }))).total, 0);
});

test("pagination covers every record once, clamps pages, and filters before paging", async () => {
  const pages = await Promise.all([1, 2, 3].map((page) => demoAnalysisAdapter.listAnalyses(query({ page }))));
  assert(pages.every((page) => page.items.length === 8 && page.pageCount === 3));
  assert.equal(new Set(pages.flatMap(({ items }) => items.map(({ id }) => id))).size, 24);
  assert.equal((await demoAnalysisAdapter.listAnalyses(query({ page: 999 }))).page, 3);
  assert.equal((await demoAnalysisAdapter.listAnalyses(query({ page: -1 }))).page, 1);
  const filtered = await demoAnalysisAdapter.listAnalyses(query({ status: "failed", page: 3 }));
  assert.equal(filtered.page, 1);
  assert.equal(filtered.pageCount, 1);
  assert.equal(filtered.total, 2);
  assert.equal(filtered.totalRecords, 24);
});

test("sorting is newest-first with a stable ID tie-breaker and no input mutation", async () => {
  const records = [
    { ...DEMO_ANALYSES[0], id: "DEMO-AN-B", createdAt: "2026-10-01T09:00:00.000Z" },
    { ...DEMO_ANALYSES[0], id: "DEMO-AN-A", createdAt: "2026-10-01T09:00:00.000Z" },
    { ...DEMO_ANALYSES[0], id: "DEMO-AN-C", createdAt: "2026-10-02T09:00:00.000Z" },
  ];
  const adapter = createDemoAnalysisAdapter(records);
  assert.deepEqual((await adapter.listAnalyses(query())).items.map(({ id }) => id), ["DEMO-AN-C", "DEMO-AN-A", "DEMO-AN-B"]);
  assert.deepEqual(records.map(({ id }) => id), ["DEMO-AN-B", "DEMO-AN-A", "DEMO-AN-C"]);
});

test("adapter returns isolated records and null for unknown IDs", async () => {
  const record = await demoAnalysisAdapter.getAnalysis("DEMO-AN-001");
  assert.equal(record.id, "DEMO-AN-001");
  record.subjectRef = "changed";
  assert.notEqual((await demoAnalysisAdapter.getAnalysis("DEMO-AN-001")).subjectRef, "changed");
  assert.equal(await demoAnalysisAdapter.getAnalysis("missing"), null);
});

test("invalid and repeated query parameters normalize consistently", () => {
  assert.deepEqual(parseHistoryQuery({}), query());
  assert.deepEqual(parseHistoryQuery({ q: ["  DEMO-AN  ", "ignored"], status: ["failed", "completed"], grade: "0", page: "2" }), query({ q: "DEMO-AN", status: "failed", grade: 0, page: 2 }));
  for (const page of ["-1", "0", "1.2", "NaN", "9007199254740992"]) assert.equal(parseHistoryQuery({ page }).page, 1);
  assert.deepEqual(parseHistoryQuery({ status: "unknown", grade: "9" }), query());
  assert.equal(parseHistoryQuery({ grade: "ungraded" }).grade, "ungraded");
});

test("pagination links preserve filters, safely encode search, and omit default params", () => {
  assert.equal(historyHref(query()), "/demo/history");
  const href = new URL(historyHref(query({ q: "DEMO & example", status: "completed", grade: 0 }), 2), "http://example.local");
  assert.equal(href.searchParams.get("q"), "DEMO & example");
  assert.equal(href.searchParams.get("status"), "completed");
  assert.equal(href.searchParams.get("grade"), "0");
  assert.equal(href.searchParams.get("page"), "2");
});

test("empty adapters support zero summaries, no matches, and safe first-page defaults", async () => {
  const adapter = createDemoAnalysisAdapter([]);
  const summary = await adapter.getDashboardSummary();
  assert.equal(summary.total, 0);
  assert(summary.gradeDistribution.every(({ count }) => count === 0));
  assert.deepEqual(summary.recent, []);
  const page = await adapter.listAnalyses(query({ page: 5 }));
  assert.deepEqual(page, { items: [], total: 0, totalRecords: 0, page: 1, pageSize: 8, pageCount: 1 });
  assert.equal(await adapter.getAnalysis("DEMO-AN-001"), null);
});

test("dashboard empty state links to New Analysis without invalid chart widths", async () => {
  const { DashboardContent } = loadSource("src/components/analyses/dashboard-content.tsx");
  const summary = await createDemoAnalysisAdapter([]).getDashboardSummary();
  const html = render(DashboardContent, { summary });
  assert(html.includes("No analyses in this workspace"));
  assert(html.includes('href="/demo/new-analysis"'));
  assert(html.includes("No completed records"));
  assert(!/NaN|Infinity/.test(html));
});

test("history distinguishes an empty dataset from a filtered no-match state", async () => {
  const { HistoryContent } = loadSource("src/components/analyses/history-content.tsx");
  const empty = await createDemoAnalysisAdapter([]).listAnalyses(query());
  assert(render(HistoryContent, { query: query(), result: empty }).includes("No analyses yet"));
  const filteredQuery = query({ q: "no-such-record" });
  const filtered = await demoAnalysisAdapter.listAnalyses(filteredQuery);
  const html = render(HistoryContent, { query: filteredQuery, result: filtered });
  assert(html.includes("No matching analyses"));
  assert(html.includes("Clear filters"));
  assert(!html.includes("History pagination"));
});

test("history exposes labeled controls, a semantic table, mobile cards, and pagination", async () => {
  const { HistoryContent } = loadSource("src/components/analyses/history-content.tsx");
  const result = await demoAnalysisAdapter.listAnalyses(query());
  const html = render(HistoryContent, { query: query(), result });
  for (const id of ["history-search", "history-status", "history-grade"]) {
    assert(html.includes(`for="${id}"`));
    assert(html.includes(`id="${id}"`));
  }
  assert.match(html, /<form[^>]*action="\/demo\/history"/);
  assert(!html.includes('name="page"')); // Applying filters resets pagination.
  assert(html.includes('<caption class="sr-only">Demo analysis history</caption>'));
  assert(html.includes('scope="col"'));
  assert(html.includes('scope="row"'));
  assert(html.includes('aria-label="Demo analysis history"'));
  assert(html.includes('aria-label="History pagination"'));
  assert(html.includes("Page 1 of 3"));
  assert(html.includes('href="/demo/history?page=2"'));
  for (const record of result.items) assert(html.includes(`href="/demo/analyses/${record.id}"`));
});

test("page loaders use the adapter and unknown detail IDs trigger notFound", async () => {
  const dashboard = await pageData("dashboard");
  assert.equal(dashboard.props.summary.total, 24);
  const history = await pageData("history", { searchParams: Promise.resolve({ status: "failed", page: "99" }) });
  assert.equal(history.props.result.total, 2);
  assert.equal(history.props.query.page, 1);
  const detail = await pageData("analyses/[id]", { params: Promise.resolve({ id: "DEMO-AN-001" }) });
  assert(renderToStaticMarkup(detail).includes("DEMO-SUB-001"));
  await assert.rejects(pageData("analyses/[id]", { params: Promise.resolve({ id: "missing" }) }), (error) => error.digest === "NEXT_HTTP_ERROR_FALLBACK;404");
  const { generateStaticParams } = loadSource("src/app/(demo)/demo/analyses/[id]/page.tsx");
  assert.equal(new Set((await generateStaticParams()).map(({ id }) => id)).size, 24);
});

test("adapter rejections propagate to route boundaries rather than masquerading as empty data", async () => {
  for (const [method, route, props] of [
    ["getDashboardSummary", "dashboard", {}],
    ["listAnalyses", "history", { searchParams: Promise.resolve({}) }],
    ["getAnalysisDetail", "analyses/[id]", { params: Promise.resolve({ id: "DEMO-AN-001" }) }],
  ]) {
    const original = demoAnalysisAdapter[method];
    try {
      demoAnalysisAdapter[method] = async () => { throw new Error("test adapter rejection"); };
      await assert.rejects(pageData(route, props), /test adapter rejection/);
    } finally {
      demoAnalysisAdapter[method] = original;
    }
  }
});

test("route error views present a generic alert and use the installed Next.js retry API", () => {
  for (const route of ["dashboard", "history", "analyses/[id]"]) {
    const ErrorView = loadSource(`src/app/(demo)/demo/${route}/error.tsx`).default;
    const retry = () => {};
    const tree = ErrorView({ retry, error: new Error("private message") });
    const html = renderToStaticMarkup(tree);
    assert(html.includes('role="alert"'));
    assert(html.includes("Retry"));
    assert(!html.includes("private message"));
    assert.equal(tree.props.retry, retry);
  }
});

test("loading states remain accessible and detail navigation keeps History selected", () => {
  for (const route of ["dashboard", "history", "analyses/[id]"]) {
    const Loading = loadSource(`src/app/(demo)/demo/${route}/loading.tsx`).default;
    assert(render(Loading).includes('role="status"'));
  }
  const require = createRequire(import.meta.url);
  const { PathnameContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { ApplicationShell } = loadSource("src/components/application-shell.tsx");
  const html = renderToStaticMarkup(React.createElement(PathnameContext.Provider, { value: "/demo/analyses/DEMO-AN-001" }, React.createElement(ApplicationShell, { demo: true }, "Demo detail")));
  const history = [...html.matchAll(/<a\b[^>]*>/g)].find(([tag]) => tag.includes('href="/demo/history"') && tag.includes('aria-current="page"'));
  assert(history);
  assert(html.includes("Analysis details"));
  const demoBadge = html.match(/<span[^>]*>Demo data<\/span>/)?.[0];
  assert(demoBadge);
  assert(!demoBadge.includes("hidden"));
});
