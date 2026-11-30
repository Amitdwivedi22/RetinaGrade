import nextEnv from "@next/env";
import { getDatabase } from "../src/server/db/client";
import { createLocalStorage } from "../src/server/storage/local";
import { reconcileStorage, validateReconciliationOptions } from "../src/server/storage/cleanup";
nextEnv.loadEnvConfig(process.cwd());
let database: ReturnType<typeof getDatabase> | undefined;
try {
  const args = process.argv.slice(2);
  if (new Set(args).size !== args.length || args.some((arg) => !["--offline", "--apply", "--backfill-checksums"].includes(arg))) throw new Error("Unsupported arguments.");
  const options = { offline: args.includes("--offline"), apply: args.includes("--apply"), backfillChecksums: args.includes("--backfill-checksums") };
  validateReconciliationOptions(options);
  database = getDatabase();
  const summary = await reconcileStorage(database, createLocalStorage(), { ...options, emit: (finding) => { console.log(JSON.stringify({ type: "finding", ...finding })); } });
  console.log(JSON.stringify({ type: "summary", ...summary }));
  if (summary.errors || summary.missingObjects || summary.unreadableObjects || summary.sizeMismatches || summary.checksumMismatches) process.exitCode = 1;
} catch { console.error("storage_reconciliation_failed: use --offline --apply for deletion; add --backfill-checksums only during offline apply. Check private storage and database configuration."); process.exitCode = 1; }
finally { await database?.$disconnect(); }
