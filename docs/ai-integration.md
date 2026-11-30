# Future inference service contract

Implemented foundation: 26 October 2026. This phase supplies a typed, server-only TypeScript client and runtime schemas for a future FastAPI service. It does not include Python code, model training/loading, a worker, a queue, model activation, prediction persistence or explanation publication. The application still creates `AWAITING_MODEL` records with null predictions. Eligible analysis retries still return `MODEL_NOT_CONFIGURED`, even if inference environment variables are present. Model information remains disconnected.

The contract implementation is in `src/server/inference/contract.ts`; `createInferenceClient` is in `src/server/inference/client.ts`. Every module imports `server-only`. Mocks and synthetic predictions exist exclusively in isolated tests. No environment switch enables mock results.

## Configuration and authentication

Optional server environment variables are documented, commented out, in `.env.example`. Existing `.env` values are not changed.

| Variable | Policy |
| --- | --- |
| `AI_SERVICE_URL` | Operator-controlled HTTP(S) origin, such as `http://127.0.0.1:8000` in development. No embedded credentials, path prefix, query or fragment. Production requires HTTPS, including for internal hosts. |
| `AI_SERVICE_TOKEN` | Shared bearer secret, 32–512 printable non-whitespace ASCII characters. Use a cryptographically random, dedicated credential. Never use a browser session token. |
| `AI_SERVICE_TIMEOUT_MS` | Integer 1000–120000; default 30000. |
| `AI_SERVICE_MAX_RESPONSE_BYTES` | Integer 1024–16777216; default 12582912 (12 MiB). Counts bytes read from the response stream, including HTTP-decoded content. |

Configuration is read lazily on `infer`, independently of database/auth settings. If either URL or token is absent/empty, the client throws HTTP-compatible 503 `MODEL_NOT_CONFIGURED` before making a request. Supplied malformed settings produce 503 `INFERENCE_CONFIGURATION_INVALID`. Configuration does not establish service readiness or scientifically validate a model.

Only the configured origin is used, with the fixed `/v1/infer` path. Neither client input nor public API requests can override the origin, path, Authorization header or fetch policy. Responses cannot supply download URLs. Redirects are handled manually and rejected without following Location, so credentials are never forwarded to redirect targets. No user cookies or incoming Authorization headers are forwarded. Requests use `cache: no-store` and `credentials: omit`.

The client sends `Authorization: Bearer <AI_SERVICE_TOKEN>`. The future FastAPI deployment must authenticate this credential before consuming image bytes, use a constant-time comparison, restrict network access, serve HTTPS in production, and avoid logging credentials or private images. Provision/rotate matching secrets on both services; do not put them in `NEXT_PUBLIC_*`, source control, browser bundles, URLs or response DTOs. This is a shared-token contract; no Python authentication implementation or secret manager is added here.

## Versioned request

`POST /v1/infer` carries **raw normalized PNG bytes**, not JSON image data, multipart data, a local path or a remote URL. Contract version is `retinagrade.inference.v1`. A breaking contract change must use a new endpoint/contract version rather than silently changing these semantics.

| Request header | Required value |
| --- | --- |
| `Authorization` | Dedicated bearer token above. |
| `Content-Type` / `Accept` | `image/png` / `application/json`. |
| `Content-Length` | Actual normalized PNG byte count, from 1 to 134217728 (128 MiB). |
| `X-Inference-Contract` | `retinagrade.inference.v1`. |
| `X-Inference-Request-ID` | Server-generated UUID for this attempt, echoed in the response. |
| `X-Model-Version` | Expected, pinned model version. |
| `X-Preprocessing-Version` | Expected, pinned preprocessing version. |
| `X-Image-SHA256` | Lowercase 64-character SHA-256 of the transmitted PNG bytes. |
| `X-Image-Width` / `X-Image-Height` | Positive integers, at most 8192 each and 25,000,000 total pixels. |

Version and explanation-method identifiers use `[A-Za-z0-9][A-Za-z0-9._:+-]{0,119}`. Whitespace, Unicode and header-control characters are rejected. `InferenceInput` is strict and contains `requestId`, `modelVersion`, `preprocessingVersion`, and `image: {stream,byteSize,width,height,sha256}`. Unknown fields, including URLs, are rejected before network access.

