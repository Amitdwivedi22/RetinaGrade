import nextEnv from "@next/env";
import { getBackendConfig } from "../config/backend";
import { inspectDatabase } from "../src/server/db/maintenance";
nextEnv.loadEnvConfig(process.cwd());
try {
  console.log(JSON.stringify(inspectDatabase(getBackendConfig().databasePath, process.argv.includes("--upgraded")), null, 2));
} catch (error) {
  console.error(error instanceof Error && /^(Preflight found|Normalized email|Expected |Database integrity|Resolve the unfinished|Model immutability)/.test(error.message) ? error.message : "Database checks failed. Verify configuration, schema, and private file access.");
  process.exitCode = 1;
}
