import "server-only";
import { mkdir, realpath, open, link, unlink, opendir, lstat, stat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isWithin, type BackendConfig } from "../../../config/backend";
import { getServerConfig } from "../env";
import { StorageError, type PrivateImageStorage } from "./interface";
import { isStorageKey, isTemporaryKey, validateStorageKey, validateTemporaryKey } from "./keys";
export { createStorageKey } from "./keys";

export function resolveStorageKey(key: string, config: BackendConfig = getServerConfig()) {
  return path.join(config.uploadDirectory, validateStorageKey(key));
}
function storageError(error: unknown): never {
  if (error instanceof StorageError) throw error;
  const code = (error as NodeJS.ErrnoException)?.code;
  throw new StorageError(code === "ENOENT" ? "NOT_FOUND" : code === "EEXIST" ? "CONFLICT" : "UNAVAILABLE");
}
async function verifyDirectory(config: BackendConfig) {
  const directory = await realpath(config.uploadDirectory);
  const publicDirectory = await realpath(config.publicDirectory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return config.publicDirectory;
  });
  if (isWithin(publicDirectory, directory)) throw new Error("Private storage cannot resolve inside public assets.");
  const info = await stat(directory);
  if (!info.isDirectory() || (info.mode & 0o077)) throw new StorageError("UNAVAILABLE");
}
export async function initializePrivateStorage(config: BackendConfig = getServerConfig()) {
  await mkdir(config.uploadDirectory, { recursive: true, mode: 0o700 });
  await verifyDirectory(config);
}
export function createLocalStorage(config: BackendConfig = getServerConfig()): PrivateImageStorage {
  const removeTemporary = async (id: string, before?: Date) => {
    validateTemporaryKey(id);
    try {
      await verifyDirectory(config);
      if (before) { const info = await lstat(path.join(config.uploadDirectory, id)); if (!info.isFile() || info.mtime >= before) return false; }
      await unlink(path.join(config.uploadDirectory, id)); return true;
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") storageError(error); return false; }
  };
  return {
    async temporary() {
      try {
        await initializePrivateStorage(config);
        const id = `.tmp-${randomUUID()}`;
        const filename = path.join(config.uploadDirectory, id);
        const file = await open(filename, "wx", 0o600); await file.close();
        return { id, path: filename, dispose: async () => { await removeTemporary(id); } };
      } catch (error) { storageError(error); }
    },
    async publish(file, key) {
      validateStorageKey(key); validateTemporaryKey(file.id);
      try {
        await verifyDirectory(config);
        // Only staging files issued in this adapter's private directory may be published.
        if (file.path !== path.join(config.uploadDirectory, file.id) || !(await lstat(file.path)).isFile()) throw new StorageError("UNAVAILABLE");
        await link(file.path, resolveStorageKey(key, config));
      } catch (error) { storageError(error); }
    },
    async open(key) {
      validateStorageKey(key);
      try {
        await verifyDirectory(config);
        const handle = await open(resolveStorageKey(key, config), constants.O_RDONLY | constants.O_NOFOLLOW);
        try {
          const info = await handle.stat();
          if (!info.isFile()) throw new StorageError("UNAVAILABLE");
          return { stream: handle.createReadStream({ autoClose: true }), byteSize: info.size };
        } catch (error) { await handle.close(); throw error; }
      } catch (error) { storageError(error); }
    },
    async stat(key) {
      validateStorageKey(key);
      try {
        await verifyDirectory(config);
        const info = await lstat(resolveStorageKey(key, config));
        if (!info.isFile()) throw new StorageError("UNAVAILABLE");
        return { key, byteSize: info.size, modifiedAt: info.mtime };
      } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; storageError(error); }
    },
    async *inventory() {
      try {
        // Reporting never creates directories or follows symbolic links.
        await verifyDirectory(config);
        for await (const entry of await opendir(config.uploadDirectory)) {
          let info;
          try { info = await lstat(path.join(config.uploadDirectory, entry.name)); }
          catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
          if (!info.isFile() || (!isStorageKey(entry.name) && !isTemporaryKey(entry.name))) { yield { kind: "unsafe" as const }; continue; }
          yield { kind: isStorageKey(entry.name) ? "object" as const : "temporary" as const, key: entry.name, byteSize: info.size, modifiedAt: info.mtime };
        }
      } catch (error) { storageError(error); }
    },
    async remove(key) {
      validateStorageKey(key);
      try { await verifyDirectory(config); await unlink(resolveStorageKey(key, config)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") storageError(error); }
    },
    removeTemporary,
  };
}
