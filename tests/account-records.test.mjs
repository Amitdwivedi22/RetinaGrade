import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";

test("private requests send cookies, bypass cache, and stream their supplied body without JSON conversion", async () => {
  const { accountRequest, AccountRequestError } = loadSource("src/lib/account/client.ts");
  const original = globalThis.fetch;
  const body = new Blob(["image bytes"], { type: "image/png" });
  try {
    let captured;
    globalThis.fetch = async (url, options) => { captured = { url, options }; return Response.json({ image: { id: "saved" } }, { status: 201 }); };
    assert.equal((await accountRequest("/api/images", { method: "POST", body, headers: { "Content-Type": "image/png" } })).image.id, "saved");
    assert.equal(captured.options.body, body); assert.equal(captured.options.credentials, "same-origin"); assert.equal(captured.options.cache, "no-store"); assert.equal(captured.options.headers.get("X-CSRF-Protection"), "1");
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await accountRequest("/api/images/owned", { method: "DELETE" }), null);
    globalThis.fetch = async () => Response.json({ error: { message: "Delete dependent analyses first." } }, { status: 409 });
    await assert.rejects(accountRequest("/api/images/owned", { method: "DELETE" }), (error) => error instanceof AccountRequestError && error.status === 409 && error.message === "Delete dependent analyses first.");
    globalThis.fetch = async () => new Response("internal diagnostic", { status: 503 });
    await assert.rejects(accountRequest("/api/images"), /request could not be completed/);
  } finally { globalThis.fetch = original; }
});

