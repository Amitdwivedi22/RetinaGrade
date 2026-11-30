import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createServer } from "node:http";
import { once } from "node:events";
import sharp from "sharp";
import { getInferenceConfig } from "../../src/server/inference/config";
import { createInferenceClient } from "../../src/server/inference/client";
import { INFERENCE_CONTRACT_VERSION, MAX_EXPLANATION_BYTES, inferenceResponseSchema, type InferenceInput, type InferenceResponse } from "../../src/server/inference/contract";
import { InferenceError } from "../../src/server/inference/errors";
import { requireAnalysisExecution, getModelInformation } from "../../src/server/services/model";

// Synthetic pixels and probabilities exist only in this isolated test module.
const png = await sharp({ create: { width: 3, height: 2, channels: 3, background: "blue" } }).png().toBuffer();
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const environment = { AI_SERVICE_URL: "http://127.0.0.1:8000", AI_SERVICE_TOKEN: "test-only-credential-12345678901234567890" };
function input(bytes = png): InferenceInput {
  return { requestId: randomUUID(), modelVersion: "test-model-1", preprocessingVersion: "test-preprocess-1", image: { stream: Readable.from([bytes]), byteSize: bytes.length, width: 3, height: 2, sha256: digest(bytes) } };
}
function result(values: InferenceInput): InferenceResponse {
  return { contractVersion: INFERENCE_CONTRACT_VERSION, requestId: values.requestId, grade: 2, probabilities: [0.05, 0.05, 0.8, 0.05, 0.05], probabilityCalibration: "uncalibrated", modelVersion: values.modelVersion, preprocessingVersion: values.preprocessingVersion, inferenceDurationMs: 12.5, explanation: null };
}
const failure = (code: string, status?: number) => (error: unknown) => error instanceof InferenceError && error.code === code && (status === undefined || error.status === status) && !error.message.includes(environment.AI_SERVICE_TOKEN) && !error.message.includes(environment.AI_SERVICE_URL) && !error.message.includes("private-diagnostic");
async function consume(init?: RequestInit) { return Buffer.from(await new Response(init?.body).arrayBuffer()); }
function responding(values: InferenceInput, body: unknown = result(values)): typeof fetch {
  return async (_url, init) => { await consume(init); return Response.json(body); };
}

test("inference config is lazy, optional, bounded and limited to a trusted origin", async () => {
  const client = createInferenceClient({ environment: {}, fetch: async () => { assert.fail("No request without configuration"); } });
  for (const supplied of [{}, { AI_SERVICE_URL: environment.AI_SERVICE_URL }, { AI_SERVICE_TOKEN: environment.AI_SERVICE_TOKEN }]) assert.throws(() => getInferenceConfig(supplied), failure("MODEL_NOT_CONFIGURED", 503));
  const source = input(); await assert.rejects(client.infer(source), failure("MODEL_NOT_CONFIGURED")); assert(source.image.stream.destroyed);
  const defaults = getInferenceConfig(environment); assert.equal(defaults.timeoutMs, 30000); assert.equal(defaults.maxResponseBytes, 12 * 1024 * 1024); assert.equal(defaults.endpoint, "http://127.0.0.1:8000/v1/infer");
  for (const patch of [
    { AI_SERVICE_URL: "ftp://internal.example" }, { AI_SERVICE_URL: "https://user:secret@internal.example" },
    { AI_SERVICE_URL: "https://internal.example/prefix" }, { AI_SERVICE_URL: "https://internal.example/?" }, { AI_SERVICE_URL: "https://internal.example/#" },
    { AI_SERVICE_URL: "https://internal.example?x=1" }, { AI_SERVICE_URL: "https://internal.example#x" },
    { AI_SERVICE_TOKEN: "too-short" }, { AI_SERVICE_TOKEN: "x".repeat(513) }, { AI_SERVICE_TOKEN: "x".repeat(32) + "\r\nInjected: secret" },
    { AI_SERVICE_TIMEOUT_MS: "999" }, { AI_SERVICE_TIMEOUT_MS: "120001" }, { AI_SERVICE_TIMEOUT_MS: "NaN" },
    { AI_SERVICE_MAX_RESPONSE_BYTES: "1023" }, { AI_SERVICE_MAX_RESPONSE_BYTES: "16777217" },
    { NODE_ENV: "production" },
  ]) assert.throws(() => getInferenceConfig({ ...environment, ...patch }), failure("INFERENCE_CONFIGURATION_INVALID", 503));
  assert.equal(getInferenceConfig({ ...environment, NODE_ENV: "production", AI_SERVICE_URL: "https://ai.internal.example" }).endpoint, "https://ai.internal.example/v1/infer");
});

