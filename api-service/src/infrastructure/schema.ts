import { pgTable, uuid, varchar, text, bigint, timestamp, jsonb, index, primaryKey } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  phoneNumber: text("phone_number"),
  phoneNumberHash: varchar("phone_number_hash", { length: 64 }).unique(),
  displayName: text("display_name"),
  publicKey: text("public_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const localAuthCredentials = pgTable("local_auth_credentials", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  emailHash: varchar("email_hash", { length: 64 }).notNull().unique(),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey(),
  senderId: uuid("sender_id").notNull().references(() => users.id),
  receiverId: uuid("receiver_id").notNull().references(() => users.id),
  bodyCiphertext: text("body_ciphertext").notNull(),
  encryptionIv: varchar("encryption_iv", { length: 128 }).notNull(),
  senderKeyFp: varchar("sender_key_fp", { length: 256 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("messages_receiver_created_idx").on(table.receiverId, table.createdAt)]);

export const idempotencyKeys = pgTable("idempotency_keys", {
  key: varchar("key", { length: 255 }).primaryKey(),
  messageId: uuid("message_id").references(() => messages.id),
  status: varchar("status", { length: 16 }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const messageStatusLogs = pgTable("message_status_logs", {
  id: uuid("id").primaryKey(),
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 16 }).notNull(),
  detail: text("detail"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mediaAttachments = pgTable("media_attachments", {
  id: uuid("id").primaryKey(),
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  storageKey: text("storage_key").notNull(),
  contentType: varchar("content_type", { length: 128 }).notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  processingStatus: varchar("processing_status", { length: 32 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const messageOutbox = pgTable("message_outbox", {
  id: uuid("id").primaryKey(),
  routingKey: varchar("routing_key", { length: 128 }).notNull(),
  payload: jsonb("payload").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  dispatchedAt: timestamp("dispatched_at", { withTimezone: true }),
});

export const conversationReads = pgTable("conversation_reads", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  peerId: uuid("peer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.userId, table.peerId] })]);

export const schema = { users, localAuthCredentials, messages, idempotencyKeys, messageStatusLogs, mediaAttachments, messageOutbox, conversationReads };
