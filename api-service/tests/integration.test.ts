import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import express, { type ErrorRequestHandler } from "express";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import routes from "../src/presentation/routes.js";
import { pool } from "../src/infrastructure/database.js";
import { runMigrations } from "../../migrations/migrate.js";

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)("api-service integration (PostgreSQL)", () => {
  let server: Server;
  let baseUrl: string;

  const runId = randomUUID().slice(0, 8);
  const alice = {
    email: `alice-${runId}@example.test`,
    password: "password123",
    phone_number: `+1555${Math.floor(100000 + Math.random() * 899999)}`,
    display_name: "Alice Integration",
    public_key: JSON.stringify({ kty: "EC", crv: "P-256", x: "test-x-alice", y: "test-y-alice" }),
    token: "",
    id: "",
  };
  const bob = {
    email: `bob-${runId}@example.test`,
    password: "password123",
    phone_number: `+1556${Math.floor(100000 + Math.random() * 899999)}`,
    display_name: "Bob Integration",
    public_key: JSON.stringify({ kty: "EC", crv: "P-256", x: "test-x-bob", y: "test-y-bob" }),
    token: "",
    id: "",
  };

  async function requestJson(path: string, init: RequestInit = {}) {
    const res = await fetch(`${baseUrl}${path}`, init);
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }

  beforeAll(async () => {
    await runMigrations();
    const app = express();
    app.use(express.json({ limit: "1mb" }));
    app.use(routes);
    const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
      const code = (error as { code?: string }).code;
      const status =
        Number((error as { statusCode?: number }).statusCode) ||
        (error instanceof Error && error.name === "ZodError" ? 400 : 0) ||
        (code === "23505" ? 409 : 0) ||
        500;
      res.status(status).json({ error: error instanceof Error ? error.message : "error" });
    };
    app.use(errorHandler);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Failed to bind test server");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    const ids = [alice.id, bob.id].filter(Boolean);
    if (ids.length > 0) {
      await pool.query("DELETE FROM message_outbox WHERE payload->>'senderId' = ANY($1::text[])", [ids]);
      await pool.query(
        "DELETE FROM idempotency_keys WHERE message_id IN (SELECT id FROM messages WHERE sender_id = ANY($1::uuid[]) OR receiver_id = ANY($1::uuid[]))",
        [ids],
      );
      await pool.query("DELETE FROM messages WHERE sender_id = ANY($1::uuid[]) OR receiver_id = ANY($1::uuid[])", [ids]);
      await pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [ids]);
    }
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  });

  test("GET /health returns ok", async () => {
    const res = await requestJson("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  test("registers users, encrypts PII in DB, and supports login", async () => {
    const regAlice = await requestJson("/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: alice.email,
        password: alice.password,
        phone_number: alice.phone_number,
        display_name: alice.display_name,
      }),
    });
    expect(regAlice.status).toBe(201);
    alice.token = regAlice.body.token;
    alice.id = regAlice.body.user.id;

    const regBob = await requestJson("/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: bob.email,
        password: bob.password,
        phone_number: bob.phone_number,
        display_name: bob.display_name,
      }),
    });
    expect(regBob.status).toBe(201);
    bob.token = regBob.body.token;
    bob.id = regBob.body.user.id;

    // Verify PII stored encrypted at rest in PostgreSQL
    const dbRow = await pool.query("SELECT phone_number, display_name FROM users WHERE id = $1", [alice.id]);
    expect(dbRow.rows[0].phone_number).toStartWith("enc:v1:");
    expect(dbRow.rows[0].display_name).toStartWith("enc:v1:");

    const badLogin = await requestJson("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: alice.email, password: "wrong-password" }),
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await requestJson("/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: alice.email, password: alice.password }),
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.user.id).toBe(alice.id);
  });

  test("uploads and looks up public keys", async () => {
    const putAlice = await requestJson("/users/me/public-key", {
      method: "PUT",
      headers: { "content-type": "application/json", Authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ public_key: alice.public_key }),
    });
    expect(putAlice.status).toBe(200);

    const putBob = await requestJson("/users/me/public-key", {
      method: "PUT",
      headers: { "content-type": "application/json", Authorization: `Bearer ${bob.token}` },
      body: JSON.stringify({ public_key: bob.public_key }),
    });
    expect(putBob.status).toBe(200);

    const lookup = await requestJson(`/users/by-phone/${encodeURIComponent(bob.phone_number)}/public-key`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(lookup.status).toBe(200);
    expect(lookup.body.id).toBe(bob.id);
    expect(lookup.body.public_key).toBe(bob.public_key);
  });

  test("submits messages idempotently, computes unread counts, and marks conversations read", async () => {
    const idempotencyKey = `itest-${randomUUID()}`;
    const payload = {
      sender: alice.phone_number,
      receiver: bob.phone_number,
      body_ciphertext: "ZmFrZS1jaXBoZXJ0ZXh0",
      encryption_iv: "ZmFrZS1pdg==",
      sender_key_fp: "ZmFrZS1mcA==",
    };

    const first = await requestJson("/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${alice.token}`,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
    expect(first.status).toBe(202);
    expect(first.body.status).toBe("queued");
    const messageId = first.body.id;

    // Duplicate submission with the same Idempotency-Key replays the original message
    const replay = await requestJson("/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${alice.token}`,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    });
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(messageId);

    // Outbox entry was recorded atomically
    const outbox = await pool.query("SELECT id FROM message_outbox WHERE payload->>'messageId' = $1", [messageId]);
    expect(outbox.rowCount).toBe(1);

    // Bob sees Alice in GET /users with unread_count = 1 and encrypted preview data
    const bobUsersBefore = await requestJson("/users", {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    expect(bobUsersBefore.status).toBe(200);
    const aliceRowBefore = (bobUsersBefore.body as Array<Record<string, unknown>>).find((u) => u.id === alice.id);
    expect(aliceRowBefore).toBeDefined();
    expect(aliceRowBefore?.unread_count).toBe(1);
    expect(aliceRowBefore?.last_message_ciphertext).toBe("ZmFrZS1jaXBoZXJ0ZXh0");
    expect(aliceRowBefore?.public_key).toBe(alice.public_key);

    // Alice marks nothing unread for her own outgoing message
    const aliceUsers = await requestJson("/users", {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    const bobRow = (aliceUsers.body as Array<Record<string, unknown>>).find((u) => u.id === bob.id);
    expect(bobRow?.unread_count).toBe(0);

    // Bob reads the conversation -> unread_count resets to 0 in PostgreSQL
    const markRead = await requestJson(`/conversations/${alice.id}/read`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    expect(markRead.status).toBe(200);
    expect(markRead.body.ok).toBe(true);

    const bobUsersAfter = await requestJson("/users", {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    const aliceRowAfter = (bobUsersAfter.body as Array<Record<string, unknown>>).find((u) => u.id === alice.id);
    expect(aliceRowAfter?.unread_count).toBe(0);
  });
});
