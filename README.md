# RetinaGrade

RetinaGrade is a research prototype for managing retinal fundus images and studying five-class diabetic retinopathy (DR) grading. It addresses two parts of a screening research workflow. The web application lets a researcher save an image privately, track its analysis record and export a PDF summary. A separate Python workspace prepares labeled images, trains a classifier, evaluates its predictions and generates visual explanations.

**Current result:** A signed-in user can go from image upload to a persistent, owner-scoped record and downloadable report. A new record has the status `AWAITING_MODEL`. The web application has no running inference worker. The repository includes offline ML code, but its workspace contains neither authorized IDRiD images nor a trained research checkpoint. Real-world accuracy, agreement with expert grading and clinical usefulness remain unmeasured.

## Project objectives and scope

| Objective | Implementation | Observable outcome |
| --- | --- | --- |
| Give each researcher a private image collection | Account sessions, ownership checks and private file storage | A user can reopen their own saved image and analysis history after signing in again. |
| Keep an analysis traceable to its input | Linked image and analysis records, model provenance fields and audit events | The PDF identifies the record, its status, available results and missing fields. |
| Make model development reproducible | Validated dataset manifest, versioned preprocessing, checksummed checkpoints and frozen evaluation settings | A researcher can trace an offline experiment to its data, weights and configuration. |
| Demonstrate how screening results could be reviewed | Public demo with fixed fictional cases and result states | Visitors can explore the interface without an account or patient data. |

The intended users are researchers or students developing and reviewing a grading workflow. The prototype has no established diagnostic or triage performance.

## System architecture

```text
Browser
  ├── Public demo pages ──────────────── Fictional records and local previews
  └── Authenticated workspace
        └── Next.js route handlers and server services
              ├── Prisma / SQLite ───── Accounts, sessions, image metadata,
              │                         analyses, model metadata and audit events
              ├── Private filesystem ── Normalized PNG files
              └── PDFKit ─────────────── On-demand analysis summary

Offline research workflow
  Authorized IDRiD files → validated manifest → preprocessing → EfficientNet-B0
                                                               ├── evaluation
                                                               └── Grad-CAM

Python service scaffold
  FastAPI → liveness and readiness endpoints
```

The browser communicates with the Next.js server. That server verifies the session and resource owner before reading records, streaming an image or returning a report. SQLite holds structured records while the filesystem holds image bytes. The Python commands read explicitly supplied local research inputs. Saving an account image neither adds it to the training dataset nor invokes Python.

| Layer | Technologies and responsibilities |
| --- | --- |
| Web interface | Next.js 16.4.2 App Router, React 19.3, TypeScript and Tailwind CSS 4. Route groups organize public, authentication, workspace and demo pages. |
| Application server | Next.js route handlers, Zod input validation, Sharp image decoding and PDFKit document generation. |
| Persistence | Prisma 7.10.1 with the better-sqlite3 adapter, SQL migrations and a private local storage adapter. |
| ML workspace | Python 3.10–3.12, PyTorch 2.5.1, torchvision 0.20.1, OpenCV, Pillow, NumPy, scikit-learn and Matplotlib. Dependencies are locked with uv. |
| Service integration | A server-only TypeScript inference client and response validator, queue primitives, and a health-only FastAPI service. The application reports the model as disconnected. |

## Application walkthrough

1. **Create an account.** Registration signs the user in. The dashboard shows their image and analysis counts, counts by status, grade counts from completed graded records, and up to five recent analyses.
2. **Save an image.** On **New Analysis**, select a JPEG or PNG, review the local preview and optionally enter a pseudonymous subject reference. Saving first uploads the image and then creates its analysis record. A per-owner creation key lets the client retry record creation after an interrupted response.
3. **Find the record.** History supports search by analysis ID or subject reference, status filtering, chronological sorting and pagination. Opening a record fetches its metadata and source image through authenticated routes.
4. **Export the summary.** The detail view offers a PDF generated in memory. It includes the ID, status, creation time and available completion time, grade, probabilities, calibration, model version, preprocessing version and inference duration. For a newly saved image, result fields read “Unavailable.”
5. **Manage saved data.** Deleting an eligible analysis preserves its source image. An image can be deleted once its dependent analyses have been removed. Settings supports profile edits, password change and revocation of all sessions.

| Area | Routes |
| --- | --- |
| Landing and authentication | `/`, `/register`, `/login`. The older `/sign-in` and `/create-account` URLs redirect to their corresponding forms. |
| Signed-in workspace | `/dashboard`, `/new-analysis`, `/history`, `/analyses/[id]`, `/model-information`, `/settings` |
| Public demonstration | `/demo/dashboard`, `/demo/new-analysis`, `/demo/history`, `/demo/analyses/[id]`, `/demo/model-information`, `/demo/settings` |

