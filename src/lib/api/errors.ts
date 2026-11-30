// Browser-safe wire types. No database, environment, or Node imports.
export type ApiErrorBody = {
  error: { code: string; message: string; fieldErrors?: Record<string, string>; requestId?: string };
};

export function responseRequestId(response: Response, body: unknown): string | undefined {
  const valid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
  const header = response.headers.get("X-Request-ID");
  if (valid(header)) return header;
  if (body && typeof body === "object" && "error" in body) {
    const error = body.error;
    if (error && typeof error === "object" && "requestId" in error && valid(error.requestId)) return error.requestId;
  }
}
