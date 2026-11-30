import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import { mkdtemp, mkdir, readFile, writeFile, cp, rm, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import { getBackendConfig } from "../../config/backend";
import { inspectDatabase, backupBackend } from "../../src/server/db/maintenance";

const oldNames = ["20261021000000_initial_backend", "20261022000000_private_images"];
const newName = "20261025000000_database_integrity";
const storageName = "20261025010000_private_storage_recovery";
const storageMigration = await readFile(`prisma/migrations/${storageName}/migration.sql`, "utf8");
const migration = await readFile(`prisma/migrations/${newName}/migration.sql`, "utf8");
const tables = ["User", "Session", "ImageAsset", "Analysis", "FileDeletion"];
const snapshot = (db: Database.Database) => Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}" ORDER BY id`).all() as Record<string, unknown>[]]));
async function oldDatabase(filename: string) {
  const db = new Database(filename);
  for (const name of oldNames) db.exec(await readFile(`prisma/migrations/${name}/migration.sql`, "utf8"));
  db.exec(`INSERT INTO User VALUES ('owner','owner@example.invalid','Preserved name','Research','old-private-hash','2026-10-20','2026-10-21');
    INSERT INTO User VALUES ('legacy','legacy@example.invalid','Legacy',NULL,NULL,'2026-10-20','2026-10-21');
    INSERT INTO Session VALUES ('session','owner','${"a".repeat(64)}','2027-01-01',NULL,'2026-10-20','2026-10-21');
    INSERT INTO ImageAsset VALUES ('image','owner','preserved.png','Private original.png','image/png',5,2,2,'2026-10-20','2026-10-21');
    INSERT INTO FileDeletion VALUES ('cleanup','pending.png','2026-10-20');`);
  for (const status of ["AWAITING_MODEL", "PROCESSING", "COMPLETED", "FAILED"]) {
    db.prepare('INSERT INTO Analysis (id,ownerId,imageAssetId,status,subjectRef,grade,confidence,probabilities,modelVersion,failureMessage,startedAt,completedAt,createdAt,updatedAt,clientRequestId) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(status, "owner", "image", status, "Preserved subject", status === "COMPLETED" ? 2 : null, status === "COMPLETED" ? 0.8 : null, status === "COMPLETED" ? "[0.05,0.05,0.8,0.05,0.05]" : null, status === "COMPLETED" ? "historical-version" : null, status === "FAILED" ? "historical failure" : null, null, null, "2026-10-20", "2026-10-21", status);
  }
  return db;
}
function assertPreserved(db: Database.Database, before: ReturnType<typeof snapshot>) {
  for (const table of tables) {
    const rows = db.prepare(`SELECT * FROM "${table}" ORDER BY id`).all() as Record<string, unknown>[];
    assert.deepEqual(rows.map((row) => Object.fromEntries(Object.keys(before[table][0]).map((key) => [key, row[key]]))), before[table]);
  }
  assert.equal((db.pragma("foreign_key_check") as unknown[]).length, 0);
}

test("populated upgrade preserves every original column, nullable legacy outputs, backups and restoration", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-migration-"));
  let db: Database.Database | undefined;
  try {
    const filename = path.join(directory, "old.db"); db = await oldDatabase(filename);
    const before = snapshot(db); db.close(); db = undefined;
    const config = getBackendConfig({ DATABASE_URL: `file:${filename}`, PRIVATE_UPLOAD_DIR: path.join(directory, "uploads") }, directory);
    await mkdir(config.uploadDirectory); await writeFile(path.join(config.uploadDirectory, "preserved.png"), "bytes");
    assert.equal(inspectDatabase(filename).checks, "passed");
    const backup = path.join(directory, "backup"); await backupBackend(config, backup);
    assert.equal((await stat(backup)).mode & 0o777, 0o700);
    assert.equal((await stat(path.join(backup, "database.db"))).mode & 0o777, 0o600);
    const restored = path.join(directory, "restored.db"); await cp(path.join(backup, "database.db"), restored);
    const recovered = new Database(restored); assert.deepEqual(snapshot(recovered), before); recovered.close();
    assert.equal(await readFile(path.join(backup, "uploads/preserved.png"), "utf8"), "bytes");
    await assert.rejects(backupBackend(config, backup));
    db = new Database(filename); db.exec(migration); db.exec(storageMigration); assertPreserved(db, before);
    const rows = db.prepare('SELECT revision,modelMetadataId FROM Analysis').all();
    assert(rows.every((row) => (row as { revision: number }).revision === 0 && (row as { modelMetadataId: null }).modelMetadataId === null));
    assert.equal(inspectDatabase(filename, true).checks, "passed");
    const plan = db.prepare('EXPLAIN QUERY PLAN SELECT id FROM Analysis WHERE ownerId=? ORDER BY createdAt DESC,id DESC LIMIT 10').all("owner");
    assert(JSON.stringify(plan).includes("Analysis_ownerId_createdAt_id_idx"));
    for (const sql of ["UPDATE User SET email=' OWNER@example.invalid '", "UPDATE Session SET tokenHash='raw-token'", "UPDATE ImageAsset SET width=0", "UPDATE Analysis SET status='BOGUS'", "UPDATE Analysis SET revision=-1", "UPDATE Analysis SET grade=6", "UPDATE Analysis SET confidence=2", `UPDATE Analysis SET probabilities='[1,0,0,0,"secret"]'`, `UPDATE Analysis SET probabilities='[0,0,0,0,0]'`]) assert.throws(() => db!.exec(sql));
  } finally { db?.close(); await rm(directory, { recursive: true, force: true }); }
});

