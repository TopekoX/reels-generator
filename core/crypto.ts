/** Encryption of stored secrets (OAuth refresh tokens). AES-256-GCM; the key lives in .env, never in the database. */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";

export const generateKey = (): string => randomBytes(32).toString("base64");

const keyBytes = (key: string | undefined): Buffer => {
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY belum diisi di .env; buat dengan "npm run studio -- publish keygen"');
  const bytes = Buffer.from(key, "base64");
  if (bytes.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY harus 32 byte dalam base64");
  return bytes;
};

export const encrypt = (plain: string, key: string | undefined): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(key), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
};

export const decrypt = (stored: string, key: string | undefined): string => {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== VERSION || !iv || !tag || !data) throw new Error("format token tersimpan tidak dikenal");
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyBytes(key), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch (e) {
    if ((e as Error).message.includes("TOKEN_ENCRYPTION_KEY")) throw e;
    throw new Error("token tersimpan tidak bisa dibuka: kunci enkripsi berbeda atau data rusak; login ulang");
  }
};
