import { pool } from "../infrastructure/database.js";

export interface DirectoryUserRow {
  id: string;
  display_name: string | null;
  phone_number: string | null;
  public_key: string | null;
  has_public_key: boolean;
  last_message_id: string | null;
  last_message_at: Date | string | null;
  last_message_status: string | null;
  last_message_sender_id: string | null;
  last_message_ciphertext: string | null;
  last_message_iv: string | null;
  last_message_has_attachment: boolean;
  unread_count: number;
}

export class UserRepository {
  async findAllExcept(currentUserId: string): Promise<DirectoryUserRow[]> {
    const result = await pool.query(
      `
      SELECT
        u.id,
        u.display_name,
        u.phone_number,
        u.public_key,
        (u.public_key IS NOT NULL) AS has_public_key,
        last_msg.id AS last_message_id,
        last_msg.created_at AS last_message_at,
        last_msg.status AS last_message_status,
        last_msg.sender_id AS last_message_sender_id,
        last_msg.body_ciphertext AS last_message_ciphertext,
        last_msg.encryption_iv AS last_message_iv,
        last_msg.has_attachment AS last_message_has_attachment,
        COALESCE((
          SELECT COUNT(*)::int
          FROM messages m
          WHERE m.sender_id = u.id
            AND m.receiver_id = $1
            AND m.created_at > COALESCE(cr.last_read_at, '-infinity'::timestamptz)
        ), 0) AS unread_count
      FROM users u
      LEFT JOIN conversation_reads cr
        ON cr.user_id = $1 AND cr.peer_id = u.id
      LEFT JOIN LATERAL (
        SELECT
          m.id,
          m.created_at,
          m.status,
          m.sender_id,
          m.body_ciphertext,
          m.encryption_iv,
          EXISTS (SELECT 1 FROM media_attachments media WHERE media.message_id = m.id) AS has_attachment
        FROM messages m
        WHERE (m.sender_id = $1 AND m.receiver_id = u.id)
           OR (m.sender_id = u.id AND m.receiver_id = $1)
        ORDER BY m.created_at DESC
        LIMIT 1
      ) last_msg ON true
      WHERE u.id <> $1
      ORDER BY last_msg.created_at DESC NULLS LAST, u.created_at DESC
      `,
      [currentUserId],
    );
    return result.rows as DirectoryUserRow[];
  }

  async findByPhoneHash(phoneHash: string): Promise<{ id: string; public_key: string | null } | null> {
    const result = await pool.query(
      "SELECT id, public_key FROM users WHERE phone_number_hash = $1",
      [phoneHash],
    );
    return result.rowCount ? (result.rows[0] as { id: string; public_key: string | null }) : null;
  }

  async findPhoneById(userId: string): Promise<string | null> {
    const result = await pool.query("SELECT phone_number FROM users WHERE id = $1", [userId]);
    return result.rowCount ? (result.rows[0].phone_number as string | null) : null;
  }

  async updatePublicKey(userId: string, publicKey: string): Promise<void> {
    await pool.query("UPDATE users SET public_key = $2 WHERE id = $1", [userId, publicKey]);
  }

  async upsertProfile(
    userId: string,
    encryptedPhone: string,
    phoneHash: string,
    encryptedDisplayName: string,
  ): Promise<void> {
    await pool.query(
      `INSERT INTO users (id, phone_number, phone_number_hash, display_name)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
         SET phone_number = EXCLUDED.phone_number,
             phone_number_hash = EXCLUDED.phone_number_hash,
             display_name = EXCLUDED.display_name`,
      [userId, encryptedPhone, phoneHash, encryptedDisplayName],
    );
  }

  async markConversationRead(userId: string, peerId: string): Promise<Date | string> {
    const result = await pool.query(
      `
      INSERT INTO conversation_reads (user_id, peer_id, last_read_at)
      VALUES (
        $1,
        $2,
        GREATEST(
          now(),
          COALESCE((SELECT MAX(created_at) FROM messages WHERE sender_id = $2 AND receiver_id = $1), '-infinity'::timestamptz)
        )
      )
      ON CONFLICT (user_id, peer_id)
      DO UPDATE SET last_read_at = GREATEST(conversation_reads.last_read_at, EXCLUDED.last_read_at)
      RETURNING last_read_at
      `,
      [userId, peerId],
    );
    return result.rows[0].last_read_at;
  }
}

export const userRepository = new UserRepository();
