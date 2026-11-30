ALTER TABLE "Analysis" ADD COLUMN "clientRequestId" TEXT;
CREATE UNIQUE INDEX "Analysis_ownerId_clientRequestId_key" ON "Analysis"("ownerId", "clientRequestId");
CREATE TABLE "FileDeletion" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "storageKey" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "FileDeletion_storageKey_key" ON "FileDeletion"("storageKey");