test("client streams PNG with fixed endpoint, authentication and version metadata", async () => {
  const values = input(); let calls = 0;
  const client = createInferenceClient({ environment, fetch: async (url, init) => {
    calls++; assert.equal(url, "http://127.0.0.1:8000/v1/infer"); assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "manual"); assert.equal(init?.cache, "no-store"); assert.equal(init?.credentials, "omit");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), `Bearer ${environment.AI_SERVICE_TOKEN}`); assert.equal(headers.get("cookie"), null);
    assert.equal(headers.get("x-inference-contract"), INFERENCE_CONTRACT_VERSION); assert.equal(headers.get("x-inference-request-id"), values.requestId);
    assert.equal(headers.get("x-model-version"), values.modelVersion); assert.equal(headers.get("x-preprocessing-version"), values.preprocessingVersion);
    assert.equal(headers.get("x-image-sha256"), digest(png)); assert.equal(headers.get("content-type"), "image/png"); assert.equal(headers.get("content-length"), String(png.length));
    assert.equal(headers.get("x-image-width"), "3"); assert.equal(headers.get("x-image-height"), "2");
    assert.deepEqual(await consume(init), png); return Response.json(result(values));
  } });
  assert.deepEqual(await client.infer(values), result(values)); assert.equal(calls, 1); assert(values.image.stream.destroyed);
});

test("request metadata rejects URL injection, invalid versions, dimensions and sizes before fetch", async () => {
  let calls = 0; const client = createInferenceClient({ environment, fetch: async () => { calls++; throw new Error("unexpected network"); } });
  const patches = [
    { url: "https://attacker.example" }, { requestId: "not-a-uuid" }, { modelVersion: "bad\r\nHeader: value" }, { preprocessingVersion: "" },
    { image: { width: 8193 } }, { image: { width: 8192, height: 8192 } }, { image: { byteSize: 0 } }, { image: { byteSize: 128 * 1024 * 1024 + 1 } },
    { image: { sha256: "x".repeat(64) } }, { image: { url: "file:///private" } },
  ];
  for (const patch of patches) {
    const values = input(); const payload = { ...values, ...patch, image: { ...values.image, ...patch.image } };
    await assert.rejects(client.infer(payload as InferenceInput), failure("INFERENCE_INPUT_INVALID", 400)); assert(values.image.stream.destroyed);
  }
  assert.equal(calls, 0);
});

