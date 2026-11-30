import "server-only";
import { ApiError } from "../http/errors";
export class RecordError extends ApiError {}
export const unavailableRecord = () => new RecordError(404, "NOT_FOUND", "This record is unavailable.");
