import { pool } from "../infrastructure/database.js";
import { publish } from "../infrastructure/broker.js";
import { logger } from "../infrastructure/logger.js";
import {
  type OutboxRepository,
  outboxRepository as defaultOutboxRepository,
} from "../repositories/outbox.repository.js";

export class OutboxService {
  private draining = false;

  constructor(private readonly outbox: OutboxRepository = defaultOutboxRepository) {}

  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      for (;;) {
        const client = await pool.connect();
        let found = false;
        try {
          await client.query("BEGIN");
          const row = await this.outbox.lockNextPending(client);
          if (!row) {
            await client.query("COMMIT");
            break;
          }
          found = true;
          await publish(row.routing_key, row.payload);
          await this.outbox.markDispatched(client, row.id);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(() => undefined);
          logger.error({ error }, "outbox publish failed; event remains pending");
          break;
        } finally {
          client.release();
        }
        if (!found) break;
      }
    } finally {
      this.draining = false;
    }
  }
}

export const outboxService = new OutboxService();
export const drainOutbox = () => outboxService.drain();
