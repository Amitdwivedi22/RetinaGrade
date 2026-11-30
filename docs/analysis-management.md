# Analysis management

Implemented 26 October 2026 using the existing SQLite database and private-image backend. No schema migration, provider change, database reset, model integration or queue was required. The four existing migrations remain applied. Existing prediction values are preserved; newly created records have null predictions and remain `AWAITING_MODEL`.

## HTTP contract

Every operation authenticates its own session and scopes database access to that owner. Mutations additionally require the configured Origin, `X-CSRF-Protection: 1`, and compatible fetch-site headers. JSON mutations require JSON content type. Unknown and foreign-owned IDs produce equivalent 404 responses. Private/no-store, Cookie variation, nosniff and generated request-ID headers apply to errors and successes.

| Endpoint | Input | Result |
| --- | --- | --- |
| `POST /api/analyses` | Strict `{imageAssetId, subjectRef?, clientRequestId?}` | 201 `{analysis}`; creates or replays an awaiting record. |
| `GET /api/analyses` | `q`, `status`, `sort`, `page`, `pageSize` | 200 `{items,total,totalRecords,page,pageSize,pageCount}`. |
| `GET /api/analyses/[id]` | Owned ID | 200 `{analysis}`. |
| `DELETE /api/analyses/[id]` | Owned ID; no body needed | 204; retains the source image. |
| `POST /api/analyses/[id]/retry` | Strict empty JSON object `{}` | FAILED: 503 `MODEL_NOT_CONFIGURED`; every other owned state: 409 `ANALYSIS_RETRY_NOT_ALLOWED`. |

Retry eligibility is limited to `FAILED`. There is no functioning model/queue, so even eligible retry leaves status, revision, failure information, timestamps and audit history unchanged. It does not claim acceptance or queued work and sends no retry delay. Registering model metadata does not enable execution. Arbitrary client status, prediction, revision, model and owner updates are rejected. The internal lifecycle service remains the reusable, revision-checked transition boundary for future trusted processing.

Creation validates ownership and source availability/size. File inspection occurs before the write transaction; the transaction rechecks the owned image before creating the record and its audit event. Foreign keys and restrictive deletion protect the source relationship. A missing object does not trigger invented predictions or destructive record cleanup. Format validation does not establish that an image contains a retina.

## Idempotency and pagination

`clientRequestId` is optional and must be a UUID. Its uniqueness is per owner and lasts while that analysis exists. Repeating the same normalized image/subject payload returns the existing record with 201 and no second audit event. Reusing a key with different input returns 409 `REQUEST_CONFLICT`. Deleting the record releases the key. No key means separate submissions may create separate records. Keys are not upload deduplication or permanent tombstones.

Creation rechecks the key inside its transaction and resolves a concurrent winner or lost commit acknowledgment by reading the owned key again. An unresolved database contention/commit error remains a sanitized failure; retry with the same key instead of generating a replacement. The upload form retains its key and freezes submitted fields while resolving uncertain creation. This state is in memory and does not survive a reload.

Search trims `q`, limits it to 128 characters and matches literal ID/subject substrings with SQLite ASCII case folding. `%` and `_` are literal. `status` accepts `all` or the five supported uppercase states. `sort` accepts only `newest` (default) or `oldest`; creation time and ID use the same descending or ascending direction for stable ties. Search, status and sorting combine before pagination. Unknown/repeated query keys and unsupported values are rejected.

Pagination defaults to page 1/pageSize 20, caps page at 100000 and pageSize at 100, and clamps out-of-range pages to the last page (1 for no matches). `total` is the filtered count, `totalRecords` the owner's full count, and `pageCount` is at least 1. The history UI requests ten records per page and stores search/status/sort/page in the URL; changing filters or sorting resets the page. Grade sorting/filtering remains unavailable.

## Failures, deletion and frontend

Analysis DTOs add nullable `failureCode`. For FAILED records only, the stored value is projected if it equals `INPUT_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `INFERENCE_FAILED` or `INTERRUPTED`. Other values become null. Raw legacy failure messages are neither exposed nor rewritten. Client error objects retain a validated API error code and request ID, enabling specific model-configuration guidance without revealing private diagnostics.

History and details show saved status with an explicit explanation of the disconnected model. QUEUED/PROCESSING labels describe recorded states without claiming a running worker. Failed records show a disabled Retry analysis button with an associated explanation. Refreshing records and retrying an uncertain save are separate actions. Model-configuration errors link to model information; ordinary mutation errors keep the record visible for recovery, while expired sessions clear private data.

QUEUED/PROCESSING records cannot be deleted; the UI disables deletion and the server independently returns 409 `ANALYSIS_ACTIVE`. Eligible deletion checks owner, revision and status in one transaction with its audit event. A stale conditional delete is rejected with 409 `ANALYSIS_STATE_CONFLICT`; audit failure rolls everything back. A concurrent lifecycle claim cannot leave an actively processing record deleted. Every referenced image remains protected from image deletion, including images referenced by failed/awaiting records.

## Deployment and recovery

There is no database deployment step for this change. Generate Prisma Client, check schema/status and run tests against the current database configuration; do not reset or switch providers. Database tests and HTTP fixtures use disposable databases/storage and never simulate processing in development data. The read-only postflight and schema diff verify the four existing migrations without changing application records.

Application rollback should restore the preceding application version while retaining the same database/files. The additional response field and query option require no schema rollback; old readers can ignore the additive field. Existing persisted failures and predictions are preserved. A committed deletion is permanent and requires a consistent database-plus-files backup to recover. Do not treat API retry as an undo operation. See [backup, restoration and SQLite concurrency limitations](database-integrity.md) and [private storage recovery](storage-recovery.md). SQLite still serializes writers; this phase adds no concurrent worker orchestration or deployment infrastructure.

## Verification

Passed lint, TypeScript, all eight frontend runner files, all 96 backend tests, Prisma validation/status/postflight and a read-only schema diff. Backend coverage includes all retry states and unchanged rows/audits, strict bodies, independent auth/CSRF/ownership, safe legacy-failure projection, stable ordering/filtering/pagination, normalized/per-owner idempotency, independent-client concurrent creation, lost acknowledgment, key reuse after deletion, active/stale deletion rejection and transactional audit rollback.

Frontend checks cover URL sorting, request codes/correlation, configuration-specific feedback, and disabled retry/deletion markup through controlled resource hooks. The isolated HTTP suite also passed the real retry route for all states, ownership/authentication/CSRF, unchanged rows/audits, failure projection, sorting and active deletion rejection. Backend subprocesses and the HTTP server required elevated permissions. Production build attempts both normally and elevated still fail in the existing Turbopack CSS worker while binding a local port (`Operation not permitted`). Production serving and actual browser interactions remain unverified. [Verification ledger](backend-status.md).
