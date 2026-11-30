import { copyFile, mkdir } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import nextEnv from "@next/env";
import { getBackendConfig } from "../config/backend";
import { initializePrivateStorage } from "../src/server/storage/local";

try {
  await copyFile(".env.example", ".env", constants.COPYFILE_EXCL).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  nextEnv.loadEnvConfig(process.cwd());
  const config = getBackendConfig();
  await mkdir(path.dirname(config.databasePath), { recursive: true, mode: 0o700 });
  await initializePrivateStorage(config);
  console.log("Local backend directories and environment are ready. Existing environment values were preserved.");
  if (!process.env.APP_ORIGIN) console.log("Authentication also requires APP_ORIGIN in .env (for example http://localhost:3000). Existing environment files have not been changed.");
} catch {
  console.error("Backend setup failed. Check .env against .env.example and ensure private directories are writable and outside public/.");
  process.exitCode = 1;
}
