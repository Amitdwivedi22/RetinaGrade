import { createRecordsApi } from "@/server/records/http";
export async function GET(request: Request, context: RouteContext<"/api/images/[id]">) {
  return createRecordsApi()("imageGet", request, context.params);
}

export async function DELETE(request: Request, context: RouteContext<"/api/images/[id]">) {
  return createRecordsApi()("imageDelete", request, context.params);
}