`infer(input, {signal?})` takes ownership of the supplied Node Readable: it destroys it on completion, cancellation, invalid input and missing configuration. It streams bytes with backpressure, verifies PNG signature, actual length and checksum, and rejects early/extra data. The checksum is not an authentication mechanism. The client assumes a trusted caller supplies an already normalized private image; it does not repeat full source-image normalization or resolve ownership itself.

The future caller must independently authenticate and scope the analysis/image lookup to the owner, open the object through the storage adapter, and compute a checksum for legacy objects whose stored checksum is null. Never accept source paths/URLs from a user or expose a general inference proxy. Pass no email, owner ID, subject reference, original filename or session token to FastAPI. Normalized image encoding does not establish retinal content.

The future service must independently validate these headers and decode/check the complete PNG within its own resource limits. It must use exactly the requested model and preprocessing versions or fail; substituting a default version is invalid. An attempt UUID provides correlation only: it is not an analysis creation idempotency key and does not establish server-side inference deduplication.

## Success response and probability semantics

Only HTTP **200** with `Content-Type: application/json` is accepted (a charset parameter is allowed). Every field below is required; unknown fields are rejected. The following is **illustrative contract data, not a model result or an application fallback**:

```json
{
  "contractVersion": "retinagrade.inference.v1",
  "requestId": "37f79c01-608a-4e7f-8781-9f5df2bb3142",
  "grade": 2,
  "probabilities": [0.1, 0.1, 0.6, 0.1, 0.1],
  "probabilityCalibration": "uncalibrated",
  "modelVersion": "illustration-only-v1",
  "preprocessingVersion": "illustration-only-v1",
  "inferenceDurationMs": 12.5,
  "explanation": null
}
```

- `requestId` must match the request. Model/preprocessing versions must match the pinned request values exactly.
- Grade must be an integer 0–4. Probability array positions correspond to grades 0–4 in that order, with exactly five finite JSON numbers, each in `[0,1]`.
- Require `abs(sum(probabilities) - 1) < 1e-10`, matching the existing database constraint. Do not round values before serialization; a float32-producing service should calculate and normalize its final emitted values in double precision. RetinaGrade rejects invalid sums rather than silently repairing them.
- Grade is the index of the maximum probability. Exact ties select the lowest index. A reported grade inconsistent with this rule is rejected.
- V1 requires `probabilityCalibration: "uncalibrated"`. Values are model scores, not a claim of calibrated risk, diagnostic accuracy or clinical confidence. Calibration support would require an explicit future contract change and evaluated calibration provenance.
- `inferenceDurationMs` is a finite, nonnegative number of milliseconds measured by the service from preprocessing start through model execution and requested explanation generation; it excludes network transfer and JSON serialization. Fractional milliseconds are allowed. It is not a client timeout or proof of service availability.

## Explanation transfer

`explanation: null` means no explanation was produced. A non-null explanation must be a strict object containing:

| Field | Required value |
| --- | --- |
| `encoding` | `"base64"`. |
| `mediaType` | `"image/png"`. |
| `method` | Version-compatible identifier for the actual explanation method; no default method is invented. |
| `sha256` | Lowercase SHA-256 of the decoded PNG bytes. |
| `width`, `height` | Actual dimensions, within the request dimension/pixel limits above. |
| `data` | Canonical padded RFC 4648 base64, without whitespace or a data-URL prefix; at most 8 MiB after decoding. |

The client checks base64 round-trip equality, size, checksum, full still-PNG container bounds, dimensions and full Sharp decoding with strict warning handling. Animated, truncated, corrupt or differently encoded artifacts are rejected. The response byte cap includes base64 expansion and the rest of the JSON; configuring a lower cap may reject otherwise valid artifacts.

The internal `InferenceResult` replaces wire `data`/`encoding` with a Buffer named `bytes`, preserving validated metadata. It never fetches artifact URLs, writes files or publishes browser URLs. Validation preserves the received PNG bytes for checksum integrity; it does not strip metadata or establish scientific provenance. Before future public delivery, explanation ingestion must remove metadata, store privately with generated keys/checksums, associate ownership/provenance, and integrate recoverable cleanup. A claimed method identifier and valid PNG are not proof of a valid Grad-CAM or clinically meaningful explanation.

