import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { db, pool } from "./database.js";
import { localAuthCredentials, users } from "./schema.js";
import { decryptPrivate, encryptPrivate, privateLookup } from "./private-data.js";

const localSecret = process.env.LOCAL_JWT_SECRET ?? "development-only-change-me";
const localRefreshSecret = process.env.LOCAL_REFRESH_SECRET ?? `${localSecret}:refresh`;
const provider = process.env.AUTH_PROVIDER ?? "local";
if (provider !== "local" && provider !== "supabase") throw new Error("AUTH_PROVIDER must be local or supabase");
if (process.env.NODE_ENV === "production" && provider === "local" && localSecret === "development-only-change-me") {
  throw new Error("LOCAL_JWT_SECRET must be configured in production");
}

export interface Identity { id: string; email?: string; phoneNumber?: string; displayName?: string }

export async function register(email: string, password: string, phoneNumber: string, displayName: string): Promise<{ token: string; refreshToken: string; identity: Identity }> {
  const id = randomUUID();
  const hash = await bcrypt.hash(password, 12);
  await db.transaction(async (tx) => {
    await tx.insert(users).values({ id, phoneNumber: encryptPrivate(phoneNumber), phoneNumberHash: privateLookup(phoneNumber), displayName: encryptPrivate(displayName) });
    const normalizedEmail = email.toLowerCase();
    await tx.insert(localAuthCredentials).values({ userId: id, email: encryptPrivate(normalizedEmail), emailHash: privateLookup(normalizedEmail), passwordHash: hash });
  });
  const identity = { id, email, phoneNumber, displayName };
  return { identity, token: signLocalToken(identity), refreshToken: signLocalRefreshToken(identity) };
}

export async function login(email: string, password: string): Promise<{ token: string; refreshToken: string; identity: Identity } | null> {
  const { rows } = await pool.query(`SELECT u.id, u.phone_number, u.display_name, c.email, c.password_hash
    FROM local_auth_credentials c JOIN users u ON u.id=c.user_id WHERE c.email_hash=$1`, [privateLookup(email)]);
  const row = rows[0];
  if (!row || !(await bcrypt.compare(password, row.password_hash))) return null;
  const identity = { id: row.id, email: decryptPrivate(row.email), phoneNumber: row.phone_number ? decryptPrivate(row.phone_number) : undefined, displayName: row.display_name ? decryptPrivate(row.display_name) : undefined };
  return { identity, token: signLocalToken(identity), refreshToken: signLocalRefreshToken(identity) };
}

export async function getIdentityById(userId: string): Promise<Identity | null> {
  const { rows } = await pool.query(`SELECT u.id, u.phone_number, u.display_name, c.email
    FROM users u LEFT JOIN local_auth_credentials c ON c.user_id=u.id WHERE u.id=$1`, [userId]);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email ? decryptPrivate(row.email) : undefined,
    phoneNumber: row.phone_number ? decryptPrivate(row.phone_number) : undefined,
    displayName: row.display_name ? decryptPrivate(row.display_name) : undefined,
  };
}

export function signLocalToken(identity: Identity): string {
  return jwt.sign({ sub: identity.id }, localSecret, { expiresIn: "1h" });
}

export function signLocalRefreshToken(identity: Identity): string {
  return jwt.sign({ sub: identity.id, type: "refresh" }, localRefreshSecret, { expiresIn: "7d" });
}

export function verifyRefreshToken(token: string): Identity {
  const claims = jwt.verify(token, localRefreshSecret) as jwt.JwtPayload;
  if (claims.type !== "refresh" || typeof claims.sub !== "string") throw new Error("Invalid refresh token");
  return { id: claims.sub };
}

export function verifyToken(token: string): Identity {
  if (provider === "supabase") {
    const secret = process.env.SUPABASE_JWT_SECRET;
    if (!secret) throw new Error("SUPABASE_JWT_SECRET is required in supabase auth mode");
    const claims = jwt.verify(token, secret) as jwt.JwtPayload;
    if (typeof claims.sub !== "string" || typeof claims.email !== "string") throw new Error("Invalid token claims");
    return { id: claims.sub, email: claims.email, phoneNumber: claims.user_metadata?.phone_number, displayName: claims.user_metadata?.display_name };
  }
  const claims = jwt.verify(token, localSecret) as jwt.JwtPayload;
  if (typeof claims.sub !== "string") throw new Error("Invalid token claims");
  return { id: claims.sub };
}
