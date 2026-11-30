import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, readFile, writeFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { createDatabaseClient } from "../src/server/db/client";
import { tokenHash } from "../src/server/auth/sessions";
import sharp from "sharp";

// Own temporary data only. Never use, modify, or reset the developer database.
const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-auth-http-"));
const testId = randomUUID();
const testDist = `.next/auth-http-${testId}`;
const previousNextEnv = await readFile("next-env.d.ts", "utf8").catch(() => null);
const port = Number(process.env.AUTH_TEST_PORT ?? 3107);
const origin = `http://127.0.0.1:${port}`;
const databaseUrl = `file:${path.join(directory, "smoke.db")}`;
const environment = { ...process.env, NODE_ENV: "development" as const, APP_ORIGIN: origin, DATABASE_URL: databaseUrl, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads"), RETINAGRADE_AUTH_HTTP_ID: testId,
  // Valid configuration must not activate inference in existing application flows.
  AI_SERVICE_URL: "http://127.0.0.1:1", AI_SERVICE_TOKEN: "isolated-http-test-token-12345678901234567890" };
const database = createDatabaseClient(databaseUrl);
let server: ReturnType<typeof spawn> | undefined;
const checks: string[] = [];
const account = { displayName: "HTTP Account One", email: "http-one@example.com", password: "a disposable testing passphrase" };
async function call(route: string, method = "GET", body?: unknown, cookie?: string, extra: Record<string, string> = {}) {
  const response = await fetch(`${origin}${route}`, { method, redirect: "manual", headers: { ...(cookie ? { Cookie: cookie } : {}), ...(method !== "GET" ? { Origin: origin, "Content-Type": "application/json", "X-CSRF-Protection": "1" } : {}), ...extra }, ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }) });
  if (route.startsWith("/api/")) {
    assert.match(response.headers.get("x-request-id") ?? "", /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(response.headers.get("cache-control"), route === "/api/health" ? "no-store" : "private, no-store");
    if (response.status >= 400 && route !== "/api/health") {
      const body = await response.clone().json();
      assert.equal(body.error.requestId, response.headers.get("x-request-id"));
      assert.equal(typeof body.error.code, "string");
    }
  }
  return response;
}
const cookieOf = (response: Response) => response.headers.get("set-cookie")!.split(";")[0];
async function protectedDenied(route: string, cookie?: string, rsc = false) {
  const response = await call(rsc ? `${route}?_rsc` : route, "GET", undefined, cookie, rsc ? { RSC: "1" } : {});
  const body = await response.text();
  assert([200, 303, 307, 308].includes(response.status), `unexpected protected response for ${route}`);
  assert(response.headers.get("location") === "/login" || body.includes("NEXT_REDIRECT") || body.includes('url=/login'), `missing server redirect for ${route}`);
  assert(!body.includes("HTTP Account One") && !body.includes("http-one@example.com"), "private identity exposed");
  assert(!body.includes("Your private research workspace"), "protected page content exposed");
}
try {
  await mkdir(environment.PRIVATE_UPLOAD_DIR, { recursive: true, mode: 0o700 });
  await mkdir(testDist, { recursive: true });
  await writeFile(`${testDist}.tsconfig.json`, JSON.stringify({ extends: "../tsconfig.json", compilerOptions: { baseUrl: process.cwd() }, include: [`${process.cwd()}/next-env.d.ts`, `${process.cwd()}/src/**/*.ts`, `${process.cwd()}/src/**/*.tsx`, `${process.cwd()}/${testDist}/dev/types/**/*.ts`], exclude: [`${process.cwd()}/node_modules`] }));
  await promisify(execFile)(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env: environment });
  for (let launch = 0; launch < 2; launch++) {
    const running = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], { env: environment, stdio: ["ignore", "pipe", "pipe"] });
    server = running;
    let startupFailure = "unknown startup failure";
    let startupOutput = "";
    let starting = true;
    // Keep server diagnostics out of test logs: Next development errors may
    // contain framework details, while application logs use controlled codes.
    running.stdout?.on("data", (chunk: Buffer) => { if (starting) startupOutput = (startupOutput + chunk.toString()).slice(-16000); });
    running.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      if (starting) startupOutput = (startupOutput + text).slice(-16000);
      if (/EPERM|EACCES/.test(text)) startupFailure = "local port or process permission denied";
      else if (/EADDRINUSE/.test(text)) startupFailure = "test port already in use";
      else if (/acquire lock|another instance|already running/.test(text)) startupFailure = "another Next.js development server holds the project lock";
    });
    let upgradeNotice = false;
    const detectNotice = (chunk: Buffer) => {
      if (chunk.toString().includes("This command stopped to show the upgrade recommendation")) upgradeNotice = true;
    };
    running.stdout.on("data", detectNotice);
    running.stderr.on("data", detectNotice);
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (running.exitCode !== null) throw new Error(`Development test server exited: ${startupFailure}.`);
      try { if ((await call("/api/health")).status === 200) { ready = true; break; } } catch { /* starting */ }
      await delay(500);
    }
    if (!ready) {
      // This buffer contains startup/health diagnostics only; no account request
      // has been sent. Keep it out of normal logs unless explicitly debugging.
      if (process.env.AUTH_HTTP_DEBUG === "1") console.error(startupOutput);
      throw new Error(`Development test server did not become ready: ${startupFailure}.`);
    }
    starting = false;
    startupOutput = "";
    try {
      await protectedDenied("/dashboard");
      break;
    } catch (error) {
      if (launch !== 0) throw error;
      const exit = running.exitCode ?? await Promise.race([
        new Promise<number | null>((resolve) => running.once("exit", resolve)),
        delay(5000, null),
      ]);
      if (!upgradeNotice || (exit !== 0 && exit !== 1)) throw error;
      console.warn("Next.js reported a security upgrade recommendation. Restarting the disposable server once.");
    }
  }
  for (const route of ["/settings", "/history", "/new-analysis", "/model-information", "/analyses/any"]) await protectedDenied(route);
  await protectedDenied("/settings", undefined, true);
  assert.equal((await call("/api/auth/me")).status, 401);
  for (const route of ["/api/dashboard/summary", "/api/model"]) assert.equal((await call(route)).status, 401);
  assert.equal((await call("/api/account/profile", "PATCH", { displayName: "Intruder" })).status, 401);
  checks.push("anonymous pages, RSC navigation, and APIs denied independently");

  const registration = await call("/api/auth/register", "POST", account);
  assert.equal(registration.status, 201);
  assert.equal(registration.headers.get("cache-control"), "private, no-store");
  let cookie = cookieOf(registration);
  for (const flag of ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=28800"]) assert(registration.headers.get("set-cookie")!.includes(flag));
  assert.equal((await (await call("/api/auth/me", "GET", undefined, cookie)).json()).user.email, account.email);
  assert.equal((await call("/api/auth/register", "POST", account)).status, 409);
  const registrationCookie = cookie;
  assert.equal((await call("/api/auth/logout", "POST", {}, cookie)).status, 204);
  assert.equal((await call("/api/dashboard/summary", "GET", undefined, registrationCookie)).status, 401);
  const initialLogin = await call("/api/auth/login", "POST", { email: account.email, password: account.password });
  assert.equal(initialLogin.status, 200); cookie = cookieOf(initialLogin);
  const emptySummary = await call("/api/dashboard/summary", "GET", undefined, cookie);
  assert.equal(emptySummary.headers.get("cache-control"), "private, no-store");
  assert.deepEqual((await emptySummary.json()).summary, { pendingCount: 0, predictionCount: 0, gradeCounts: [0, 0, 0, 0, 0], imageCount: 0, analysisCount: 0, statusCounts: { AWAITING_MODEL: 0, QUEUED: 0, PROCESSING: 0, COMPLETED: 0, FAILED: 0 }, recentAnalyses: [] });
  const modelStatus = await call("/api/model", "GET", undefined, cookie);
  assert.equal(modelStatus.status, 200); assert.equal(modelStatus.headers.get("cache-control"), "private, no-store");
  assert.deepEqual((await modelStatus.json()).model, { connected: false, message: "Model not connected", version: null, predictionsAvailable: false, heatmapsAvailable: false });
  const dashboard = await call("/dashboard", "GET", undefined, cookie);
  const dashboardBody = await dashboard.text();
  assert.equal(dashboard.status, 200);
  assert(dashboardBody.includes("Your private research workspace"));
  assert(dashboardBody.includes("Loading account summary"));
  assert(dashboardBody.includes(account.displayName));
  assert(!dashboardBody.includes("DEMO-AN-"));
  checks.push("registration, logout, login, cookie flags, me, empty owned summary, unavailable model, and authenticated dashboard");

  const profile = await call("/api/account/profile", "PATCH", { displayName: "HTTP Saved Profile", organization: "Research lab" }, cookie);
  assert.equal(profile.status, 200);
  const settings = await call("/settings", "GET", undefined, cookie);
  const settingsBody = await settings.text();
  assert(settingsBody.includes("HTTP Saved Profile"));
  assert(settingsBody.includes("Research lab"));
  assert(settingsBody.includes("readOnly"));
  assert.equal((await call("/api/account/profile", "PATCH", { email: "changed@example.com" }, cookie)).status, 400);
  const other = await call("/api/auth/register", "POST", { ...account, email: "http-two@example.com", displayName: "HTTP Account Two" });
  assert.equal(other.status, 201);
  const otherCookie = cookieOf(other);
  assert.equal((await (await call("/api/auth/me", "GET", undefined, otherCookie)).json()).user.displayName, "HTTP Account Two");
  checks.push("profile persists, email is immutable, and accounts remain isolated");

  const pixels = await readFile(new URL("../tests/fixtures/retina.jpg", import.meta.url));
  const imageResponse = await fetch(`${origin}/api/images`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "X-CSRF-Protection": "1", "Content-Type": "image/jpeg" }, body: pixels });
  assert.equal(imageResponse.status, 201, await imageResponse.clone().text());
  const { image } = await imageResponse.json();
  assert.equal(image.mimeType, "image/png");
  const afterUpload = (await (await call("/api/dashboard/summary", "GET", undefined, cookie)).json()).summary;
  assert.equal(afterUpload.imageCount, 1); assert.equal(afterUpload.analysisCount, 0);
  const fileRoute = `/api/images/${image.id}/file`;
  assert.equal((await call(fileRoute)).status, 401);
  assert.equal((await call(fileRoute, "GET", undefined, otherCookie)).status, 404);
  assert.equal((await call(`/api/images/${image.id}`, "DELETE", undefined, otherCookie)).status, 404);
  const file = await call(fileRoute, "GET", undefined, cookie);
  assert.equal(file.status, 200); assert.equal(file.headers.get("cache-control"), "private, no-store"); assert.equal(file.headers.get("content-type"), "image/png");
  const delivered = Buffer.from(await file.arrayBuffer());
  const normalized = await sharp(delivered).metadata();
  assert.equal(normalized.format, "png");
  assert.deepEqual([normalized.width, normalized.height], [1411, 1411]);
  assert.deepEqual([image.width, image.height], [normalized.width, normalized.height]);
  const storedImage = await database.imageAsset.findUniqueOrThrow({ where: { id: image.id } });
  assert.equal(storedImage.checksumSha256, createHash("sha256").update(delivered).digest("hex"));
  assert(!("checksumSha256" in image)); assert.equal(await database.uploadPublication.count(), 0);
  const imageAudit = await database.auditEvent.findFirstOrThrow({ where: { action: "IMAGE_CREATED", resourceId: image.id } });
  assert.equal(imageAudit.requestId, imageResponse.headers.get("x-request-id"));
  const storedPath = path.join(environment.PRIVATE_UPLOAD_DIR, storedImage.storageKey);
  await writeFile(storedPath, "wrong size");
  assert.equal((await call(fileRoute, "GET", undefined, cookie)).status, 503);
  assert.equal((await call("/api/analyses", "POST", { imageAssetId: image.id }, cookie)).status, 503);
  await writeFile(storedPath, delivered);
  for (const segment of ["%2e%2e%2fprivate", "..%5cprivate"]) {
    const traversal = await fetch(`${origin}/api/images/${segment}/file`, { headers: { Cookie: cookie } });
    assert([400, 404].includes(traversal.status)); assert(!(await traversal.text()).includes(environment.PRIVATE_UPLOAD_DIR));
  }
  const badFile = await fetch(`${origin}/api/images`, { method: "POST", headers: { Cookie: cookie, Origin: origin, "X-CSRF-Protection": "1", "Content-Type": "image/png" }, body: "corrupt image" });
  assert.equal(badFile.status, 422);
  const noCsrf = await fetch(`${origin}/api/images`, { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example", "Content-Type": "image/jpeg" }, body: pixels }); assert.equal(noCsrf.status, 403);
  const payload = { imageAssetId: image.id, subjectRef: "HTTP-RESEARCH", clientRequestId: randomUUID() };
  const created = await call("/api/analyses", "POST", payload, cookie); assert.equal(created.status, 201);
  const { analysis } = await created.json(); assert.equal(analysis.status, "AWAITING_MODEL"); assert.equal(analysis.grade, null); assert.equal(analysis.confidence, null); assert.equal(analysis.probabilities, null);
  for (const forbidden of [{ status: "QUEUED" }, { grade: 2 }, { modelMetadataId: "injected-model" }, { revision: 1 }]) assert.equal((await call("/api/analyses", "POST", { ...payload, ...forbidden }, cookie)).status, 400);
  const createdAudit = await database.auditEvent.findFirstOrThrow({ where: { action: "ANALYSIS_CREATED", resourceId: analysis.id } });
  assert.equal(createdAudit.requestId, created.headers.get("x-request-id"));
  assert.equal((await (await call("/api/analyses?status=QUEUED", "GET", undefined, cookie)).json()).total, 0);
  assert.equal((await call(`/api/analyses/${analysis.id}/retry`, "POST", {})).status, 401);
  assert.equal((await call(`/api/analyses/${analysis.id}/retry`, "POST", {}, otherCookie)).status, 404);
  assert.equal((await call(`/api/analyses/${analysis.id}/retry`, "POST", {}, cookie, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await call(`/api/analyses/${analysis.id}/retry`, "POST", { status: "QUEUED" }, cookie)).status, 400);
  for (const status of ["AWAITING_MODEL", "QUEUED", "PROCESSING", "COMPLETED", "FAILED"] as const) {
    await database.analysis.update({ where: { id: analysis.id }, data: { status, failureMessage: status === "FAILED" ? "INFERENCE_FAILED" : null, revision: 7 } });
    const beforeRetry = await database.analysis.findUniqueOrThrow({ where: { id: analysis.id } });
    const audits = await database.auditEvent.count();
    const attempt = await call(`/api/analyses/${analysis.id}/retry`, "POST", {}, cookie);
    assert.equal(attempt.status, status === "FAILED" ? 503 : 409);
    assert.equal((await attempt.json()).error.code, status === "FAILED" ? "MODEL_NOT_CONFIGURED" : "ANALYSIS_RETRY_NOT_ALLOWED");
    assert.deepEqual(await database.analysis.findUniqueOrThrow({ where: { id: analysis.id } }), beforeRetry);
    assert.equal(await database.auditEvent.count(), audits + (status === "FAILED" ? 1 : 0));
    if (status === "QUEUED" || status === "PROCESSING") assert.equal((await call(`/api/analyses/${analysis.id}`, "DELETE", undefined, cookie)).status, 409);
  }
  const failedDetail = await (await call(`/api/analyses/${analysis.id}`, "GET", undefined, cookie)).json();
  assert.equal(failedDetail.analysis.failureCode, "INFERENCE_FAILED"); assert(!JSON.stringify(failedDetail).includes("failureMessage"));
  await database.analysis.update({ where: { id: analysis.id }, data: { failureMessage: "private path /credentials/token" } });
  const legacyFailure = await (await call(`/api/analyses/${analysis.id}`, "GET", undefined, cookie)).json();
  assert.equal(legacyFailure.analysis.failureCode, null); assert(!JSON.stringify(legacyFailure).includes("/credentials"));
  await database.analysis.update({ where: { id: analysis.id }, data: { status: "AWAITING_MODEL", failureMessage: null, revision: 0 } });
  const retry = await call("/api/analyses", "POST", payload, cookie); assert.equal((await retry.json()).analysis.id, analysis.id);
  assert.equal(await database.auditEvent.count({ where: { action: "ANALYSIS_CREATED", resourceId: analysis.id } }), 1);
  assert.equal((await call("/api/analyses", "POST", payload, otherCookie)).status, 404);
  assert.equal((await call(`/api/analyses/${analysis.id}`, "GET", undefined, otherCookie)).status, 404);
  assert.equal((await call(`/api/analyses/${analysis.id}`, "DELETE", undefined, otherCookie)).status, 404);
  assert.equal((await (await call("/api/analyses", "GET", undefined, cookie)).json()).items[0].id, analysis.id);
  assert.equal((await (await call("/api/images", "GET", undefined, cookie)).json()).items[0].id, image.id);
  assert.equal((await (await call("/api/analyses", "GET", undefined, otherCookie)).json()).total, 0);
  assert.equal((await call(`/api/analyses/${analysis.id}/report`, "GET")).status, 401);
  assert.equal((await call(`/api/analyses/${analysis.id}/report`, "GET", undefined, otherCookie)).status, 404);
  const report = await call(`/api/analyses/${analysis.id}/report`, "GET", undefined, cookie);
  assert.equal(report.status, 200); assert.match(report.headers.get("content-type") ?? "", /^application\/pdf/);
  assert.equal(Buffer.from(await report.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  assert.equal(await database.auditEvent.count({ where: { action: "ANALYSIS_REPORT_EXPORTED", resourceId: analysis.id } }), 1);
  const extraLogin = await call("/api/auth/login", "POST", { email: account.email, password: account.password });
  assert.equal(extraLogin.status, 200);
  const expiredCookie = cookieOf(extraLogin);
  await database.session.update({
    where: { tokenHash: tokenHash(expiredCookie.slice(expiredCookie.indexOf("=") + 1)) },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const deniedReport = await call(`/api/analyses/${analysis.id}/report`, "GET", undefined, expiredCookie);
  assert.equal(deniedReport.status, 401);
  assert.equal((await deniedReport.json()).error.code, "UNAUTHENTICATED");
  const metadata = await call(`/api/images/${image.id}`, "GET", undefined, cookie);
  assert.deepEqual((await metadata.json()).image, { ...image, analysisCount: 1 });
  for (const route of [`/api/images/${image.id}`, `/api/analyses?imageAssetId=${image.id}`]) {
    assert.equal((await call(route)).status, 401);
    assert.equal((await call(route, "GET", undefined, otherCookie)).status, 404);
    assert.equal((await call(route, "GET", undefined, expiredCookie)).status, 401);
  }
  const associated = await call(`/api/analyses?imageAssetId=${image.id}`, "GET", undefined, cookie);
  assert.equal(associated.status, 200);
  assert.deepEqual((await associated.json()).items.map((item: { id: string }) => item.id), [analysis.id]);
  assert.equal((await (await call("/api/images", "GET", undefined, otherCookie)).json()).total, 0);
  const afterCreate = (await (await call("/api/dashboard/summary", "GET", undefined, cookie)).json()).summary;
  assert.equal(afterCreate.analysisCount, 1); assert.equal(afterCreate.statusCounts.AWAITING_MODEL, 1); assert.equal(afterCreate.recentAnalyses[0].id, analysis.id);
  assert.equal((await (await call("/api/dashboard/summary", "GET", undefined, otherCookie)).json()).summary.analysisCount, 0);
  const additionalIds: string[] = [];
  for (let index = 0; index < 10; index++) {
    const result = await call("/api/analyses", "POST", { imageAssetId: image.id, subjectRef: `HTTP-PAGE-${index}`, clientRequestId: randomUUID() }, cookie); assert.equal(result.status, 201); additionalIds.push((await result.json()).analysis.id);
  }
  const historyPage = await (await call("/api/analyses?page=2&pageSize=10", "GET", undefined, cookie)).json(); assert.equal(historyPage.page, 2); assert.equal(historyPage.items.length, 1); assert.equal(historyPage.totalRecords, 11);
  const search = await (await call("/api/analyses?q=http-page&status=AWAITING_MODEL&pageSize=3&page=2", "GET", undefined, cookie)).json(); assert.equal(search.total, 10); assert.equal(search.totalRecords, 11); assert.equal(search.items.length, 3);
  const newest = await (await call("/api/analyses?sort=newest&pageSize=100", "GET", undefined, cookie)).json();
  const oldest = await (await call("/api/analyses?sort=oldest&pageSize=100", "GET", undefined, cookie)).json();
  assert.deepEqual(newest.items.map((item: { id: string }) => item.id), oldest.items.map((item: { id: string }) => item.id).reverse());
  for (const query of ["sort=grade", "sort=oldest&sort=newest"]) assert.equal((await call(`/api/analyses?${query}`, "GET", undefined, cookie)).status, 400);
  const noMatches = await (await call("/api/analyses?q=http-page&status=FAILED", "GET", undefined, cookie)).json(); assert.equal(noMatches.total, 0); assert.equal(noMatches.totalRecords, 11);
  assert.equal((await call("/api/analyses?status=queued", "GET", undefined, cookie)).status, 400);
  for (const route of ["/new-analysis", "/history", `/analyses/${analysis.id}`]) {
    const rendered = await call(route, "GET", undefined, cookie); const html = await rendered.text(); assert.equal(rendered.status, 200); assert(html.includes("Model not connected")); assert(!html.includes("DEMO-AN-")); assert(!html.includes("storageKey"));
  }
  const foreignPage = await call(`/analyses/${analysis.id}`, "GET", undefined, otherCookie);
  const foreignHtml = await foreignPage.text(); assert(!foreignHtml.includes("HTTP-RESEARCH")); assert(foreignHtml.includes("NEXT_HTTP_ERROR_FALLBACK;404") || foreignPage.status === 404);
  assert.equal((await call(`/api/images/${image.id}`, "DELETE", undefined, cookie)).status, 409);
  assert.equal((await call(`/api/analyses/${analysis.id}`, "DELETE", undefined, cookie)).status, 204);
  assert.equal((await (await call("/api/dashboard/summary", "GET", undefined, cookie)).json()).summary.analysisCount, 10);
  for (const id of additionalIds) assert.equal((await call(`/api/analyses/${id}`, "DELETE", undefined, cookie)).status, 204);
  const afterDeletion = await (await call("/api/analyses?page=2&pageSize=10", "GET", undefined, cookie)).json(); assert.equal(afterDeletion.total, 0); assert.equal(afterDeletion.page, 1);
  const retained = await call(fileRoute, "GET", undefined, cookie); assert.equal(retained.status, 200); await retained.arrayBuffer();
  assert.equal((await call(`/api/images/${image.id}`, "DELETE", undefined, cookie)).status, 204);
  assert.equal((await call(fileRoute, "GET", undefined, cookie)).status, 404);
  const finalSummary = (await (await call("/api/dashboard/summary", "GET", undefined, cookie)).json()).summary; assert.equal(finalSummary.imageCount, 0); assert.equal(finalSummary.analysisCount, 0);
  checks.push("stored-byte checksums, private streaming/headers, size-mismatch rejection, traversal denial, private DTOs, empty publication journal, audit correlation, real uploads, rejected files, CSRF, ownership, awaiting records, filtered history, retry safety, account pages, and deletion count updates");

  const demo = await call("/demo/dashboard", "GET", undefined, cookie);
  const demoBody = await demo.text();
  assert.equal(demo.status, 200);
  assert(demoBody.includes("DEMO-AN-"));
  assert(!demoBody.includes(account.email) && !demoBody.includes("HTTP Saved Profile"));
  assert.equal((await call("/demo/history")).status, 200);
  assert.equal((await call("/demo/settings")).status, 200);
  assert.equal((await call("/demo/analyses/DEMO-AN-003")).status, 200);
  checks.push("retry eligibility for all states, MODEL_NOT_CONFIGURED with unchanged records and audited eligible attempts even with AI configuration present, safe failure-code projection, active deletion rejection, selectable sorting, and independent retry authentication/CSRF/ownership");
  checks.push("public demo remains separate with and without a real account cookie");

  assert.equal((await call("/api/auth/login", "POST", { email: account.email, password: "wrong" })).status, 401);
  const csrf = await call("/api/auth/logout", "POST", {}, cookie, { Origin: "https://evil.example" });
  assert.equal(csrf.status, 403);
  assert.equal((await call("/api/auth/me", "GET", undefined, cookie)).status, 200);
  const login = await call("/api/auth/login", "POST", { email: account.email, password: account.password }, cookie);
  assert.equal(login.status, 200);
  const oldCookie = cookie;
  cookie = cookieOf(login);
  assert.notEqual(cookie, oldCookie);
  assert.equal((await call("/api/auth/me", "GET", undefined, oldCookie)).status, 401);
  const currentHash = tokenHash(cookie.slice(cookie.indexOf("=") + 1));
  await database.session.update({ where: { tokenHash: currentHash }, data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call("/api/auth/me", "GET", undefined, cookie)).status, 401);
  for (const route of ["/api/dashboard/summary", "/api/model", "/api/analyses", "/api/images"]) assert.equal((await call(route, "GET", undefined, cookie)).status, 401);
  await protectedDenied("/dashboard", cookie);
  const freshLogin = await call("/api/auth/login", "POST", { email: account.email, password: account.password });
  assert.equal(freshLogin.status, 200);
  cookie = cookieOf(freshLogin);
  const logout = await call("/api/auth/logout", "POST", {}, cookie);
  assert.equal(logout.status, 204);
  assert(logout.headers.get("set-cookie")!.includes("Max-Age=0"));
  assert.equal((await call("/api/auth/me", "GET", undefined, cookie)).status, 401);
  for (const route of ["/api/dashboard/summary", "/api/model", "/api/analyses", "/api/images"]) assert.equal((await call(route, "GET", undefined, cookie)).status, 401);
  assert.equal((await call("/api/account/profile", "PATCH", { displayName: "Replay" }, cookie)).status, 401);
  await protectedDenied("/settings", cookie);
  assert.equal((await call("/api/auth/logout", "POST", {}, cookie)).status, 204);
  checks.push("invalid credentials, CSRF, rotation, expiry, logout, and replay rejection");
  for (const endpoint of ["/api/auth/change-password", "/api/auth/logout-all"]) assert.equal((await call(endpoint, "POST", {})).status, 401);
  const firstDevice = await call("/api/auth/login", "POST", { email: account.email, password: account.password });
  assert.equal(firstDevice.status, 200);
  const firstDeviceCookie = cookieOf(firstDevice);
  const secondDevice = await call("/api/auth/login", "POST", { email: account.email, password: account.password });
  assert.equal(secondDevice.status, 200);
  const secondDeviceCookie = cookieOf(secondDevice);
  const changedPassword = "a new disposable testing passphrase";
  assert.equal((await call("/api/auth/logout-all", "POST", {}, firstDeviceCookie, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await call("/api/auth/change-password", "POST", { currentPassword: account.password, newPassword: changedPassword }, firstDeviceCookie, { "X-CSRF-Protection": "" })).status, 403);
  const wrongPassword = await call("/api/auth/change-password", "POST", { currentPassword: "wrong", newPassword: changedPassword }, firstDeviceCookie);
  assert.equal(wrongPassword.status, 400); assert.equal(wrongPassword.headers.get("set-cookie"), null);
  assert.equal((await call("/api/auth/me", "GET", undefined, firstDeviceCookie)).status, 200);
  const changed = await call("/api/auth/change-password", "POST", { currentPassword: account.password, newPassword: changedPassword }, firstDeviceCookie);
  assert.equal(changed.status, 200);
  const changedCookie = cookieOf(changed);
  const changedBody = await changed.json();
  assert.equal(changedBody.user.id, (await (await call("/api/auth/me", "GET", undefined, changedCookie)).json()).user.id);
  assert(!JSON.stringify(changedBody).includes(changedPassword)); assert(!JSON.stringify(changedBody).includes("passwordHash"));
  for (const stale of [firstDeviceCookie, secondDeviceCookie]) {
    assert.equal((await call("/api/auth/me", "GET", undefined, stale)).status, 401);
    assert.equal((await call("/api/dashboard/summary", "GET", undefined, stale)).status, 401);
  }
  assert.equal((await call("/api/auth/me", "GET", undefined, otherCookie)).status, 200);
  assert.equal((await call("/api/auth/login", "POST", { email: account.email, password: account.password })).status, 401);
  const newLogin = await call("/api/auth/login", "POST", { email: account.email, password: changedPassword });
  assert.equal(newLogin.status, 200);
  const securitySettings = await (await call("/settings", "GET", undefined, changedCookie)).text();
  assert(securitySettings.includes("Change password")); assert(securitySettings.includes("Sign out everywhere"));
  const allLogout = await call("/api/auth/logout-all", "POST", {}, changedCookie);
  assert.equal(allLogout.status, 204); assert(allLogout.headers.get("set-cookie")!.includes("Max-Age=0"));
  for (const stale of [changedCookie, cookieOf(newLogin)]) {
    assert.equal((await call("/api/auth/me", "GET", undefined, stale)).status, 401);
    assert.equal((await call("/api/account/profile", "PATCH", { displayName: "Replay" }, stale)).status, 401);
  }
  await protectedDenied("/settings", changedCookie);
  assert.equal((await call("/api/auth/me", "GET", undefined, otherCookie)).status, 200);
  assert.equal((await call("/api/auth/logout-all", "POST", {}, changedCookie)).status, 401);
  checks.push("current-password verification, password change, replacement cookie, other-session revocation, old-password rejection, logout-all, security settings markup, CSRF, and independent account isolation");
  console.log(JSON.stringify({ result: "passed", checks }, null, 2));
} finally {
  if (server && server.exitCode === null) {
    const stopped = new Promise<void>((resolve) => server!.once("exit", () => resolve()));
    server.kill("SIGINT");
    await Promise.race([stopped, delay(5000)]);
    if (server.exitCode === null && server.signalCode === null) { server.kill("SIGTERM"); await stopped; }
  }
  await database.$disconnect();
  // Next writes this generated file at the root even with a custom tsconfig.
  // Restore only our reference, leaving a concurrent developer's rewrite alone.
  const currentNextEnv = await readFile("next-env.d.ts", "utf8").catch(() => "");
  if (previousNextEnv !== null && currentNextEnv.includes(testDist)) await writeFile("next-env.d.ts", previousNextEnv);
  await rm(testDist, { recursive: true, force: true });
  await rm(`${testDist}.tsconfig.json`, { force: true });
  await rm(directory, { recursive: true, force: true });
}
