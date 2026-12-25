import amqp, { type ConfirmChannel, type ChannelModel } from "amqplib";
import { logger } from "./logger.js";

export const exchange = "messaging.events";
export const deliveryQueue = "message.delivery";
export const statusQueue = "message.status.api";
let connection: ChannelModel;
let channel: ConfirmChannel;

export async function connectBroker(): Promise<ConfirmChannel> {
  connection = await amqp.connect(process.env.RABBITMQ_URL ?? "amqp://localhost");
  channel = await connection.createConfirmChannel();
  await channel.assertExchange(exchange, "topic", { durable: true });
  await channel.assertQueue(deliveryQueue, { durable: true, deadLetterExchange: exchange, deadLetterRoutingKey: "message.dead" });
  await channel.bindQueue(deliveryQueue, exchange, "message.send");
  await channel.assertQueue(statusQueue, { durable: true });
  await channel.bindQueue(statusQueue, exchange, "message.status_updated");
  await channel.assertQueue("message.dead", { durable: true });
  await channel.bindQueue("message.dead", exchange, "message.dead");
  return channel;
}

export function getChannel(): ConfirmChannel { return channel; }
export async function publish(routingKey: string, payload: unknown): Promise<void> {
  const body = Buffer.from(JSON.stringify(payload));
  await new Promise<void>((resolve, reject) => {
    channel.publish(exchange, routingKey, body, { persistent: true, contentType: "application/json" }, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
export async function closeBroker(): Promise<void> {
  try { await channel?.close(); } catch (error) { logger.warn({ error }, "broker channel close failed"); }
  try { await connection?.close(); } catch (error) { logger.warn({ error }, "broker connection close failed"); }
}
