-- Additive image checksum + durable publication journal. Existing checksums remain unknown.
PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;
ALTER TABLE "ImageAsset" ADD COLUMN "checksumSha256" TEXT CONSTRAINT "ImageAsset_checksum_check" CHECK ("checksumSha256" IS NULL OR (length("checksumSha256") = 64 AND "checksumSha256" NOT GLOB '*[^0-9a-f]*'));
CREATE TABLE "UploadPublication" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "storageKey" TEXT NOT NULL,
 "checksumSha256" TEXT NOT NULL CONSTRAINT "UploadPublication_checksum_check" CHECK (length("checksumSha256") = 64 AND "checksumSha256" NOT GLOB '*[^0-9a-f]*'),
 "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "UploadPublication_storageKey_key" ON "UploadPublication"("storageKey");
CREATE INDEX "UploadPublication_createdAt_id_idx" ON "UploadPublication"("createdAt", "id");
-- Preserve every prior audit event while extending the allowlisted action constraint.
CREATE TABLE "new_AuditEvent" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "action" TEXT NOT NULL CHECK ("action" IN ('USER_REGISTERED','SESSION_CREATED','SESSION_REVOKED','PROFILE_UPDATED','PASSWORD_CHANGED','SESSIONS_REVOKED','MODEL_REGISTERED','IMAGE_CREATED','IMAGE_DELETED','IMAGE_CHECKSUM_BACKFILLED','ANALYSIS_CREATED','ANALYSIS_DELETED','ANALYSIS_TRANSITIONED')),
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
   ("action" IN ('IMAGE_CREATED','IMAGE_DELETED','IMAGE_CHECKSUM_BACKFILLED') AND "resourceType" = 'IMAGE') OR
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
INSERT INTO "new_AuditEvent" ("id","action","resourceType","resourceId","actorId","ownerId","requestId","fromStatus","toStatus","revision","failureCode","createdAt") SELECT "id","action","resourceType","resourceId","actorId","ownerId","requestId","fromStatus","toStatus","revision","failureCode","createdAt" FROM "AuditEvent";
DROP TABLE "AuditEvent";
ALTER TABLE "new_AuditEvent" RENAME TO "AuditEvent";
CREATE INDEX "AuditEvent_ownerId_createdAt_id_idx" ON "AuditEvent"("ownerId", "createdAt", "id");
CREATE INDEX "AuditEvent_actorId_createdAt_id_idx" ON "AuditEvent"("actorId", "createdAt", "id");
CREATE INDEX "AuditEvent_resourceType_resourceId_createdAt_id_idx" ON "AuditEvent"("resourceType", "resourceId", "createdAt", "id");
CREATE TEMP TABLE "storage_integrity_guard" ("valid" INTEGER NOT NULL CHECK ("valid" = 1));
INSERT INTO "storage_integrity_guard" SELECT CASE WHEN EXISTS (SELECT 1 FROM pragma_foreign_key_check) THEN 0 ELSE 1 END;
DROP TABLE "storage_integrity_guard";
COMMIT;
PRAGMA foreign_keys=ON;
