# Private-image integrity and recovery

RetinaGrade continues to use the local private storage adapter and existing authenticated image/analysis APIs. No MinIO, AWS, public bucket, external image service, retinal-content detector or inference worker is added.

## Explanation references and cleanup (30 October 2026)

The private storage adapter supplies the same generated-key, exclusive-publication and bounded private-file operations for originals and future explanation artifacts. Explanation generation remains disconnected. A referenced explanation is protected from file-deletion retries and offline orphan/reservation cleanup. Deleting an eligible analysis records its explanation key in the deletion outbox in the same transaction as the record deletion and audit; physical deletion occurs on `npm run storage:cleanup`, and a failure leaves the task for retry. Source images remain retained. New original-image publication also rejects keys already referenced by an explanation.

Offline reconciliation still requires all writers and workers stopped. Before introducing an explanation producer, it must implement durable publication reservations and enforce unique key ownership across object types, as well as ownership-scoped artifact delivery. The database cannot atomically transact filesystem publication with SQL; do not publish artifacts by bypassing the journal.

## Validation, ownership and response compatibility

Uploads require an independently authenticated session and same-origin CSRF protection before image processing. They retain the existing raw JPEG/PNG request format and limits: 10 MiB input, 8,192 pixels per side, 25 million pixels, 128 MiB stored output, two concurrent uploads per process, a 60-second pipeline deadline and 30-second native decoder timeout. Supplied MIME and signatures must agree with the decoded format. Full decoding/re-encoding rejects corrupt/truncated inputs; explicit PNG chunk checks reject animation and malformed bounds. These checks validate encoding, **not retinal content, clinical suitability, or a diagnosis**. The upload hint and saved-image description make that distinction explicit. A valid non-retinal test image is accepted intentionally.

Output remains an oriented sRGB PNG with metadata stripped. Original filenames are discarded. Each upload receives a generated UUID storage key; API filenames are separately generated from the image ID. Private paths, storage keys, owner IDs, publication records and checksums are excluded from image/analysis DTOs. Identical bytes are not deduplicated across users or within an account.

Private download first looks up the signed-in owner's image, then opens the object and compares its actual length to the saved metadata. Unknown/foreign images remain equivalent 404 responses. Missing/unreadable and wrong-size objects produce sanitized 503 responses before file headers; new analysis creation shares these availability checks. Responses retain private/no-store caching, `Vary: Cookie`, nosniff, same-origin resource policy, generated inline filenames and request IDs. Once a stream starts, a later error terminates its body and logs a sanitized event; it cannot replace already-sent bytes with JSON.

Downloads intentionally retain direct streaming. **They do not recompute SHA-256 before serving every request.** Reconciliation detects same-size corruption through checksums; it reports that corruption without automatically quarantining or deleting the image. Read-time byte-size checks are not equivalent to checksum verification.

## Checksums and durable publication

Migration `20261025010000_private_storage_recovery` adds nullable `ImageAsset.checksumSha256`, a unique-key/indexed `UploadPublication` journal, and an allowlisted checksum-backfill audit action. SHA-256 values have database format constraints. All previous migrations remain unchanged. Existing image checksums stay null until an explicitly requested backfill; the migration does not read/rewrite image files, change IDs, remove records, or reset the database. Existing audit history is copied unchanged when its action constraint is extended.

New uploads hash the **normalized stored PNG** incrementally in the output pipeline, not the incoming JPEG/PNG. The byte count and digest describe exactly what is published. No original-file digest or hash-based public lookup/deduplication is introduced. The hash is an integrity baseline, not evidence of medical content or provenance.

Publication sequence:

1. Decode, normalize, count and hash into private staging, disposing the input when possible.
2. Reserve the generated key and expected checksum durably before attempting publication. Existing image/deletion/publication keys cannot be reused.
3. Publish exclusively without overwriting an existing object.
4. In one database transaction, create the owned image with its checksum, write `IMAGE_CREATED`, and remove its publication reservation.
5. Dispose normalized staging after the request, regardless of outcome.

