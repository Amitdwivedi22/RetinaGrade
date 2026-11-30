import assert from "node:assert/strict";
import { File } from "node:buffer";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadSource } from "./load-source.mjs";

const { validateImageFile, createImageSelectionController, EMPTY_IMAGE_SELECTION } = loadSource("src/lib/upload/image-selection.ts");
const { UPLOAD_CONFIG, formatFileSize } = loadSource("src/lib/upload/config.ts");
const { demoAnalysisAdapter, createDemoAnalysisAdapter } = loadSource("src/lib/analyses/demo-adapter.ts");
const { DEMO_ANALYSES } = loadSource("src/lib/analyses/fixtures.ts");
const { demoProbabilities, modelConfidence, formatProbability, probabilitiesAreValid, SAMPLE_RESULT_HREF } = loadSource("src/lib/analyses/results.ts");
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
const jpegHeader = [255, 216, 255, 224, 0, 16, 74, 70];
const png = () => new File([new Uint8Array(pngHeader)], "sample.png", { type: "image/png" });
const jpeg = () => new File([new Uint8Array(jpegHeader)], "sample.jpeg", { type: "image/jpeg" });
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function harness(decode = async () => ({ width: 800, height: 600 }), config = UPLOAD_CONFIG) {
  let state = { ...EMPTY_IMAGE_SELECTION };
  const states = [];
  const created = [];
  const revoked = [];
  const platform = {
    createObjectURL() { const url = `blob:test-${created.length + 1}`; created.push(url); return url; },
    revokeObjectURL(url) { revoked.push(url); },
    decode,
  };
  const controller = createImageSelectionController(config, platform, (next) => { state = next; states.push(next); });
  return { controller, created, revoked, states, get state() { return state; } };
}

test("file validation accepts JPEG/PNG signatures and empty MIME with matching extensions", async () => {
  await validateImageFile(png(), UPLOAD_CONFIG);
  await validateImageFile(jpeg(), UPLOAD_CONFIG);
  await validateImageFile(new File([new Uint8Array(pngHeader)], "SAMPLE.PNG"), UPLOAD_CONFIG);
  assert.equal(formatFileSize(UPLOAD_CONFIG.maxSizeBytes), "10 MiB");
});

test("empty, oversized, unsupported, and contradictory files are rejected", async () => {
  await assert.rejects(validateImageFile(new File([], "empty.png", { type: "image/png" }), UPLOAD_CONFIG), /empty/);
  await validateImageFile(png(), { maxSizeBytes: 8 });
  await assert.rejects(validateImageFile(png(), { maxSizeBytes: 7 }), /no larger/);
  for (const file of [
    new File([new Uint8Array(pngHeader)], "image.gif", { type: "image/gif" }),
    new File([new Uint8Array(pngHeader)], "image.png", { type: "image/jpeg" }),
    new File([new Uint8Array(pngHeader)], "image.jpeg", { type: "image/jpeg" }),
    new File(["not an image"], "image.png", { type: "image/png" }),
  ]) await assert.rejects(validateImageFile(file, UPLOAD_CONFIG), /JPEG|PNG/);
});

test("select, replace, remove, and unmount release each owned URL exactly once", async () => {
  const h = harness();
  await h.controller.select([png()]);
  assert.equal(h.state.preview.url, "blob:test-1");
  assert.equal(h.state.preview.filename, "sample.png");
  assert.equal(h.state.preview.width, 800);
  assert(h.states.some(({ checking }) => checking));
  assert.match(h.state.notice, /Nothing was uploaded, saved, or analyzed/);
  await h.controller.select([jpeg()]);
  assert.equal(h.state.preview.filename, "sample.jpeg");
  assert.deepEqual(h.revoked, ["blob:test-1"]);
  h.controller.remove();
  assert.equal(h.state.preview, null);
  assert.deepEqual(h.revoked, ["blob:test-1", "blob:test-2"]);
  await h.controller.select([png()]);
  h.controller.dispose();
  h.controller.dispose();
  assert.deepEqual(h.revoked, h.created);
});

test("invalid replacements preserve the previous preview without leaking temporary URLs", async () => {
  let decodeCount = 0;
  const h = harness(async () => {
    if (++decodeCount > 1) throw new Error("private decoder diagnostic");
    return { width: 640, height: 480 };
  });
  await h.controller.select([png()]);
  await h.controller.select([png(), jpeg()]);
  assert.match(h.state.error, /one image/);
  assert.equal(h.state.preview.url, "blob:test-1");
  await h.controller.select([jpeg()]);
  assert.match(h.state.error, /could not be read/);
  assert(!h.state.error.includes("private decoder diagnostic"));
  assert.equal(h.state.preview.url, "blob:test-1");
  assert.deepEqual(h.revoked, ["blob:test-2"]);
  const count = h.states.length;
  await h.controller.select([]); // Canceling a file picker changes nothing.
  assert.equal(h.states.length, count);
  h.controller.dispose();
  assert.deepEqual(new Set(h.revoked), new Set(h.created));
});

