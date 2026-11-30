import "server-only";
import Database from "better-sqlite3";
import { existsSync, createReadStream } from "node:fs";
import { chmod, cp, mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { isWithin, type BackendConfig } from "../../../config/backend";
import { legacyRowChecks, analysisRowCheck, requiredIntegrityIndexes } from "../../../config/database-checks";

export function inspectDatabase(databasePath: string, upgraded = false) {
  if (!existsSync(databasePath)) {
    if (upgraded) throw new Error("Database is missing.");
    return { fresh: true, counts: {}, checks: "passed" as const };
  }
  const db = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 5000 });
  try {
    db.pragma("query_only = ON");
    const integrity = db.pragma("integrity_check") as { integrity_check: string }[];
    if (integrity.length !== 1 || integrity[0].integrity_check !== "ok" || (db.pragma("foreign_key_check") as unknown[]).length) throw new Error("Database integrity or foreign-key validation failed.");
    const tables = new Set((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all() as { name: string }[]).map((row) => row.name));
    if (!tables.has("User") && tables.size === 0 && !upgraded) return { fresh: true, counts: {}, checks: "passed" as const };
    const required = ["User", "Session", "ImageAsset", "Analysis", "FileDeletion", ...["ModelMetadata", "AuditEvent", "UploadPublication"].filter((name) => upgraded || tables.has(name))];
    if (required.some((table) => !tables.has(table))) throw new Error("Expected database tables are missing.");
    const counts: Record<string, number> = {};
    for (const table of required) counts[table] = (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
    for (const [table, predicate] of Object.entries({ ...legacyRowChecks, Analysis: analysisRowCheck })) {
      const invalid = (db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE NOT coalesce((${predicate}), 0)`).get() as { n: number }).n;
      if (invalid) throw new Error(`Preflight found ${invalid} incompatible ${table} rows. No rows were changed.`);
    }
    const imageColumns = db.prepare('PRAGMA table_info("ImageAsset")').all() as { name: string }[];
    if (imageColumns.some((column) => column.name === "checksumSha256")) {
      if (db.prepare(`SELECT 1 FROM "ImageAsset" WHERE "checksumSha256" IS NOT NULL AND (length("checksumSha256") != 64 OR "checksumSha256" GLOB '*[^0-9a-f]*') LIMIT 1`).get()) throw new Error("Expected valid image checksums.");
    } else if (upgraded) throw new Error("Expected checksum column is missing.");
    const collisions = db.prepare('SELECT 1 FROM "User" GROUP BY lower(trim("email")) HAVING COUNT(*) > 1 LIMIT 1').get();
    if (collisions) throw new Error("Normalized email collisions require manual resolution; no accounts were merged.");
    if (tables.has("_prisma_migrations")) {
      const pending = db.prepare('SELECT 1 FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL LIMIT 1').get();
      if (pending) throw new Error("Resolve the unfinished migration before deployment.");
    }
    if (upgraded) {
      const indexes = new Set((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'index'").all() as { name: string }[]).map((row) => row.name));
      if ([...requiredIntegrityIndexes, "UploadPublication_storageKey_key", "UploadPublication_createdAt_id_idx"].some((name) => !indexes.has(name))) throw new Error("Expected integrity indexes are missing.");
      const definitions = (db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table'").all() as { sql: string }[]).map((row) => row.sql).join("\n");
      for (const name of ["User_normalized_email_check", "Session_token_hash_check", "ImageAsset_metadata_check", "Analysis_status_check", "Analysis_grade_check", "Analysis_confidence_check", "Analysis_probabilities_check", "Analysis_revision_check", "ModelMetadata_classes_check", "AuditEvent_action_resource_check", "AuditEvent_transition_details_check", "AuditEvent_request_id_check", "ImageAsset_checksum_check", "UploadPublication_checksum_check"]) {
        if (!definitions.includes(name)) throw new Error("Expected check constraints are missing.");
      }
      if (!definitions.includes("IMAGE_CHECKSUM_BACKFILLED")) throw new Error("Expected checksum audit action is missing.");
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = 'ModelMetadata_immutable'").get()) throw new Error("Model immutability guard is missing.");
    }
    return { fresh: false, counts, checks: "passed" as const };
  } finally { db.close(); }
}

async function digest(filename: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest("hex");
}
async function verifyRegularTree(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await verifyRegularTree(path.join(directory, entry.name));
    else if (!entry.isFile()) throw new Error("Backup requires regular upload files; symbolic links are not followed.");
  }
}

// Call with all application writers and cleanup jobs stopped so DB and files describe one state.
// Creates an exclusive new destination. Never modifies the source or overwrites an existing backup.
export async function backupBackend(config: BackendConfig, destination: string) {
  const report = inspectDatabase(config.databasePath);
  if (report.fresh) throw new Error("An existing database is required for backup.");
  const target = path.resolve(destination);
  const parent = await realpath(path.dirname(target));
  const canonical = path.join(parent, path.basename(target));
  const publicRoot = await realpath(config.publicDirectory).catch(() => config.publicDirectory);
  const uploads = await realpath(config.uploadDirectory);
  if (isWithin(publicRoot, canonical) || isWithin(uploads, canonical)) throw new Error("Backups must be outside public assets and upload storage.");
  await verifyRegularTree(uploads);
  await mkdir(canonical, { mode: 0o700 });
  const db = new Database(config.databasePath, { readonly: true, fileMustExist: true });
  try { await db.backup(path.join(canonical, "database.db")); } finally { db.close(); }
  await chmod(path.join(canonical, "database.db"), 0o600);
  await cp(uploads, path.join(canonical, "uploads"), { recursive: true, force: false, errorOnExist: true });
  await chmod(path.join(canonical, "uploads"), 0o700);
  await writeFile(path.join(canonical, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString(), databaseSha256: await digest(path.join(canonical, "database.db")), ...report }, null, 2), { flag: "wx", mode: 0o600 });
  return report;
}
