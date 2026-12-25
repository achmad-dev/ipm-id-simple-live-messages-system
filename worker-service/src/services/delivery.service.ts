import { Injectable } from "@nestjs/common";
import { deliveryDelayMs, simulatedOutcome } from "../application/delivery-policy.js";
import { DeliveryRepository } from "../repositories/delivery.repository.js";

@Injectable()
export class DeliveryService {
  constructor(private readonly repository: DeliveryRepository) {}

  async ensureReady(): Promise<void> {
    await this.repository.ensureSchema();
  }

  async handleDelivery(messageId: string): Promise<void> {
    const current = await this.repository.findMessageById(messageId);
    if (!current || current.status === "sent" || current.status === "failed") {
      return;
    }

    await this.repository.transitionMessageStatus(
      messageId,
      "queued",
      "processing",
      current.sender_id,
      current.receiver_id,
      "Worker started delivery",
    );

    await new Promise((resolve) => setTimeout(resolve, deliveryDelayMs()));

    const finalStatus = simulatedOutcome();
    await this.repository.transitionMessageStatus(
      messageId,
      "processing",
      finalStatus,
      current.sender_id,
      current.receiver_id,
      finalStatus === "sent" ? "Delivery simulation succeeded" : "Delivery simulation failed",
    );
  }

  async markRetriesExhausted(messageId: string): Promise<void> {
    const latest = await this.repository.findMessageById(messageId);
    if (latest && (latest.status === "queued" || latest.status === "processing")) {
      await this.repository.transitionMessageStatus(
        messageId,
        latest.status,
        "failed",
        latest.sender_id,
        latest.receiver_id,
        "Delivery retries exhausted",
      );
    }
  }
}
