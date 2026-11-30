import "server-only";
import { z } from "zod";
import { ApiError } from "./errors";

export function parseQuery<T>(request: Request, schema: z.ZodType<T>): T {
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => params.getAll(key).length > 1)) throw new ApiError(400, "INVALID_INPUT", "Use each query parameter once.");
  return schema.parse(Object.fromEntries(params));
}
