# Private images and analysis records

Private JPEG/PNG ingestion and owned analysis APIs retain their existing contracts. The storage completion phase adds internal SHA-256 checksums, durable publication reservations and safe reconciliation. See [private-image integrity and recovery](storage-recovery.md) for the current adapter, checksum/backfill rules, maintenance commands and migration procedure. No inference, retinal-content verification or cloud infrastructure is added.

## Setup and verification

Node >=20.19, a writable persistent filesystem, and SQLite are required. No external storage or model service is used.

```bash
npm ci
npm run backend:setup
# Ensure .env contains APP_ORIGIN="http://localhost:3000".
# Setup preserves an existing .env; edit it if this value is missing.
npm run db:validate
npm run db:status
npm run dev
```

For an already configured checkout, first follow the [database-plus-files backup and rehearsal procedure](database-integrity.md#safe-deployment-and-backup), then apply migrations with `npm run db:deploy`, then `npm run db:generate`. Migration `20261022000000_private_images` adds optional retry identifiers and the private file-deletion outbox without deleting existing users or records. Existing schema ownership constraints and prediction checks remain intact. Do not reset the database.

```bash
npm run lint
npm run typecheck
npm test
npm run test:records:http
npm run build
```

The HTTP script includes the authentication regression checks. It starts an isolated Next development server on 127.0.0.1:3107, applies migrations to a disposable database, uses separate private storage/build output, and removes its own resources. Set `AUTH_TEST_PORT` if necessary. It does not touch developer accounts or uploads. Tests require permission to spawn Prisma and bind a local port.

## API contracts

Every endpoint independently authenticates the session cookie. Mutations additionally require the exact configured `Origin`, `X-CSRF-Protection: 1`, and compatible `Sec-Fetch-Site` when supplied. They do not accept an owner ID. Unknown and foreign-owned resources both return 404. All responses use private/no-store headers; file responses also use `nosniff`, `Vary: Cookie`, a generated inline filename, and `Cross-Origin-Resource-Policy: same-origin`. There is no public file URL or cross-origin API access.

| Endpoint | Request | Successful response |
| --- | --- | --- |
| POST /api/images | Raw JPEG/PNG bytes; Content-Type image/jpeg or image/png | 201 `{image}` |
| GET /api/images | Optional page and pageSize | 200 `{items,total,page,pageSize}` |
| GET /api/images/[id] | Session cookie | 200 `{image}` with dimensions, normalized size and analysis count |
| GET /api/images/[id]/file | Session cookie | 200 PNG byte stream |
| DELETE /api/images/[id] | No body required | 204, or 202 `{deletionPending:true}` |
| POST /api/analyses | JSON `{imageAssetId,subjectRef?,clientRequestId?}` | 201 `{analysis}` |
| GET /api/analyses | Optional imageAssetId, q, status, sort, page and pageSize. With an image filter, totalRecords counts all its analyses and total counts matching analyses | 200 `{items,total,totalRecords,page,pageSize,pageCount}` |
| GET /api/analyses/[id] | Session cookie | 200 `{analysis}` |
| DELETE /api/analyses/[id] | No body required | 204 |
| POST /api/analyses/[id]/retry | JSON `{}` | FAILED: 503 `MODEL_NOT_CONFIGURED`; other owned states: 409 `ANALYSIS_RETRY_NOT_ALLOWED` |

Pagination defaults to page 1 and 20 records, caps pageSize at 100 and page at 100000, and orders by creation time and ID descending. Analysis sort accepts `newest` (default) or `oldest` (both fields ascending). Out-of-range pages clamp to the final page, or page 1 for an empty result. Unknown or repeated query keys are rejected. Analysis q is trimmed and limited to 128 characters; it searches literal substrings in ID or subjectRef using SQLite ASCII case folding, so percent and underscore are not wildcards. Status is all or an uppercase database status. Filters combine before pagination. Total is the matching count, totalRecords is the owner's unfiltered analysis count, and pageCount is at least 1. Grade query parameters are not supported while predictions are unavailable.

Public DTOs contain generated names, dimensions, normalized byte size, dates and record IDs, never storage keys, private paths, or owner IDs. Subject references are optional, trimmed, at most 80 characters, and should be pseudonymous. They are account data; logs do not include them. See [the connected account workflow](../README.md#connected-account-workflow) for dashboard/model endpoints and URL-backed account views.

The optional clientRequestId is a UUID unique per owner while the record exists; deletion releases it. Repeating the same normalized analysis request returns the existing record; reusing the UUID with different input returns 409. Retain it while retrying an uncertain response. The account form does this in memory and freezes the submitted fields until the retry resolves. It retains an uploaded image ID if record creation fails. An interrupted upload can leave a saved image whose response was lost; refresh saved images and reuse or delete it rather than blindly uploading again. There is no upload deduplication or cross-reload idempotency guarantee.

New records always have status `AWAITING_MODEL`. Grade, confidence, probabilities, model version and processing/completion times remain null. Caller-supplied predictions/status/owner fields are rejected. This phase has no inference worker, inference queue, status mutation endpoint, heatmaps, or derived image outputs. Account types are separate from fictional demo fixtures.

Analysis DTOs additionally expose nullable allowlisted `failureCode`, never raw stored failure text. The retry route authenticates and checks FAILED eligibility, then returns `MODEL_NOT_CONFIGURED` without changing the record/audits or queuing work. [Complete analysis contracts, concurrency guarantees and frontend behavior](analysis-management.md).

Errors use `{error:{code,message,requestId}}`: 400 invalid JSON/values, 401 unauthenticated, 403 CSRF, 404 unavailable record, 408 interrupted/timed-out upload, 409 image dependencies/request conflict/active analysis, 413 bytes too large, 415 unsupported request media, 422 invalid/unsupported decoded image, 429 capacity busy, and 503 storage/database unavailable. Application errors and logs omit input contents, session tokens, codec diagnostics and private paths. After file headers are sent, a read failure terminates the stream rather than returning JSON.

## Validation, fidelity and resource limits

Shared limits are in `src/lib/upload/config.ts`:

| Limit | Value |
| --- | --- |
| Original request bytes | 10 MiB |
| Width and height | 1–8192 pixels each |
| Total pixels | 25,000,000 |
| Stored PNG bytes | 128 MiB |
| Active uploads per Node process | 2; excess rejected with 429 |
| Body/normalization deadline | 60 seconds; decoder processing timeout 30 seconds |

The route accepts a raw body, not multipart/FormData or base64. It authenticates and checks request headers before reading bytes, streams through a byte limiter into a private temporary file, verifies the signature against Content-Type, checks decoded metadata, and then fully decodes and re-encodes with Sharp's strict warning handling. Content-Length is advisory: the stream is counted even when it is missing or misleading. PNG chunk bounds and animation control are checked explicitly because a decoder may otherwise accept only an APNG default frame. Corrupt/truncated input, other decoded formats, excessive dimensions/pixels, and animated PNGs are rejected.

EXIF orientation is applied before metadata removal. Output is a non-paletted, losslessly encoded PNG in sRGB; EXIF, XMP, ICC and textual metadata are not retained. Color-managed conversion to sRGB and normalization to 8-bit output can change source color/depth representations. This is a normalized research image, not a byte-for-byte archive or a claim of diagnostic fidelity. JPEG is not subjected to an additional lossy JPEG encoding. Original filenames are not retained; the originalName database column stores a generated name for compatibility.

The application does not call `arrayBuffer()`/`formData()` for upload bodies or buffer an entire encoded output in JavaScript. Backpressure bounds stream queues, but an individual framework-provided chunk can already be allocated. Next, a reverse proxy, the browser preview decoder, or the native codec may buffer data outside those queues. Native decoding needs substantially more memory than the compressed file; pixel/concurrency limits are not a hard RSS or CPU sandbox. Cancellation destroys pipelines, with the native decoder timeout as an additional bound. Preview validation is advisory; server validation is authoritative. Large uploads may require up to approximately 138 MiB of staging/output disk per active operation, plus filesystem overhead.

Local limits reset on restart and do not coordinate multiple processes. There is no account storage quota, total-disk quota, antivirus scanner, distributed limiter, hard process-memory isolation, resumable upload, or automatic storage-cleanup scheduler. This phase is for local development on a single writable Node host, not serverless or a production deployment configuration.

## Storage, deletion and recovery

Storage uses the existing PRIVATE_UPLOAD_DIR outside public/. Directories are created with mode 0700 and files with 0600. Only generated flat UUID keys are accepted; reads refuse symlinks. A private interface separates storage operations from route handlers. Staging resides on the same filesystem, and an exclusive hard link publishes a complete canonical file before its database row is inserted. No public image optimizer is used.

Normal failures attempt to dispose staging. A publication reservation is recorded before publication and removed atomically with successful image/audit creation. Compensation first resolves database commit status; a committed or uncertain image is not removed blindly. Failed cleanup and crash leftovers remain recoverable through the journal and explicit offline reconciliation after the grace period. Database and filesystem changes cannot share an atomic transaction.

Image deletion returns 409 while any analysis references it. Analysis deletion rejects QUEUED/PROCESSING records with 409; eligible deletion permanently deletes only that record, retaining its source image for reuse. SQLite transactions, foreign keys and restrictive relations prevent create/delete races from leaving dangling records. Busy database races may return a sanitized retryable 503.

When deleting an unused image, one database transaction records a FileDeletion task and removes the ImageAsset. Access through its ID stops once committed. The service then unlinks the private file and completes the task. If removal or task completion fails, 202 means logical deletion committed and physical cleanup is pending. A request already streaming an opened file may finish after deletion; delivered bytes cannot be revoked. No derived files are created in this phase. Future derived files must be explicitly associated with their owning analysis and transactionally scheduled for cleanup before adding a producer; never delete by guessed filename prefixes or delete a shared source when deleting an analysis.

Retry durable deletion tasks while the application is running:

```bash
npm run storage:cleanup
```

Each run handles at most 100 tasks; repeat until remaining is zero. Missing files count as already removed. Referenced keys are never removed. A nonzero exit code means tasks remain or the command failed.

To report orphaned files, missing objects and checksum problems without changing data:

```bash
npm run storage:reconcile
```

For orphan removal, stop all application and maintenance processes, back up database and uploads together, then explicitly apply:

```bash
npm run storage:reconcile -- --offline --apply
```

Only recognized unreferenced objects/staging older than 24 hours are eligible. Referenced images, recent files/reservations, symlinks and unknown entries are preserved. Missing/corrupt image rows and analyses are never deleted automatically. Add `--backfill-checksums` to offline apply only when intentionally establishing baselines for existing images. `storage:cleanup -- --offline` now retries deletion tasks and reports candidates; it does not sweep orphans. [Complete recovery and backfill instructions](storage-recovery.md#deletion-and-maintenance-commands).

## Revalidation performed on 24 October 2026

- Passed `npm run db:validate` and `npm run db:status`; both existing migrations are applied. No database reset or new migration was needed.
- Passed `npm run lint` and `npm run typecheck`. The frontend portion of `npm test` passed all five test files. Backend tests failed inside the sandbox, then `npm run test:backend` passed all 41 cases with elevated permissions against disposable databases and private files.
- Backend coverage includes JPEG/PNG decoding, orientation and metadata removal; corrupt, truncated, mismatched, animated, oversized and excessive-dimension/pixel inputs; request streaming limits and cancellation; ownership and CSRF; awaiting-model/null predictions; dependency conflicts and deletion races; storage/database failure compensation; durable deletion retries; and offline reconciliation of disposable files.
- Passed `npm run test:records:http` with elevated permissions after its isolated server could not start inside the sandbox. It verified real upload and authenticated PNG delivery, rejected content, cross-user denial, analysis creation and retry safety, search/pagination, dependent-record deletion, and separate public demo access. The suite cleaned up its own server, database, uploads, and build files.
- Confirmed the upload page uses the real image and analysis APIs and retains the saved image ID for analysis retries. History uses the owned-record API. Both views describe records as awaiting a model, without claiming inference has run or been queued.
- Confirmed Git ignores local environment files, SQLite databases/sidecars, and private upload paths. Existing developer accounts, environment settings, and uploads were preserved; cleanup failure/reconciliation scenarios were exercised only with disposable test data.
- The production build attempted earlier in this session remains unverified: the normal attempt failed on Google Fonts network access, and the elevated retry failed in the existing Turbopack CSS worker while binding a local port (`Operation not permitted`). No framework or frontend styling change was made for that environment failure.
- Browser file selection, browser decoding, form interaction, and visual/keyboard checks were not performed. HTTP, server markup, and controlled frontend tests do not replace those checks.

## Verification performed on 22 October 2026

- Applied the new migration to the development database. Prisma schema validation and migration status passed; the database reports both committed migrations applied. Disposable test databases also applied the migrations twice successfully.
- Lint and TypeScript checks passed. The full test command passed 67 frontend cases and 36 backend cases. Backend tests cover actual Sharp decoding/normalization, orientation, stripped metadata, corrupt/truncated/type-mismatched input, animation, size/dimension/pixel limits, ownership, CSRF, retries, deletion races, compensation, private headers, symlink refusal and cleanup recovery.
- The isolated live HTTP suite passed registration/session regressions plus upload, PNG delivery, rejection, cross-user denial, account-page rendering, server-side detail ownership, analysis creation, retry safety and dependency-aware deletion. These checks use HTTP and server-rendered markup; they do not execute browser form interactions.
- Ran the real storage cleanup command successfully with zero pending deletion tasks. Offline reconciliation was exercised only against disposable test files, not the live development upload directory. Confirmed Git ignores the local environment, database and upload paths.
- Production build was attempted normally and with elevated permissions. Both failed in the existing Turbopack CSS worker pipeline while binding a local port (`Operation not permitted`). Production output/serving remains unverified.
- Browser discovery returned no connected apps or browsers. Visual breakpoints, native file selection/browser decoding, actual keyboard/focus behavior and reduced-motion emulation remain unverified. Accessible initial markup, object-URL lifecycle helpers and existing modal/motion behavior are covered by source/static or controlled tests, not a substitute for those browser checks.

## Database integrity integration (25 October 2026)

The history filter accepts QUEUED. Owned QUEUED/PROCESSING analyses cannot be deleted (409 `ANALYSIS_ACTIVE`). Other analysis deletion still retains the source image. Image upload/analysis creation/deletion now commit their audit event with the database mutation; failure rolls back the database and retains existing upload compensation/outbox recovery. Creation retries do not duplicate audit events. No public flow queues or runs inference. See [database integrity and migration recovery](database-integrity.md).

## Storage completion (26 October 2026)

New uploads hash normalized PNG bytes while writing staging. Checksums remain private and nullable for legacy rows until explicit offline backfill. Downloads and new analysis creation reject missing/unreadable or wrong-size objects before serving bytes/creating records; checksum verification runs during reconciliation, preserving direct streaming downloads. Image format checks do not establish retinal content. [Current contracts and verification](storage-recovery.md).
