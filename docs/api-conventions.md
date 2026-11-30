# RetinaGrade API conventions

These conventions apply to the existing Next.js TypeScript Route Handlers. The HTTP refactor preserved endpoint paths/methods, cookies, ownership checks and streaming upload format. Subsequent database integrity additions extend status counts/filters and reject active-analysis deletion as documented below. The earlier HTTP refactor required no schema migration; the subsequent database integrity phase adds a data-preserving third migration.

## Server boundaries

| Module | Responsibility |
| --- | --- |
| `config/backend.ts` | Pure configuration parsing shared with Prisma/setup tools; no import-time environment reads. Never import it into browser code. |
| `src/server/env.ts`, `src/server/auth/config.ts` | Server-only runtime configuration. Invalid backend configuration becomes sanitized 503 `BACKEND_UNAVAILABLE`, rather than request-validation 400. |
| `src/server/db` | Lazy Prisma client and development singleton. |
| `src/server/auth` | Passwords, sessions, CSRF policy, account operations, access checks, safe user projection. |
| `src/server/validation` | Zod schemas for server bodies, route parameters, pagination, filters, and metadata. Shared browser-safe account schemas remain in `src/lib/auth/schema.ts`. |
| `src/server/services` | Owned image/analysis operations, dashboard aggregation, health and model availability. |
| `src/server/storage` | Private storage interface, local adapter, streamed normalization, cleanup/reconciliation. |
| `src/server/http` | Bounded JSON parsing, query parsing, common error handling, request context, response policies, structured logging. |
| `src/server/records/dto.ts`, `src/server/auth/dto.ts` | Explicit public response projections. |
| `src/lib/api/errors.ts` | Browser-safe error wire type and validated request-ID extraction. |

All runtime modules under `src/server` import `server-only`. Route files select the operation and pass the request/async route parameters; orchestration stays in the auth/records API factories. Generic HTTP parsing does not depend on auth. Existing auth HTTP exports of JSON/CSRF helpers remain as compatibility re-exports, while internal callers use their owning modules.

Do not import server modules, generated Prisma runtime, root configuration, Node built-ins, native storage/codec packages, or database packages from a client entrypoint or its transitive runtime imports. Type-only imports are erased and are not runtime dependencies. The client import-graph regression test follows static imports, re-exports, literal dynamic imports and require calls; it rejects nonliteral runtime imports and includes fixtures proving that transitive leaks fail. Third-party package internals are left to Next.js's bundler. Keep `strict: true` in TypeScript and use `unknown` for parsed request bodies and caught exceptions.

## Request context and caching

Each application-handled API request receives a fresh server-generated UUID v4 in `X-Request-ID`. Incoming request-ID headers are ignored. IDs are not credentials, idempotency keys, or access-control inputs. Successful JSON, errors, file streams, and empty 204 responses all carry this header. AsyncLocalStorage isolates concurrent requests; deferred stream loggers capture their originating context explicitly.

All auth/profile, image/analysis, dashboard, and model responses use:

```http
Cache-Control: private, no-store
Vary: Cookie
X-Content-Type-Options: nosniff
Cross-Origin-Resource-Policy: same-origin
X-Request-ID: <server-generated UUID>
```

These policies apply to failures as well as successes. Private-file responses retain PNG Content-Type, the actual Content-Length, and a generated inline filename. Requests remain independently authenticated; page guards are not API authorization. Cookie attributes and CSRF behavior are unchanged.

The public health route uses `Cache-Control: no-store`. Its response bodies remain exactly `{ "status": "ok", "database": "connected" }` for 200 and `{ "status": "error", "database": "unavailable" }` for 503. Correlation is header-only for health, preserving its existing contract. Health checks connectivity, not schema/storage/model readiness.

Framework-generated 404/405/OPTIONS responses and failures before the application boundary are not converted by this layer. GET handlers retain the installed Next.js request-time `connection()` behavior. Async route parameters are resolved inside the API error boundary; authentication still precedes parameter validation. After file headers/body streaming begin, a stream failure terminates the body and logs its request ID; it cannot replace the response with JSON or revoke bytes already delivered.

## Errors and HTTP status codes

Application errors, except the health compatibility response, have this shape:

```json
{
  "error": {
    "code": "INVALID_INPUT",
    "message": "Check the form and try again.",
    "fieldErrors": { "displayName": "Enter a display name." },
    "requestId": "37f79c01-608a-4e7f-8781-9f5df2bb3142"
  }
}
```

`code`, `message`, and `requestId` are present; `fieldErrors` is optional and restricted to the supported account form fields. Existing endpoint-specific codes and messages are preserved. Known application errors derive from the common server-only `ApiError`; AuthError and RecordError remain domain subclasses. Only deliberate application errors expose their supplied messages. Unexpected failures return the existing sanitized family-specific unavailable response, never raw exception messages, Prisma/codec diagnostics, stack traces, or environment values.

| Status | Meaning |
| --- | --- |
| 200 / 201 | Read/update success or record creation, respectively. |
| 202 | Image logically deleted; durable physical cleanup remains pending. |
| 204 | Logout/deletion complete, with no body. |
| 400 | Malformed JSON or invalid body/parameters/query. |
| 401 / 403 | Invalid session / failed CSRF policy. |
| 404 | Unknown or foreign-owned resource; code/message are equivalent while request IDs differ. |
| 408 | Interrupted or timed-out upload. |
| 409 | Account/request conflict, image still referenced by analyses, active/stale analysis deletion, or ineligible analysis retry. |
| 413 / 415 / 422 | Excessive bytes / unsupported request media / invalid decoded image. |
| 429 | Authentication rate or upload capacity limit. Includes Retry-After. |
| 503 | Service unavailable for configuration, auth, database, storage, model execution or hashing capacity failures. |

Auth 401 cookie-clearing behavior is preserved, including leaving the cookie unchanged on invalid login credentials. Retry-After retains an explicit domain delay, defaulting to five seconds for a rate/capacity error without one. Error serialization removes file framing headers before sending JSON.

The account security endpoints follow the same boundary: `POST /api/auth/change-password` takes strict `{currentPassword,newPassword}` and returns 200 `{user}` plus a replacement cookie; `POST /api/auth/logout-all` takes `{}` and returns an empty 204 plus cookie clearing. Both require an independent valid session and CSRF checks. Incorrect current password returns 400 `INVALID_CURRENT_PASSWORD` without changing the cookie; stale credential verification returns 409 `AUTH_STATE_CHANGED` without clearing a winning concurrent session. Validation-field allowlists include `currentPassword` and `newPassword`; passwords and hashes never enter response DTOs or logs. See [authentication](authentication.md) for transactional guarantees and rate limits.

Both frontend adapters retain optional validated request IDs on their error objects. They prefer a valid `X-Request-ID` header, falling back to `error.requestId`; malformed IDs are ignored. Old responses without IDs remain supported. User-facing messages, field feedback, expiry notifications, and mutation-refresh events are unchanged; reference IDs are not displayed automatically.

## Validation and public responses

- JSON is parsed as `unknown` with a streamed 16 KiB limit, even without a trustworthy Content-Length, then validated with the relevant strict Zod schema. Logout requires an empty object. JSON and CSRF requirements remain distinct policies.
- Images keep raw JPEG/PNG streaming and decoded-content checks; no `formData()` or whole-image JSON buffering is introduced. See [private images](private-images.md) for byte/dimension/pixel/time/concurrency limits and native/framework buffering limitations.
- Route IDs use a strict `{id}` schema and retain existing acceptance: trim, require 1–128 characters. They are not newly restricted to UUIDs/CUIDs.
- List query parsing rejects repeated keys before Zod parsing; strict schemas reject unknown keys. Page defaults to 1, pageSize to 20. Both must coerce to integers; page is 1–100000, pageSize 1–100. Existing out-of-range page clamping is retained after validation.
- Analysis search trims and caps `q` at 128 characters. `status` is `all` or one of `AWAITING_MODEL`, `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`. Search is literal and SQLite ASCII case-insensitive. Grade filtering remains unsupported. No new query policies are applied to endpoints that do not consume list queries.
- Analysis `sort` is `newest` (default) or `oldest`, ordering creation time and ID together descending or ascending. The service independently validates filters/pagination in addition to the HTTP boundary.
- Public user/image/analysis objects are explicit typed projections. Lists explicitly enumerate items and pagination totals rather than spreading service results. Dashboard/model objects already enumerate their public fields. Never serialize a Prisma row or arbitrary service object directly.
- Response bodies exclude owner/storage keys, private filenames/paths, credentials and token hashes. Analysis creation still rejects caller-supplied predictions/status/owner fields, starts awaiting a model, and produces no inference or heatmaps.