The demo contains 24 fictional records with fixed dates and subject references. Eighteen are completed, two queued, two processing and two failed. Its sample probabilities illustrate the result layout. Demo file selection stays in the browser, and missing image or explanation assets appear as placeholders. For a report screenshot, `/demo/analyses/DEMO-AN-003` illustrates a fictional completed case. An authenticated record created through the walkthrough illustrates the actual upload outcome.

## Data model and lifecycle

| Prisma model | Purpose and relationships |
| --- | --- |
| `User`, `Session` | A user owns sessions, images and analyses. A session stores a token hash, expiry and revocation state. |
| `ImageAsset` | Describes an owned private file, including its generated storage key, size, dimensions and integrity information. One image can have multiple analyses. |
| `Analysis` | Links a record to its owner and source image. Stores the optional subject reference, status, timestamps, revision and nullable result fields. A composite foreign key enforces matching image and analysis ownership. |
| `ModelMetadata` | Records model identity and provenance for analyses that use a registered model version. |
| `AnalysisJob`, `ExplanationArtifact` | Reserve one job and one explanation artifact per analysis when present. Job fields support attempts, leases and heartbeat recovery. Artifact fields describe a stored file and its checksum. |
| `UploadPublication`, `FileDeletion` | Track file publication and pending file removal so interrupted operations can be reconciled across SQLite and the filesystem. |
| `AuditEvent` | Records actions such as session changes, image access, analysis changes and report exports, with actor, resource and request identifiers where available. |

The schema recognizes five analysis states. `AWAITING_MODEL` means the input has been saved. `QUEUED` represents work scheduled for execution and `PROCESSING` represents a claimed job. `COMPLETED` and `FAILED` represent terminal outcomes. The current upload flow stops at the first state. Internal queue functions implement claiming, heartbeats and recovery of expired leases. Scheduling uploads, running inference and persisting explanations still require integration. The API blocks deletion of queued or processing analyses. An otherwise eligible failed-record retry returns HTTP 503 with `MODEL_NOT_CONFIGURED`.

## Web API

Paths below are relative to the web server. Braces represent a resource ID. The health probe is public. Registration and login establish sessions. Account data, files and reports require an authenticated owner.

| Method | Endpoint | Operation |
| --- | --- | --- |
| GET | `/api/health` | Probe database connectivity with a simple query. Migration status and AI readiness have separate checks. |
| POST | `/api/auth/register`, `/api/auth/login` | Create an account or authenticate and issue a session cookie. |
| GET / PATCH | `/api/auth/me` (GET), `/api/account/profile` (PATCH) | Read the current account or update display name and organization. |
| POST | `/api/auth/change-password`, `/api/auth/logout`, `/api/auth/logout-all` | Rotate credentials, revoke the current session or revoke every session. |
| POST / GET | `/api/images` | Upload image bytes or list the owner's saved images. |
| GET / DELETE | `/api/images/{id}` | Read owned image metadata or delete an unused image. |
| GET | `/api/images/{id}/file` | Stream the private image. |
| POST / GET | `/api/analyses` | Create an analysis from an owned image or list matching records, optionally scoped by `imageAssetId`. |
| GET / DELETE | `/api/analyses/{id}` | Read or delete an eligible owned record. |
| POST | `/api/analyses/{id}/retry` | Check ownership, failed status and execution availability. |
| GET | `/api/analyses/{id}/report` | Generate and audit delivery preparation of a private PDF. |
| GET | `/api/dashboard/summary`, `/api/model` | Return owner-scoped aggregates or current model capabilities. |

### Authentication, privacy and file integrity

- Passwords use salted asynchronous scrypt. The browser receives an opaque HttpOnly session cookie. SQLite stores its SHA-256 hash. Sessions expire after eight hours. Password change revokes earlier sessions and issues a fresh cookie to the current browser.
- Mutating requests require the configured browser origin and the `X-CSRF-Protection: 1` header. Production authentication requires HTTPS. Private responses disable caching. Unknown and other users' resource IDs both return 404.
- The upload pipeline checks file signatures, decoded format, dimensions and size. It accepts still JPEG/PNG input up to 10 MiB, 8,192 pixels per side and 25 million pixels. Sharp applies orientation, converts to sRGB and emits a metadata-stripped PNG under a generated key outside `public/`. These checks establish decodability. Retinal content and clinical gradability require separate assessment.
- Publication records and stored-byte checksums support recovery. Deletion records preserve pending cleanup if a filesystem operation fails. Audit events omit raw images, passwords, tokens, subject references and predictions. Database and backup access still require operator controls.

## Machine-learning methodology

The target is one DR severity grade per fundus image. The class order used by training, inference validation and evaluation is **0** No DR, **1** Mild DR, **2** Moderate DR, **3** Severe DR and **4** Proliferative DR.

