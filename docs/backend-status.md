# RetinaGrade backend status

Audit date: 24 October 2026. Environment: Node 20.20.0, Next.js 16.4.2, Prisma 7.10.1, Zod 4, and Sharp 0.35.5.

## Basic backend integrity follow-up (30 October 2026)

Completed internal lifecycle transitions now retain the pinned preprocessing version as well as the model version; re-queueing clears stale provenance. Analysis deletion transactionally schedules any linked explanation for recoverable cleanup. File-deletion retries and offline reconciliation protect referenced explanation keys, and original publication rejects explanation key collisions. Explanation production and inference remain disconnected. No migration or database provider change was required.

Lint, TypeScript, all eight frontend test files, 112 backend tests, and the isolated HTTP suite passed. Backend and HTTP tests used isolated databases and needed outside-sandbox subprocess/port access. New tests cover pinned preprocessing, stale-provenance clearing, foreign deletion, audit rollback, referenced artifact protection, failed deletion and retry, and preservation of original images.

## Protected rendering and schema repair (30 October 2026)

The configured database initially had the first four migrations and one user, one session, one image, and no analyses. The current Prisma client selected fields introduced by the two unapplied migrations: an analysis query against a read-only backup reproduced `P2022` (missing column). This schema mismatch affected the dashboard's recent-analysis query and analysis creation's returned row. The precise HTTP exceptions were not captured from the original running application, so these route diagnoses are based on the reproduced query and code paths.

With no Next.js or worker process observed, preflight passed and a private database-plus-upload snapshot was created at `.data/backups/before-runtime-repair-20261030`. Both pending migrations were applied first to `.data/runtime-rehearsal-20261030`; original table columns/rows and upload hashes matched the snapshot. The same migrations were then applied to the configured database. Postflight, migration status and schema validation passed, and comparison confirmed the original rows and upload hashes were preserved. The worker remains unfinished and disconnected; the migrations do not activate it.

The shared server session reader now awaits `connection()` before reading cookies and validating the session, preserving the existing Suspense boundaries and redirects. This places time-dependent session validation after request-time execution begins. The isolated live HTTP suite passed registration, login, logout, protected page and RSC denial, dashboard, upload, analysis creation/idempotency, history, cross-user denial and deletion; new records remained `AWAITING_MODEL`. A direct dashboard query against the migrated configured database succeeded. Lint, TypeScript, eight frontend test files and all 110 backend tests passed; backend and live HTTP suites needed outside-sandbox subprocess/port access.

Production build failed both inside and outside the sandbox when the Turbopack CSS worker attempted to bind a port (`EPERM`). No browser surface was available, so interactive logout navigation and the disappearance of the development instant-navigation warning were not independently verified. No test used a real model or changed existing application data beyond the schema migrations.

## Future inference service foundation (26 October 2026)

