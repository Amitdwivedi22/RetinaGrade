import { authApi } from "@/server/auth/http";
import { connection } from "next/server";
export async function GET(request: Request) {
  await connection();
  return authApi.me(request);
}
