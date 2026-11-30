import "server-only";
import { writeAudit } from "../audit/events";
import { logEvent } from "../http/logging";
import { openStoredImage } from "../storage/availability";
import { StorageError } from "../storage/interface";
import { getDatabase } from "../db/client";
import { createStorageKey, validateStorageKey } from "../storage/keys";
import type { PrivateImageStorage } from "../storage/interface";
import { normalizeImage } from "../storage/normalize";
import { imageInclude } from "../records/dto";
import { RecordError, unavailableRecord } from "../records/errors";
import { idSchema, imageMetadataSchema } from "../validation/models";
import { IMAGE_LIMITS } from "../../lib/upload/config";

// Shared across requests, bounded, and deliberately no waiting queue.
let activeUploads = 0;
export function createImageService(database: ReturnType<typeof getDatabase>, storage: PrivateImageStorage, nextKey = () => createStorageKey("image/png")) {
  return {
    async upload(ownerId: string, request: Request) {
      const owner = idSchema.parse(ownerId);
      if (activeUploads >= IMAGE_LIMITS.concurrentUploads) throw new RecordError(429, "UPLOAD_BUSY", "Uploads are busy. Try again shortly.");
      const key = validateStorageKey(nextKey());
      activeUploads++;
      const deadline = AbortSignal.timeout(IMAGE_LIMITS.timeoutMs);
      const signal = AbortSignal.any([deadline, request.signal]);
      let normalized: Awaited<ReturnType<typeof normalizeImage>> | undefined;
      let publicationId: string | undefined;
      let publishAttempted = false;
      let published = false;
      try {
        normalized = await normalizeImage(request, storage, signal);
        signal.throwIfAborted();
        const size = normalized.byteSize;
        signal.throwIfAborted();
        const metadata = imageMetadataSchema.parse({ originalName: key, mimeType: "image/png", byteSize: size,
          width: normalized.width, height: normalized.height,
        });
        const checksumSha256 = normalized.checksumSha256;
        const reservation = await database.$transaction(async (tx) => {
          if (await tx.imageAsset.count({ where: { storageKey: key } }) || await tx.explanationArtifact.count({ where: { storageKey: key } }) || await tx.fileDeletion.count({ where: { storageKey: key } })) throw new StorageError("CONFLICT");
          return tx.uploadPublication.create({ data: { storageKey: key, checksumSha256 } });
        });
        publicationId = reservation.id;
        signal.throwIfAborted();
        publishAttempted = true;
        await storage.publish(normalized.file, key);
        published = true;
        signal.throwIfAborted();
        const image = await database.$transaction(async (tx) => {
          const created = await tx.imageAsset.create({ data: { ownerId: owner, storageKey: key, checksumSha256, ...metadata }, include: imageInclude });
          await writeAudit(tx, { action: "IMAGE_CREATED", resourceType: "IMAGE", resourceId: created.id, ownerId: owner, actorId: owner });
          await tx.uploadPublication.delete({ where: { id: reservation.id } });
          return created;
        });
        return image;
      } catch (error) {
        if (publicationId) {
          try {
            // A transaction may have committed even when its acknowledgment failed.
            // Resolve that outcome first; uncertainty must never delete a committed image.
            const committed = await database.imageAsset.findUnique({ where: { storageKey: key }, include: imageInclude });
            if (committed) {
              if (committed.ownerId === owner && committed.checksumSha256 === normalized?.checksumSha256) return committed;
            } else if (!published && error instanceof StorageError && error.code === "CONFLICT") {
              await database.uploadPublication.deleteMany({ where: { id: publicationId } });
            } else if (published || !publishAttempted) {
              if (published) await storage.remove(key);
              await database.uploadPublication.deleteMany({ where: { id: publicationId } });
            }
            // An ambiguous publish leaves its reservation for offline recovery.
          } catch { logEvent("image_upload_compensation_failed"); }
        }
        if (signal.aborted) throw new RecordError(408, "UPLOAD_INTERRUPTED", "The upload was interrupted. Try again.");
        throw error;
      } finally {
        if (normalized) await normalized.file.dispose().catch(() => logEvent("image_temporary_cleanup_failed"));
        activeUploads--;
      }
    },
    async metadata(ownerId: string, id: string) {
      const image = await database.imageAsset.findFirst({
        where: { ownerId: idSchema.parse(ownerId), id: idSchema.parse(id) }, include: imageInclude,
      });
      if (!image) throw unavailableRecord();
      return image;
    },
    async list(ownerId: string, page: number, pageSize: number) {
      const where = { ownerId: idSchema.parse(ownerId) };
      return database.$transaction(async (tx) => {
        const total = await tx.imageAsset.count({ where });
        const actualPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
        const items = await tx.imageAsset.findMany({ where, include: imageInclude, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (actualPage - 1) * pageSize, take: pageSize });
        return { items, total, page: actualPage, pageSize };
      });
    },
    async file(ownerId: string, id: string) {
      const image = await database.imageAsset.findFirst({ where: { id: idSchema.parse(id), ownerId: idSchema.parse(ownerId) } });
      if (!image) throw unavailableRecord();
      const object = await openStoredImage(storage, image);
      try {
        await database.$transaction(async (tx) => {
          const current = await tx.imageAsset.findFirst({ where: { id: image.id, ownerId: image.ownerId } });
          if (!current) throw unavailableRecord();
          await writeAudit(tx, { action: "IMAGE_ACCESSED", resourceType: "IMAGE", resourceId: image.id, ownerId: image.ownerId, actorId: image.ownerId });
        });
      } catch (error) { object.stream.destroy(); throw error; }
      return { ...object, image };
    },
    async delete(ownerId: string, id: string) {
      const task = await database.$transaction(async (tx) => {
        const image = await tx.imageAsset.findFirst({ where: { id: idSchema.parse(id), ownerId: idSchema.parse(ownerId) }, include: imageInclude });
        if (!image) throw unavailableRecord();
        if (image._count.analyses) throw new RecordError(409, "IMAGE_IN_USE", "Delete this image’s analysis records first.");
        const task = await tx.fileDeletion.create({ data: { storageKey: image.storageKey } });
        await tx.imageAsset.delete({ where: { id: image.id } });
        await writeAudit(tx, { action: "IMAGE_DELETED", resourceType: "IMAGE", resourceId: image.id, ownerId: image.ownerId, actorId: image.ownerId });
        return task;
      });
      try {
        await storage.remove(task.storageKey);
        await database.fileDeletion.deleteMany({ where: { id: task.id } });
        return false;
      } catch { logEvent("image_deletion_pending", undefined, "warn"); return true; }
    },
  };
}