Reverified on 30 October 2026: lint, type checking, eight frontend test files, all 108 backend tests (including twelve inference cases), and the isolated HTTP regression suite passed. Backend and HTTP fixtures required execution outside the sandbox. The existing foundation already satisfies the requested preparation; this verification changed documentation only. Database status/schema-diff, production build and browser checks were not repeated. See the [current inference verification record](ai-integration.md#later-integration-compatibility-and-verification).

Added a versioned raw-PNG/JSON contract and typed server-only client for a future FastAPI endpoint. Dedicated lazy URL/token configuration, production HTTPS policy, fixed endpoint construction, bearer authentication, redirect refusal, streaming input integrity checks, cancellation/deadlines and bounded response reading protect the boundary. Strict schemas validate model/preprocessing versions, correlation, five finite probability values and sum tolerance, argmax grade with lowest-grade ties, explicit uncalibrated semantics and duration. Optional explanations transfer inline as bounded canonical base64 PNGs with checksum, container, dimensions and full decoding checks. The internal client returns artifact bytes privately; it neither persists nor publishes them. [Contract, configuration, errors and future responsibilities](ai-integration.md).

No application endpoint invokes this client. New analyses remain AWAITING_MODEL and retry/model-information behavior remains disconnected even when AI configuration exists. No Python service, training, model, fake application predictions, queue, schema migration, provider change, environment overwrite or development-data cleanup was introduced. The existing four migrations remain applied with no schema drift; read-only postflight reports the existing empty development database unchanged.

Passed lint, TypeScript, all eight frontend runner files, all 108 backend tests, isolated live HTTP regressions, Prisma validation/status/postflight and a read-only schema diff. The twelve new backend cases include native Node fetch against a disposable HTTP fixture, credential/header checks, redirect rejection, source count/checksum/signature failures, stalled upload/headers/body, caller cancellation, misleading response lengths, strict result validation and corrupt/animated/oversized explanations. Other fetch substitutes exist only in isolated tests. Client import-graph coverage rejects transitive inference credential configuration. The HTTP suite supplies valid AI settings pointing to an unused endpoint and verifies that creation/retry never activate inference. Backend subprocess/loopback fixtures and the HTTP server required elevated permissions after sandbox failures.

The new client has not been tested against an actual FastAPI/model service, which is outside this phase. Production build and browser interaction were not retried in this phase; the previously recorded Turbopack CSS-worker port-permission blocker remains unresolved. HTTP and controlled tests do not establish deployment readiness.

## Analysis management completion (26 October 2026)

The five analysis operations now include `POST /api/analyses/[id]/retry`. Every request authenticates independently and checks ownership. Only FAILED records are eligible; because no execution service exists, they return 503 `MODEL_NOT_CONFIGURED` without changing rows, revisions, failures, timestamps or audit history. Other owned states return 409 `ANALYSIS_RETRY_NOT_ALLOWED`. Metadata registration alone cannot enable execution. New records remain AWAITING_MODEL with null predictions; clients cannot inject state or prediction updates.

History validates and supports newest/oldest sorting with stable creation-time/ID ties, combined literal search/status filters and bounded pagination. DTOs add nullable allowlisted failureCode while retaining raw legacy failures privately. Idempotency is normalized and per owner while a record exists; a conditional transaction plus outcome lookup handles concurrent winners/lost acknowledgments, and deletion releases the key. File inspection moved outside the SQLite write transaction, with transactional ownership recheck and foreign-key protection. Active/stale deletion guards and transactional audits remain enforced.

Frontend history/details explain stored states without claiming active workers, disable inference retry with an associated explanation, disable active deletion, preserve records on ordinary mutation failures, and retain sanitized API codes for model-configuration guidance. Refresh and retrying an uncertain save use separate labels. [Complete contracts, recovery and verification](analysis-management.md).

Passed lint, TypeScript, all eight frontend runner files, all 96 backend tests, the isolated live HTTP suite, Prisma validation/status/postflight and a read-only schema diff. HTTP tests exercise the real retry route across all states, unchanged rows/audits, independent authentication/CSRF/ownership, sanitized failure projection, sorting and deletion protection. Backend tests additionally cover independent-client duplicate submissions, lost acknowledgment, stale deletion, lifecycle/delete races and audit rollback. Tests use disposable databases/files; subprocess/server checks required elevated permissions. The existing development database remains empty, with all four migrations applied and no schema drift. No schema/provider/environment changes, data reset or development-file cleanup occurred.

Production builds were attempted normally and with elevated permissions. Both still fail in the existing Turbopack CSS worker while binding a local port (`Operation not permitted`). Production serving and real browser interactions remain unverified; controlled frontend markup tests and live HTTP checks do not replace them.

## Private-image storage completion (26 October 2026)

The fourth migration, `20261025010000_private_storage_recovery`, is applied to the same local SQLite database after a private snapshot at `.data/backups/before-private-storage-20261026`, restoration into an isolated directory, and a rehearsal on `.data/storage-rehearsal-20261026`. Original column values and backup checksum were compared unchanged. Validation/status/postflight passed, and read-only Prisma diff found no schema difference. Existing migration files, actual environment settings and private uploads were preserved; no reset or provider change occurred.

New uploads hash normalized stored PNG bytes, reserve their key durably before publication, and atomically commit the image/audit row with reservation removal. Compensation resolves database outcome before unlinking; committed/uncertain images are preserved and ambiguous work remains journaled. The local adapter now exposes path-free inspection, streaming inventory and opaque staging cleanup. Storage-independent recovery validates keys before destructive adapter calls. Deletion still rejects every referenced image and preserves the existing outbox/204/202 contract. Downloads and new analysis creation reject wrong-size objects before delivery/creation; per-request checksum rehashing is deliberately not added.

`storage:reconcile` reports missing/unreadable objects, size/checksum problems, unknown legacy checksums and cleanup candidates without changing records/files by default. Removal requires explicit offline apply and the 24-hour grace period; legacy backfill is separately explicit, validates a private snapshot without rewriting objects, and commits its audit event transactionally. Missing/corrupt objects preserve image/analysis rows and statuses. A valid JPEG/PNG is not assumed to contain retinal content. No MinIO, AWS, public object URLs or inference was added. [Current contracts, commands and migration recovery](storage-recovery.md).

Lint, TypeScript, seven frontend runner files and all 88 backend tests passed. Coverage includes decoded-content limits/metadata, cross-user ownership, traversal/symlinks, stored-byte checksum correctness, publication conflicts, uncertain commits, ambiguous publication, failed compensation/staging disposal/deletion acknowledgment, dry-run/CLI safeguards, backfill audit rollback, object-stream adapter compatibility, referenced/active-image preservation, populated migration preservation and partial migration rollback. Backend subprocesses required elevated permissions. The local database had zero user/image/analysis rows before and after this phase; populated preservation/recovery evidence comes from disposable fixtures. Only read-only reconciliation was run against development uploads; its empty inventory reported no problems. The final isolated HTTP suite passed checksum/private-header/size/traversal/ownership/journal/audit checks alongside existing account and record regressions, with elevated local server permissions. Both normal and elevated production builds still failed in the existing Turbopack CSS worker while binding a local port (`Operation not permitted`); production serving/browser interaction remain unverified.

## Database integrity implementation (25 October 2026)

A third, data-preserving migration, `20261025000000_database_integrity`, is now applied to the existing local SQLite database. Both previous migration files were preserved. SQLite remains the provider; no user-data reset, account merge, prediction generation or model activation occurred. Before deployment, read-only process inspection found no project Next server. A private database/upload snapshot was created at `.data/backups/before-database-integrity-20261025`; restoration and a migration rehearsal on a separate copy passed, with original columns and backup checksum unchanged. Postflight checks passed and Prisma's read-only migration diff reported no schema difference.

The local database had zero users, sessions, images, analyses and file-deletion tasks before and after deployment. Data-preservation evidence therefore comes from populated old-schema fixtures as well as the local empty-database rehearsal: every original column, including credential hashes, nullable fields, historical predictions/version strings, timestamps, request IDs and file references, survived unchanged. New historical fields default to revision zero and null metadata linkage; no historical audit records were invented.

The schema adds QUEUED, immutable model metadata with unique name/version, nullable model foreign keys, analysis revisions, bounded nullable prediction checks, normalized-email/token/image checks, ownership/history/dependency indexes, and constrained audit events. Existing composite image/analysis ownership and deletion outbox remain. A server-only lifecycle service validates transitions and uses conditional revisions; no new HTTP mutation endpoint exposes it. Client creation still rejects status/prediction/model/owner/revision injection. Successful account, image, analysis, metadata and lifecycle mutations commit their audit events transactionally; failed audit writes roll back changes. Deletion rejects queued/processing analyses with 409. Audit events survive target deletion and contain no credential, identity/profile, file-path, image or prediction payloads.

Passed lint, TypeScript, seven frontend test files, 71 backend tests, Prisma validation/migration status/postflight, read-only schema diff, and the isolated live HTTP suite. HTTP assertions also verify generated request-ID/audit correlation, idempotent audit creation, QUEUED filtering, and rejection of client-supplied status/model/revision/prediction fields. Backend tests and the HTTP server needed elevated subprocess/port access. Production builds were attempted normally and with elevated permissions; both hit the pre-existing Turbopack CSS-worker port-binding error (`Operation not permitted`). Production serving and real browser interaction remain unverified. They include populated upgrades, exact column preservation, incompatible-data rejection, backup restoration, a deliberately failed Prisma migration followed by verified rollback/resolve/redeployment, all allowed/forbidden lifecycle transitions, stale attempts and independent-client claim races, metadata immutability, deletion rules and audit failure rollback. [Database contracts, maintenance commands, recovery and SQLite limitations](database-integrity.md).

## Authentication completion (25 October 2026)

The existing session mechanism now also supports current-password-verified password changes and logout-all. The password update, revocation of all prior sessions, and replacement session commit atomically. Login rechecks the verified hash transactionally to reject old-password verification completed after a password change. Settings exposes password change and confirmed sign-out everywhere; public demo settings remain separate. No schema migration, email/reset mechanism, AI, or infrastructure was added.

Password changes are limited to five attempts per account and 30 globally per 15 minutes; logout-all is limited to ten per account. Hashed account keys span tokens/devices. Existing login/registration throttles, cookies, CSRF, request IDs, sanitized logs, and ordinary logout are preserved. See [authentication contracts and verification](authentication.md#authentication-completion-verification-25-october-2026).

Revalidation passed lint, TypeScript, seven frontend test files, all 57 backend tests, Prisma validation, and migration status. Backend tests needed elevated permissions for disposable migration subprocesses. New regression cases cover replacement cookies, all-session revocation/account isolation, old/new credentials, CSRF/limits, stale login verification, simultaneous password changes, logout/expiry during hashing, and transactional rollback. Development records/uploads and environment values were preserved. Browser interactions remain unverified.

The isolated HTTP suite passed with elevated permissions on a standalone rerun, including the new account security endpoints and settings markup. An earlier run lost its connection while a production build was running concurrently. The normal production build failed fetching configured Google Fonts; the elevated retry reached the same Turbopack CSS-worker port-permission failure recorded below. Production serving remains unverified.

## HTTP boundary refactor (24 October 2026)

The subsequent structure improvement adds shared server-only HTTP parsing, query validation, request context, error serialization and logging. See [API conventions](api-conventions.md) for the current contract. Endpoint methods/paths, success payloads, ownership, session/CSRF policy, storage/deletion behavior, and database schema remain compatible.

- All application-handled responses now carry a generated `X-Request-ID`; non-health error bodies additionally include matching `error.requestId`. Incoming IDs are ignored. Health retains its legacy JSON bodies and public no-store policy; framework-generated unsupported-method/unmatched-route responses remain outside this boundary.
- Auth/profile responses now explicitly use `private, no-store`, matching record APIs. Errors share an envelope and typed base class; generic JSON parsing no longer belongs to authentication. Logout and route parameters use Zod; list query limits/filters are preserved.
- Application logs are structured allowlisted events with request correlation. Storage cleanup and deferred stream failures use the same logger. Frontend error objects retain validated IDs without changing visible messages. Explicit DTOs and list projections exclude internal fields. A transitive client import-graph test guards server/configuration/database boundaries.
- Invalid runtime backend configuration now returns sanitized HTTP 503 `BACKEND_UNAVAILABLE` instead of being misclassified as a request Zod validation error. The tool-compatible pure configuration parser is retained.
- Passed lint, TypeScript, Prisma validation/migration status, all six frontend test files, and all 48 backend tests. The backend suite includes concurrent context isolation, deferred logging, sanitized errors, status/retry/cookie behavior, 204/stream/health compatibility, strict query/parameter/body bounds, and response allowlists. Frontend tests cover request-ID compatibility and transitive client boundaries, including negative fixtures.
- The isolated live HTTP suite passed the existing account/upload/analysis/deletion/demo regressions with additional request-ID/error-header correlation and cache-header checks. It used disposable databases/files and cleaned up its own server/build artifacts. Backend migration tests and live HTTP verification used elevated permissions for subprocess/port access.
- Production build was attempted again normally and with elevated permissions; both failed in the existing Turbopack CSS pipeline while a worker tried to bind a local port (`Operation not permitted`). Production serving and real browser interactions remain unverified. No framework replacement, AI, cloud infrastructure, migration, database reset, development-file cleanup, or local environment overwrite was performed.

## Outcome and evidence

The application has working local account authentication, private JPEG/PNG ingestion, owned image/analysis records, history, and dashboard APIs. These conclusions come from source inspection and executed tests, including disposable SQLite databases and a real Next.js development server. They do not establish production readiness or successful browser form interaction.

One local blocker was reproduced and fixed: `APP_ORIGIN` was missing from the existing ignored `.env`. Before the fix, the auth handler returned sanitized HTTP 503 `AUTH_UNAVAILABLE`. The audit appended `APP_ORIGIN="http://localhost:3000"` only because the key was absent, preserving all previous file content. After loading the configuration in a fresh process, anonymous `GET /api/auth/me` returned HTTP 401 `UNAUTHENTICATED`, as expected. Use exactly `http://localhost:3000` in the local browser, and restart any already-running server to load the setting.

The initial audit changed no application API, database schema, migration, framework, or deletion policy. The subsequent HTTP refactor is recorded below. The workspace already contained extensive uncommitted/untracked frontend and backend work; it was preserved. This audit did not stage or commit files, reset the database, remove development uploads, or run offline reconciliation against development storage.

Applicable instructions: the repository-root `AGENTS.md`; no additional ancestor or nested `AGENTS.md` was found outside dependencies/generated output. The installed Next.js Route Handler and cookies guides were inspected, including async route parameters, async cookies, and request-time behavior with Cache Components.

## Existing endpoints and behavior

There are 16 explicitly implemented method/path operations across 13 Route Handler files. Unsupported methods are handled by Next.js; framework-provided HEAD/OPTIONS behavior is not counted as an application operation.

| Method and path | Input and authorization | Implemented response/behavior |
| --- | --- | --- |
| `GET /api/health` | Public; no credentials required | 200 `{status:"ok",database:"connected"}` after `SELECT 1`; sanitized 503 when connection fails. `no-store`; connectivity only, not migration/storage/model readiness. |
| `POST /api/auth/register` | JSON `{displayName,email,password}`; CSRF and rate limits | 201 `{user}` and fresh session cookie. User/session creation is transactional; conflicting account returns generic 409. |
| `POST /api/auth/login` | JSON `{email,password}`; CSRF and rate limits | 200 `{user}` and fresh cookie; revokes a presented prior session. Unknown email, wrong password, or missing legacy hash returns the same 401. |
| `POST /api/auth/logout` | JSON `{}`; CSRF | 204 after revoking the presented session and clearing its cookie. Missing/already-revoked sessions are tolerated; replayed tokens remain invalid. |
| `POST /api/auth/change-password` | JSON `{currentPassword,newPassword}`; session and CSRF | 200 `{user}` with a replacement cookie after atomic password update and prior-session revocation. Wrong current password: 400; concurrent credential change: 409. |
| `POST /api/auth/logout-all` | JSON `{}`; session and CSRF | 204 after revoking all current account sessions and clearing the cookie. A subsequent credential login may create a new session. |
| `GET /api/auth/me` | Session cookie | 200 `{user}` or 401; invalid/expired cookies are cleared where possible. |
| `PATCH /api/account/profile` | Nonempty partial JSON `{displayName?,organization?}`; session and CSRF | 200 `{user}`. Rechecks session in the update transaction. Email, IDs, credentials, and unknown fields cannot be patched. |
| `POST /api/images` | Raw JPEG/PNG bytes with matching Content-Type; session and CSRF | 201 `{image}` after complete validation/normalization and private file publication. No multipart or base64 body support. |
| `GET /api/images` | Session; optional `page`, `pageSize` | 200 `{items,total,page,pageSize}` containing owned image metadata and analysis reference counts. |
| `GET /api/images/[id]/file` | Session and image ownership | 200 normalized PNG stream. Unknown/foreign record: 404. Missing/unreadable stored file: sanitized 503. |
| `DELETE /api/images/[id]` | Session, ownership, and CSRF; no body required | 409 if any analysis references the image. Otherwise logical deletion plus durable file cleanup: 204 when complete or 202 `{deletionPending:true}`. |
| `POST /api/analyses` | JSON `{imageAssetId,subjectRef?,clientRequestId?}`; session, image ownership, CSRF | 201 `{analysis}` with `AWAITING_MODEL` and null predictions. Optional per-owner UUID supports retries; conflicting reuse returns 409. HTTP creation checks source-file availability. |
| `GET /api/analyses` | Session; optional `q`, `status`, `page`, `pageSize` | 200 `{items,total,totalRecords,page,pageSize,pageCount}` for the owner. Search/status combine before pagination. |
| `GET /api/analyses/[id]` | Session and analysis ownership | 200 `{analysis}` including image metadata; unknown/foreign record: 404. |
| `DELETE /api/analyses/[id]` | Session, ownership, and CSRF; no body required | 204; deletes only the analysis record, retaining its source image. Unknown/foreign record: 404. |
| `GET /api/dashboard/summary` | Session | 200 `{summary}` with owned image/analysis counts, five status counts, and five recent analyses. Database errors do not fabricate zero counts. |
| `GET /api/model` | Session | 200 `{model}` with `connected:false`, null version, and unavailable prediction/heatmap capabilities. This is a capability response, not a model connection. |

Safe user JSON contains only `id`, `email`, `displayName`, and nullable `organization`. Image/analysis DTOs omit storage keys, filesystem paths, owner IDs, password hashes, and session data. Image names exposed to clients are generated names.

Authentication/profile responses use `Cache-Control: private, no-store` and `Vary: Cookie`. Record/dashboard/model responses use `Cache-Control: private, no-store`, `Vary: Cookie`, `nosniff`, and same-origin resource policy. File responses also use generated inline filenames. No public image URL or Next image-optimizer path is used for private files.

All mutations require the exact configured Origin and `X-CSRF-Protection: 1`; supplied Fetch Metadata must be same-origin or none. JSON mutations additionally require JSON Content-Type and enforce a streamed 16 KiB body limit. Errors are sanitized; relevant statuses include 400 invalid input, 401 unauthenticated, 403 CSRF, 408 interrupted upload, 409 conflict, 413 byte limit, 415 media type, 422 invalid image, 429 capacity/rate limit, and 503 unavailable service.

List defaults are page 1 and 20 records, with pageSize capped at 100 and page at 100000. Pages clamp to available results. Unknown/repeated query keys are rejected. Analysis search is literal substring matching over ID/subject reference with SQLite ASCII case folding; `%` and `_` are not wildcards. Status values are uppercase database statuses or `all`. Grade filtering is not implemented for account records.

## Implemented features and integration

- **Authentication:** strict Zod validation; normalized email; 15–128 character registration passwords with whitespace preserved; salted asynchronous scrypt (`N=131072,r=8,p=1`, 16-byte salt, 64-byte digest); timing-safe verification and dummy work for missing/corrupt hashes. At most two concurrent derivations are admitted.
- **Sessions:** 32 cryptographically random bytes encoded as base64url; only SHA-256 token hashes stored in SQLite. Fixed eight-hour expiry and revocation checked on authenticated requests. HttpOnly, SameSite=Lax, host-only cookies with matching expiry/max-age; HTTPS uses Secure and the `__Host-` prefix. Production rejects an HTTP APP_ORIGIN. Raw tokens are absent from JSON, page props, application logs, localStorage, and sessionStorage.
- **Access control:** protected workspace shell and page content authenticate on the server; API handlers independently authenticate their cookies. Session reads use request-scoped React caching, not cross-request caching. Foreign image/analysis lookups do not reveal resource existence.
- **Uploads:** raw input streams into private temporary files. The server checks declared/actual bytes, signatures, decoded JPEG/PNG format, corruption, dimensions, pixel count, and animation. Sharp fully decodes, applies orientation, converts to sRGB, and writes metadata-stripped PNG. Original filenames are discarded. This normalization can change source color/depth representation; it is not an archival or clinical-fidelity guarantee.
- **Limits:** 10 MiB input, 8192 pixels per side, 25 million pixels, 128 MiB normalized output, two active uploads per process, 60-second pipeline deadline and 30-second decoder timeout. Native/framework buffering remains outside JavaScript stream bounds; these are not hard RSS/CPU guarantees. Staging may need approximately 138 MiB per active upload plus filesystem overhead.
- **Records:** new analyses are always awaiting a model with null grade, confidence, probabilities, model version, and processing timestamps. Strict input rejects supplied owner/status/prediction fields. Composite foreign keys enforce matching image/analysis owners. History filtering, stable newest-first sorting, pagination, detail retrieval, and owned dashboard aggregates use real database records.
- **Deletion/recovery:** images with analyses cannot be deleted. Analysis deletion retains its source and rejects queued/processing records. Unused-image deletion transactionally removes its row and records a FileDeletion task before unlinking. Failed unlink/task completion returns pending cleanup without restoring public access. Temporary files and failed-publication compensation are handled; offline reconciliation covers crash leftovers after a grace period. No derived files exist.
- **Frontend:** login/registration call real auth endpoints, profile saves call PATCH, logout calls POST, upload creates an image then an analysis, and account history/details consume real APIs. Mutation requests send the CSRF header and same-origin cookies. Saved image IDs and analysis retry UUIDs are retained in memory for retries. Account requests handle expiry and stale responses. Public `/demo/...` routes use separate fictional data and never supply authenticated account counts/results.

## Current database and storage choices

Prisma uses SQLite through `@prisma/adapter-better-sqlite3`; there is no separate database server. The generated Prisma client is lazy and server-only, with development reuse across hot reloads. Configuration is shared with CLI/setup tools, and relative paths resolve from the project root. Default examples are `file:./.data/retinagrade.db` and `./.data/uploads`; actual environment files are ignored and were not copied into this report.

The schema now contains User, Session, ImageAsset, Analysis, ModelMetadata, AuditEvent, UploadPublication, and the internal FileDeletion outbox. Creation/update timestamps, unique email/token/storage keys, owner indexes, and restrictive image/analysis foreign keys are present. Session rows cascade when their user is deleted. All five analysis statuses are supported; historical prediction fields remain nullable even for completed records. SQL and Zod checks constrain statuses, grades, confidence and five probabilities. Only the trusted internal lifecycle service can commit validated new results; it has no public mutation endpoint and no connected worker.

Migration files present are `20261021000000_initial_backend` and `20261022000000_private_images`. Both are applied locally alongside the third database integrity migration described above. Read-only Prisma comparison detected no schema difference; SQLite quick check returned `ok`, foreign-key check returned zero violations, and no unfinished migrations were present. These checks do not prove every business invariant or future migration path.

The local storage adapter implements temporary files, exclusive publication, streaming reads, and removal behind `PrivateImageStorage`. Publication uses same-filesystem hard links. Generated flat UUID keys are validated; file reads refuse symlinks. Upload directories are checked canonically against `public/` and created with mode 0700; new private files use 0600. The inspected development upload directory had mode 0700 and resolved outside public assets; the actual database also resolved outside public assets.

Read-only development inventory found zero image rows, zero pending deletion tasks, zero generated filenames without image rows, and zero temporary filenames. Consequently, this inventory did not validate pre-existing user images; persistence and file retrieval were exercised with disposable test assets instead. No development cleanup was performed.

Git ignore rules cover actual `.env*` files, SQLite databases and sidecars, `.data/`, private uploads, and generated Prisma output while allowing `.env.example`. A custom upload location still needs an appropriate ignore rule. The backend and migration files currently include pre-existing untracked work; their presence and applied state do not mean they are committed in Git.

## Security/data-integrity findings and incomplete work

| Priority | Finding | Status and practical impact |
| --- | --- | --- |
| P0 local blocker | Missing APP_ORIGIN disabled authentication | Reproduced and fixed in ignored local `.env`. Fresh-process auth handling now returns expected anonymous 401. Setup preserves existing environment files, so other upgraded checkouts still need this setting. |
| P1 verification | Production build/serving not verified | Earlier normal build in this session failed fetching Google Fonts; elevated retry passed that step but Turbopack's CSS worker failed binding a local port. This is an observed environment failure, not proof the production build otherwise passes. |
| P1 verification | Browser workflows not exercised | HTTP/server markup and controlled frontend tests passed; native file selection/decoding, actual form submission, keyboard/focus, browser navigation, and visual behavior remain unverified. |
| P2 operations | Filesystem and SQLite cannot commit atomically | Outbox covers logical deletions; upload crash/failed compensation can leave inaccessible orphan files. Cleanup is manual. Open file streams may complete after deletion. Offline cleanup requires every application process stopped. |
| P2 hardening | Database path privacy check is lexical | Unlike upload-directory validation, the shared database configuration check does not reject canonical/symlink resolution into public assets. Current database is outside public; concern requires unsafe local path/symlink configuration. No remote exploit or current exposure was demonstrated. |
| P2 operations | Limits are process-local; no aggregate disk quota | Registration allows 10 attempts per 15 minutes globally; login allows 60 globally and 10 per normalized email. Limits reset on restart, are not distributed, and global buckets can throttle unrelated users. Upload concurrency is local; repeated valid uploads can exhaust disk. Native codecs are not process-isolated. |
| P2 recovery | No automated session/file retention or backup | Expired/revoked sessions accumulate; cleanup tasks/orphans require maintenance. No automatic backup/restore verification, secure erasure, or production monitoring is implemented. SQLite and uploads must be backed up consistently. |
| Future functionality | Account recovery and inference absent | No email verification/change, password reset, MFA, model loading, preprocessing/inference worker, status-transition API, grades, confidence generation, explanation assets, or heatmap generation. Password change is available to authenticated users who know their current password. Legacy users with null password hashes cannot sign in. |

No ownership bypass, raw-token database storage, or prediction fabrication was found in the inspected implementation and executed cases. This statement is limited to this audit, not a penetration-test certification. Health is deliberately narrow and can succeed with an accessible database lacking application tables; use migration status separately.

## Verification ledger and reproduction

Checks below were executed in this audit session, including its read-only planning pass; earlier documentation claims alone were not accepted as evidence.

| Check | Observed result |
| --- | --- |
| `npm run lint` | Passed. |
| `npm run typecheck` | Passed; generated Prisma client and Next route types before TypeScript. |
| `node --test tests/*.test.mjs` | All five frontend test files passed. This count is runner files, not a claim of browser test coverage. |
| `npm run test:backend` | All 41 tests passed with elevated permissions for migration subprocesses; tests use disposable databases/storage. Covers authentication, CSRF, token/cookie handling, ownership, strict validation, decoding, limits, races, compensation, durable deletion, and offline recovery. |
| `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | Exit 0, no difference detected; read-only comparison. |
| Read-only SQLite and storage inspection | Quick check ok; zero foreign-key violations, unfinished migrations, pending deletions, and orphan/temp names. Canonical database/storage locations outside public assets. |
| Setup repeatability | Ran `npm run backend:setup` twice with disposable DATABASE_URL/PRIVATE_UPLOAD_DIR overrides. Both migrations applied, a user inserted between runs survived, existing `.env` stayed byte-for-byte unchanged, and uploads mode was 0700. Temporary data was removed afterward. |
| Local configuration fix | Missing-origin 503 reproduced before fix; fresh-process config validation and anonymous auth handler returned expected 401 afterward. No development account was created. |
| `npm run test:records:http` | Passed with elevated permissions. Verified anonymous page/RSC/API denial, registration/login/logout, profile persistence, cookie attributes, invalid credentials, CSRF, token replacement/expiry/replay, uploads/private delivery/rejection, cross-user denial, awaiting records, history filtering/pagination, retry safety, deletion, and independent public demo access. The suite stopped its own server and removed its disposable database/uploads/build files. |
| `npm run build` | Earlier session attempts failed as described above; not rerun after documentation/environment-only changes. Production `npm run start` not verified. |
| Real browser testing / clean dependency installation | Not performed. Existing installed dependencies were used; no claim that a clean `npm ci` was verified by this audit. |

### Setup and checks

From the repository root, for a new local checkout:

```bash
npm ci
npm run backend:setup
# Existing .env: ensure APP_ORIGIN="http://localhost:3000" is present.
npm run db:validate
npm run db:status
npm run dev -- --hostname localhost --port 3000
```

In another terminal:

```bash
curl -i http://localhost:3000/api/health
```

Run verification with:

```bash
npm run lint
npm run typecheck
npm test
npm run test:records:http
./node_modules/.bin/prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
npm run build
```

The HTTP suite defaults to `127.0.0.1:3107`; use `AUTH_TEST_PORT=3108 npm run test:records:http` if needed. It configures its own matching origin. Permission to bind local ports and launch migration subprocesses may be required. Test environment overrides prove behavior under that configuration; they do not validate every developer's `.env`.

`npm run storage:cleanup` retries durable deletion tasks. `npm run storage:cleanup -- --offline` additionally removes recognized unreferenced files older than 24 hours and must only be used after stopping all application processes. These are maintenance commands, not required audit checks; neither was run against development uploads during this audit.

## Prioritized next steps

1. Restart local development with the configured origin and verify the actual browser registration/login/upload/history/logout flow. Keep demo behavior independently accessible. The missing-origin blocker is fixed; browser validation remains open.
2. Diagnose the production build in an environment permitting the CSS worker and font downloads, then verify `npm run start`. Review and commit the existing untracked backend/migration work before relying on a deployable checkout.
3. Add canonical database-path validation, focused symlink tests, storage quotas, retention/cleanup scheduling, and a tested database-plus-files backup/restore procedure before broader hosting. Preserve the current ownership and deletion guarantees.
4. Decide account recovery/email verification needs and deployment-grade rate limiting before multi-user production use. Add model work only as a separate phase with a validated contract and evaluated outputs; saved records currently await a model and are not queued for inference.
