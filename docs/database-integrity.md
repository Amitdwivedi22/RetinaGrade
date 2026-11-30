# Database integrity and safe migrations

The subsequent [private storage recovery phase](storage-recovery.md) adds a fourth migration for checksums, publication reservations and checksum-backfill audit events. Follow its latest maintenance procedure when upgrading from the three-migration state.

This phase retains SQLite and Prisma **7.10.1**. The new migration is `20261025000000_database_integrity`; both earlier migrations remain unchanged. Do not use Prisma 8 migration commands, upgrade the provider, run `migrate reset`, or use `db push` against existing data.

## Schema and public compatibility

- User email remains unique and must be trimmed/lowercase according to SQLite's ASCII `lower()` behavior. Browser/server validation performs the existing normalization. The migration never merges accounts or normalizes historical email values silently; incompatible rows stop deployment. Nullable legacy password hashes remain supported.
- Session token hashes remain unique, now with a 64-character lowercase hexadecimal database check. User deletion cascades sessions. Expiry/revocation are still checked independently on every protected API call. Per-user/revocation and expiry indexes support the existing operations.
- Image ownership remains a restrictive User foreign key. Analysis references `(imageAssetId, ownerId)` against the image's composite unique key, preventing cross-owner records. Image content metadata has database checks matching the existing byte/dimension/pixel/MIME limits; original names/storage keys are preserved.
- Analysis statuses are `AWAITING_MODEL`, `QUEUED`, `PROCESSING`, `COMPLETED`, and `FAILED`. Scalar predictions remain nullable with grade/confidence bounds. Nullable probabilities must be JSON null or a five-number array in [0,1] summing to one within 1e-10. Historical predictions, version strings, timestamps and null values are copied unchanged. Historical rows receive only `revision=0` and `modelMetadataId=NULL`; no provenance is invented.
- Owner/history indexes include `(createdAt,id)` to match stable newest-first pagination. Filtered history includes status in its index. Image-reference and model-reference indexes support dependent-record checks. File-deletion cleanup has a creation-order index. The API continues to use bounded offset pagination; these indexes do not make arbitrary substring searches or large offsets constant-time.
- Account status types, query filters, labels and dashboard counts include `QUEUED`. The dashboard response adds `statusCounts.QUEUED`; other response fields and endpoints retain their contracts. No new lifecycle/model/audit mutation API exists. Strict creation bodies still reject status, owner, revision, model metadata and predictions. Saving a record still creates `AWAITING_MODEL` and does not queue inference.

All relevant runtime modules are server-only. SQL CHECK constraints and the model immutability trigger are maintained in the migration because Prisma schema syntax does not represent them; preserve them when creating later table rebuilds. `db:verify` checks their presence, expected indexes, integrity and foreign keys. Foreign keys are exercised through the real Prisma adapter in regression tests.

## Model registry and lifecycle

`createModelMetadataService(database).register(input, actorId?)` records a unique `(name,version)`, preprocessing version, five distinct class labels ordered by grades 0–4, optional lowercase SHA-256 artifact checksum, and creation time. Registration is a trusted server operation, not model activation or proof of scientific validation. No production model or synthetic predictions are seeded. A trigger prevents updates to existing versions; create another version instead. Referenced metadata cannot be deleted.

`createAnalysisLifecycleService(database, now?).transition(ownerId, analysisId, command, actorId?)` is an internal integration boundary for a future worker. It requires an expected revision, validates strict command shapes, reads the owned record, then updates conditionally on its prior status/revision and writes the audit event in the same transaction. A successful transition returns the new revision. Actor defaults to null for a system caller; owner authorization must be supplied by trusted server orchestration.

| From | Allowed next states |
| --- | --- |
| AWAITING_MODEL | QUEUED |
| QUEUED | PROCESSING, FAILED |
| PROCESSING | COMPLETED, FAILED |
| FAILED | QUEUED |
| COMPLETED | None |

Queue commands require `modelMetadataId` and clear prior grade, confidence, probabilities, failure and processing timestamps. The metadata link identifies the requested model, while `modelVersion` stays null until completion. Processing sets `startedAt`. Completion requires the same registered metadata ID and a result with non-null grade, confidence and five validated probabilities; the service derives the model version rather than accepting an arbitrary version string. Completion and failure set `completedAt`. Failures accept only `INPUT_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `INFERENCE_FAILED`, or `INTERRUPTED`, not raw exceptions. A retry records the old failure in audit history before clearing its live fields.

Example command shapes for a future trusted caller (these are not HTTP request contracts):

```ts
{ to: "QUEUED", expectedRevision: 0, modelMetadataId }
{ to: "PROCESSING", expectedRevision: 1 }
{ to: "FAILED", expectedRevision: 2, failureCode: "INFERENCE_FAILED" }
{ to: "COMPLETED", expectedRevision: 2, modelMetadataId,
  result: { grade, confidence, probabilities } }