| Stage | Method | Output |
| --- | --- | --- |
| Dataset preparation | The validator targets the IDRiD disease-grading images and DR labels. It checks image-label correspondence, missing or corrupt images, class values, duplicate bytes and split overlap. The official test set stays fixed. Validation is drawn from the official training partition, with group-aware splitting when reliable patient IDs are supplied. | A validation report and, on success, a manifest recording split, label, file identity and checksum. |
| Preprocessing | Apply EXIF orientation, convert to RGB, crop the retinal field when the heuristic is confident, and resize with padding to retain aspect ratio. Normalize with ImageNet statistics. Optional contrast enhancement and seeded training augmentation are configurable. | Input tensor, preprocessing fingerprint and coordinate transforms for mapping explanations back to the source. |
| Training | Initialize EfficientNet-B0 with ImageNet weights. Train a five-class head, then fine-tune selected final feature blocks. Weight cross-entropy by inverse training-class frequency. Select the checkpoint with the highest validation macro F1. | Best and last checkpoints, exported weights and metadata linking the run to the manifest and preprocessing configuration. |
| Evaluation | Evaluate validation first, optionally fit a temperature for probability calibration, then freeze settings before held-out testing. Report per-class precision, recall and F1, accuracy, macro F1, quadratic weighted kappa, confusion matrix, calibration measures and bootstrap intervals. | Predictions, misclassifications, plots, machine-readable results and a run-specific model card. |
| Explanation | Offline Grad-CAM combines final-convolution activations with gradients of the predicted class score. It masks padding and maps the result to original-image coordinates. An explanation failure preserves a successful classification. | Result JSON and, on success, a heatmap, validity mask and overlay PNG. The map visualizes model influence and cannot establish lesion boundaries. |

IDRiD's published grading split has 413 training images and 103 test images. Those counts describe the source dataset. This checkout has no local cohort or held-out results to report. Without a trustworthy patient mapping, image-level partitioning cannot rule out patient overlap. [Dataset publication](https://www.mdpi.com/2306-5729/3/3/25) · [IDRiD access record](https://ieee-dataport.org/open-access/indian-diabetic-retinopathy-image-dataset-idrid)

## Running the project

### Web application

For a fresh local installation, use Node.js 20.19 or newer and npm. Run these commands from the repository root.

```bash
npm ci
npm run backend:setup
npm run dev -- --hostname localhost --port 3000
```

Open `http://localhost:3000`. Setup creates a missing `.env` from the example, prepares private storage, generates the Prisma client and applies the repository migrations. Existing installations should back up and rehearse migrations before setup or deployment.

| Setting | Local example | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `file:./.data/retinagrade.db` | SQLite database location |
| `PRIVATE_UPLOAD_DIR` | `./.data/uploads` | Private normalized image storage |
| `APP_ORIGIN` | `http://localhost:3000` | Exact browser origin used for authentication and mutation checks |

Relative paths resolve from the project root. Open the same hostname and port configured in `APP_ORIGIN`. The optional `AI_SERVICE_*` settings configure the future client only. Check the web database connection with `curl -i http://localhost:3000/api/health`.

### Offline experiments

Install uv and Python 3.10–3.12. For a synthetic exercise that requires no dataset or pretrained weights, run the following from the root. Choose a fresh output directory for each new run.

```bash
uv sync --project ml --locked
uv run --project ml retinagrade-train --smoke --output ml/artifacts/synthetic-smoke \
  --head-epochs 1 --finetune-epochs 1 --size 64 --batch-size 5
```

For a real experiment, obtain the disease-grading files under the dataset's access terms. Put the official training and test images in separate private directories and supply their corresponding DR label CSVs. With the example layout below, the validation, training and evaluation commands form one reproducible sequence. A real training run needs access to the specified pretrained weights, either cached locally or downloaded by torchvision.

```bash
uv run --project ml --locked retinagrade-validate \
  --train-images ml/data/idrid/train-images --train-labels ml/data/idrid/train-labels.csv \
  --test-images ml/data/idrid/test-images --test-labels ml/data/idrid/test-labels.csv \
  --output ml/data/prepared-v1 --seed 42 --validation-fraction 0.2

manifest=ml/data/prepared-v1/manifest.json
run_dir=ml/artifacts/run-v1
uv run --project ml --locked retinagrade-train --manifest "$manifest" \
  --train-images ml/data/idrid/train-images --output "$run_dir" \
  --model-version research-v1 --device cpu

# Compare the digest with the trusted training export metadata before evaluation.
digest=$(sha256sum "$run_dir/best.pt" | cut -d ' ' -f 1)
uv run --project ml --locked retinagrade-evaluate --stage validation \
  --checkpoint "$run_dir/best.pt" --checkpoint-sha256 "$digest" --manifest "$manifest" \
  --images ml/data/idrid/train-images --temperature-scaling --output ml/artifacts/eval-validation
uv run --project ml --locked retinagrade-evaluate --stage test \
  --checkpoint "$run_dir/best.pt" --checkpoint-sha256 "$digest" --manifest "$manifest" \
  --images ml/data/idrid/test-images --frozen-settings ml/artifacts/eval-validation/frozen-settings.json \
  --output ml/artifacts/eval-test
```

