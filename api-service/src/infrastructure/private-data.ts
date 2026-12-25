import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

const configuredKey = process.env.DATA_ENCRYPTION_KEY ?? (process.env.NODE_ENV === "production" ? "" : "0000000000000000000000000000000000000000000000000000000000000000");
if (!/^[a-f0-9]{64}$/i.test(configuredKey)) throw new Error("DATA_ENCRYPTION_KEY must be a 32-byte hex key");
const key = Buffer.from(configuredKey, "hex");

export function encryptPrivate(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `enc:v1:${iv.toString("base64")} ${cipher.getAuthTag().toString("base64")} ${encrypted.toString("base64")}`;
}

export function decryptPrivate(value: string): string {
  if (!value.startsWith("enc:v1:")) return value; // supports one-time conversion of pre-existing plaintext rows
  const [iv, tag, encrypted] = value.slice(7).split(" ");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64")), decipher.final()]).toString("utf8");
}

export function privateLookup(value: string): string {
  return createHmac("sha256", key).update(value.trim().toLowerCase()).digest("hex");
}
