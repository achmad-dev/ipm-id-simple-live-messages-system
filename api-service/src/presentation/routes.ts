import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { pool } from "../infrastructure/database.js";
import { login, register, verifyToken, verifyRefreshToken, signLocalToken, signLocalRefreshToken, getIdentityById, type Identity } from "../infrastructure/auth.js";
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE, clearAuthCookies, getCookie, setAuthCookies } from "../infrastructure/cookies.js";
import { submitMessage } from "../application/messages.js";
import { logger } from "../infrastructure/logger.js";
import { decryptPrivate, encryptPrivate, privateLookup } from "../infrastructure/private-data.js";
import { getAttachment } from "../infrastructure/storage.js";

export interface AuthRequest extends Request { identity?: Identity }
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: Number(process.env.MAX_IMAGE_BYTES ?? 10485760), files: 1 } });
const router = Router();

function extractAccessToken(req: Request): string | undefined {
  return getCookie(req, ACCESS_TOKEN_COOKIE) ?? req.headers.authorization?.replace(/^Bearer\s+/i, "");
}

function authenticate(req: AuthRequest, res: Response, next: NextFunction): void {
  const token = extractAccessToken(req);
  if (!token) { res.status(401).json({ error: "Authentication required" }); return; }
  try { req.identity = verifyToken(token); next(); }
  catch { res.status(401).json({ error: "Invalid or expired token" }); }
}

const registerSchema = z.object({ email: z.string().email(), password: z.string().min(8), phone_number: z.string().min(3).max(32), display_name: z.string().min(1).max(120) });
router.post("/auth/register", async (req, res, next) => {
  try {
    if ((process.env.AUTH_PROVIDER ?? "local") !== "local") return res.status(404).json({ error: "Local authentication is disabled" });
    const input = registerSchema.parse(req.body);
    const result = await register(input.email, input.password, input.phone_number, input.display_name);
    setAuthCookies(res, result.token, result.refreshToken);
    return res.status(201).json({ token: result.token, user: result.identity });
  } catch (error) { return next(error); }
});
router.post("/auth/login", async (req, res, next) => {
  try {
    if ((process.env.AUTH_PROVIDER ?? "local") !== "local") return res.status(404).json({ error: "Use Supabase Auth" });
    const input = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const result = await login(input.email, input.password);
    if (!result) {
      logger.warn({ event: "auth.login_failed", provider: "local" }, "local login rejected");
      return res.status(401).json({ error: "Invalid email or password" });
    }
    setAuthCookies(res, result.token, result.refreshToken);
    return res.json({ token: result.token, user: result.identity });
  } catch (error) { return next(error); }
});

router.post("/auth/refresh", async (req, res) => {
  try {
    if ((process.env.AUTH_PROVIDER ?? "local") !== "local") {
      return res.status(400).json({ error: "Use Supabase session refresh" });
    }
    const refreshToken = getCookie(req, REFRESH_TOKEN_COOKIE);
    if (!refreshToken) return res.status(401).json({ error: "Refresh token required" });
    const claims = verifyRefreshToken(refreshToken);
    const user = await getIdentityById(claims.id);
    if (!user) return res.status(401).json({ error: "User not found" });
    const nextAccessToken = signLocalToken(user);
    const nextRefreshToken = signLocalRefreshToken(user);
    setAuthCookies(res, nextAccessToken, nextRefreshToken);
    return res.json({ ok: true, user });
  } catch {
    clearAuthCookies(res);
    return res.status(401).json({ error: "Invalid or expired refresh token" });
  }
});

router.get("/auth/me", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const profile = await getIdentityById(req.identity!.id);
    if (!profile) return res.status(404).json({ error: "User not found" });
    return res.json({
      user: {
        id: profile.id,
        email: profile.email ?? req.identity!.email ?? "",
        phoneNumber: profile.phoneNumber ?? req.identity!.phoneNumber,
        displayName: profile.displayName ?? req.identity!.displayName,
      },
    });
  } catch (error) { return next(error); }
});

router.post("/auth/logout", (_req, res) => {
  clearAuthCookies(res);
  return res.json({ ok: true });
});