```

A stale revision or forbidden edge returns an internal 409 conflict. Wrong ownership behaves as unavailable. A previous attempt cannot complete a retried record using its old revision. Database contention can still reject an operation; a future worker must reload and retry deliberately rather than assuming every failure is safe to replay. No jobs, model execution, leases, timeouts, crash recovery, automatic retries, prediction display or explanation assets are introduced by this boundary. Legacy rows may retain null predictions in any state; newly completed transitions require results.

## Atomic audit events and deletion

Audit events record successful registration, session creation/replacement/revocation, profile/password changes, logout-all, model registration, image/analysis creation/deletion and lifecycle transitions. A mutation and its event commit together; an audit-write failure rolls back both. File publication/removal remains outside SQLite: failed upload transactions compensate published files, while logical image deletion atomically writes its event and durable FileDeletion outbox task. Existing cleanup retries remove files later if needed.

Events have constrained actions/resource types, nullable User actor/owner foreign keys, a historical resource ID, timestamp, optional validated server request ID, and limited status/revision/failure details. They exclude passwords/hashes, session cookies/tokens/hashes, identity/profile values, subjects, filenames, paths, image bytes and prediction arrays. Rejected requests stay in existing sanitized logs rather than generating unbounded audit rows. Idempotent record creation and no-op logout do not duplicate mutation events. Auditing starts at deployment; no historical events are fabricated.

There is no event editing/deletion service or HTTP endpoint. This application-level append-only behavior is not tamper-proof storage: database administrators can edit rows. Actor/owner links become null if an otherwise deletable user is removed; historical resource IDs and events survive. No automatic audit retention purge is introduced; establish a documented retention/privacy policy before broader deployment.

Deletion rules:

- `QUEUED`/`PROCESSING` analyses return 409 `ANALYSIS_ACTIVE` on deletion. Other owned analysis deletions retain their source image and history events. A conditional delete protects against a simultaneous lifecycle transition.
- Images with any dependent analysis cannot be deleted. Remove eligible analyses first. Unreferenced image deletion retains its existing 204/202 physical-cleanup behavior.
- Users with images/analyses cannot be deleted by raw foreign-key operations. Sessions cascade for an otherwise unreferenced user. This phase adds no account deletion endpoint.
- Model metadata deletion is restricted while referenced. Audit resource IDs deliberately are not foreign keys to deletable images/analyses/models.

## Safe deployment and backup

Stop **all** application processes, workers and cleanup jobs before creating the database-plus-files snapshot or running migrations. The SQLite backup API makes a consistent database copy, but it cannot make a live filesystem snapshot atomic with that database. Check adequate free space for the database rebuild and two copies of uploads. Keep backup access private and outside `public/` and the upload directory.

From the repository root, use a new, unused destination:

```bash
npm run db:preflight
mkdir -p -m 700 .data/backups
npm run db:backup -- .data/backups/before-database-integrity-20261025
```

The backup command uses SQLite's backup API, refuses an existing destination, rejects symlinks in the upload tree, and creates `database.db`, `uploads/`, and a private manifest containing counts and a database SHA-256. It never overwrites source data. A failed backup may leave a partial destination; only a successful run with a complete manifest is a candidate for recovery.

Rehearse on a **copy**, preserving the original backup:

```bash
cp -a .data/backups/before-database-integrity-20261025 .data/integrity-rehearsal-20261025
DATABASE_URL="file:./.data/integrity-rehearsal-20261025/database.db" PRIVATE_UPLOAD_DIR="./.data/integrity-rehearsal-20261025/uploads" npm run db:deploy
```

Compare original row values/counts, validate representative authentication and private file reads, and verify the untouched snapshot can be restored into another isolated location. Then, with writers still stopped:

```bash
npm run db:deploy
npm run db:generate
npm run db:validate
npm run db:status
npm run db:verify
```

`db:deploy` runs read-only preflight, the pinned Prisma 7 `migrate deploy`, and read-only postflight. Preflight permits a fresh missing database without creating it, checks existing integrity/foreign keys/old-column values, and stops for incompatible data or unresolved failed migrations. It prints counts, not sensitive rows. The SQL rebuild copies every original column and validates foreign keys before committing inside an explicit transaction; a failed copy or guard aborts the migration. Original IDs, contents, timestamps and stored-file names are not regenerated. Environment files are not overwritten. Restart processes only after checks succeed and ensure their Prisma Client is regenerated.

### Recovery and rollback

A failed migration and an unwanted successful migration are different situations. On failure, stop writers, inspect migration status and retained backups, and verify the transaction rolled back: original row values/schema must remain and no new tables should have committed. Prisma can retain a failed entry in `_prisma_migrations` even when SQLite rolled back the schema transaction. Only after confirming rollback and correcting the cause:

```bash
./node_modules/.bin/prisma migrate resolve --rolled-back 20261025000000_database_integrity
npm run db:deploy
```

`migrate resolve` changes bookkeeping; it does not undo SQL. Do not mark an incomplete schema applied, edit an already applied migration, or use reset to recover. The regression suite injects a failure after the old tables were replaced and verifies both transactional rollback and this Prisma 7 resolve/redeploy flow.

After a successful deployment, prefer a new forward repair that preserves subsequent writes. There is no automatic destructive down migration. Reverting the app alone is unsafe once rows use QUEUED or new audit requirements. If restoring is necessary, retain the current database/files first, restore the matching database **and** uploads snapshot into a new private recovery directory, verify it there, and point the matching application version/configuration at that pair while all writers remain stopped. Reconcile all writes after the snapshot explicitly; restoring an old snapshot does not preserve them automatically. Never combine an old database with independently changed uploads or replace only the `.db` file of an active WAL database.

References: [SQLite backup API](https://www.sqlite.org/backup.html), [SQLite table rebuild procedure](https://www.sqlite.org/lang_altertable.html#otheralter), and [Prisma 7 failed-migration recovery](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/patching-and-hotfixing).

## SQLite concurrency and future deployment

SQLite allows one writer at a time. Each Prisma adapter connection now uses an explicit five-second busy timeout; waits are bounded, not a capacity guarantee. Keep transactions short and do hashing, decoding, remote/model execution and filesystem publication outside write transactions. Analysis creation retains its existing source-file availability check; a future worker should not hold a write transaction during inference.

This phase preserves the existing journal mode. WAL can improve reader/writer overlap but still permits only one writer, requires checkpoint management and does not support ordinary shared-network-filesystem deployment. Never use process-local limits or a revision alone as a complete worker scheduler: leases, heartbeat/expiry, bounded retries, idempotency and recovery are future work. Multi-host workers, sustained concurrent writes or network storage would provide concrete reasons to evaluate a server database and object storage. Those requirements are not present in this local prototype, so no provider or infrastructure change is made.

References: [SQLite isolation](https://www.sqlite.org/isolation.html), [WAL constraints](https://www.sqlite.org/wal.html).

## Verification recorded on 25 October 2026

- Passed lint, TypeScript, all seven frontend runner files and all 71 backend cases. Backend tests required elevated permissions for migration subprocesses. Cases cover fresh/repeated deployment, populated old-schema upgrades, exact original-column preservation, new constraints, ownership and deterministic history, every permitted/forbidden state edge, malformed results, old-attempt rejection, separate-client claim races, immutable metadata, deletion restrictions and transaction/audit rollback.
- A failed migration was injected after table replacement in a disposable Prisma-managed database. Original data/schema survived, the failed bookkeeping entry was detected, and verified `migrate resolve --rolled-back` followed by corrected deployment and repeated deployment succeeded. Direct SQLite failure cases also cover incompatible rows and foreign-key violations. Database and upload restoration from private backups was checked.
- The existing local database was backed up to `.data/backups/before-database-integrity-20261025`. Its checksum and original columns were verified during a rehearsal on `.data/integrity-rehearsal-20261025` and an isolated restoration. All three migrations are now applied locally; validation/status/postflight pass and read-only Prisma diff reports no schema difference. The local database was empty, so preservation of actual populated values is established by fixtures rather than existing local accounts.
- Passed the isolated live HTTP suite with elevated port/process access. Existing authentication, upload, ownership, deletion and demo regressions passed together with audit request-ID correlation, idempotent audit creation, QUEUED filtering, and client status/model/revision/prediction injection rejection. Its disposable server, database, uploads and build output were cleaned up.
- Production builds were attempted normally and with elevated permissions. Both failed in the existing Turbopack CSS worker while binding a local port (`Operation not permitted`). Production serving and real browser interactions remain unverified. No framework/font configuration, provider, cloud service, inference worker, actual environment file, or earlier migration was replaced.
