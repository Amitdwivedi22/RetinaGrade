import "server-only";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { AuthError } from "./errors";

const N = 131072;
const PREFIX = "scrypt$v1$131072$8$1";
const dummySalt = Buffer.alloc(16);
const dummyDigest = Buffer.alloc(64);
const hashState = globalThis as unknown as { retinaGradeActiveHashes?: number };

async function derive(password: string, salt: Buffer) {
  if ((hashState.retinaGradeActiveHashes ?? 0) >= 2) throw new AuthError(503, "AUTH_BUSY", "Authentication is busy. Please try again shortly.", 1);
  hashState.retinaGradeActiveHashes = (hashState.retinaGradeActiveHashes ?? 0) + 1;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, { N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key));
    });
  } finally {
    hashState.retinaGradeActiveHashes!--;
  }
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const digest = await derive(password, salt);
  return `${PREFIX}$${salt.toString("hex")}$${digest.toString("hex")}`;
}

export async function verifyPassword(password: string, encoded: string | null) {
  const match = encoded?.match(/^scrypt\$v1\$131072\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{128})$/);
  const digest = await derive(password, match ? Buffer.from(match[1], "hex") : dummySalt);
  const equal = timingSafeEqual(digest, match ? Buffer.from(match[2], "hex") : dummyDigest);
  return Boolean(match) && equal;
}
