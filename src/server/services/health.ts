import "server-only";
import { getDatabase } from "../db/client";

export async function checkDatabaseHealth(probe: () => Promise<unknown> = () => getDatabase().$queryRaw`SELECT 1`) {
  try {
    await probe();
    return { httpStatus: 200, body: { status: "ok", database: "connected" } } as const;
  } catch {
    return { httpStatus: 503, body: { status: "error", database: "unavailable" } } as const;
  }
}