test("decode rejection and invalid dimensions discard the new candidate", async () => {
  for (const decode of [async () => { throw new Error("corrupt image"); }, async () => ({ width: 0, height: 10 }), async () => ({ width: NaN, height: 10 })]) {
    const h = harness(decode);
    await h.controller.select([png()]);
    assert.equal(h.state.preview, null);
    assert.equal(h.state.checking, false);
    assert(h.state.error);
    assert.deepEqual(h.created, h.revoked);
    h.controller.dispose();
  }
});

test("stale header validation cannot create a URL after a newer selection", async () => {
  const header = deferred();
  const slowFile = { name: "slow.png", type: "image/png", size: 8, slice: () => ({ arrayBuffer: () => header.promise }) };
  const h = harness();
  const first = h.controller.select([slowFile]);
  await h.controller.select([jpeg()]);
  header.resolve(new Uint8Array(pngHeader).buffer);
  await first;
  assert.equal(h.state.preview.filename, "sample.jpeg");
  assert.equal(h.created.length, 1);
  h.controller.dispose();
});

test("stale decode results cannot replace a newer image and are revoked immediately", async () => {
  const decode = deferred();
  const entered = deferred();
  let count = 0;
  const h = harness(() => {
    if (++count === 1) { entered.resolve(); return decode.promise; }
    return Promise.resolve({ width: 20, height: 20 });
  });
  const first = h.controller.select([png()]);
  await entered.promise;
  await h.controller.select([jpeg()]);
  assert.deepEqual(h.revoked, ["blob:test-1"]);
  decode.resolve({ width: 1000, height: 1000 });
  await first;
  assert.equal(h.state.preview.filename, "sample.jpeg");
  assert.equal(h.state.preview.width, 20);
  h.controller.dispose();
  assert.deepEqual(h.created, h.revoked);
});

test("remove and unmount cancel pending decoding without late updates or URL leaks", async () => {
  for (const action of ["remove", "dispose"]) {
    const decode = deferred();
    const entered = deferred();
    const h = harness(() => { entered.resolve(); return decode.promise; });
    const selection = h.controller.select([png()]);
    await entered.promise;
    h.controller[action]();
    const count = h.states.length;
    assert.deepEqual(h.created, h.revoked);
    decode.resolve({ width: 10, height: 10 });
    await selection;
    assert.equal(h.states.length, count);
    assert.equal(h.state.preview, null);
    h.controller.dispose();
    assert.equal(h.revoked.length, 1);
  }
});

test("disposal during header validation prevents any preview allocation", async () => {
  const header = deferred();
  const file = { name: "late.png", type: "image/png", size: 8, slice: () => ({ arrayBuffer: () => header.promise }) };
  const h = harness();
  const selection = h.controller.select([file]);
  h.controller.dispose();
  const count = h.states.length;
  header.resolve(new Uint8Array(pngHeader).buffer);
  await selection;
  assert.equal(h.created.length, 0);
  assert.equal(h.states.length, count);
});

test("demo probabilities sum exactly to one and display exactly 100 percent", () => {
  for (const grade of [0, 1, 2, 3, 4]) {
    const probabilities = demoProbabilities(grade);
    assert.equal(probabilities.length, 5);
    assert.equal(probabilities.reduce((sum, value) => sum + value, 0), 1);
    assert(probabilitiesAreValid(probabilities));
    assert.equal(probabilities.indexOf(modelConfidence(probabilities)), grade);
    assert.equal(formatProbability(modelConfidence(probabilities)), "75%");
    assert.equal(probabilities.reduce((sum, value) => sum + parseFloat(formatProbability(value)), 0), 100);
  }
  for (const values of [[1], [1, 0, 0, 0, 1], [-0.1, 1.1, 0, 0, 0], [NaN, 0, 0, 0, 1]]) assert(!probabilitiesAreValid(values));
  const sparse = new Array(5); sparse[0] = 1;
  assert(!probabilitiesAreValid(sparse));
});

test("the detail adapter exposes every state without changing history summaries", async () => {
  const states = new Map();
  for (const record of DEMO_ANALYSES) {
    const detail = await demoAnalysisAdapter.getAnalysisDetail(record.id);
    states.set(detail.state, (states.get(detail.state) ?? 0) + 1);
    assert.equal(detail.timestamp, record.createdAt);
    assert.equal(detail.modelVersion, null);
    assert.equal(detail.originalImage, null);
    assert.equal(detail.explanation, null);
    if (detail.state === "completed") {
      assert.equal(detail.probabilities.reduce((sum, value) => sum + value, 0), 1);
      assert.equal(detail.probabilities.indexOf(modelConfidence(detail.probabilities)), record.grade);
    } else assert.equal(detail.probabilities, null);
  }
  assert.deepEqual(Object.fromEntries(states), { completed: 17, pending: 4, failed: 2, unavailable: 1 });
  assert.equal((await demoAnalysisAdapter.getDashboardSummary()).completed, 18);
  assert.equal(await demoAnalysisAdapter.getAnalysisDetail("missing"), null);
});

