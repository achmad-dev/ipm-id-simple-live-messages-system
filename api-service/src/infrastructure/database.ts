import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { schema } from "./schema.js";
import { decryptPrivate, encryptPrivate, privateLookup } from "./private-data.js";

const { Pool } = pg;
export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
export const db = drizzle(pool, { schema });

export async function initializeDatabase(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY,
      phone_number text,
      phone_number_hash char(64) UNIQUE,
      display_name text,
      public_key text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS local_auth_credentials (
      user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      email text NOT NULL,
      email_hash char(64) NOT NULL UNIQUE,
      password_hash varchar(255) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS messages (
      id uuid PRIMARY KEY,
      sender_id uuid NOT NULL REFERENCES users(id),
      receiver_id uuid NOT NULL REFERENCES users(id),
      body_ciphertext text NOT NULL,
      encryption_iv varchar(128) NOT NULL,
      sender_key_fp varchar(256) NOT NULL,
      status varchar(16) NOT NULL CHECK (status IN ('queued','processing','sent','failed')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS messages_receiver_created_idx ON messages(receiver_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key varchar(255) PRIMARY KEY,
      message_id uuid REFERENCES messages(id),
      status varchar(16) NOT NULL CHECK (status IN ('pending','resolved')),
      resolved_at timestamptz,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS message_status_logs (
      id uuid PRIMARY KEY,
      message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      status varchar(16) NOT NULL,
      detail text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS message_outbox (
      id uuid PRIMARY KEY,
      routing_key varchar(128) NOT NULL,
      payload jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      dispatched_at timestamptz
    );
    CREATE INDEX IF NOT EXISTS message_outbox_pending_idx ON message_outbox(created_at) WHERE dispatched_at IS NULL;
    CREATE TABLE IF NOT EXISTS media_attachments (
      id uuid PRIMARY KEY,
      message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      storage_key text NOT NULL,
      content_type varchar(128) NOT NULL,
      size_bytes bigint NOT NULL,
      processing_status varchar(32) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS conversation_reads (
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      peer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, peer_id)
    );
    ALTER TABLE users ALTER COLUMN phone_number TYPE text;
    ALTER TABLE users ALTER COLUMN display_name TYPE text;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number_hash char(64);
    ALTER TABLE local_auth_credentials ALTER COLUMN email TYPE text;
    ALTER TABLE local_auth_credentials ADD COLUMN IF NOT EXISTS email_hash char(64);
  `);
  // Convert legacy plaintext rows and populate deterministic keyed hashes used for exact lookups.
  const userRows = await pool.query("SELECT id,phone_number,display_name,phone_number_hash FROM users");
  for (const row of userRows.rows) {
    const phone = row.phone_number ? decryptPrivate(row.phone_number) : null;
    const name = row.display_name ? decryptPrivate(row.display_name) : null;
    await pool.query("UPDATE users SET phone_number=$2,phone_number_hash=$3,display_name=$4 WHERE id=$1", [row.id, phone ? encryptPrivate(phone) : null, phone ? privateLookup(phone) : null, name ? encryptPrivate(name) : null]);
  }
  const credentialRows = await pool.query("SELECT user_id,email,email_hash FROM local_auth_credentials");
  for (const row of credentialRows.rows) {
    const email = decryptPrivate(row.email).toLowerCase();
    await pool.query("UPDATE local_auth_credentials SET email=$2,email_hash=$3 WHERE user_id=$1", [row.user_id, encryptPrivate(email), privateLookup(email)]);
  }
}
