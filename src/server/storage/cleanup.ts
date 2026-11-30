import "server-only";
import type { UploadPublication } from "../../generated/prisma/client";
import { getDatabase } from "../db/client";
import { getServerConfig } from "../env";
import { createLocalStorage } from "./local";
import type { PrivateImageStorage } from "./interface";
import { isStorageKey, isTemporaryKey, validateStorageKey } from "./keys";
import { hashStoredObject, validateAndHashStoredImage } from "./integrity";
import { writeAudit } from "../audit/events";

export async function retryFileDeletions(database = getDatabase(), storage: PrivateImageStorage = createLocalStorage()) {
  let removed = 0; let pending = 0;
  for (const task of await database.fileDeletion.findMany({ take: 100, orderBy: [{ createdAt: "asc" }, { id: "asc" }] })) {
    try {
      validateStorageKey(task.storageKey);
      if (await database.imageAsset.count({ where: { storageKey: task.storageKey } }) || await database.explanationArtifact.count({ where: { storageKey: task.storageKey } }) || await database.uploadPublication.count({ where: { storageKey: task.storageKey } })) { pending++; continue; }
      await storage.remove(task.storageKey);
      await database.fileDeletion.deleteMany({ where: { id: task.id } }); removed++;
    } catch { pending++; }
  }
  return { removed, pending, remaining: await database.fileDeletion.count() };
}
export type ReconciliationFinding = {
  code: "MISSING_OBJECT" | "UNREADABLE_OBJECT" | "SIZE_MISMATCH" | "CHECKSUM_MISMATCH" | "UNKNOWN_CHECKSUM" | "BACKFILL_FAILED" | "PUBLICATION_RESERVATION" | "ORPHAN_OBJECT" | "STALE_TEMPORARY" | "UNSAFE_ENTRY" | "CLEANUP_FAILED" | "INVENTORY_FAILED";
  imageId?: string; key?: string;
};
export type ReconciliationOptions = {
  offline?: boolean; apply?: boolean; backfillChecksums?: boolean; now?: number;
  emit?: (finding: ReconciliationFinding) => void | Promise<void>;
};
export function validateReconciliationOptions(options: ReconciliationOptions) {
  if ((options.apply && !options.offline) || (options.backfillChecksums && (!options.apply || !options.offline))) throw new Error("Apply/backfill requires offline maintenance.");
}
export async function reconcileStorage(database = getDatabase(), storage: PrivateImageStorage = createLocalStorage(), options: ReconciliationOptions = {}) {
  validateReconciliationOptions(options);
  const cutoff = new Date((options.now ?? Date.now()) - 24 * 60 * 60 * 1000);
  const summary = { checkedImages: 0, missingObjects: 0, unreadableObjects: 0, sizeMismatches: 0, checksumMismatches: 0,
    unknownChecksums: 0, publicationReservations: 0, pendingDeletions: await database.fileDeletion.count(), orphanObjects: 0,
    temporaryCandidates: 0, unsafeEntries: 0, removedObjects: 0, removedTemporary: 0, clearedPublications: 0, backfilledChecksums: 0, errors: 0 };
  async function finding(code: ReconciliationFinding["code"], imageId?: string, key?: string) {
    // Legacy/corrupted database values must not turn reports into arbitrary-path or exception logs.
    await options.emit?.({ code, ...(imageId && /^[a-zA-Z0-9_-]{1,128}$/.test(imageId) ? { imageId } : {}), ...(key && (isStorageKey(key) || isTemporaryKey(key)) ? { key } : {}) });
  }
  let after: string | undefined;
  for (;;) {
    const images = await database.imageAsset.findMany({ where: after ? { id: { gt: after } } : {}, orderBy: { id: "asc" }, take: 100 });
    if (!images.length) break;
    for (const image of images) {
      summary.checkedImages++;
      try {
        const info = await storage.stat(image.storageKey);
        if (!info) { summary.missingObjects++; await finding("MISSING_OBJECT", image.id); continue; }
        if (info.byteSize !== image.byteSize) { summary.sizeMismatches++; await finding("SIZE_MISMATCH", image.id); continue; }
        if (!image.checksumSha256) {
          summary.unknownChecksums++; await finding("UNKNOWN_CHECKSUM", image.id);
          if (options.backfillChecksums) {
            try {
              const measured = await validateAndHashStoredImage(storage, image);
              const current = await storage.stat(image.storageKey);
              if (!current || current.byteSize !== info.byteSize || current.modifiedAt.getTime() !== info.modifiedAt.getTime()) throw new Error("Object changed.");
              const changed = await database.$transaction(async (tx) => {
                const result = await tx.imageAsset.updateMany({ where: { id: image.id, storageKey: image.storageKey, checksumSha256: null, byteSize: measured.byteSize }, data: { checksumSha256: measured.checksumSha256 } });
                if (result.count) await writeAudit(tx, { action: "IMAGE_CHECKSUM_BACKFILLED", resourceType: "IMAGE", resourceId: image.id, ownerId: image.ownerId, actorId: null });
                return result.count;
              });
              summary.backfilledChecksums += changed;
            } catch { summary.errors++; await finding("BACKFILL_FAILED", image.id); }
          }
        } else {
          const measured = await hashStoredObject(storage, image.storageKey);
          if (measured.byteSize !== image.byteSize) { summary.sizeMismatches++; await finding("SIZE_MISMATCH", image.id); }
          else if (measured.checksumSha256 !== image.checksumSha256) { summary.checksumMismatches++; await finding("CHECKSUM_MISMATCH", image.id); }
        }
      } catch { summary.unreadableObjects++; summary.errors++; await finding("UNREADABLE_OBJECT", image.id); }
    }
    after = images[images.length - 1].id;
  }
  after = undefined;
  for (;;) {
    const reservations: UploadPublication[] = await database.uploadPublication.findMany({ where: after ? { id: { gt: after } } : {}, orderBy: { id: "asc" }, take: 100 });
    if (!reservations.length) break;
    for (const reservation of reservations) {
      summary.publicationReservations++; await finding("PUBLICATION_RESERVATION", undefined, reservation.storageKey);
      if (!isStorageKey(reservation.storageKey)) { summary.errors++; await finding("CLEANUP_FAILED"); continue; }
      if (!options.apply || reservation.createdAt >= cutoff) continue;
      try {
        if ((await database.imageAsset.count({ where: { storageKey: reservation.storageKey } }) || await database.explanationArtifact.count({ where: { storageKey: reservation.storageKey } }))) {
          await database.uploadPublication.deleteMany({ where: { id: reservation.id } }); summary.clearedPublications++; continue;
        }
        const info = await storage.stat(reservation.storageKey);
        if (info && info.modifiedAt >= cutoff) continue;
        // All publishers must be stopped. Recheck ownership immediately before deletion.
        if ((await database.imageAsset.count({ where: { storageKey: reservation.storageKey } }) || await database.explanationArtifact.count({ where: { storageKey: reservation.storageKey } }))) continue;
        if (info) { await storage.remove(reservation.storageKey); summary.removedObjects++; }
        await database.uploadPublication.deleteMany({ where: { id: reservation.id } }); summary.clearedPublications++;
      } catch { summary.errors++; await finding("CLEANUP_FAILED", undefined, reservation.storageKey); }
    }
    after = reservations[reservations.length - 1].id;
  }
  try {
    for await (const entry of storage.inventory()) {
      if (entry.kind === "unsafe" || (entry.kind === "object" ? !isStorageKey(entry.key) : !isTemporaryKey(entry.key))) { summary.unsafeEntries++; await finding("UNSAFE_ENTRY"); continue; }
      if (entry.modifiedAt >= cutoff) continue;
      if (entry.kind === "temporary") {
        summary.temporaryCandidates++; await finding("STALE_TEMPORARY", undefined, entry.key);
        if (options.apply) {
          try { if (await storage.removeTemporary(entry.key, cutoff)) summary.removedTemporary++; }
          catch { summary.errors++; await finding("CLEANUP_FAILED"); }
        }
      } else {
        if (await database.imageAsset.count({ where: { storageKey: entry.key } }) || await database.explanationArtifact.count({ where: { storageKey: entry.key } }) || await database.uploadPublication.count({ where: { storageKey: entry.key } }) || await database.fileDeletion.count({ where: { storageKey: entry.key } })) continue;
        summary.orphanObjects++; await finding("ORPHAN_OBJECT", undefined, entry.key);
        if (options.apply) {
          try {
            const current = await storage.stat(entry.key);
            if (!current || current.modifiedAt >= cutoff || await database.imageAsset.count({ where: { storageKey: entry.key } }) || await database.explanationArtifact.count({ where: { storageKey: entry.key } }) || await database.uploadPublication.count({ where: { storageKey: entry.key } }) || await database.fileDeletion.count({ where: { storageKey: entry.key } })) continue;
            await storage.remove(entry.key); summary.removedObjects++;
          } catch { summary.errors++; await finding("CLEANUP_FAILED", undefined, entry.key); }
        }
      }
    }
  } catch { summary.errors++; await finding("INVENTORY_FAILED"); }
  return summary;
}

// Compatibility: the former --offline sweep now reports only; removal requires explicit apply.
export function reconcileOffline(database = getDatabase(), config = getServerConfig(), now = Date.now()) {
  return reconcileStorage(database, createLocalStorage(config), { offline: true, now });
}
