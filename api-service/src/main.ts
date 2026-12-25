import "dotenv/config";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { createClient } from "redis";
import routes from "./presentation/routes.js";
import { initializeDatabase, pool } from "./infrastructure/database.js";
import { closeBroker, connectBroker } from "./infrastructure/broker.js";
import { logger } from "./infrastructure/logger.js";
import { verifyToken } from "./infrastructure/auth.js";
import { ACCESS_TOKEN_COOKIE, parseCookies } from "./infrastructure/cookies.js";
import { drainOutbox } from "./services/outbox.service.js";
import { seedLocalAccounts } from "./infrastructure/local-seed.js";

const app = express();
const allowedOrigins = (process.env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((value) => value.trim());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use((req, res, next) => {
  const requestId = req.header("x-request-id") || randomUUID();
  res.setHeader("x-request-id", requestId);
  res.locals.requestId = requestId;
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(routes);
const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const code = (error as { code?: string }).code;
  const status = Number((error as { statusCode?: number }).statusCode)
    || (error instanceof Error && error.name === "ZodError" ? 400 : 0)
    || (code === "LIMIT_FILE_SIZE" ? 413 : 0)
    || (code === "23505" ? 409 : 0)
    || 500;
  logger.error({ err: error, status, requestId: res.locals.requestId }, "request failed");
  res.status(status).json({ error: status >= 500 ? "Internal server error" : error.message });
};
app.use(errorHandler);

const server = createServer(app);
const io = new Server(server, { cors: { origin: allowedOrigins, credentials: true } });
io.use((socket, next) => {
  try {
    const cookieToken = parseCookies(socket.handshake.headers.cookie)[ACCESS_TOKEN_COOKIE];
    const token = cookieToken ?? (typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : undefined);
    if (!token) throw new Error("Unauthorized");
    socket.data.identity = verifyToken(token);
    next();
  } catch {
    next(new Error("Unauthorized"));
  }
});
io.on("connection", (socket) => {
  const identity = socket.data.identity as { id: string };
  socket.join(`user:${identity.id}`);
});

let redis: ReturnType<typeof createClient> | undefined;
let outboxTimer: NodeJS.Timeout | undefined;
async function start(): Promise<void> {
  await initializeDatabase();
  await seedLocalAccounts();
  const channel = await connectBroker();
  if (process.env.REDIS_URL) {
    try {
      redis = createClient({ url: process.env.REDIS_URL, socket: { connectTimeout: 1000, reconnectStrategy: () => false } });
      redis.on("error", (error) => logger.warn({ error }, "optional Redis unavailable"));
      await redis.connect();
      logger.info("optional Redis connected");
    } catch (error) { logger.warn({ error }, "continuing without optional Redis"); redis = undefined; }
  }
  await drainOutbox();
  outboxTimer = setInterval(() => void drainOutbox(), 1500);
  await channel.consume("message.status.api", (message) => {
    if (!message) return;
    try {
      const event = JSON.parse(message.content.toString()) as { messageId: string; receiverId?: string; senderId?: string; status: string };
      if (event.receiverId) io.to(`user:${event.receiverId}`).emit("message.status_updated", event);
      if (event.senderId) io.to(`user:${event.senderId}`).emit("message.status_updated", event);
      channel.ack(message);
    } catch (error) { logger.error({ error }, "invalid status event"); channel.nack(message, false, false); }
  });
  const port = Number(process.env.PORT ?? 3001);
  await new Promise<void>((resolve) => server.listen(port, "0.0.0.0", resolve));
  logger.info({ port }, "API service listening");
}

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  if (outboxTimer) clearInterval(outboxTimer);
  io.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (redis?.isOpen) await redis.quit();
  await closeBroker();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
start().catch((error) => { logger.fatal({ error }, "API failed to start"); process.exit(1); });
