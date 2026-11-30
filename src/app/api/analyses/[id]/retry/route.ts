import { createRecordsApi } from "@/server/records/http";
export async function POST(request: Request, context: RouteContext<"/api/analyses/[id]/retry">) {
  return createRecordsApi()("analysisRetry", request, context.params);
}
