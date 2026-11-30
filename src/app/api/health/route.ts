import { connection } from "next/server";
import { checkDatabaseHealth } from "@/server/services/health";
import { withApiRequest } from "@/server/http/request";
import { logEvent } from "@/server/http/logging";

// Cache Components already selects Node.js; this Next.js version forbids a
// runtime segment export when that feature is enabled.
export async function GET() {
  await connection();
  return withApiRequest("health", async (headers) => {
    const result = await checkDatabaseHealth();
    if (result.httpStatus === 503) logEvent("health_unavailable", 503);
    return Response.json(result.body, { status: result.httpStatus, headers });
  });
}
