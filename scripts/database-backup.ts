import nextEnv from "@next/env";
import { getBackendConfig } from "../config/backend";
import { backupBackend } from "../src/server/db/maintenance";
nextEnv.loadEnvConfig(process.cwd());
try {
  const destination = process.argv[2];
  if (!destination) throw new Error("A new backup destination is required.");
  await backupBackend(getBackendConfig(), destination);
  console.log("Private database and upload snapshot created. Verify restoration before migrating.");
} catch {
  console.error("Backup failed. Stop all writers, check the database/uploads, and choose a new private destination with an existing parent. Partial destinations must not be used for recovery.");
  process.exitCode = 1;
}
