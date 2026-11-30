import { connection } from "next/server";
import { createRecordsApi } from "@/server/records/http";
export async function GET(request: Request) {
  await connection();
  return createRecordsApi()("dashboardSummary", request);
}
