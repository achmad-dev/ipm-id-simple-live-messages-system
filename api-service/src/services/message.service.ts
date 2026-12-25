import { randomUUID } from "node:crypto";
import { pool } from "../infrastructure/database.js";
import { logger } from "../infrastructure/logger.js";
import { decryptPrivate, privateLookup } from "../infrastructure/private-data.js";
import { deleteAttachment, getAttachment, uploadAttachment } from "../infrastructure/storage.js";
import { invalidateDirectoryCache } from "./user.service.js";
import {
  MessageRepository,
  messageRepository as defaultMessageRepository,
} from "../repositories/message.repository.js";
import {
  UserRepository,
  userRepository as defaultUserRepository,
} from "../repositories/user.repository.js";

export interface SubmitMessageInput {
  senderId: string;
  receiverPhone: string;
  bodyCiphertext: string;
  encryptionIv: string;
  senderKeyFp: string;
  idempotencyKey: string;
  attachment?: { bytes: Buffer; contentType: string };
}

export class MessageService {
  constructor(
    private readonly messages: MessageRepository = defaultMessageRepository,
    private readonly users: UserRepository = defaultUserRepository,
  ) {}

  async submitMessage(
    input: SubmitMessageInput,
  ): Promise<{ id: string; status: string; replay: boolean }> {
    const processedAttachment = input.attachment ? await this.processImage(input.attachment) : undefined;
    const client = await pool.connect();
    const id = randomUUID();
    let uploadedKey: string | undefined;

    try {
      await client.query("BEGIN");
      await this.messages.deleteExpiredIdempotencyKey(client, input.idempotencyKey);

      const existing = await this.messages.lockIdempotencyKey(client, input.idempotencyKey);
      if (existing) {
        if (existing.status === "resolved" && existing.message_id) {
          const found = await this.messages.findMessageStatusForSender(
            client,
            existing.message_id,
            input.senderId,
          );
          if (!found) {
            logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "idempotency key belongs to another sender");
            throw Object.assign(new Error("Idempotency-Key is already used"), { statusCode: 409 });
          }
          await client.query("COMMIT");
          return { id: found.id, status: found.status, replay: true };
        }
        logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "idempotency key is pending");
        throw Object.assign(new Error("Request with this Idempotency-Key is still pending"), {
          statusCode: 409,
        });
      }

      const reserved = await this.messages.reserveIdempotencyKey(client, input.idempotencyKey);
      if (!reserved) {
        const concurrent = await this.messages.findIdempotencyKey(client, input.idempotencyKey);
        if (concurrent?.status === "resolved" && concurrent.message_id) {
          const found = await this.messages.findMessageStatusForSender(
            client,
            concurrent.message_id,
            input.senderId,
          );
          if (!found) {
            logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "idempotency key belongs to another sender");
            throw Object.assign(new Error("Idempotency-Key is already used"), { statusCode: 409 });
          }
          await client.query("COMMIT");
          return { id: found.id, status: found.status, replay: true };
        }
        logger.warn({ event: "idempotency.conflict", senderId: input.senderId }, "concurrent idempotency key conflict");
        throw Object.assign(new Error("Request with this Idempotency-Key is still pending"), {
          statusCode: 409,
        });
      }

      const receiver = await this.users.findByPhoneHash(privateLookup(input.receiverPhone));
      if (!receiver) throw Object.assign(new Error("Receiver not found"), { statusCode: 404 });

      await this.messages.insertQueuedMessage(client, {
        id,
        senderId: input.senderId,
        receiverId: receiver.id,
        bodyCiphertext: input.bodyCiphertext,
        encryptionIv: input.encryptionIv,
        senderKeyFp: input.senderKeyFp,
      });

      if (processedAttachment) {
        const objectKey = `attachments/${id}.webp`;
        await uploadAttachment(objectKey, processedAttachment, "image/webp");
        uploadedKey = objectKey;
        await this.messages.insertMediaAttachment(client, {
          messageId: id,
          storageKey: objectKey,
          contentType: "image/webp",
          sizeBytes: processedAttachment.byteLength,
        });
      }

      await this.messages.resolveIdempotencyKey(client, input.idempotencyKey, id);
      await this.messages.enqueueOutboxEvent(client, "message.send", { messageId: id });
      await client.query("COMMIT");
      await invalidateDirectoryCache(input.senderId, receiver.id);
    } catch (error) {
      await client.query("ROLLBACK");
      if (uploadedKey) await deleteAttachment(uploadedKey);
      throw error;
    } finally {
      client.release();
    }

    return { id, status: "queued", replay: false };
  }

  async getConversationMessages(currentUserId: string, receiverPhone: string) {
    const receiver = await this.users.findByPhoneHash(privateLookup(receiverPhone));
    if (!receiver) return [];

    const rows = await this.messages.findConversation(receiver.id, currentUserId);
    return rows.map((row) => {
      const attachmentKey = row.attachment_key;
      const isLegacyDataUri = Boolean(attachmentKey && attachmentKey.startsWith("data:"));
      return {
        ...row,
        sender_phone: decryptPrivate(row.sender_phone),
        receiver: decryptPrivate(row.receiver),
        attachment_url: attachmentKey && !isLegacyDataUri ? `/messages/${row.id}/attachment` : undefined,
        attachment_data: isLegacyDataUri ? attachmentKey : undefined,
      };
    });
  }

  async getMessageAttachment(
    currentUserId: string,
    messageId: string,
  ): Promise<{ bytes: Buffer; contentType: string }> {
    const row = await this.messages.findAttachmentForUser(messageId, currentUserId);
    if (!row) throw Object.assign(new Error("Attachment not found"), { statusCode: 404 });

    if (row.storage_key.startsWith("data:")) {
      const comma = row.storage_key.indexOf(",");
      return {
        bytes: Buffer.from(row.storage_key.slice(comma + 1), "base64"),
        contentType: row.content_type || "image/webp",
      };
    }

    return getAttachment(row.storage_key);
  }

  private async processImage(attachment: { bytes: Buffer; contentType: string }): Promise<Buffer> {
    const mediaUrl = process.env.MEDIA_SERVICE_URL;
    if (!mediaUrl) {
      throw Object.assign(new Error("Image processing is not configured"), { statusCode: 503 });
    }
    try {
      const response = await fetch(`${mediaUrl}/process`, {
        method: "POST",
        headers: { "content-type": attachment.contentType },
        body: new Uint8Array(attachment.bytes),
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error(`Media service returned ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch {
      throw Object.assign(new Error("Image processing is temporarily unavailable"), {
        statusCode: 503,
      });
    }
  }
}

export const messageService = new MessageService();
