import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import pino from "pino";
import { connect, type ConfirmChannel, type ChannelModel, type ConsumeMessage } from "amqplib";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { canTransition, type MessageStatus } from "../domain/delivery.js";
import { deliveryDelayMs, simulatedOutcome } from "../application/delivery-policy.js";
const exchange = "messaging.events";

@Injectable()
export class DeliveryConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = pino({ level: process.env.LOG_LEVEL ?? "info", redact: ["password", "authorization", "encryption_iv", "body_ciphertext"] });
  private readonly pool = new Pool({ connectionString: process.env.DATABASE_URL });
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;

  async onModuleInit(): Promise<void> {
    await this.pool.query(`CREATE TABLE IF NOT EXISTS users (id uuid PRIMARY KEY, phone_number text, phone_number_hash char(64) UNIQUE, display_name text, public_key text, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS messages (id uuid PRIMARY KEY, sender_id uuid NOT NULL REFERENCES users(id), receiver_id uuid NOT NULL REFERENCES users(id), body_ciphertext text NOT NULL, encryption_iv varchar(128) NOT NULL, sender_key_fp varchar(256) NOT NULL, status varchar(16) NOT NULL CHECK(status IN ('queued','processing','sent','failed')), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS message_status_logs (id uuid PRIMARY KEY, message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE, status varchar(16) NOT NULL, detail text, created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE IF NOT EXISTS message_outbox (id uuid PRIMARY KEY, routing_key varchar(128) NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), dispatched_at timestamptz);`);
    const connection = await connect(process.env.RABBITMQ_URL ?? "amqp://localhost");
    this.connection = connection;
    const channel = await connection.createConfirmChannel();
    this.channel = channel;
    await channel.assertExchange(exchange, "topic", { durable: true });
    await channel.assertQueue("message.delivery", { durable: true, deadLetterExchange: exchange, deadLetterRoutingKey: "message.dead" });
    await channel.bindQueue("message.delivery", exchange, "message.send");
    await channel.assertQueue("message.retry", { durable: true, deadLetterExchange: exchange, deadLetterRoutingKey: "message.send" });
    await channel.bindQueue("message.retry", exchange, "message.retry");
    await channel.assertQueue("message.status.api", { durable: true });
    await channel.bindQueue("message.status.api", exchange, "message.status_updated");
    await channel.prefetch(1);
    await channel.consume("message.delivery", (message) => { if (message) void this.process(message); }, { noAck: false });
    this.logger.info({ event: "worker.consumer_started" }, "RabbitMQ delivery consumer started");
  }

  private async process(message: ConsumeMessage): Promise<void> {
    const channel = this.channel!;
    try {
      const payload = JSON.parse(message.content.toString()) as { messageId: string };
      const row = await this.pool.query("SELECT status,sender_id,receiver_id FROM messages WHERE id=$1", [payload.messageId]);
      if (!row.rowCount) { channel.ack(message); return; }
      const current = row.rows[0];
      if (current.status === "sent" || current.status === "failed") { channel.ack(message); return; }
      await this.transition(payload.messageId, "queued", "processing", current.sender_id, current.receiver_id, "Worker started delivery");
      await this.delay();
      const finalStatus = simulatedOutcome();
      await this.transition(payload.messageId, "processing", finalStatus, current.sender_id, current.receiver_id,
        finalStatus === "sent" ? "Delivery simulation succeeded" : "Delivery simulation failed");
      channel.ack(message);
    } catch (error) {
      const retries = Number(message.properties.headers?.retryCount ?? 0);
      const retryLimit = Number(process.env.MAX_RETRIES ?? 3);
      this.logger.error({ event: "worker.delivery_failed", retryCount: retries, error: String(error) }, "delivery attempt failed");
      if (retries < retryLimit) {
        const delay = Math.min(1000 * 2 ** retries, 15000);
        this.logger.warn({ event: "worker.delivery_retry", retryCount: retries + 1, delayMs: delay }, "delivery will retry");
        await this.publishRetry("message.retry", message, { persistent: true, expiration: String(delay), headers: { ...message.properties.headers, retryCount: retries + 1 } });
      } else {
        try {
          const payload = JSON.parse(message.content.toString()) as { messageId?: string };
          if (payload.messageId) {
            const latest = await this.pool.query("SELECT status,sender_id,receiver_id FROM messages WHERE id=$1", [payload.messageId]);
            if (latest.rowCount && (latest.rows[0].status === "queued" || latest.rows[0].status === "processing")) {
              await this.transition(payload.messageId, latest.rows[0].status, "failed", latest.rows[0].sender_id, latest.rows[0].receiver_id, "Delivery retries exhausted");
            }
          }
        } catch (statusError) { this.logger.error({ event: "worker.dead_letter_status_update_failed", error: String(statusError) }, "could not persist terminal delivery failure"); }
        this.logger.error({ event: "worker.dead_letter", retryCount: retries }, "message sent to dead-letter queue");
        await this.publishRetry("message.dead", message, { persistent: true, headers: { ...message.properties.headers, retryCount: retries } });
      }
      channel.ack(message);
    }
  }

  private async delay(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, deliveryDelayMs()));
  }
  private async publishRetry(routingKey: string, message: ConsumeMessage, options: { persistent: boolean; expiration?: string; headers?: Record<string, unknown> }): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.channel!.publish(exchange, routingKey, message.content, options, (error) => error ? reject(error) : resolve());
    });
  }
  private async transition(messageId: string, from: string, to: string, senderId: string, receiverId: string, detail: string): Promise<void> {
    if (!canTransition(from as MessageStatus, to as MessageStatus)) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const changed = await client.query("UPDATE messages SET status=$3,updated_at=now() WHERE id=$1 AND status=$2 RETURNING id", [messageId,from,to]);
      if (changed.rowCount) {
        await client.query("INSERT INTO message_status_logs(id,message_id,status,detail) VALUES($1,$2,$3,$4)", [randomUUID(),messageId,to,detail]);
        await client.query("INSERT INTO message_outbox(id,routing_key,payload) VALUES($1,'message.status_updated',$2::jsonb)",
          [randomUUID(),JSON.stringify({ messageId,senderId,receiverId,status:to })]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
    await this.pool.end();
  }
}
