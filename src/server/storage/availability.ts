import "server-only";
import { validateStorageKey } from "./keys";
import type { PrivateImageStorage } from "./interface";
import { RecordError } from "../records/errors";
export async function openStoredImage(storage: PrivateImageStorage, image: { storageKey: string; byteSize: number }) {
  const object = await storage.open(validateStorageKey(image.storageKey));
  if (object.byteSize !== image.byteSize) {
    object.stream.destroy();
    throw new RecordError(503, "IMAGE_UNAVAILABLE", "The saved image is temporarily unavailable.");
  }
  return object;
}