A typed publication conflict means this call did not publish anything; cleanup must not remove the pre-existing object. An ambiguous publication failure retains the reservation. If the image transaction fails after successful publication, the service first reads the database to resolve the outcome: a committed owned image is preserved and returned; when absence is confirmed, compensation may remove the object. An unavailable database never justifies deleting a possibly committed image. Failed compensation or cleanup acknowledgment leaves recoverable bookkeeping. A crash can leave a reservation before/after publication; offline reconciliation handles either case.

Normal disposal failures are logged without filenames or exceptions. Original or normalized staging may survive a failed cleanup inside private storage; recognized staging files are reclaimed only after the maintenance grace period. Cleanup is manual, not an automatic retention or secure-erasure guarantee.

## Adapter contract

`PrivateImageStorage` retains `temporary`, `publish`, `open` and idempotent `remove`, and adds:

- `stat(key)`: object length and modification time, or null only for proven absence.
- `inventory()`: an async inventory of recognized objects/staging and unsafe entries; implementations may page internally.
- `removeTemporary(id, before?)`: cleanup through an opaque staging ID, optionally restricted to old regular files.

Errors distinguish missing objects, exclusive-create conflicts, unavailable storage and invalid keys. Permission, symlink and transport failures are not treated as missing data. Object metadata/inventory never returns a filesystem path; the private `TemporaryFile.path` is confined to local decoder staging. A future remote adapter can implement object operations while providing local staging for Sharp; it must honor exclusive publication and settle its work before returning. Only the local adapter and a test object-stream adapter exist in this phase.

Business services/reconciliation use the interface rather than scanning local paths. The local adapter keeps atomic hard-link publication, strict generated-key/staging-ID validation, no-follow reads, canonical rejection of storage resolving into `public/`, 0700 storage directories and 0600 new files. It rejects a permissive existing upload-directory mode rather than silently changing it. Inspection/inventory do not create a missing directory. Unknown files, directories and symbolic links are classified as unsafe and are not swept.

## Deletion and maintenance commands

Image deletion still returns 409 while **any** analysis references it, including queued/processing records. Eligible analysis deletion retains its source image; queued/processing analyses themselves remain undeletable. Logical image deletion, its audit event and the file-deletion outbox commit together. Successful physical removal returns 204; pending physical cleanup returns the existing 202 `{deletionPending:true}`. Outbox acknowledgment failures remain retryable even if the object is already absent.

Retry at most 100 deletion tasks per run, safely alongside the application:

```bash
npm run storage:cleanup
```

The retry path refuses to remove a key referenced by an image or publication reservation. Repeating removal of an absent object is safe. The legacy `storage:cleanup -- --offline` option still retries deletion tasks but now **only reports** reconciliation candidates, with an explanatory notice; it does not silently sweep orphans.

Reconciliation reports by default and does not change image/analysis records, audit rows, publication reservations or files:

```bash
npm run storage:reconcile
```

It emits JSON Lines findings followed by a summary. Findings use reason codes, safe image IDs and recognized opaque keys, never private paths, user identities or raw exception messages. It scans database records in batches and consumes adapter inventory incrementally. Reports distinguish missing/unreadable objects, size/checksum mismatch, unknown checksums, publication reservations, pending deletions, orphan objects, stale staging and unsafe entries. Missing/corrupt objects preserve their database rows, analyses, statuses and predictions; restore them from a matching backup. Unknown-checksum rows are reported without claiming verified integrity.

An exit code of 1 indicates an execution failure or missing/unreadable/size/checksum integrity problems. Unknown checksums, pending tasks and orphan candidates alone are reported without making the report an execution failure. JSON output can include many findings, but the process does not accumulate the full inventory in memory.

To remove candidates, first stop **all** application writers, workers and cleanup jobs, and back up the database and uploads together:

```bash
npm run storage:reconcile -- --offline --apply
```

`--offline` is an operator assertion, not a distributed lock. Apply removes only recognized unreferenced objects and regular staging files older than **24 hours**, rechecking references and object age before removal. Recent objects/reservations, unknown entries, symbolic links and every referenced image are preserved. Old publication reservations are cleared after confirmed object absence/removal; reservations for committed images can be cleared without touching their objects. Operational errors retain recovery work rather than assuming absence. Pending deletion objects remain handled by `storage:cleanup`.

Explicitly establish checksums for legacy rows during the same stopped-writer maintenance window:

```bash
npm run storage:reconcile -- --offline --apply --backfill-checksums
```

