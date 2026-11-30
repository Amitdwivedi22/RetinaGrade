import "server-only";

// Only explicitly constructed application errors may expose their messages.
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter?: number) { super(message); }
}
