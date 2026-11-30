import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";
const require = createRequire(import.meta.url);
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
function render(component) {
  const { ToastProvider } = loadSource("src/components/ui/toast-provider.tsx");
  return renderToStaticMarkup(React.createElement(AppRouterContext.Provider, { value: { push() {}, refresh() {}, replace() {} } },
    React.createElement(SearchParamsContext.Provider, { value: new URLSearchParams() }, React.createElement(ToastProvider, null, component))));
}
const record = { id: "record", imageAssetId: "image", subjectRef: "RESEARCH", createdAt: "2026-01-01T00:00:00Z", status: "FAILED", failureCode: "INTERRUPTED", grade: null, confidence: null, probabilities: null,
  image: { id: "image", filename: "image.png", width: 3, height: 2, byteSize: 100, mimeType: "image/png", createdAt: "2026-01-01T00:00:00Z", analysisCount: 1 } };

test("history sorts survive query normalization, pagination and API URLs without carrying a page into filter submission", () => {
  const query = loadSource("src/lib/account/query.ts"); const { HistoryFilters } = loadSource("src/components/account/records.tsx");
  const selected = query.parseAccountHistoryQuery(new URLSearchParams("q=RESEARCH&status=FAILED&sort=oldest&page=4"));
  assert.deepEqual(selected, { q: "RESEARCH", status: "FAILED", sort: "oldest", page: 4 });
  for (const href of [query.accountHistoryHref(selected, 5), query.analysisListUrl(selected)]) {
    const parsed = new URL(href, "http://localhost"); assert.equal(parsed.searchParams.get("sort"), "oldest"); assert.equal(parsed.searchParams.get("q"), "RESEARCH"); assert.equal(parsed.searchParams.get("status"), "FAILED");
  }
  assert.equal(query.parseAccountHistoryQuery(new URLSearchParams("sort=grade")).sort, "newest"); assert(!query.accountHistoryHref({ ...selected, sort: "newest" }).includes("sort="));
  const html = render(React.createElement(HistoryFilters, { query: selected }));
  assert(html.includes('for="account-history-sort"')); assert(html.includes('name="sort"')); assert(html.includes('value="oldest" selected')); assert(!html.includes('name="page"'));
});

test("retry eligibility and active deletion policy are explicit and failure text remains allowlisted", () => {
  const policy = loadSource("src/lib/account/analysis-policy.ts"); const { RetryAnalysisControl, RecordSummary } = loadSource("src/components/account/records.tsx");
  for (const status of ["AWAITING_MODEL", "QUEUED", "PROCESSING", "COMPLETED", "FAILED"]) {
    assert.equal(policy.isAnalysisRetryEligible(status), status === "FAILED"); assert.equal(policy.isAnalysisActive(status), ["QUEUED", "PROCESSING"].includes(status));
    const html = render(React.createElement(RetryAnalysisControl, { status }));
    if (status === "FAILED") { assert(/<button\b[^>]*\sdisabled(?:=|[\s>])/.test(html)); assert(html.includes("Retry analysis")); assert(html.includes("Model not configured")); assert(html.includes("aria-describedby=")); }
    else assert(!html.includes("Retry analysis"));
  }
  assert.equal(policy.safeAnalysisFailureCode("secret /private/path"), null);
  const legacy = render(React.createElement(RecordSummary, { item: { ...record, failureCode: "/private/path", failureMessage: "private-secret" } }));
  assert(legacy.includes("Failure details are unavailable")); assert(!legacy.includes("/private/path")); assert(!legacy.includes("private-secret"));
  const queued = render(React.createElement(RecordSummary, { item: { ...record, status: "QUEUED" } }));
  assert(queued.includes("Recorded:")); assert(queued.includes("does not confirm active execution"));
});

test("failed execution requests retain codes and correlation but never emit successful-mutation events", async () => {
  const { accountRequest, AccountRequestError, isModelNotConfigured } = loadSource("src/lib/account/client.ts");
  const originalFetch = globalThis.fetch; const originalWindow = globalThis.window; const events = [];
  const id = "37f79c01-608a-4e7f-8781-9f5df2bb3142";
  try {
    globalThis.window = { dispatchEvent(event) { events.push(event.type); } };
    globalThis.fetch = async () => Response.json({ error: { code: "MODEL_NOT_CONFIGURED", message: "Model not configured.", requestId: id } }, { status: 503 });
    await assert.rejects(accountRequest("/api/analyses/record/retry", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }), (error) => error instanceof AccountRequestError && error.code === "MODEL_NOT_CONFIGURED" && error.requestId === id && isModelNotConfigured(error));
    assert.deepEqual(events, []);
    globalThis.fetch = async () => Response.json({ error: { code: "../unsafe-code", message: "Unavailable." } }, { status: 503 });
    await assert.rejects(accountRequest("/api/analyses/record/retry"), (error) => error.code === undefined);
    assert.equal(new AccountRequestError("old constructor", 503, id).requestId, id);
  } finally { globalThis.fetch = originalFetch; if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; }
});

test("model-not-configured feedback explains unchanged data and offers information instead of retry", () => {
  const { RequestFeedback } = loadSource("src/components/account/request-feedback.tsx"); const { AccountRequestError } = loadSource("src/lib/account/client.ts");
  const html = render(React.createElement(RequestFeedback, { error: new AccountRequestError("fallback", 503, undefined, "MODEL_NOT_CONFIGURED"), retry() {} }));
  assert(html.includes("Your record is unchanged")); assert(html.includes("no inference has been queued")); assert(html.includes("/model-information")); assert(!html.includes("Try again"));
  const ordinary = render(React.createElement(RequestFeedback, { error: new AccountRequestError("State changed.", 409, undefined, "ANALYSIS_STATE_CONFLICT"), retry() {}, retryLabel: "Refresh record" }));
  assert(ordinary.includes("Refresh record")); assert(!ordinary.includes("Sign in again"));
});

test("list and detail presentations disable deletion for active records and show failed-record controls", () => {
  const resources = loadSource("src/components/account/use-account-resource.ts"); const original = resources.useAccountResource;
  const { RecordsList, AccountDetail } = loadSource("src/components/account/records.tsx");
  const model = { connected: false, message: "Model not connected", version: null, predictionsAvailable: false, heatmapsAvailable: false };
  try {
    for (const status of ["QUEUED", "PROCESSING", "FAILED"]) {
      const item = { ...record, status };
      resources.useAccountResource = (url) => ({ loading: false, error: null, retry() {}, data: url === "/api/model" ? { model } : url.startsWith("/api/analyses/") ? { analysis: item } : { items: [item], page: 1, pageSize: 10, total: 1, totalRecords: 1, pageCount: 1 } });
      const list = render(React.createElement(RecordsList, { kind: "analyses", query: { q: "", status: "all", sort: "newest", page: 1 } }));
      const detail = render(React.createElement(AccountDetail, { id: item.id }));
      for (const html of [list, detail]) {
        const buttons = [...html.replace(/<dialog\b[\s\S]*?<\/dialog>/g, "").matchAll(/<button\b[^>]*>[^<]*Delete[^<]*<\/button>/g)].map((match) => match[0]);
        assert.equal(buttons.length, 1); assert.equal(/\sdisabled(?:=|[\s>])/.test(buttons[0]), status !== "FAILED");
        if (status === "FAILED") { assert(html.includes("Retry analysis")); assert(html.includes("The analysis was interrupted")); }
        else assert(html.includes("cannot be deleted"));
      }
    }
  } finally { resources.useAccountResource = original; }
});
