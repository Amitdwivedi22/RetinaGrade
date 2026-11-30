import nextEnv from "@next/env";
import { defineConfig } from "prisma/config";
import { getBackendConfig } from "./config/backend";

nextEnv.loadEnvConfig(process.cwd());

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: getBackendConfig().databaseUrl },
});
