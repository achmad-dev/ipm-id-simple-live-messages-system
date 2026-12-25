import { pool } from "../infrastructure/database.js";
import { publish } from "../infrastructure/broker.js";
import { logger } from "../infrastructure/logger.js";

let draining = false;
export async function drainOutbox(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (;;) {
      const client = await pool.connect();
      let found = false;
      try {
        await client.query("BEGIN");
        const result = await client.query(`SELECT id,routing_key,payload FROM message_outbox
          WHERE dispatched_at IS NULL ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
        const row = result.rows[0] as { id: string; routing_key: string; payload: unknown } | undefined;
        if (!row) { await client.query("COMMIT"); break; }
        found = true;
        await publish(row.routing_key, row.payload);
        await client.query("UPDATE message_outbox SET dispatched_at=now() WHERE id=$1", [row.id]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        logger.error({ error }, "outbox publish failed; event remains pending");
        break;
      } finally { client.release(); }
      if (!found) break;
    }
  } finally { draining = false; }
}