Backfill copies one bounded object into private staging, hashes it, verifies byte size, decoded JPEG/PNG content, dimensions/pixels and full decoding, and confirms the object did not change during inspection. It never transforms or overwrites the stored file. A conditional update fills only a null checksum and writes `IMAGE_CHECKSUM_BACKFILLED` in the same transaction. Audit failure rolls back the update; repeated backfill does not overwrite a known hash or duplicate its event. Missing, corrupt or mismatched objects keep null checksums and produce findings. A backfilled hash describes the current validated bytes, not proof that they are the original historical bytes. This command also applies eligible orphan cleanup because `--apply` is explicit.

## Migration and recovery procedure

Use the existing [database backup/rehearsal procedure](database-integrity.md#safe-deployment-and-backup), with a **new** destination, for example:

```bash
# Stop all application/storage maintenance processes first.
npm run db:preflight
mkdir -p -m 700 .data/backups
npm run db:backup -- .data/backups/before-private-storage-20261026
cp -a .data/backups/before-private-storage-20261026 .data/storage-rehearsal-20261026
DATABASE_URL="file:./.data/storage-rehearsal-20261026/database.db" PRIVATE_UPLOAD_DIR="./.data/storage-rehearsal-20261026/uploads" npm run db:deploy
# Verify restored/copied data and files, then apply to the actual database:
npm run db:deploy
npm run db:generate
npm run db:validate
npm run db:status
npm run db:verify
```

Do not overwrite an existing rehearsal directory or mutate the sole backup. Backups include publication-journal counts once that table exists. Postflight verifies the new table/indexes, checksum checks and audit action in addition to the existing constraints. Test restoration to another private location. No automatic checksum backfill or destructive reconciliation occurs as part of migration.

The migration is transactional. Verify original schema/data survived before marking a failed migration rolled back with the pinned Prisma 7 CLI and redeploying; `migrate resolve` changes bookkeeping, not database contents. Preserve current data and use a forward repair after a successful deployment where possible. Restoring an older snapshot requires its matching files and explicit reconciliation of later writes. Never reset a populated database to recover this phase.

SQLite/filesystem operations cannot commit atomically; the publication journal and deletion outbox make the gaps recoverable. Offline maintenance is required for reservation/orphan reclamation. SQLite remains single-writer and process-local limits do not coordinate future hosts. Native decoder/framework buffering is outside JavaScript stream byte limits; there is no hard RSS/CPU process isolation, quota, automatic cleanup schedule or cloud deployment in this phase.

## Verification recorded on 26 October 2026

- Passed lint, strict TypeScript, all seven frontend runner files and all 88 backend cases. Backend migration subprocesses needed elevated permissions after sandboxed startup failed. Tests use disposable databases/storage and cover the existing authentication/CSRF/ownership/decoded-content/metadata/limit checks plus checksum correctness, exclusive conflict preservation, lost transaction acknowledgments, ambiguous publication, failed compensation, staging disposal, deletion acknowledgment, dry-run/CLI guards, malformed adapter/database keys, recent/reserved/referenced object protection, explicit validated backfill/audit rollback, and an object-stream adapter with private local staging.
- Populated migration fixtures preserved original image columns and all prior audit rows exactly, and an injected failure after audit-table replacement rolled back the schema/data. Existing populated upgrade, backup restoration and Prisma failed-migration resolve/redeploy regressions also passed with the fourth migration included.
- Local backup, isolated restoration and rehearsal passed before actual deployment. All four migrations are applied; postflight and read-only Prisma schema diff pass. The local database was empty, so populated preservation is established by fixtures. Only the report-only reconciliation command was run on development storage; no development orphan removal or checksum backfill was performed.
- The final isolated HTTP suite passed with elevated local-port/process permissions, including checksum agreement with delivered normalized bytes, private DTO/header behavior, wrong-size download/analysis rejection, encoded traversal denial, cross-user access, publication-journal completion, audit correlation, and existing account/record/demo regressions. Its disposable resources were cleaned up.
- Production builds were attempted normally and with elevated permissions, after HTTP verification completed. Both reached the existing Turbopack CSS-worker port-binding failure (`Operation not permitted`). Production serving and actual browser interaction remain unverified. No framework or font configuration was changed.
