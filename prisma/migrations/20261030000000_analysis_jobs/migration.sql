ALTER TABLE "Analysis" ADD COLUMN "preprocessingVersion" TEXT;
ALTER TABLE "Analysis" ADD COLUMN "probabilityCalibration" TEXT;
ALTER TABLE "Analysis" ADD COLUMN "inferenceDurationMs" REAL CHECK ("inferenceDurationMs" IS NULL OR "inferenceDurationMs" >= 0);
ALTER TABLE "Analysis" ADD COLUMN "successfulAttemptId" TEXT;
CREATE UNIQUE INDEX "Analysis_successfulAttemptId_key" ON "Analysis"("successfulAttemptId");
CREATE TABLE "AnalysisJob" (
 "id" TEXT PRIMARY KEY NOT NULL, "analysisId" TEXT NOT NULL UNIQUE REFERENCES "Analysis"("id") ON DELETE CASCADE,
 "modelMetadataId" TEXT NOT NULL REFERENCES "ModelMetadata"("id") ON DELETE RESTRICT,
 "state" TEXT NOT NULL DEFAULT 'READY' CHECK ("state" IN ('READY','RUNNING','SUCCEEDED','FAILED')),
 "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0), "maxAttempts" INTEGER NOT NULL DEFAULT 3 CHECK ("maxAttempts" BETWEEN 1 AND 10),
 "availableAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "leaseToken" TEXT, "leaseExpiresAt" DATETIME, "heartbeatAt" DATETIME, "attemptId" TEXT,
 "failureCode" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL,
 CHECK (("state" = 'RUNNING' AND "leaseToken" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL AND "attemptId" IS NOT NULL) OR ("state" != 'RUNNING' AND "leaseToken" IS NULL))
);
CREATE INDEX "AnalysisJob_state_availableAt_idx" ON "AnalysisJob"("state","availableAt");
CREATE INDEX "AnalysisJob_state_leaseExpiresAt_idx" ON "AnalysisJob"("state","leaseExpiresAt");
CREATE TABLE "ExplanationArtifact" (
 "id" TEXT PRIMARY KEY NOT NULL, "analysisId" TEXT NOT NULL UNIQUE REFERENCES "Analysis"("id") ON DELETE CASCADE,
 "storageKey" TEXT NOT NULL UNIQUE, "checksumSha256" TEXT NOT NULL CHECK(length("checksumSha256")=64),
 "width" INTEGER NOT NULL CHECK("width">0), "height" INTEGER NOT NULL CHECK("height">0), "byteSize" INTEGER NOT NULL CHECK("byteSize">0), "method" TEXT NOT NULL
);
