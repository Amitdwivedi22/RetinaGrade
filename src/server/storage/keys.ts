import "server-only";
import { randomUUID } from "node:crypto";
import { StorageError } from "./interface";
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}";
const objectKey = new RegExp(`^${uuid}\\.(jpg|png)$`);
const temporaryKey = new RegExp(`^\\.tmp-${uuid}$`);
export const isStorageKey = (value: string) => objectKey.test(value);
export const isTemporaryKey = (value: string) => temporaryKey.test(value);
export function validateStorageKey(key: string) {
  if (!isStorageKey(key)) throw new StorageError("INVALID_KEY");
  return key;
}
export function validateTemporaryKey(key: string) {
  if (!isTemporaryKey(key)) throw new StorageError("INVALID_KEY");
  return key;
}
export const createStorageKey = (mime: "image/jpeg" | "image/png") => `${randomUUID()}.${mime === "image/jpeg" ? "jpg" : "png"}`;