test("native fetch interoperates with a disposable HTTP fixture and never follows artifact/service redirects", async () => {
  let values = input(); let redirect = false; let unexpectedRequests = 0; let requests = 0;
  const server = createServer(async (request, response) => {
    if (request.url !== "/v1/infer") { unexpectedRequests++; response.writeHead(500).end(); return; }
    requests++;
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    assert.deepEqual(Buffer.concat(chunks), png); assert.equal(request.headers.authorization, `Bearer ${environment.AI_SERVICE_TOKEN}`);
    assert.equal(request.headers["x-inference-request-id"], values.requestId);
    if (redirect) { response.writeHead(307, { Location: "/credential-leak-target" }).end(); return; }
    response.writeHead(200, { "Content-Type": "application/json" }); response.end(JSON.stringify(result(values)));
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  try {
    const address = server.address(); assert(address && typeof address !== "string");
    const client = createInferenceClient({ environment: { ...environment, AI_SERVICE_URL: `http://127.0.0.1:${address.port}` } });
    assert.deepEqual(await client.infer(values), result(values));
    redirect = true; values = input(); await assert.rejects(client.infer(values), failure("INFERENCE_UPSTREAM_ERROR", 502));
    assert.equal(requests, 2); assert.equal(unexpectedRequests, 0);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
});

test("upload validates streamed byte count, checksum and PNG signature and closes failed streams", async () => {
  for (const kind of ["short", "long", "checksum", "signature", "source-error", "object"] as const) {
    const values = input(kind === "signature" ? Buffer.from("not-png-image") : png);
    if (kind === "short") values.image.byteSize++;
    if (kind === "long") values.image.byteSize--;
    if (kind === "checksum") values.image.sha256 = "0".repeat(64);
    if (kind === "source-error") values.image.stream = new Readable({ read() { this.destroy(new Error("private-diagnostic")); } });
    if (kind === "object") values.image.stream = Readable.from([{ private: true }]);
    const client = createInferenceClient({ environment, fetch: responding(values) });
    await assert.rejects(client.infer(values), failure(kind === "source-error" ? "INFERENCE_UNAVAILABLE" : "INFERENCE_INPUT_INVALID")); assert(values.image.stream.destroyed);
  }
});

test("response schemas enforce complete finite probabilities, versions, duration and grade selection", async () => {
  const values = input(); const valid = result(values);
  assert(inferenceResponseSchema.safeParse(valid).success);
  for (const patch of [
    { contractVersion: "retinagrade.inference.v2" }, { requestId: "not-a-uuid" }, { grade: -1 }, { grade: 5 }, { grade: 2.5 },
    { probabilities: [0, 1] }, { probabilities: [0, 0, 1, 0, 0, 0] }, { probabilities: [0, 0, NaN, 0, 0] },
    { probabilities: [0, 0, Infinity, 0, 0] }, { probabilities: [0, 0, -1, 1, 1] }, { probabilities: [0, 0, 1.1, 0, 0] },
    { probabilities: [0, 0, 0.9, 0, 0] }, { probabilities: [0, 0, 1 - 2e-10, 0, 0] }, { grade: 1 },
    { probabilityCalibration: "calibrated" }, { modelVersion: "" }, { preprocessingVersion: "" },
    { inferenceDurationMs: -1 }, { inferenceDurationMs: Infinity }, { inferenceDurationMs: NaN }, { confidence: 0.8 },
    { explanation: undefined },
  ]) assert.equal(inferenceResponseSchema.safeParse({ ...valid, ...patch }).success, false, JSON.stringify(patch));
  assert(inferenceResponseSchema.safeParse({ ...valid, probabilities: [0, 0, 1 - 5e-11, 0, 0] }).success);
  assert(inferenceResponseSchema.safeParse({ ...valid, grade: 0, probabilities: [0.5, 0.5, 0, 0, 0] }).success);
  assert(!inferenceResponseSchema.safeParse({ ...valid, grade: 1, probabilities: [0.5, 0.5, 0, 0, 0] }).success);
  for (const patch of [{ requestId: randomUUID() }, { modelVersion: "another-model" }, { preprocessingVersion: "another-preprocess" }, { grade: 0 }]) {
    const request = input(); await assert.rejects(createInferenceClient({ environment, fetch: responding(request, { ...result(request), ...patch }) }).infer(request), failure("INFERENCE_RESPONSE_INVALID", 502));
  }
});

test("client rejects upstream HTTP, redirects, private diagnostics and malformed response bodies without retry", async () => {
  for (const mode of ["http", "redirect", "network", "media", "json", "utf8", "stream"] as const) {
    const values = input(); let calls = 0;
    const client = createInferenceClient({ environment, fetch: async (_url, init) => {
      calls++; await consume(init);
      if (mode === "network") throw new Error("private-diagnostic");
      if (mode === "http" || mode === "redirect") return new Response("private-diagnostic", { status: mode === "http" ? 401 : 307, headers: { Location: "https://attacker.example" } });
      if (mode === "media") return new Response("private-diagnostic", { headers: { "content-type": "text/html" } });
      if (mode === "json") return new Response("{private-diagnostic", { headers: { "content-type": "application/json" } });
      if (mode === "utf8") return new Response(Uint8Array.from([0xff]), { headers: { "content-type": "application/json" } });
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("private-diagnostic")); } }), { headers: { "content-type": "application/json" } });
    } });
    await assert.rejects(client.infer(values), failure(mode === "network" ? "INFERENCE_UNAVAILABLE" : ["http", "redirect"].includes(mode) ? "INFERENCE_UPSTREAM_ERROR" : "INFERENCE_RESPONSE_INVALID"));
    assert.equal(calls, 1); assert(values.image.stream.destroyed);
  }
});