test("incompatible data and injected mid-migration failure roll back without changing rows or schema", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-migration-failure-"));
  try {
    for (const mode of ["incompatible", "midway", "foreign-key"]) {
      const filename = path.join(directory, `${mode}.db`); const db = await oldDatabase(filename);
      try {
        if (mode === "incompatible") db.exec("UPDATE User SET email='OWNER@example.invalid' WHERE id='owner'");
        if (mode === "foreign-key") { db.pragma("foreign_keys=OFF"); db.exec("UPDATE Analysis SET ownerId='missing'"); }
        const before = snapshot(db); const schemaBefore = db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all();
        if (mode === "incompatible") assert.throws(() => inspectDatabase(filename), /incompatible/);
        const sql = mode === "midway" ? migration.replace('CREATE TABLE "ModelMetadata"', 'SELECT * FROM deliberately_missing_table; CREATE TABLE "ModelMetadata"') : migration;
        assert.throws(() => db.exec(sql));
        if (db.inTransaction) db.exec("ROLLBACK"); db.pragma("foreign_keys=ON");
        assert.deepEqual(snapshot(db), before); assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_schema ORDER BY name").all(), schemaBefore);
      } finally { db.close(); }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("Prisma 7 deploy recovers a failed transaction, upgrades populated history and is repeatable", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "retinagrade-prisma-upgrade-"));
  try {
    const migrations = path.join(directory, "migrations"); await mkdir(migrations);
    for (const name of oldNames) await cp(`prisma/migrations/${name}`, path.join(migrations, name), { recursive: true });
    await cp("prisma/migrations/migration_lock.toml", path.join(migrations, "migration_lock.toml"));
    const filename = path.join(directory, "history.db"); const config = path.join(directory, "prisma.config.ts");
    await writeFile(config, `import {defineConfig} from ${JSON.stringify(fileURLToPath(import.meta.resolve("prisma/config")))}; export default defineConfig(${JSON.stringify({ schema: path.resolve("prisma/schema.prisma"), migrations: { path: migrations }, datasource: { url: `file:${filename}` } })});`);
    const deploy = () => execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--config", config], { stdio: "pipe" });
    deploy(); const db = new Database(filename);
    db.exec("INSERT INTO User VALUES ('keep','keep@example.invalid','Keep',NULL,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"); db.close();
    await cp(`prisma/migrations/${newName}`, path.join(migrations, newName), { recursive: true });
    const target = path.join(migrations, newName, "migration.sql");
    await writeFile(target, migration.replace('CREATE TABLE "ModelMetadata"', 'SELECT * FROM deliberately_missing_table; CREATE TABLE "ModelMetadata"'));
    assert.throws(deploy);
    const failed = new Database(filename);
    try {
      assert.equal((failed.prepare("SELECT COUNT(*) AS n FROM User WHERE id='keep'").get() as { n: number }).n, 1);
      assert.equal(failed.prepare("SELECT 1 FROM sqlite_schema WHERE name='ModelMetadata'").get(), undefined);
      assert.equal((failed.prepare("SELECT COUNT(*) AS n FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL").get() as { n: number }).n, 1);
    } finally { failed.close(); }
    assert.throws(() => inspectDatabase(filename), /unfinished migration/);
    await writeFile(target, migration);
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "resolve", "--rolled-back", newName, "--config", config], { stdio: "pipe" });
    await cp(`prisma/migrations/${storageName}`, path.join(migrations, storageName), { recursive: true });
    deploy(); deploy();
    const upgraded = new Database(filename);
    try {
      assert.equal(upgraded.prepare("SELECT COUNT(*) AS n FROM User WHERE id='keep'").get() && (upgraded.prepare("SELECT COUNT(*) AS n FROM User").get() as { n: number }).n, 1);
      assert.equal((upgraded.prepare("SELECT COUNT(*) AS n FROM _prisma_migrations WHERE finished_at IS NOT NULL").get() as { n: number }).n, 4);
      assert.equal(inspectDatabase(filename, true).checks, "passed");
    } finally { upgraded.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