const require = createRequire(import.meta.url);
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");
const { SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
function renderAccount(component) {
  const { ToastProvider } = loadSource("src/components/ui/toast-provider.tsx");
  return renderToStaticMarkup(React.createElement(AppRouterContext.Provider, { value: { push() {}, refresh() {}, replace() {} } }, React.createElement(SearchParamsContext.Provider, { value: new URLSearchParams() }, React.createElement(ToastProvider, null, component))));
}
test("account upload has labeled controls, honest model state, and cannot submit before selection", () => {
  const { AccountUpload } = loadSource("src/components/account/upload.tsx");
  const html = renderAccount(React.createElement(AccountUpload));
  for (const id of ["account-image", "account-subject"]) assert(html.includes(`for="${id}"`));
  assert(/<input(?=[^>]*id="account-image")(?=[^>]*disabled)[^>]*>/.test(html));
  assert(html.includes("does not run or queue inference"));
  assert(/type="submit"[^>]*disabled/.test(html));
  assert(html.includes('role="status"'));
  assert(!html.includes("record saved")); assert(!html.includes("DEMO-AN-"));
});

test("account history query links preserve active filters and isolate demo navigation", () => {
  const { parseAccountHistoryQuery, accountHistoryHref, analysisListUrl } = loadSource("src/lib/account/query.ts");
  const query = parseAccountHistoryQuery(new URLSearchParams("q=%20Case%20%26%20ref%20&status=AWAITING_MODEL&page=2"));
  assert.deepEqual(query, { q: "Case & ref", status: "AWAITING_MODEL", sort: "newest", page: 2 });
  const next = new URL(accountHistoryHref(query, 3), "http://localhost"); assert.equal(next.pathname, "/history"); assert.equal(next.searchParams.get("q"), "Case & ref"); assert.equal(next.searchParams.get("page"), "3"); assert.equal(next.searchParams.get("status"), "AWAITING_MODEL");
  assert(!accountHistoryHref(query).includes("demo")); assert(analysisListUrl(query).startsWith("/api/analyses?"));
  for (const page of ["-1", "1.5", "100001", "bad"]) assert.equal(parseAccountHistoryQuery(new URLSearchParams(`page=${page}&status=queued`)).page, 1);
  assert.equal(parseAccountHistoryQuery(new URLSearchParams("status=queued")).status, "all");
  assert.equal(accountHistoryHref({ q: "", status: "all", page: 1 }), "/history");
});

test("filter presentation labels search/status and explains its disabled grade control", () => {
  const { HistoryFilters } = loadSource("src/components/account/records.tsx");
  const html = renderAccount(React.createElement(HistoryFilters, { query: { q: "REFERENCE", status: "AWAITING_MODEL", page: 4 } }));
  for (const id of ["account-history-search", "account-history-status", "account-history-grade"]) assert(html.includes(`for="${id}"`));
  assert(/<select[^>]*id="account-history-grade"[^>]*disabled/.test(html)); assert(html.includes('aria-describedby="account-history-grade-hint"'));
  assert(html.includes("requires a connected model")); assert(!html.includes('name="grade"')); assert(!html.includes('name="page"')); assert(!html.includes("/demo/history"));
});

test("model controls remain disabled with explanatory labels and no sample prediction values", () => {
  const { PredictionAvailability, AccountModelInformation } = loadSource("src/components/account/model.tsx");
  const props = { model: { connected: false, message: "Model not connected", version: null, predictionsAvailable: false, heatmapsAvailable: false }, loading: false, error: null, retry() {} };
  const html = renderAccount(React.createElement(PredictionAvailability, props));
  assert.equal((html.match(/<button[^>]*disabled/g) || []).length, 2); assert.equal((html.match(/aria-describedby=/g) || []).length, 2);
  for (const text of ["Model not connected", "Grade", "Confidence", "Unavailable", "No inference runs or is queued"]) assert(html.includes(text));
  const page = renderAccount(React.createElement(AccountModelInformation)); assert(!page.includes("demo-result-v1")); assert(!page.includes("/demo/analyses/")); assert(!page.includes("locally selected images are not uploaded"));
  const { RecordSummary } = loadSource("src/components/account/records.tsx");
  const record = renderAccount(React.createElement(RecordSummary, { item: { status: "AWAITING_MODEL", grade: 4, confidence: 0.99 } }));
  assert(record.includes("Awaiting model")); assert(!record.includes("Grade 4")); assert(!record.includes("0.99"));
});

test("dashboard renders provided account counts and honest empty/prediction states", () => {
  const { DashboardData, AccountDashboard } = loadSource("src/components/account/dashboard.tsx");
  const summary = { pendingCount: 3, predictionCount: 0, gradeCounts: [0,0,0,0,0], imageCount: 7, analysisCount: 3, statusCounts: { AWAITING_MODEL: 3, QUEUED: 0, PROCESSING: 0, COMPLETED: 0, FAILED: 0 }, recentAnalyses: [] };
  const html = renderAccount(React.createElement(DashboardData, { summary }));
  assert(html.includes("Account analysis summary")); assert(html.includes("Pending")); assert(html.includes("No analyses yet")); assert(html.includes("Grade distribution")); assert(!html.includes("DEMO-AN-"));
  const loading = renderAccount(React.createElement(AccountDashboard)); assert(loading.includes("Loading account summary")); assert(!loading.includes("Total analyses"));
});

test("session errors offer sign-in while server and network errors offer safe retries", () => {
  const { RequestFeedback } = loadSource("src/components/account/request-feedback.tsx");
  const { AccountRequestError } = loadSource("src/lib/account/client.ts");
  const expired = renderAccount(React.createElement(RequestFeedback, { error: new AccountRequestError("Session expired", 401), retry() {} }));
  assert(expired.includes("Sign in again")); assert(!expired.includes("Try again"));
  const unavailable = renderAccount(React.createElement(RequestFeedback, { error: new AccountRequestError("Service unavailable", 503), retry() {} })); assert(unavailable.includes("Try again")); assert(!unavailable.includes("/login"));
  const network = renderAccount(React.createElement(RequestFeedback, { error: new Error("private network diagnostic"), retry() {} })); assert(network.includes("Connection unavailable")); assert(!network.includes("diagnostic"));
});

test("resource controller cancels stale loads and discards late responses after disposal or session expiry", async () => {
  const { createAccountResource } = loadSource("src/lib/account/resource.ts");
  const pending = []; const states = [];
  const resource = createAccountResource((state) => states.push(state), (url, options) => new Promise((resolve, reject) => pending.push({ url, signal: options.signal, resolve, reject })));
  const first = resource.load("/api/analyses?page=1"); const second = resource.load("/api/analyses?page=2");
  assert(pending[0].signal.aborted); pending[1].resolve({ items: ["page2"] }); await second;
  pending[0].resolve({ items: ["stale-page1"] }); await first; assert.deepEqual(states.at(-1).data, { items: ["page2"] });
  const third = resource.load("/api/dashboard/summary"); resource.expire(); assert(pending[2].signal.aborted); assert.equal(states.at(-1).data, null); assert.equal(states.at(-1).error.status, 401);
  pending[2].resolve({ summary: "private" }); await third; assert.equal(states.at(-1).data, null);
  const fourth = resource.load("/api/model"); resource.dispose(); const length = states.length; pending[3].resolve({ model: "late" }); await fourth; assert.equal(states.length, length);
});

test("failed resources clear old payloads and can retry without inventing an empty success", async () => {
  const { createAccountResource } = loadSource("src/lib/account/resource.ts");
  const states = []; let failure = false;
  const resource = createAccountResource((state) => states.push(state), async () => { if (failure) throw new Error("offline"); return { summary: "owned" }; });
  await resource.load("/api/dashboard/summary"); assert.equal(states.at(-1).data.summary, "owned");
  failure = true; await resource.load("/api/dashboard/summary"); assert.equal(states.at(-1).data, null); assert(states.at(-1).error);
  failure = false; await resource.load("/api/dashboard/summary"); assert.equal(states.at(-1).error, null); assert.equal(states.at(-1).data.summary, "owned"); resource.dispose();
});
test("account history and details start in announced loading states without demo or prediction content", () => {
  const { AccountHistory, AccountDetail } = loadSource("src/components/account/records.tsx");
  const history = renderAccount(React.createElement(AccountHistory));
  assert(history.includes('aria-label="Analysis records"')); assert(history.includes('aria-label="Saved images"'));
  assert(history.includes("Loading analyses")); assert(history.includes("Loading images"));
  const detail = renderAccount(React.createElement(AccountDetail, { id: "owned-record" }));
  assert(detail.includes('role="status"')); assert(detail.includes("Loading analysis record")); assert(detail.includes('href="/history"'));
  for (const html of [history, detail]) { assert(!html.includes("DEMO-AN-")); assert(!html.includes("Confidence")); assert(!html.includes("heatmap")); }
});


test("account QUEUED status survives URL filters and has a label without prediction controls", () => {
  const { parseAccountHistoryQuery, analysisListUrl } = loadSource("src/lib/account/query.ts");
  const { ACCOUNT_STATUS_LABELS } = loadSource("src/lib/account/types.ts");
  const query = parseAccountHistoryQuery(new URLSearchParams("status=QUEUED&page=2"));
  assert.equal(query.status, "QUEUED"); assert(analysisListUrl(query).includes("status=QUEUED"));
  assert.equal(ACCOUNT_STATUS_LABELS.QUEUED, "Queued");
  const { RecordSummary } = loadSource("src/components/account/records.tsx");
  const html = renderAccount(React.createElement(RecordSummary, { item: { status: "QUEUED", grade: null, confidence: null } }));
  assert(html.includes("Queued")); assert(html.includes("No prediction is available"));
});

test("report downloads expire account resources only on unauthorized responses", async (t) => {
  const { requestAnalysisReport, isSessionExpired, SESSION_EXPIRED_EVENT } = loadSource("src/lib/account/client.ts");
  const events = new EventTarget();
  let expirations = 0;
  events.addEventListener(SESSION_EXPIRED_EVENT, () => expirations++);
  const previousWindow = globalThis.window;
  globalThis.window = events;
  try {
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response("%PDF-example", { headers: { "Content-Type": "application/pdf" } }));
    assert.equal(await (await requestAnalysisReport("record")).text(), "%PDF-example");
    fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }));
    await assert.rejects(requestAnalysisReport("record"), /Report unavailable/);
    assert.equal(expirations, 0);
    fetch.mock.mockImplementation(async () => new Response(null, { status: 401 }));
    await assert.rejects(requestAnalysisReport("record"), isSessionExpired);
    assert.equal(expirations, 1);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
