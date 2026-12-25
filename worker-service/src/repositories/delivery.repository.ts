import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { canTransition, type MessageStatus } from "../domain/delivery.js";

export interface DeliveryMessageRow {
  status: MessageStatus;
  sender_id: string;
  receiver_id: string;
}

@Injectable()
export class DeliveryRepository implements OnModuleDestroy {
  private readonly pool = new Pool({ connectionString: process.env.DATABASE_URL });

  async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY, phone_number text, phone_number_hash char(64) UNIQUE, display_name text, public_key text, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS messages (id uuid PRIMARY KEY, sender_id uuid NOT NULL REFERENCES users(id), receiver_id uuid NOT NULL REFERENCES users(id), body_ciphertext text NOT NULL, encryption_iv varchar(128) NOT NULL, sender_key_fp varchar(256) NOT NULL, status varchar(16) NOT NULL CHECK(status IN ('queued','processing','sent','failed')), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS message_status_logs (id uuid PRIMARY KEY, message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE, status varchar(16) NOT NULL, detail text, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS message_outbox (id uuid PRIMARY KEY, routing_key varchar(128) NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), dispatched_at timestamptz);
    `);
  }

  async findMessageById(messageId: string): Promise<DeliveryMessageRow | null> {
    const result = await this.pool.query(
      "SELECT status, sender_id, receiver_id FROM messages WHERE id = $1",
      [messageId],
    );
    return result.rowCount ? (result.rows[0] as DeliveryMessageRow) : null;
  }

  async transitionMessageStatus(
    messageId: string,
    from: MessageStatus,
    to: MessageStatus,
    senderId: string,
    receiverId: string,
    detail: string,
  ): Promise<boolean> {
    if (!canTransition(from, to)) return false;

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const changed = await client.query(
        "UPDATE messages SET status = $3, updated_at = now() WHERE id = $1 AND status = $2 RETURNING id",
        [messageId, from, to],
      );
      if (changed.rowCount) {
        await client.query(
          "INSERT INTO message_status_logs (id, message_id, status, detail) VALUES ($1, $2, $3, $4)",
          [randomUUID(), messageId, to, detail],
        );
        await client.query(
          "INSERT INTO message_outbox (id, routing_key, payload) VALUES ($1, 'message.status_updated', $2::jsonb)",
          [randomUUID(), JSON.stringify({ messageId, senderId, receiverId, status: to })],
        );
      }
      await client.query("COMMIT");
      return Boolean(changed.rowCount);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