test("response limits count actual bytes with absent, small, invalid and oversized lengths", async () => {
  for (const declared of [undefined, "1", "NaN", "2048"]) {
    const values = input(); let cancelled = false;
    const client = createInferenceClient({ environment: { ...environment, AI_SERVICE_MAX_RESPONSE_BYTES: "1024" }, fetch: async (_url, init) => {
      await consume(init);
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(Buffer.alloc(1025, 32)); }, cancel() { cancelled = true; } }), { headers: { "content-type": "application/json", ...(declared ? { "content-length": declared } : {}) } });
    } });
    await assert.rejects(client.infer(values), failure("INFERENCE_RESPONSE_INVALID", 502)); assert(cancelled);
  }
});

test("deadline covers stalled headers, body and upload; caller cancellation closes all streams", async () => {
  for (const phase of ["headers", "body", "upload", "cancel", "pre-cancel"] as const) {
    const values = input(); const caller = new AbortController(); let cancelled = false; let fetchSignal: AbortSignal | undefined;
    if (phase === "pre-cancel") caller.abort();
    if (phase === "upload") values.image.stream = new Readable({ read() {} });
    const client = createInferenceClient({ environment: { ...environment, AI_SERVICE_TIMEOUT_MS: "1000" }, fetch: async (_url, init) => {
      fetchSignal = init?.signal as AbortSignal;
      if (phase === "headers") return new Promise<Response>(() => {});
      if (phase === "upload") { await consume(init); return Response.json(result(values)); }
      await consume(init);
      if (phase === "cancel") setTimeout(() => caller.abort(), 10);
      return new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "application/json" } });
    } });
    await assert.rejects(client.infer(values, { signal: caller.signal }), failure(phase.includes("cancel") ? "INFERENCE_CANCELLED" : "INFERENCE_TIMEOUT"));
    assert(values.image.stream.destroyed); if (fetchSignal) assert(fetchSignal.aborted);
    if (phase === "body" || phase === "cancel") assert(cancelled);
  }
});

function artifact(bytes = png) {
  return { encoding: "base64" as const, mediaType: "image/png" as const, method: "test-only-method", sha256: digest(bytes), width: 3, height: 2, data: bytes.toString("base64") };
}
test("inline PNG artifact is decoded, bounded, correlated to its hash and returned privately as bytes", async () => {
  const values = input(); const output = await createInferenceClient({ environment, fetch: responding(values, { ...result(values), explanation: artifact() }) }).infer(values);
  assert(output.explanation); assert.deepEqual(output.explanation.bytes, png); assert.equal(output.explanation.sha256, digest(png)); assert(!("data" in output.explanation)); assert(!("encoding" in output.explanation));
});

test("explanations reject URLs, malformed base64, corrupt/animated PNGs and metadata mismatches", async () => {
  const corrupt = Buffer.from(png); corrupt[corrupt.length - 20] ^= 0xff;
  const animated = Buffer.concat([png.subarray(0, png.length - 12), Buffer.from([0, 0, 0, 8]), Buffer.from("acTL"), Buffer.alloc(12), png.subarray(png.length - 12)]);
  const oversized = Buffer.alloc(MAX_EXPLANATION_BYTES + 1);
  for (const explanation of [
    { ...artifact(), url: "https://attacker.example/artifact" }, { ...artifact(), data: `data:image/png;base64,${artifact().data}` },
    { ...artifact(), data: artifact().data + "\n" }, { ...artifact(), sha256: "0".repeat(64) },
    { ...artifact(), width: 4 }, { ...artifact(), width: 8193 }, { ...artifact(), width: 8192, height: 8192 },
    { ...artifact(), mediaType: "image/svg+xml" }, { ...artifact(), method: "" },
    artifact(Buffer.from("not-a-png")), artifact(png.subarray(0, png.length - 8)), artifact(corrupt), artifact(animated), artifact(oversized),
  ]) {
    const values = input(); await assert.rejects(createInferenceClient({ environment, fetch: responding(values, { ...result(values), explanation }) }).infer(values), failure("INFERENCE_RESPONSE_INVALID", 502));
  }
});

test("inference configuration does not activate public model information or retry execution", () => {
  getInferenceConfig(environment);
  assert.equal(getModelInformation().connected, false); assert.equal(getModelInformation().predictionsAvailable, false);
  assert.throws(() => requireAnalysisExecution(), (error: unknown) => (error as InferenceError).code === "MODEL_NOT_CONFIGURED");
});
