import { connection } from "next/server";
import { createRecordsApi } from "@/server/records/http";
export async function GET(request: Request, context: RouteContext<"/api/analyses/[id]">) {
  await connection();
  return createRecordsApi()("analysisGet", request, context.params);
}
export async function DELETE(request: Request, context: RouteContext<"/api/analyses/[id]">) {
  return createRecordsApi()("analysisDelete", request, context.params);
}
