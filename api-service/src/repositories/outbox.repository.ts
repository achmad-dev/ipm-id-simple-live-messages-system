import type { PoolClient } from "pg";

export interface OutboxEventRow {
  id: string;
  routing_key: string;
  payload: unknown;
}

export class OutboxRepository {
  async lockNextPending(client: PoolClient): Promise<OutboxEventRow | null> {
    const result = await client.query(
      `SELECT id, routing_key, payload
       FROM message_outbox
       WHERE dispatched_at IS NULL
       ORDER BY created_at
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
    );
    return result.rowCount ? (result.rows[0] as OutboxEventRow) : null;
  }

  async markDispatched(client: PoolClient, id: string): Promise<void> {
    await client.query("UPDATE message_outbox SET dispatched_at = now() WHERE id = $1", [id]);
  }
}

export const outboxRepository = new OutboxRepository();
