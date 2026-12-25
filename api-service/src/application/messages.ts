import { randomUUID } from "node:crypto";
import { pool } from "../infrastructure/database.js";
import { logger } from "../infrastructure/logger.js";
import { privateLookup } from "../infrastructure/private-data.js";
import { deleteAttachment, uploadAttachment } from "../infrastructure/storage.js";

export interface SubmitMessage { senderId: string; receiverPhone: string; bodyCiphertext: string; encryptionIv: string; senderKeyFp: string; idempotencyKey: string; attachment?: { bytes: Buffer; contentType: string } }

export async function submitMessage(input: SubmitMessage): Promise<{ id: string; status: string; replay: boolean }> {
  const processedAttachment = input.attachment ? await processImage(input.attachment) : undefined;
  const client = await pool.connect();
  const id = randomUUID();
  let uploadedKey: string | undefined;
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM idempotency_keys WHERE key=$1 AND expires_at<=now()", [input.idempotencyKey]);
    const existing = await client.query("SELECT status,message_id FROM idempotency_keys WHERE key=$1 FOR UPDATE", [input.idempotencyKey]);
    if (existing.rowCount) {
      if (existing.rows[0].status === "resolved") {
        const found = await client.query("SELECT id,status FROM messages WHERE id=$1 AND sender_id=$2", [existing.rows[0].message_id,input.senderId]);
        if (!found.rowCount) {
          logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "idempotency key belongs to another sender");
          throw Object.assign(new Error("Idempotency-Key is already used"), { statusCode: 409 });
        }
        await client.query("COMMIT");
        return { id: found.rows[0].id, status: found.rows[0].status, replay: true };
      }
      logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "idempotency key is pending");
      throw Object.assign(new Error("Request with this Idempotency-Key is still pending"), { statusCode: 409 });
    }
    const reserved = await client.query("INSERT INTO idempotency_keys (key,status,expires_at) VALUES ($1,'pending',now()+interval '24 hours') ON CONFLICT (key) DO NOTHING", [input.idempotencyKey]);
    if (!reserved.rowCount) {
      const concurrent = await client.query("SELECT status,message_id FROM idempotency_keys WHERE key=$1", [input.idempotencyKey]);
      if (concurrent.rows[0]?.status === "resolved") {
        const found = await client.query("SELECT id,status FROM messages WHERE id=$1 AND sender_id=$2", [concurrent.rows[0].message_id,input.senderId]);
        if (!found.rowCount) {
          logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "idempotency key belongs to another sender");
          throw Object.assign(new Error("Idempotency-Key is already used"), { statusCode: 409 });
        }
        await client.query("COMMIT");
        return { id: found.rows[0].id, status: found.rows[0].status, replay: true };
      }
      logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "concurrent idempotency key conflict");
      throw Object.assign(new Error("Request with this Idempotency-Key is still pending"), { statusCode: 409 });
    }
    const receiver = await client.query("SELECT id FROM users WHERE phone_number_hash=$1", [privateLookup(input.receiverPhone)]);
    if (!receiver.rowCount) throw Object.assign(new Error("Receiver not found"), { statusCode: 404 });
    await client.query(`INSERT INTO messages (id,sender_id,receiver_id,body_ciphertext,encryption_iv,sender_key_fp,status)
      VALUES ($1,$2,$3,$4,$5,$6,'queued')`, [id,input.senderId,receiver.rows[0].id,input.bodyCiphertext,input.encryptionIv,input.senderKeyFp]);
    await client.query("INSERT INTO message_status_logs (id,message_id,status,detail) VALUES ($1,$2,'queued','Accepted by API')", [randomUUID(),id]);
    if (processedAttachment) {
      const objectKey = `attachments/${id}.webp`;
      await uploadAttachment(objectKey, processedAttachment, "image/webp");
      uploadedKey = objectKey;
      await client.query(`INSERT INTO media_attachments (id,message_id,storage_key,content_type,size_bytes,processing_status)
        VALUES ($1,$2,$3,'image/webp',$4,'processed')`, [randomUUID(),id,objectKey,processedAttachment.byteLength]);
    }
    await client.query("UPDATE idempotency_keys SET message_id=$2,status='resolved',resolved_at=now() WHERE key=$1", [input.idempotencyKey,id]);
    await client.query("INSERT INTO message_outbox(id,routing_key,payload) VALUES($1,'message.send',$2::jsonb)", [randomUUID(), JSON.stringify({ messageId: id })]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (uploadedKey) await deleteAttachment(uploadedKey);
    throw error;
  } finally { client.release(); }
  return { id, status: "queued", replay: false };
}

async function processImage(attachment: { bytes: Buffer; contentType: string }): Promise<Buffer> {
  const mediaUrl = process.env.MEDIA_SERVICE_URL;
  if (!mediaUrl) throw Object.assign(new Error("Image processing is not configured"), { statusCode: 503 });
  try {
    const response = await fetch(`${mediaUrl}/process`, { method: "POST", headers: { "content-type": attachment.contentType }, body: new Uint8Array(attachment.bytes), signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Media service returned ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } catch { throw Object.assign(new Error("Image processing is temporarily unavailable"), { statusCode: 503 }); }
}
