import "server-only";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "../../generated/prisma/client";
import { getServerConfig } from "../env";

export function createDatabaseClient(databaseUrl: string) {
  return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl, timeout: 5000 }) });
}

const globalDatabase = globalThis as unknown as { retinaGradeDatabase?: PrismaClient };
let productionClient: PrismaClient | undefined;

export function getDatabase() {
  if (process.env.NODE_ENV === "production") {
    return productionClient ??= createDatabaseClient(getServerConfig().databaseUrl);
  }
  return globalDatabase.retinaGradeDatabase ??= createDatabaseClient(getServerConfig().databaseUrl);
}
