import { connection } from "next/server";
import { createRecordsApi } from "@/server/records/http";
export async function GET(request: Request, context: RouteContext<"/api/images/[id]/file">) {
  await connection();
  return createRecordsApi()("imageFile", request, context.params);
}