To generate a Grad-CAM example, use the same trusted checkpoint and digest. Replace the example filename with an authorized input.

```bash
uv run --project ml --locked python -m retinagrade_ml.gradcam \
  --checkpoint "$run_dir/best.pt" --checkpoint-sha256 "$digest" \
  --image ml/data/idrid/train-images/EXAMPLE.jpg --output ml/artifacts/gradcam-example
```

To inspect the Python service independently, run `uv run --project ml uvicorn main:app --app-dir services/ai --host 127.0.0.1 --port 8000`. Its `GET /health/live` returns 200 and `GET /health/ready` returns 503 with `MODEL_NOT_CONFIGURED`. The service exposes no prediction endpoint.

## Verification and results

| Check | Command | Coverage |
| --- | --- | --- |
| Code quality | `npm run lint`, `npm run typecheck` | ESLint and TypeScript, including generated Prisma and Next.js types |
| Application tests | `npm test` | Frontend state and rendered markup, backend services, authorization, uploads, lifecycle, reporting and recovery |
| HTTP integration | `npm run test:records:http` | Runs a disposable server and exercises sign-in, ownership, upload, record management and deletion over HTTP |
| Database | `npm run db:validate`, `npm run db:status`, `npm run db:verify` | Schema validity, applied migrations and upgraded database integrity |
| ML tests | `uv run --project ml pytest ml/tests` | Synthetic fixtures for validation, transforms, training, evaluation, Grad-CAM and service health |
| Production build | `npm run build` | Generates Prisma Client and compiles the Next.js application |

**Evidence available for a report.** All eight frontend test files passed during this documentation update. Earlier repository verification records successful isolated backend and HTTP checks. The offline Grad-CAM verification records 49 passing ML tests using synthetic inputs and test models. These results support claims about software behavior. The real-data model card still has no measured accuracy, F1, kappa, calibration or uncertainty estimates. Earlier production-build attempts encountered a Turbopack CSS-worker port permission error, and production serving and real-browser interaction remain unverified in the documented checks. [Backend verification](docs/backend-status.md) · [Grad-CAM verification](docs/gradcam.md) · [Model card](docs/model-card.md)

## Operations, limitations and future work

- **Backup and migration.** SQLite and the upload directory form a recovery pair. Stop writers, use `npm run db:backup -- <new-private-destination>`, verify a separate restore, and rehearse migrations on a copy before using `npm run db:deploy` on an existing installation. The analysis-job migration supplies schema for partial integration. Treat worker readiness as a separate deployment criterion. [Database integrity and recovery](docs/database-integrity.md)
- **File maintenance.** Use `npm run storage:reconcile` to report inconsistencies and `npm run storage:cleanup` to retry pending deletions. Offline repair and checksum backfill require explicit flags and a stopped-writer maintenance window. [Storage recovery](docs/storage-recovery.md)
- **Operational limits.** SQLite serializes writes, storage is local, and authentication and upload throttles are per process. Multi-instance operation needs shared persistence, coordinated limits, storage quotas, retention, backups and monitoring. A production installation also needs a verified build and an HTTPS frontend.
- **Research validation.** Acquire authorized data, inspect preprocessing on real images, establish the split and its limitations, train the model, freeze calibration settings, and evaluate once on the held-out partition. Report class-level errors and uncertainty alongside aggregate metrics. External validation and clinical review remain open.
- **Online inference.** Load and verify a versioned checkpoint in the Python service, connect the worker to the inference client, and verify job completion, retry behavior and explanation persistence end to end before enabling account predictions.

## Repository guide

| Location | Contents |
| --- | --- |
| `src/app/`, `src/components/` | Pages, route handlers, workspace and demo interfaces, forms and shared UI |
| `src/lib/` | Browser API clients, shared types, demo fixtures, query helpers and upload preview logic |
| `src/server/` | Authentication, record services, PDF reporting, storage, audit, database access, queue and inference primitives |
| `prisma/`, `config/`, `scripts/` | Schema, migrations, shared backend configuration, setup, maintenance and HTTP smoke checks |
| `ml/src/retinagrade_ml/`, `ml/tests/` | Offline research implementation and its tests |
| `ml/data/`, `ml/artifacts/` | Local private inputs and generated outputs, excluded from version control apart from placeholders |
| `services/ai/` | Python service entry point and health probes |
| `tests/`, `docs/` | Web and backend tests, implementation notes, verification history and operational procedures |
