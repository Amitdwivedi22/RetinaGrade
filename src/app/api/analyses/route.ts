import { connection } from "next/server";
import { createRecordsApi } from "@/server/records/http";
const handle = createRecordsApi();
export const POST = (request: Request) => handle("analysisCreate", request);
export async function GET(request: Request) { await connection(); return handle("analysisList", request); }