router.post("/auth/sync", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ phone_number: z.string().min(3).max(32), display_name: z.string().min(1).max(120), refresh_token: z.string().optional() }).parse(req.body);
    await pool.query(`INSERT INTO users (id,phone_number,phone_number_hash,display_name) VALUES ($1,$2,$3,$4)
      ON CONFLICT (id) DO UPDATE SET phone_number=EXCLUDED.phone_number,phone_number_hash=EXCLUDED.phone_number_hash,display_name=EXCLUDED.display_name`, [req.identity!.id,encryptPrivate(input.phone_number),privateLookup(input.phone_number),encryptPrivate(input.display_name)]);
    const accessToken = extractAccessToken(req);
    if (accessToken) setAuthCookies(res, accessToken, input.refresh_token);
    return res.json({ id: req.identity!.id, phone_number: input.phone_number, display_name: input.display_name });
  } catch (error) { return next(error); }
});

router.get("/users", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const result = await pool.query(`
      SELECT
        u.id,
        u.display_name,
        u.phone_number,
        u.public_key,
        (u.public_key IS NOT NULL) AS has_public_key,
        last_msg.id AS last_message_id,
        last_msg.created_at AS last_message_at,
        last_msg.status AS last_message_status,
        last_msg.sender_id AS last_message_sender_id,
        last_msg.body_ciphertext AS last_message_ciphertext,
        last_msg.encryption_iv AS last_message_iv,
        last_msg.has_attachment AS last_message_has_attachment,
        COALESCE((
          SELECT COUNT(*)::int
          FROM messages m
          WHERE m.sender_id = u.id
            AND m.receiver_id = $1
            AND m.created_at > COALESCE(cr.last_read_at, '-infinity'::timestamptz)
        ), 0) AS unread_count
      FROM users u
      LEFT JOIN conversation_reads cr
        ON cr.user_id = $1 AND cr.peer_id = u.id
      LEFT JOIN LATERAL (
        SELECT
          m.id,
          m.created_at,
          m.status,
          m.sender_id,
          m.body_ciphertext,
          m.encryption_iv,
          EXISTS (SELECT 1 FROM media_attachments media WHERE media.message_id = m.id) AS has_attachment
        FROM messages m
        WHERE (m.sender_id = $1 AND m.receiver_id = u.id)
           OR (m.sender_id = u.id AND m.receiver_id = $1)
        ORDER BY m.created_at DESC
        LIMIT 1
      ) last_msg ON true
      WHERE u.id <> $1
      ORDER BY last_msg.created_at DESC NULLS LAST, u.created_at DESC
    `, [req.identity!.id]);
    return res.json(result.rows.map((row) => ({
      id: row.id,
      display_name: row.display_name ? decryptPrivate(row.display_name) : "",
      phone_number: row.phone_number ? decryptPrivate(row.phone_number) : "",
      public_key: row.public_key ?? null,
      has_public_key: Boolean(row.has_public_key),
      last_message_id: row.last_message_id ?? null,
      last_message_at: row.last_message_at ?? null,
      last_message_status: row.last_message_status ?? null,
      last_message_sender_id: row.last_message_sender_id ?? null,
      last_message_ciphertext: row.last_message_ciphertext ?? null,
      last_message_iv: row.last_message_iv ?? null,
      last_message_has_attachment: Boolean(row.last_message_has_attachment),
      unread_count: Number(row.unread_count ?? 0),
    })));
  } catch (error) { return next(error); }
});

router.put("/conversations/:peerId/read", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const peerId = z.string().uuid().parse(req.params.peerId);
    const result = await pool.query(`
      INSERT INTO conversation_reads (user_id, peer_id, last_read_at)
      VALUES (
        $1,
        $2,
        GREATEST(
          now(),
          COALESCE((SELECT MAX(created_at) FROM messages WHERE sender_id = $2 AND receiver_id = $1), '-infinity'::timestamptz)
        )
      )
      ON CONFLICT (user_id, peer_id)
      DO UPDATE SET last_read_at = GREATEST(conversation_reads.last_read_at, EXCLUDED.last_read_at)
      RETURNING last_read_at
    `, [req.identity!.id, peerId]);
    return res.json({ ok: true, last_read_at: result.rows[0].last_read_at });
  } catch (error) { return next(error); }
});

router.get("/users/by-phone/:phone/public-key", authenticate, async (req, res, next) => {
  try {
    const phone = z.string().min(3).max(32).parse(req.params.phone);
    const result = await pool.query("SELECT id,public_key FROM users WHERE phone_number_hash=$1", [privateLookup(phone)]);
    if (!result.rowCount) return res.status(404).json({ error: "User not found" });
    if (!result.rows[0].public_key) return res.status(409).json({ error: "Receiver has not set up encryption" });
    return res.json({ id: result.rows[0].id, public_key: result.rows[0].public_key });
  } catch (error) { return next(error); }
});
router.put("/users/me/public-key", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { public_key } = z.object({ public_key: z.string().min(1).max(2048) }).parse(req.body);
    await pool.query("UPDATE users SET public_key=$2 WHERE id=$1", [req.identity!.id,public_key]);
    return res.json({ ok: true });
  } catch (error) { return next(error); }
});

