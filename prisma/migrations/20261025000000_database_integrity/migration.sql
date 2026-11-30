-- Data-preserving SQLite rebuild. Run with all application writers stopped.
-- Do not edit earlier migrations. A failed copy/check rolls this transaction back.
PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;
CREATE TABLE "new_User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "email" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "organization" TEXT,
    "passwordHash" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "User_normalized_email_check" CHECK (length("email") BETWEEN 1 AND 254 AND "email" = lower(trim("email")))
);
INSERT INTO "new_User" ("id", "email", "displayName", "organization", "passwordHash", "createdAt", "updatedAt") SELECT "id", "email", "displayName", "organization", "passwordHash", "createdAt", "updatedAt" FROM "User";
CREATE TABLE "new_Session" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "revokedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Session_token_hash_check" CHECK (length("tokenHash") = 64 AND "tokenHash" NOT GLOB '*[^0-9a-f]*')
);
INSERT INTO "new_Session" ("id", "userId", "tokenHash", "expiresAt", "revokedAt", "createdAt", "updatedAt") SELECT "id", "userId", "tokenHash", "expiresAt", "revokedAt", "createdAt", "updatedAt" FROM "Session";
CREATE TABLE "new_ImageAsset" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ImageAsset_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ImageAsset_metadata_check" CHECK ("mimeType" IN ('image/png','image/jpeg') AND typeof("byteSize") = 'integer' AND "byteSize" BETWEEN 1 AND 134217728 AND typeof("width") = 'integer' AND "width" BETWEEN 1 AND 8192 AND typeof("height") = 'integer' AND "height" BETWEEN 1 AND 8192 AND "width" * "height" <= 25000000)
);
INSERT INTO "new_ImageAsset" ("id", "ownerId", "storageKey", "originalName", "mimeType", "byteSize", "width", "height", "createdAt", "updatedAt") SELECT "id", "ownerId", "storageKey", "originalName", "mimeType", "byteSize", "width", "height", "createdAt", "updatedAt" FROM "ImageAsset";
CREATE TABLE "new_Analysis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerId" TEXT NOT NULL,
    "imageAssetId" TEXT NOT NULL,
    "subjectRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_MODEL',
    "grade" INTEGER,
    "confidence" REAL,
    "probabilities" JSONB,
    "modelVersion" TEXT,
    "failureMessage" TEXT,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "clientRequestId" TEXT,
    "modelMetadataId" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Analysis_modelMetadataId_fkey" FOREIGN KEY ("modelMetadataId") REFERENCES "ModelMetadata" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Analysis_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Analysis_imageAssetId_ownerId_fkey" FOREIGN KEY ("imageAssetId", "ownerId") REFERENCES "ImageAsset" ("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Analysis_status_check" CHECK ("status" IN ('AWAITING_MODEL', 'QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED')),
    CONSTRAINT "Analysis_grade_check" CHECK ("grade" IS NULL OR "grade" IN (0, 1, 2, 3, 4)),
    CONSTRAINT "Analysis_confidence_check" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1)),
    CONSTRAINT "Analysis_revision_check" CHECK (typeof("revision") = 'integer' AND "revision" >= 0),
    CONSTRAINT "Analysis_probabilities_check" CHECK (CASE WHEN "probabilities" IS NULL THEN 1 WHEN NOT json_valid("probabilities") THEN 0 WHEN json_type("probabilities") = 'null' THEN 1 ELSE json_type("probabilities") = 'array' AND json_array_length("probabilities") = 5 AND json_type("probabilities", '$[0]') IN ('integer','real') AND json_extract("probabilities", '$[0]') BETWEEN 0 AND 1 AND json_type("probabilities", '$[1]') IN ('integer','real') AND json_extract("probabilities", '$[1]') BETWEEN 0 AND 1 AND json_type("probabilities", '$[2]') IN ('integer','real') AND json_extract("probabilities", '$[2]') BETWEEN 0 AND 1 AND json_type("probabilities", '$[3]') IN ('integer','real') AND json_extract("probabilities", '$[3]') BETWEEN 0 AND 1 AND json_type("probabilities", '$[4]') IN ('integer','real') AND json_extract("probabilities", '$[4]') BETWEEN 0 AND 1 AND abs((json_extract("probabilities", '$[0]') + json_extract("probabilities", '$[1]') + json_extract("probabilities", '$[2]') + json_extract("probabilities", '$[3]') + json_extract("probabilities", '$[4]')) - 1) < 0.0000000001 END)
);
INSERT INTO "new_Analysis" ("id", "ownerId", "imageAssetId", "subjectRef", "status", "grade", "confidence", "probabilities", "modelVersion", "failureMessage", "startedAt", "completedAt", "createdAt", "updatedAt", "clientRequestId") SELECT "id", "ownerId", "imageAssetId", "subjectRef", "status", "grade", "confidence", "probabilities", "modelVersion", "failureMessage", "startedAt", "completedAt", "createdAt", "updatedAt", "clientRequestId" FROM "Analysis";
DROP TABLE "Analysis";
DROP TABLE "Session";
DROP TABLE "ImageAsset";
DROP TABLE "User";
ALTER TABLE "new_User" RENAME TO "User";
ALTER TABLE "new_Session" RENAME TO "Session";
ALTER TABLE "new_ImageAsset" RENAME TO "ImageAsset";
ALTER TABLE "new_Analysis" RENAME TO "Analysis";
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt");
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");
CREATE UNIQUE INDEX "ImageAsset_storageKey_key" ON "ImageAsset"("storageKey");
CREATE UNIQUE INDEX "ImageAsset_id_ownerId_key" ON "ImageAsset"("id", "ownerId");
CREATE INDEX "ImageAsset_ownerId_createdAt_id_idx" ON "ImageAsset"("ownerId", "createdAt", "id");
CREATE INDEX "Analysis_ownerId_createdAt_id_idx" ON "Analysis"("ownerId", "createdAt", "id");
CREATE INDEX "Analysis_ownerId_status_createdAt_id_idx" ON "Analysis"("ownerId", "status", "createdAt", "id");
CREATE UNIQUE INDEX "Analysis_ownerId_clientRequestId_key" ON "Analysis"("ownerId", "clientRequestId");
CREATE INDEX "Analysis_imageAssetId_ownerId_idx" ON "Analysis"("imageAssetId", "ownerId");
CREATE INDEX "Analysis_modelMetadataId_idx" ON "Analysis"("modelMetadataId");
CREATE INDEX "FileDeletion_createdAt_id_idx" ON "FileDeletion"("createdAt", "id");
CREATE TABLE "ModelMetadata" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "name" TEXT NOT NULL CHECK (length(trim("name")) BETWEEN 1 AND 120),
 "version" TEXT NOT NULL CHECK (length(trim("version")) BETWEEN 1 AND 120),
 "preprocessingVersion" TEXT NOT NULL CHECK (length(trim("preprocessingVersion")) BETWEEN 1 AND 120),
 "classMapping" JSONB NOT NULL,
 "artifactSha256" TEXT CHECK ("artifactSha256" IS NULL OR (length("artifactSha256") = 64 AND "artifactSha256" NOT GLOB '*[^0-9a-f]*')),
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "ModelMetadata_classes_check" CHECK (CASE WHEN NOT json_valid("classMapping") THEN 0 ELSE json_type("classMapping") = 'array' AND json_array_length("classMapping") = 5 AND json_type("classMapping", '$[0]') = 'text' AND length(trim(json_extract("classMapping", '$[0]'))) BETWEEN 1 AND 80 AND json_type("classMapping", '$[1]') = 'text' AND length(trim(json_extract("classMapping", '$[1]'))) BETWEEN 1 AND 80 AND json_type("classMapping", '$[2]') = 'text' AND length(trim(json_extract("classMapping", '$[2]'))) BETWEEN 1 AND 80 AND json_type("classMapping", '$[3]') = 'text' AND length(trim(json_extract("classMapping", '$[3]'))) BETWEEN 1 AND 80 AND json_type("classMapping", '$[4]') = 'text' AND length(trim(json_extract("classMapping", '$[4]'))) BETWEEN 1 AND 80 END)
);
CREATE UNIQUE INDEX "ModelMetadata_name_version_key" ON "ModelMetadata"("name", "version");
CREATE TRIGGER "ModelMetadata_immutable" BEFORE UPDATE ON "ModelMetadata" BEGIN SELECT RAISE(ABORT, 'Model metadata versions are immutable'); END;
CREATE TABLE "AuditEvent" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "action" TEXT NOT NULL CHECK ("action" IN ('USER_REGISTERED','SESSION_CREATED','SESSION_REVOKED','PROFILE_UPDATED','PASSWORD_CHANGED','SESSIONS_REVOKED','MODEL_REGISTERED','IMAGE_CREATED','IMAGE_DELETED','ANALYSIS_CREATED','ANALYSIS_DELETED','ANALYSIS_TRANSITIONED')),
 "resourceType" TEXT NOT NULL CHECK ("resourceType" IN ('USER','SESSION','MODEL','IMAGE','ANALYSIS')),
 "resourceId" TEXT NOT NULL CHECK (length("resourceId") BETWEEN 1 AND 128),
 "actorId" TEXT,
 "ownerId" TEXT,
 "requestId" TEXT,
 "fromStatus" TEXT CHECK ("fromStatus" IS NULL OR "fromStatus" IN ('AWAITING_MODEL','QUEUED','PROCESSING','COMPLETED','FAILED')),
 "toStatus" TEXT CHECK ("toStatus" IS NULL OR "toStatus" IN ('AWAITING_MODEL','QUEUED','PROCESSING','COMPLETED','FAILED')),
 "revision" INTEGER CHECK ("revision" IS NULL OR (typeof("revision") = 'integer' AND "revision" >= 0)),
 "failureCode" TEXT CHECK ("failureCode" IS NULL OR "failureCode" IN ('INPUT_UNAVAILABLE','MODEL_UNAVAILABLE','INFERENCE_FAILED','INTERRUPTED')),
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "AuditEvent_action_resource_check" CHECK (
   ("action" IN ('USER_REGISTERED','PROFILE_UPDATED','PASSWORD_CHANGED','SESSIONS_REVOKED') AND "resourceType" = 'USER') OR
   ("action" IN ('SESSION_CREATED','SESSION_REVOKED') AND "resourceType" = 'SESSION') OR
   ("action" = 'MODEL_REGISTERED' AND "resourceType" = 'MODEL') OR
   ("action" IN ('IMAGE_CREATED','IMAGE_DELETED') AND "resourceType" = 'IMAGE') OR
   ("action" IN ('ANALYSIS_CREATED','ANALYSIS_DELETED','ANALYSIS_TRANSITIONED') AND "resourceType" = 'ANALYSIS')),
 CONSTRAINT "AuditEvent_transition_details_check" CHECK (
   ("action" = 'ANALYSIS_TRANSITIONED' AND "fromStatus" IS NOT NULL AND "toStatus" IS NOT NULL AND "revision" IS NOT NULL AND
     (("toStatus" = 'FAILED' AND "failureCode" IS NOT NULL) OR ("toStatus" != 'FAILED' AND "failureCode" IS NULL))) OR
   ("action" != 'ANALYSIS_TRANSITIONED' AND "fromStatus" IS NULL AND "toStatus" IS NULL AND "revision" IS NULL AND "failureCode" IS NULL)),
 CONSTRAINT "AuditEvent_request_id_check" CHECK ("requestId" IS NULL OR (
   length("requestId") = 36 AND substr("requestId",9,1) = '-' AND substr("requestId",14,1) = '-' AND substr("requestId",19,1) = '-' AND substr("requestId",24,1) = '-' AND substr("requestId",15,1) = '4' AND lower(substr("requestId",20,1)) IN ('8','9','a','b') AND length(replace("requestId",'-','')) = 32 AND lower(replace("requestId",'-','')) NOT GLOB '*[^0-9a-f]*')),
 CONSTRAINT "AuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 CONSTRAINT "AuditEvent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "AuditEvent_ownerId_createdAt_id_idx" ON "AuditEvent"("ownerId", "createdAt", "id");
CREATE INDEX "AuditEvent_actorId_createdAt_id_idx" ON "AuditEvent"("actorId", "createdAt", "id");
CREATE INDEX "AuditEvent_resourceType_resourceId_createdAt_id_idx" ON "AuditEvent"("resourceType", "resourceId", "createdAt", "id");
-- Make foreign-key validation fatal before committing, not just diagnostic output.
CREATE TEMP TABLE "migration_integrity_guard" ("valid" INTEGER NOT NULL CHECK ("valid" = 1));
INSERT INTO "migration_integrity_guard" SELECT CASE WHEN EXISTS (SELECT 1 FROM pragma_foreign_key_check) THEN 0 ELSE 1 END;
DROP TABLE "migration_integrity_guard";
COMMIT;
PRAGMA foreign_keys=ON;
