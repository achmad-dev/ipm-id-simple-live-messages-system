import type { PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { pool } from "../infrastructure/database.js";

export interface ConversationMessageRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  body_ciphertext: string;
  encryption_iv: string;
  sender_key_fp: string;
  status: string;
  created_at: Date | string;
  updated_at: Date | string;
  sender_public_key: string | null;
  receiver_public_key: string | null;
  sender_phone: string;
  receiver: string;
  attachment_key: string | null;
}

export class MessageRepository {
  async findConversation(peerId: string, currentUserId: string): Promise<ConversationMessageRow[]> {
    const result = await pool.query(
      `SELECT
        m.id, m.sender_id, m.receiver_id, m.body_ciphertext, m.encryption_iv,
        m.sender_key_fp, m.status, m.created_at, m.updated_at,
        sender.public_key AS sender_public_key,
        receiver.public_key AS receiver_public_key,
        sender.phone_number AS sender_phone,
        receiver.phone_number AS receiver,
        (SELECT storage_key FROM media_attachments media WHERE media.message_id = m.id LIMIT 1) AS attachment_key
       FROM messages m
       JOIN users sender ON sender.id = m.sender_id
       JOIN users receiver ON receiver.id = m.receiver_id
       WHERE (m.receiver_id = $1 AND m.sender_id = $2)
          OR (m.sender_id = $1 AND m.receiver_id = $2)
       ORDER BY m.created_at DESC
       LIMIT 100`,
      [peerId, currentUserId],
    );
    return result.rows as ConversationMessageRow[];
  }

  async findAttachmentForUser(
    messageId: string,
    userId: string,
  ): Promise<{ storage_key: string; content_type: string } | null> {
    const result = await pool.query(
      `SELECT ma.storage_key, ma.content_type
       FROM media_attachments ma
       JOIN messages m ON m.id = ma.message_id
       WHERE m.id = $1 AND (m.sender_id = $2 OR m.receiver_id = $2)
       LIMIT 1`,
      [messageId, userId],
    );
    return result.rowCount
      ? (result.rows[0] as { storage_key: string; content_type: string })
      : null;
  }

  async deleteExpiredIdempotencyKey(client: PoolClient, key: string): Promise<void> {
    await client.query("DELETE FROM idempotency_keys WHERE key = $1 AND expires_at <= now()", [key]);
  }

  async lockIdempotencyKey(
    client: PoolClient,
    key: string,
  ): Promise<{ status: string; message_id: string | null } | null> {
    const result = await client.query(
      "SELECT status, message_id FROM idempotency_keys WHERE key = $1 FOR UPDATE",
      [key],
    );
    return result.rowCount
      ? (result.rows[0] as { status: string; message_id: string | null })
      : null;
  }

  async reserveIdempotencyKey(client: PoolClient, key: string): Promise<boolean> {
    const result = await client.query(
      "INSERT INTO idempotency_keys (key, status, expires_at) VALUES ($1, 'pending', now() + interval '24 hours') ON CONFLICT (key) DO NOTHING",
      [key],
    );
    return Boolean(result.rowCount);
  }

  async findIdempotencyKey(
    client: PoolClient,
    key: string,
  ): Promise<{ status: string; message_id: string | null } | null> {
    const result = await client.query(
      "SELECT status, message_id FROM idempotency_keys WHERE key = $1",
      [key],
    );
    return result.rowCount
      ? (result.rows[0] as { status: string; message_id: string | null })
      : null;
  }

  async findMessageStatusForSender(
    client: PoolClient,
    messageId: string,
    senderId: string,
  ): Promise<{ id: string; status: string } | null> {
    const result = await client.query(
      "SELECT id, status FROM messages WHERE id = $1 AND sender_id = $2",
      [messageId, senderId],
    );
    return result.rowCount ? (result.rows[0] as { id: string; status: string }) : null;
  }

  async insertQueuedMessage(
    client: PoolClient,
    data: {
      id: string;
      senderId: string;
      receiverId: string;
      bodyCiphertext: string;
      encryptionIv: string;
      senderKeyFp: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO messages (id, sender_id, receiver_id, body_ciphertext, encryption_iv, sender_key_fp, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'queued')`,
      [data.id, data.senderId, data.receiverId, data.bodyCiphertext, data.encryptionIv, data.senderKeyFp],
    );
    await client.query(
      "INSERT INTO message_status_logs (id, message_id, status, detail) VALUES ($1, $2, 'queued', 'Accepted by API')",
      [randomUUID(), data.id],
    );
  }

  async insertMediaAttachment(
    client: PoolClient,
    data: { messageId: string; storageKey: string; contentType: string; sizeBytes: number },
  ): Promise<void> {
    await client.query(
      `INSERT INTO media_attachments (id, message_id, storage_key, content_type, size_bytes, processing_status)
       VALUES ($1, $2, $3, $4, $5, 'processed')`,
      [randomUUID(), data.messageId, data.storageKey, data.contentType, data.sizeBytes],
    );
  }

  async resolveIdempotencyKey(client: PoolClient, key: string, messageId: string): Promise<void> {
    await client.query(
      "UPDATE idempotency_keys SET message_id = $2, status = 'resolved', resolved_at = now() WHERE key = $1",
      [key, messageId],
    );
  }

  async enqueueOutboxEvent(
    client: PoolClient,
    routingKey: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await client.query(
      "INSERT INTO message_outbox (id, routing_key, payload) VALUES ($1, $2, $3::jsonb)",
      [randomUUID(), routingKey, JSON.stringify(payload)],
    );
  }
}

export const messageRepository = new MessageRepository();