router.post("/messages", authenticate, upload.single("image"), async (req: AuthRequest, res, next) => {
  try {
    const input = z.object({ sender: z.string().min(3).max(32), receiver: z.string().min(3).max(32), body_ciphertext: z.string().min(1), encryption_iv: z.string().min(1), sender_key_fp: z.string().min(1) }).parse(req.body);
    const key = req.header("Idempotency-Key");
    if (!key) return res.status(400).json({ error: "Idempotency-Key header is required" });
    const sender = await pool.query("SELECT phone_number FROM users WHERE id=$1", [req.identity!.id]);
    if (!sender.rowCount || decryptPrivate(sender.rows[0].phone_number) !== input.sender) return res.status(403).json({ error: "Sender phone does not match authenticated user" });
    const result = await submitMessage({ senderId: req.identity!.id, receiverPhone: input.receiver, bodyCiphertext: input.body_ciphertext, encryptionIv: input.encryption_iv, senderKeyFp: input.sender_key_fp, idempotencyKey: key,
      attachment: req.file ? { bytes: req.file.buffer, contentType: req.file.mimetype } : undefined });
    return res.status(result.replay ? 200 : 202).json({ id: result.id, status: result.status });
  } catch (error) { return next(error); }
});

router.get("/messages/:messageId/attachment", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const messageId = z.string().uuid().parse(req.params.messageId);
    const result = await pool.query(`
      SELECT ma.storage_key, ma.content_type
      FROM media_attachments ma
      JOIN messages m ON m.id = ma.message_id
      WHERE m.id = $1 AND (m.sender_id = $2 OR m.receiver_id = $2)
      LIMIT 1
    `, [messageId, req.identity!.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Attachment not found" });
    const row = result.rows[0] as { storage_key: string; content_type: string };
    if (row.storage_key.startsWith("data:")) {
      const comma = row.storage_key.indexOf(",");
      const bytes = Buffer.from(row.storage_key.slice(comma + 1), "base64");
      res.setHeader("Content-Type", row.content_type || "image/webp");
      res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
      return res.send(bytes);
    }
    const object = await getAttachment(row.storage_key);
    res.setHeader("Content-Type", object.contentType);
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    return res.send(object.bytes);
  } catch (error) { return next(error); }
});

router.get("/messages", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const receiverPhone = z.string().min(3).parse(req.query.receiver);
    const receiver = await pool.query("SELECT id FROM users WHERE phone_number_hash=$1", [privateLookup(receiverPhone)]);
    if (!receiver.rowCount) return res.json([]);
    const result = await pool.query(`SELECT m.id,m.sender_id,m.receiver_id,m.body_ciphertext,m.encryption_iv,m.sender_key_fp,m.status,m.created_at,m.updated_at,
      sender.public_key AS sender_public_key, receiver.public_key AS receiver_public_key, sender.phone_number AS sender_phone, receiver.phone_number AS receiver,
      (SELECT storage_key FROM media_attachments media WHERE media.message_id=m.id LIMIT 1) AS attachment_key
      FROM messages m JOIN users sender ON sender.id=m.sender_id JOIN users receiver ON receiver.id=m.receiver_id
      WHERE (m.receiver_id=$1 AND m.sender_id=$2) OR (m.sender_id=$1 AND m.receiver_id=$2)
      ORDER BY m.created_at DESC LIMIT 100`, [receiver.rows[0].id,req.identity!.id]);
    return res.json(result.rows.map((row) => {
      const attachmentKey = row.attachment_key as string | null;
      const isLegacyDataUri = Boolean(attachmentKey && attachmentKey.startsWith("data:"));
      return {
        ...row,
        sender_phone: decryptPrivate(row.sender_phone),
        receiver: decryptPrivate(row.receiver),
        attachment_url: attachmentKey && !isLegacyDataUri ? `/messages/${row.id}/attachment` : undefined,
        attachment_data: isLegacyDataUri ? attachmentKey : undefined,
      };
    }));
  } catch (error) { return next(error); }
});
router.get("/health", (_req,res) => res.json({ status: "ok" }));
export default router;
