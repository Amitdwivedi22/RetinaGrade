import { connection } from "next/server";
import { createRecordsApi } from "@/server/records/http";
export async function GET(request: Request, context: RouteContext<"/api/analyses/[id]/report">) {
  await connection();
  return createRecordsApi()("analysisReport", request, context.params);
}
