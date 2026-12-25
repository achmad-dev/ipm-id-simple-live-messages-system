import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import pino from "pino";
import { connect, type ConfirmChannel, type ChannelModel, type ConsumeMessage } from "amqplib";
import { DeliveryService } from "../services/delivery.service.js";

const exchange = "messaging.events";

@Injectable()
export class DeliveryConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = pino({
    level: process.env.LOG_LEVEL ?? "info",
    redact: ["password", "authorization", "encryption_iv", "body_ciphertext"],
  });
  private connection?: ChannelModel;
  private channel?: ConfirmChannel;

  constructor(private readonly deliveryService: DeliveryService) {}

  async onModuleInit(): Promise<void> {
    await this.deliveryService.ensureReady();
    const connection = await connect(process.env.RABBITMQ_URL ?? "amqp://localhost");
    this.connection = connection;
    const channel = await connection.createConfirmChannel();
    this.channel = channel;

    await channel.assertExchange(exchange, "topic", { durable: true });
    await channel.assertQueue("message.delivery", {
      durable: true,
      deadLetterExchange: exchange,
      deadLetterRoutingKey: "message.dead",
    });
    await channel.bindQueue("message.delivery", exchange, "message.send");
    await channel.assertQueue("message.retry", {
      durable: true,
      deadLetterExchange: exchange,
      deadLetterRoutingKey: "message.send",
    });
    await channel.bindQueue("message.retry", exchange, "message.retry");
    await channel.assertQueue("message.status.api", { durable: true });
    await channel.bindQueue("message.status.api", exchange, "message.status_updated");
    await channel.prefetch(1);
    await channel.consume(
      "message.delivery",
      (message) => {
        if (message) void this.process(message);
      },
      { noAck: false },
    );
    this.logger.info({ event: "worker.consumer_started" }, "RabbitMQ delivery consumer started");
  }

  private async process(message: ConsumeMessage): Promise<void> {
    const channel = this.channel!;
    try {
      const payload = JSON.parse(message.content.toString()) as { messageId: string };
      await this.deliveryService.handleDelivery(payload.messageId);
      channel.ack(message);
    } catch (error) {
      const retries = Number(message.properties.headers?.retryCount ?? 0);
      const retryLimit = Number(process.env.MAX_RETRIES ?? 3);
      this.logger.error(
        { event: "worker.delivery_failed", retryCount: retries, error: String(error) },
        "delivery attempt failed",
      );

      if (retries < retryLimit) {
        const delay = Math.min(1000 * 2 ** retries, 15000);
        this.logger.warn(
          { event: "worker.delivery_retry", retryCount: retries + 1, delayMs: delay },
          "delivery will retry",
        );
        await this.publish("message.retry", message, {
          persistent: true,
          expiration: String(delay),
          headers: { ...message.properties.headers, retryCount: retries + 1 },
        });
      } else {
        try {
          const payload = JSON.parse(message.content.toString()) as { messageId?: string };
          if (payload.messageId) {
            await this.deliveryService.markRetriesExhausted(payload.messageId);
          }
        } catch (statusError) {
          this.logger.error(
            { event: "worker.dead_letter_status_update_failed", error: String(statusError) },
            "could not persist terminal delivery failure",
          );
        }
        this.logger.error({ event: "worker.dead_letter", retryCount: retries }, "message sent to dead-letter queue");
        await this.publish("message.dead", message, {
          persistent: true,
          headers: { ...message.properties.headers, retryCount: retries },
        });
      }
      channel.ack(message);
    }
  }

  private async publish(
    routingKey: string,
    message: ConsumeMessage,
    options: { persistent: boolean; expiration?: string; headers?: Record<string, unknown> },
  ): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.channel!.publish(exchange, routingKey, message.content, options, (error) =>
        error ? reject(error) : resolve(),
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel?.close().catch(() => undefined);
    await this.connection?.close().catch(() => undefined);
  }
}