## Sanitized logging

Application failure logs are JSON with allowlisted `timestamp`, `severity`, `event`, optional `operation`, `requestId`, and `status`. Event/operation identifiers come from server-defined TypeScript unions, not request text. Logs omit request URLs/queries/bodies, user identities, credentials/cookies/tokens, filesystem paths, raw exceptions, and stacks. There is no added access log of successful requests or routine 4xx failures.

Unexpected/known 5xx errors and existing storage cleanup warnings are logged. An image deletion pending physical cleanup is a warning. Log sinks are injectable for tests; a failing sink cannot change the API result. Non-API operations such as server page session reads or direct maintenance/service calls may have no API request context and therefore omit request ID/operation. Next.js development-server access/build output is framework output, not the application's sanitized logger.

## Verification

```bash
npm run lint
npm run typecheck
npm test
npm run db:validate
npm run db:status
npm run test:records:http
npm run build
```

Tests cover concurrent correlation/context isolation, deferred stream logging, ignored incoming IDs, safe failure serialization, known statuses and retry headers, 204/stream responses, health compatibility, configuration failures, strict body/parameter/query limits, DTO allowlists, adapter compatibility, and client import boundaries. Existing authentication/upload/ownership/deletion regressions remain in place. The isolated HTTP script additionally checks request-ID/error correlation and cache headers on its API calls. Browser interaction and production serving require separate verification; see [backend status](backend-status.md) for current results and limitations.

## Database integrity integration

Account filters and `statusCounts` support `QUEUED`. Analysis creation still rejects caller-supplied owner/status/revision/model metadata/predictions and always returns an awaiting record. No lifecycle, audit or model-registration endpoint is exposed. Deleting an owned QUEUED/PROCESSING analysis returns 409 `ANALYSIS_ACTIVE`; source-image and outbox deletion rules are preserved. Successful mutation audit rows carry the existing generated request ID when called through the HTTP boundary and commit with their business mutation. Audit errors therefore fail the request and roll back the related database writes. [Registry, lifecycle, transactions and migration recovery](database-integrity.md).

## Private storage integrity and recovery

Image/analysis JSON contracts remain unchanged: SHA-256 digests and publication reservations are server-internal and never spread into DTOs. New uploads hash their normalized PNG bytes and atomically commit image/audit creation with reservation removal. Wrong-size private objects return sanitized 503 `IMAGE_UNAVAILABLE` before headers; missing/unreadable storage remains sanitized 503. Analysis creation shares the size/availability checks. Streaming downloads retain private/no-store, Vary, nosniff, resource-policy and request-ID behavior; they do not rehash every response. Maintenance reports checksum mismatches without automatically changing image/analysis rows or statuses. [Storage integrity and recovery contracts](storage-recovery.md).

## Analysis management integration

`POST /api/analyses/[id]/retry` requires strict JSON `{}` plus independent session/CSRF/ownership checks. Non-FAILED records return 409 `ANALYSIS_RETRY_NOT_ALLOWED`; FAILED records return 503 `MODEL_NOT_CONFIGURED` with no mutation, audit event or Retry-After. There is no execution capability to enable by registering metadata. All new records remain awaiting with null predictions.

Analysis DTOs add nullable `failureCode`, projecting only the four recognized codes from FAILED records. Unknown legacy failure text remains private and unchanged in the database. The account request client retains validated error codes alongside request IDs; model configuration failures show specific guidance instead of a generic retry loop. Creation keys remain scoped to an owner while the record exists, and deletion releases them. [Endpoint, idempotency, sorting, deletion and recovery details](analysis-management.md).

## Future inference boundary

The server-only inference client and schemas define a future internal `/v1/infer` raw-PNG/JSON contract. They accept no user URLs, use only the configured origin with dedicated bearer authentication, reject redirects, bound upload/response/deadline work, and validate five probabilities, grade selection, model/preprocessing versions, correlation and optional inline explanation PNGs. Missing URL/token returns 503 `MODEL_NOT_CONFIGURED`; other client errors are sanitized. No public endpoint or current analysis operation invokes this client, and environment configuration does not enable execution or change existing API responses. [Full contract and error taxonomy](ai-integration.md).
