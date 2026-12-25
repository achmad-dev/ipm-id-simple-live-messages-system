import bcrypt from "bcryptjs";
import { pool } from "./database.js";
import { logger } from "./logger.js";
import { encryptPrivate, privateLookup } from "./private-data.js";

const demoAccounts = [
  { id: "39e2a27e-aee6-4aa2-8f3a-ff893b15f001", email: "demo.alice@messaging.local", phoneNumber: "+15550001001", displayName: "Demo Alice" },
  { id: "39e2a27e-aee6-4aa2-8f3a-ff893b15f002", email: "demo.bob@messaging.local", phoneNumber: "+15550001002", displayName: "Demo Bob" },
] as const;

export async function seedLocalAccounts(): Promise<void> {
  const provider = process.env.AUTH_PROVIDER ?? "local";
  if (provider !== "local") return;
  const configured = process.env.SEED_LOCAL_USERS;
  const enabled = configured === "true" || (configured === undefined && process.env.NODE_ENV !== "production");
  if (!enabled) return;

  const password = process.env.LOCAL_SEED_PASSWORD ?? "MessagingDemo123!";
  const passwordHash = await bcrypt.hash(password, 12);
  for (const account of demoAccounts) {
    await pool.query(`INSERT INTO users (id,phone_number,phone_number_hash,display_name)
      VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`, [account.id,encryptPrivate(account.phoneNumber),privateLookup(account.phoneNumber),encryptPrivate(account.displayName)]);
    await pool.query(`INSERT INTO local_auth_credentials (user_id,email,email_hash,password_hash)
      VALUES ($1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE
      SET email=EXCLUDED.email,email_hash=EXCLUDED.email_hash,password_hash=EXCLUDED.password_hash`, [account.id,encryptPrivate(account.email),privateLookup(account.email),passwordHash]);
  }
  logger.info({ event: "local_seed.ready", accountCount: demoAccounts.length }, "local demo accounts are available");
}
