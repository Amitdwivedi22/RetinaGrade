# Local backend setup

The backend includes Prisma/SQLite persistence, account authentication, private image ingestion and basic analysis records inside the existing Next.js application. AI inference and inference workers are not implemented. See [authentication setup and behavior](authentication.md) and [private images and analysis records](private-images.md). No Express, containers, object-storage service, or cloud service is used.

The foundation consists of the four core models, server-only database/validation/service/storage modules, migrations, local setup, and the health endpoint. Authentication, upload APIs, account UI integration, and the internal file-deletion outbox were already present when this foundation was rechecked. They are preserved; this verification adds no new account, upload, inference, or infrastructure features.

## Requirements and first setup

Use a Prisma-compatible Node.js release (20.19+, 22.12+, or 24+; Node 22 LTS recommended) and npm. Prisma CLI, client, and SQLite adapter are pinned to the same Prisma 7 version. SQLite uses the native `better-sqlite3` driver, so the platform needs a compatible prebuilt binary or the normal Node native build prerequisites (Python, make, and a C++ compiler). Installation and the initial Prisma engine download require network access. The npm lockfile records dependency versions; pinned `allowScripts` entries permit the required Prisma, SQLite, and TypeScript-runner install scripts on npm versions that enforce that policy.

From the repository root:

```bash
npm ci
npm run backend:setup
npm run db:validate
npm run db:status
npm run dev
```

In another terminal:

```bash
curl -i http://localhost:3000/api/health
```

`backend:setup` copies `.env.example` to `.env` only if `.env` does not exist, creates private directories, generates Prisma Client, and applies the committed migrations. It does not reset an existing database, replace environment values, seed users, or create sessions. Running it again is safe. If a migration reports conflicting data, resolve that migration issue rather than deleting the database.

Default `.env` values:

```dotenv
DATABASE_URL="file:./.data/retinagrade.db"
PRIVATE_UPLOAD_DIR="./.data/uploads"
APP_ORIGIN="http://localhost:3000"
```

Existing environment files are preserved: add `APP_ORIGIN` if upgrading from the foundation phase. It must exactly match the browser origin; authentication fails closed when missing or invalid.

For an existing local `.env` without that setting, add this line and restart Next.js:

```dotenv
APP_ORIGIN="http://localhost:3000"
```

Use `http://localhost:3000` in the browser too. `APP_ORIGIN` is needed by the existing authentication features; database setup and `/api/health` do not require it.

The Prisma CLI and Next.js both load environment files using Next's environment loader. Existing process environment values take precedence. Database and upload paths resolve relative to the repository root; the CLI and runtime receive the same absolute SQLite path. Only local file-backed SQLite URLs are supported. Keep these variables server-side; do not prefix them with `NEXT_PUBLIC_`.

The default `.data/` directory, SQLite databases and sidecars, generated client, and actual `.env*` files are ignored by Git. `.env.example` is committed. If you customize the upload directory, add that private location to `.gitignore` too. Private files must remain outside `public/`; storage initialization also checks the canonical directory to reject a symlink into public assets. The storage module generates opaque UUID keys, rejects nested paths/traversal, and serves files only through authenticated routes.

## Database and server boundaries

`prisma/schema.prisma` defines User, Session, ImageAsset, and Analysis with generated IDs and creation/update timestamps. Image and analysis records belong to a user; sessions belong to a user. A composite foreign key ensures an analysis uses an image belonging to the same owner. Deleting referenced users or images is restricted; sessions cascade with their user. FileDeletion is an internal outbox with a generated ID, creation time and unique private key, retaining cleanup work after logical image deletion.

Users have a unique normalized email, display name, optional organization, and nullable password hash. Session records reserve a unique token hash, expiry, and optional revocation time. No raw passwords or tokens should be stored. The server authentication service now implements password hashing, cookie sessions, server expiry, and logout revocation using these existing fields. Nullable password hashes support older scaffold users; those users cannot sign in without a valid password hash. No raw credentials are seeded.

Analysis status defaults to `AWAITING_MODEL`; the other supported values are `QUEUED`, `PROCESSING`, `COMPLETED`, and `FAILED`. Grade, confidence, class probabilities, and model version are nullable. Processing/completion timestamps and failure details are nullable too. SQL checks enforce supported statuses, grades 0–4, and confidence 0–1 when present. The Zod prediction schema validates five finite probabilities in range 0–1 whose sum is one. Public routes do not write predictions or advance states. The database integrity phase adds a trusted internal lifecycle/validated-result service for future worker integration; no application flow invokes it and no worker is connected.

Runtime-only code is organized under `src/server`:

- `db`: lazy Prisma client creation and a development singleton, guarded by `server-only`.
- `validation`: Zod input schemas using the frontend's grade and upload-size constants.
- `services`: database health and owner-scoped image/analysis operations.
- `storage`: private storage interface, local implementation, normalization and recovery helpers.

The shared configuration parser under `config/` has no import-time environment reads and can also run in Prisma/setup tools. Application access goes through the server-only environment wrapper.

`createAnalysisService(database, storage).create(ownerId, input)` accepts `{ imageAssetId, subjectRef?, clientRequestId? }`. It checks image ownership and file availability and creates an awaiting-model record with null predictions. Unknown fields, including status, predictions, and owner ID inside the input object, are rejected. `findById(ownerId, analysisId)` returns only an owned record or null. The separate `ownerId` argument comes from authenticated server context. Thin HTTP handlers authenticate independently before invoking these services. Supplying no storage adapter is reserved for internal database-only callers and foundation tests.

