import "server-only";
import { ApiError } from "../http/errors";

export class InferenceError extends ApiError {}
export const invalidInferenceResponse = () => new InferenceError(502, "INFERENCE_RESPONSE_INVALID", "The inference service returned an invalid response.");
export const inferenceUnavailable = () => new InferenceError(503, "INFERENCE_UNAVAILABLE", "The inference service is unavailable.");
export const invalidInferenceInput = () => new InferenceError(400, "INFERENCE_INPUT_INVALID", "The inference input is invalid.");
