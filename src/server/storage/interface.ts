import "server-only";
import type { Readable } from "node:stream";

export class StorageError extends Error {
  constructor(public readonly code: "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE" | "INVALID_KEY") {
    super(code === "INVALID_KEY" ? "Invalid storage key." : "Private storage operation could not be completed.");
  }
}
// Paths belong exclusively to private decoder staging, never public responses or object metadata.
export type TemporaryFile = { id: string; path: string; dispose(): Promise<void> };
export type StoredObjectInfo = { key: string; byteSize: number; modifiedAt: Date };
export type StorageInventoryEntry = ({ kind: "object" | "temporary" } & StoredObjectInfo) | { kind: "unsafe" };
// Originals and explanation artifacts share private, opaque keys and the same recovery contract.
export interface PrivateImageStorage {
  temporary(): Promise<TemporaryFile>;
  // Exclusive create. CONFLICT means nothing was published by this call. Other errors may be ambiguous.
  // On settlement all local work must be finished; a future remote adapter must honor the same contract.
  publish(file: TemporaryFile, key: string): Promise<void>;
  open(key: string): Promise<{ stream: Readable; byteSize: number }>;
  // null means proven absence, never permission/transport failure.
  stat(key: string): Promise<StoredObjectInfo | null>;
  // Implementations page internally; callers never need a bucket path or provider cursor.
  inventory(): AsyncIterable<StorageInventoryEntry>;
  remove(key: string): Promise<void>;
  removeTemporary(id: string, before?: Date): Promise<boolean>;
}