## Failure and resource behavior

| Error code | HTTP-compatible status | Meaning |
| --- | --- | --- |
| `MODEL_NOT_CONFIGURED` | 503 | URL or token missing; no request sent. |
| `INFERENCE_CONFIGURATION_INVALID` | 503 | Supplied configuration invalid; no request sent. |
| `INFERENCE_INPUT_INVALID` | 400 | Invalid metadata or streamed size/signature/checksum; partial bytes may already have been sent. |
| `INFERENCE_UPSTREAM_ERROR` | 502 | Non-200 or redirected upstream response. |
| `INFERENCE_RESPONSE_INVALID` | 502 | Unsupported media, oversized/malformed response, schema/correlation/version failure, invalid scores or explanation. |
| `INFERENCE_UNAVAILABLE` | 503 | Transport or source-stream failure. |
| `INFERENCE_CANCELLED` | 503 | Caller cancellation. |
| `INFERENCE_TIMEOUT` | 504 | Attempt deadline exceeded. |

These errors extend the existing sanitized API error base but are currently internal: no new public endpoint exposes the client. Non-200 response bodies are discarded; upstream messages, authentication details, response headers, URLs, decoder diagnostics and exceptions are not copied into error messages. The client does not log bodies, input metadata or credentials. Existing API error/log boundaries retain their sanitization if a future caller exposes one of these errors.

One deadline covers upload, headers, streamed JSON reading and artifact validation. The response reader enforces actual bytes regardless of missing or misleading Content-Length, rejects excessive/invalid declared lengths, and cancels on failure. Source, request and response streams are cancelled/destroyed on exit. There are no automatic retries: a timeout does not prove remote execution stopped, and cancellation cannot revoke bytes already sent. A later worker must resolve attempt state deliberately.

Byte/pixel caps and decoder timeout bound work but are not a process-memory or CPU sandbox. JSON/base64 parsing requires bounded buffering; native PNG decoding uses additional memory and may take time to stop after cancellation. This foundation does not add admission control, distributed rate limits, circuit breakers, durable leases, retry scheduling or an operational deployment.

## Later integration, compatibility and verification

A future worker must resolve owned input, pin immutable model metadata/preprocessing versions, claim processing using revisions, perform network work outside database transactions, ingest explanation bytes privately, and persist only validated real results through the lifecycle service. Preserve sanitized failure codes and deletion protection. Additional fields such as duration/calibration/artifact linkage need an explicit persistence design before enabling execution; this phase does not invent schema columns or activate retries merely because configuration exists.

No migration, provider change, database reset, FastAPI dependency, Python service or training code is needed. Rolling back these unused modules/environment comments does not require a database rollback. Never run a mock service as a source of real application predictions.

Tests cover configuration, request/auth headers, native Node fetch against a disposable loopback fixture, redirect refusal, streaming input integrity, deadlines/cancellation, response caps, strict runtime validation and corrupt artifacts. Test-only injected fetch functions never enter production application flows. The existing client import-graph test also rejects transitive inference-config imports. Run lint, TypeScript, frontend/backend tests and the isolated HTTP suite; current results and limitations are recorded in [backend status](backend-status.md).

Verification on 26 October 2026 passed lint, TypeScript, all eight frontend runner files, all 108 backend tests, the isolated HTTP suite, Prisma validation/status/postflight and a read-only schema diff. The HTTP fixture includes AI configuration and still observes unchanged disconnected application behavior. Backend/HTTP subprocess and loopback tests needed elevated permissions after sandbox failures. No actual FastAPI/model service was called. Production build/browser checks were not repeated; the earlier production build permission blocker remains documented in backend status.

Reverified on 30 October 2026 against the existing implementation: `npm run lint`, `npm run typecheck`, all eight frontend test files from `npm test`, all 108 tests in `npm run test:backend` (including the twelve inference cases), and `npm run test:records:http` passed. Backend and HTTP suites passed outside the sandbox after their sandboxed runs failed. The HTTP fixture confirmed that valid AI configuration still leaves new records awaiting a model and eligible retries return `MODEL_NOT_CONFIGURED` without changing records or audits. No implementation changes were necessary. Database status/schema-diff, production build and browser interaction checks were not repeated in this verification.