The existing demo adapter remains unchanged: it uses lowercase demo statuses, including `queued`, and requires a grade for a completed result. Real account DTOs are separate and preserve uppercase `AWAITING_MODEL` and nullable prediction fields. Persisted records are never cast to demo types or filled with fictional outputs. Account upload, history, details and profile/auth forms use real endpoints; fictional analysis examples and local profile drafts are isolated under `/demo`.

## Health endpoint

`GET /api/health` runs at request time on the Node.js runtime and uses `Cache-Control: no-store`.

- HTTP 200: `{"status":"ok","database":"connected"}`
- HTTP 503: `{"status":"error","database":"unavailable"}`

The probe executes `SELECT 1`. It checks database connectivity, not migration completeness, private-upload readiness, authentication, or model availability. Use `npm run db:status` to verify migrations. An accessible empty SQLite file can pass the connection probe. Responses never include database URLs, filesystem paths, environment values, record counts, tokens, or underlying exception messages. The old `/api/hello` placeholder is removed.

## Schema changes and checks

```bash
# Generate the client after pulling schema changes.
npm run db:generate

# Apply already committed migrations without creating new ones.
npm run db:deploy

# After editing the schema, create and apply a development migration.
npm run db:migrate -- --name describe_change

# Validation and project checks.
npm run db:validate
npm run db:status
npm run lint
npm run typecheck
npm test
npm run build
```

`typecheck`, `test:backend`, and `build` generate Prisma Client before consuming its types. They require a configured environment; run setup first. `npm test` runs the existing frontend suite and the separate backend suite. Backend tests use temporary SQLite files, apply the committed migrations twice to check repeatability, and clean up their own database and storage directories. They do not use or delete the development database. The tests run with the `react-server` condition so Node can import modules protected by `server-only`; that condition is not applied to the frontend suite.

SQLite and local filesystem storage are intended for local development. Filesystem writes and SQLite require a persistent writable Node host; this is not a deployment or production-readiness configuration. Account, image and analysis endpoints independently authenticate requests; protected pages also verify sessions on the server. See [private image setup, API contracts and cleanup](private-images.md) for upload limits and deletion behavior. No model outputs, inference queue, seeded credentials or cloud infrastructure are included.

## Foundation revalidation (24 October 2026)

Verified against the existing workspace on Node 20.20.0:

- Ran `npm run backend:setup` twice. Both completed successfully, preserved the existing environment file, and reported no pending migrations. The two existing migrations were reused; no schema change or new migration was necessary.
- Passed `npm run db:validate`, `npm run db:status`, `npm run lint`, and `npm run typecheck`. Migration status reported the local database up to date.
- The frontend test runner passed all five test files. The backend suite initially failed inside the sandbox; rerunning `npm run test:backend` with elevated permissions passed all 41 tests. Those tests use disposable databases, including repeated migration deployment, ownership constraints, null predictions for every supported status, strict validation, storage privacy, and sanitized healthy/unhealthy health responses.
- Started Next.js on `127.0.0.1:3113` with elevated permissions and verified `GET /api/health`: HTTP 200, JSON content type, `Cache-Control: no-store`, and exactly `{"status":"ok","database":"connected"}`. POST returned 405. The test server was stopped afterward. The 503 response was verified by service tests rather than by disrupting the development database.
- Confirmed Git ignores actual environment files, local SQLite files and sidecars, private uploads, and generated Prisma Client files while allowing `.env.example`.
- `npm run build` failed inside the sandbox while downloading the existing Google Fonts. Retrying with elevated permissions got past that step but failed in the existing Turbopack CSS worker pipeline while binding a local port (`Operation not permitted`). Production build output and `npm run start` remain unverified.
- Setup reported that this checkout's existing environment lacks `APP_ORIGIN`. It was preserved. Add the setting shown above before using authentication; this did not prevent database setup or the health check.

## Foundation-phase verification (21 October 2026)

On 21 October 2026 using Node 20.20.0:

- Installed the backend dependencies and initialized their native tooling. Reran setup successfully with an existing environment/database; the initial migration was applied once and subsequent setup reported no pending migrations.
- Prisma validation and migration status passed. A read-only migration diff from the development database to the schema reported no difference.
- Lint and TypeScript checks passed. The full test command passed 62 frontend cases and eight backend cases; backend tests required escalation because the sandbox denied migration subprocess execution.
- Started the development server and called the real endpoint: GET returned HTTP 200, JSON containing only `status` and `database`, and `Cache-Control: no-store`; POST returned 405. The unhealthy 503 path was verified through service tests, including a database path with a nonexistent parent directory. The test server was stopped afterward.
- Confirmed Git ignores the local environment, database, uploads, and generated client, while allowing `.env.example`.
- Production build was attempted normally and with escalation. Both attempts failed in Turbopack's existing CSS processing pipeline when a worker tried to bind a local port (`Operation not permitted`). A production build and production HTTP serving remain unverified.

## Database integrity phase (25 October 2026)

The third migration adds QUEUED, validated model metadata, nullable model linkage, analysis revisions, atomic audit events, additional CHECK constraints and indexes. Existing values remain intact; no model is activated. Existing accounts/data require the [backup, migration rehearsal, deployment and recovery procedure](database-integrity.md). `db:deploy` now includes read-only preflight and postflight. Runtime client generation must follow deployment. No provider change is required.

## Private storage completion (26 October 2026)

A fourth migration adds nullable internal image checksums, durable UploadPublication reservations and a checksum-backfill audit action. The local adapter now supports path-free object inspection and streaming inventory. `storage:reconcile` reports by default; orphan cleanup and legacy backfill require explicit offline apply. Existing images, analyses, audit events and filenames are preserved. [Current storage migration and recovery procedure](storage-recovery.md).