test("invalid or grade-inconsistent probability payloads produce unavailable details", async () => {
  const record = DEMO_ANALYSES.find(({ status }) => status === "completed");
  for (const probabilities of [[0.1, 0.1, 0.1, 0.1, 0.1], demoProbabilities(1)]) {
    const adapter = createDemoAnalysisAdapter([record], { [record.id]: { probabilities, originalImage: null, explanation: null, fixtureVersion: "test-only" } });
    assert.equal((await adapter.getAnalysisDetail(record.id)).state, "unavailable");
  }
});

test("completed result panels remain honest about fictional data and absent assets", async () => {
  const { AnalysisDetailContent } = loadSource("src/components/analyses/analysis-detail-content.tsx");
  const detail = await demoAnalysisAdapter.getAnalysisDetail("DEMO-AN-003");
  const html = render(AnalysisDetailContent, { detail });
  for (const text of ["Demo result", "Original image unavailable", "No explanation asset available", "Model version", "Not connected", "Sample timestamp (UTC)", "demo-result-v1", "Total probability: 100%", "not a measure of correctness or clinical certainty"]) assert(html.includes(text), text);
  assert(!html.includes('type="range"'));
  assert(!html.includes("Hide overlay"));
  assert.equal((html.match(/6.25%<\/dd>/g) ?? []).length, 4);
});

test("pending, failed, and unavailable layouts do not invent probability outputs", async () => {
  const { AnalysisDetailContent } = loadSource("src/components/analyses/analysis-detail-content.tsx");
  for (const [id, expected] of [["DEMO-AN-005", "Sample pending state"], ["DEMO-AN-009", "Sample failed state"], ["DEMO-AN-018", "Detailed output unavailable"]]) {
    const html = render(AnalysisDetailContent, { detail: await demoAnalysisAdapter.getAnalysisDetail(id) });
    assert(html.includes(expected));
    assert(html.includes("Demo result"));
    assert(html.includes("Probabilities and confidence unavailable"));
    assert(!html.includes("Total probability: 100%"));
    assert(!html.includes("75%"));
    assert(!html.includes("Retry analysis"));
  }
});

test("overlay controls require aligned assets and label their test-only provenance", () => {
  const { ExplanationViewer } = loadSource("src/components/analyses/explanation-viewer.tsx");
  const original = { src: "/test-only/original.png", alt: "Test geometry", width: 8, height: 8 };
  const explanation = { image: { src: "/test-only/overlay.png", alt: "Synthetic test overlay", width: 8, height: 8 }, label: "Component test", provenance: "Synthetic geometry for testing only, not a model explanation" };
  const html = render(ExplanationViewer, { original, explanation });
  assert(html.includes('aria-pressed="true"'));
  assert(html.includes('type="range"'));
  assert(html.includes("Overlay opacity"));
  assert(html.includes("Synthetic geometry for testing only"));
  const mismatched = render(ExplanationViewer, { original, explanation: { ...explanation, image: { ...explanation.image, width: 9 } } });
  assert(mismatched.includes("not aligned"));
  assert(!mismatched.includes('type="range"'));
});

test("upload-to-sample access is independent, labeled, and needs no selection", async () => {
  const Page = loadSource("src/app/(demo)/demo/new-analysis/page.tsx").default;
  const { ToastProvider } = loadSource("src/components/ui/toast-provider.tsx");
  const html = renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(Page)));
  assert(html.includes("Research prototype. Clinical confirmation required."));
  assert(html.includes("Your image has not been uploaded, saved, or analyzed."));
  assert(html.includes('type="file"'));
  assert(html.includes('for="image-file"'));
  assert(html.includes('for="subject-reference"'));
  assert(html.includes('role="alert"'));
  assert(html.includes('role="status"'));
  assert(html.includes(`href="${SAMPLE_RESULT_HREF}"`));
  assert(html.includes("View sample result"));
  assert(!html.includes("<form"));
  assert(!SAMPLE_RESULT_HREF.includes("?"));
  const sample = await demoAnalysisAdapter.getAnalysisDetail(SAMPLE_RESULT_HREF.split("/").pop());
  assert.equal(sample.state, "completed");
  assert.equal(sample.originalImage, null);
});

test("detail page static content includes the required confirmation notice", () => {
  const Page = loadSource("src/app/(demo)/demo/analyses/[id]/page.tsx").default;
  const page = Page({ params: Promise.resolve({ id: "DEMO-AN-003" }) });
  const staticChildren = page.props.children.filter((child) => child?.type !== React.Suspense);
  assert(renderToStaticMarkup(React.createElement(React.Fragment, null, ...staticChildren)).includes("Research prototype. Clinical confirmation required."));
});
