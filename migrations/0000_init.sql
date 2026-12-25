-- Non-destructive baseline migration matching api-service/src/infrastructure/schema.ts.
-- Safe to run against both fresh and existing databases (uses IF NOT EXISTS).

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
  status varchar(16) NOT NULL CHECK (status IN ('queued', 'processing', 'sent', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_receiver_created_idx
  ON messages(receiver_id, created_at DESC);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key varchar(255) PRIMARY KEY,
  message_id uuid REFERENCES messages(id),
  status varchar(16) NOT NULL CHECK (status IN ('pending', 'resolved')),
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

CREATE INDEX IF NOT EXISTS message_outbox_pending_idx
  ON message_outbox(created_at) WHERE dispatched_at IS NULL;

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
