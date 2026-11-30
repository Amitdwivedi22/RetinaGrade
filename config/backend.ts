import { fileURLToPath } from "node:url";
import path from "node:path";
import { z } from "zod";

// Shared by Prisma CLI/setup and the server wrapper. No environment is read at
// import time, so generating types and rendering demo pages need no connection.
const environmentSchema = z.object({
  DATABASE_URL: z.string().startsWith("file:"),
  PRIVATE_UPLOAD_DIR: z.string().trim().min(1),
});

export function isWithin(directory: string, candidate: string) {
  const relative = path.relative(directory, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

export function getBackendConfig(environment: Readonly<Record<string, string | undefined>> = process.env, projectRoot = process.cwd()) {
  const values = environmentSchema.parse(environment);
  const source = values.DATABASE_URL.slice(5);
  if (!source || source === ":memory:" || /[?#\0]/.test(source)) {
    throw new Error("DATABASE_URL must reference a local SQLite file.");
  }
  const databasePath = values.DATABASE_URL.startsWith("file://")
    ? fileURLToPath(values.DATABASE_URL)
    : path.resolve(projectRoot, source);
  const uploadDirectory = path.resolve(projectRoot, values.PRIVATE_UPLOAD_DIR);
  const publicDirectory = path.resolve(projectRoot, "public");
  if (isWithin(publicDirectory, uploadDirectory) || isWithin(publicDirectory, databasePath)) {
    throw new Error("Private backend data cannot be placed in public assets.");
  }
  return { databasePath, databaseUrl: `file:${databasePath}`, uploadDirectory, publicDirectory };
}

export type BackendConfig = ReturnType<typeof getBackendConfig>;
