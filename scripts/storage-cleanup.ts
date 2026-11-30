import nextEnv from "@next/env";
import { getDatabase } from "../src/server/db/client";
import { retryFileDeletions, reconcileOffline } from "../src/server/storage/cleanup";
nextEnv.loadEnvConfig(process.cwd());
let database: ReturnType<typeof getDatabase> | undefined;
try {
  const arguments_ = process.argv.slice(2);
  if (arguments_.some((argument) => argument !== "--offline")) throw new Error("Unsupported arguments.");
  database = getDatabase();
  const deletions = await retryFileDeletions(database);
  if (arguments_.includes("--offline")) console.error("Legacy offline reconciliation now reports only. Use storage:reconcile -- --offline --apply for orphan removal.");
  const reconciliation = arguments_.includes("--offline") ? await reconcileOffline(database) : null;
  console.log(JSON.stringify({ deletions, reconciliation }));
  if (deletions.remaining) process.exitCode = 1;
} catch { console.error("storage_cleanup_failed"); process.exitCode = 1; }
finally { await database?.$disconnect(); }
