import { Router, type Request, type Response, type NextFunction } from "express";
import multer from "multer";
import { z } from "zod";
import {
  login,
  register,
  verifyToken,
  verifyRefreshToken,
  signLocalToken,
  signLocalRefreshToken,
  getIdentityById,
  type Identity,
} from "../infrastructure/auth.js";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
  clearAuthCookies,
  getCookie,
  setAuthCookies,
} from "../infrastructure/cookies.js";
import { logger } from "../infrastructure/logger.js";
import { supabaseRefresh, supabaseSignIn, supabaseSignUp } from "../infrastructure/supabase-auth.js";
import { messageService } from "../services/message.service.js";
import { userService } from "../services/user.service.js";
import { createRateLimiter } from "./rate-limit.js";

export interface AuthRequest extends Request {
  identity?: Identity;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(process.env.MAX_IMAGE_BYTES ?? 10485760), files: 1 },
});
const router = Router();

const generalRateLimit = createRateLimiter({
  prefix: "general",
  max: Number(process.env.RATE_LIMIT_GENERAL_MAX ?? 120),
  windowSeconds: 60,
  keyBy: (req) => req.ip ?? "unknown",
});

const authRateLimit = createRateLimiter({
  prefix: "auth",
  max: Number(process.env.RATE_LIMIT_AUTH_MAX ?? 10),
  windowSeconds: 60,
  keyBy: (req) => req.ip ?? "unknown",
});

const messageRateLimit = createRateLimiter({
  prefix: "messages",
  max: Number(process.env.RATE_LIMIT_MESSAGE_MAX ?? 30),
  windowSeconds: 60,
});

router.use((req, res, next) => {
  if (req.path === "/health") return next();
  return generalRateLimit(req, res, next);
});

function extractAccessToken(req: Request): string | undefined {
  return getCookie(req, ACCESS_TOKEN_COOKIE) ?? req.headers.authorization?.replace(/^Bearer\s+/i, "");
}

async function authenticate(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const token = extractAccessToken(req);
  if (!token) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  try {
    req.identity = await verifyToken(token);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  phone_number: z.string().min(3).max(32),
  display_name: z.string().min(1).max(120),
});

router.post("/auth/register", authRateLimit, async (req, res, next) => {
  try {
    const input = registerSchema.parse(req.body);
    if ((process.env.AUTH_PROVIDER ?? "local") === "supabase") {
      const result = await supabaseSignUp(
        input.email,
        input.password,
        input.phone_number,
        input.display_name,
      );
      if (!result.session) {
        return res.status(202).json({
          pendingConfirmation: true,
          message: "Check your email to confirm the account, then sign in.",
        });
      }
      await userService.syncProfile(result.user.id, input.phone_number, input.display_name);
      setAuthCookies(res, result.session.accessToken, result.session.refreshToken);
      return res.status(201).json({ user: result.user });
    }
    const result = await register(input.email, input.password, input.phone_number, input.display_name);
    setAuthCookies(res, result.token, result.refreshToken);
    return res.status(201).json({ token: result.token, user: result.identity });
  } catch (error) {
    return next(error);
  }
});

router.post("/auth/login", authRateLimit, async (req, res, next) => {
  try {
    const input = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    if ((process.env.AUTH_PROVIDER ?? "local") === "supabase") {
      const session = await supabaseSignIn(input.email, input.password);
      await userService.syncProfile(
        session.user.id,
        session.user.phoneNumber ?? "",
        session.user.displayName ?? session.user.email,
      );
      setAuthCookies(res, session.accessToken, session.refreshToken);
      return res.json({ user: session.user });
    }
    const result = await login(input.email, input.password);
    if (!result) {
      logger.warn({ event: "auth.login_failed", provider: "local" }, "local login rejected");
      return res.status(401).json({ error: "Invalid email or password" });
    }
    setAuthCookies(res, result.token, result.refreshToken);
    return res.json({ token: result.token, user: result.identity });
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 401) {
      logger.warn({ event: "auth.login_failed", provider: process.env.AUTH_PROVIDER ?? "local" }, "login rejected");
    }
    return next(error);
  }
});

router.post("/auth/refresh", authRateLimit, async (req, res) => {
  try {
    const refreshToken = getCookie(req, REFRESH_TOKEN_COOKIE);
    if (!refreshToken) return res.status(401).json({ error: "Refresh token required" });
    if ((process.env.AUTH_PROVIDER ?? "local") === "supabase") {
      const session = await supabaseRefresh(refreshToken);
      setAuthCookies(res, session.accessToken, session.refreshToken);
      return res.json({ ok: true, user: session.user });
    }
    const claims = verifyRefreshToken(refreshToken);
    const user = await getIdentityById(claims.id);
    if (!user) return res.status(401).json({ error: "User not found" });
    setAuthCookies(res, signLocalToken(user), signLocalRefreshToken(user));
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
  } catch (error) {
    return next(error);
  }
});

router.post("/auth/logout", (_req, res) => {
  clearAuthCookies(res);
  return res.json({ ok: true });
});

router.post("/auth/sync", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const input = z
      .object({
        phone_number: z.string().min(3).max(32),
        display_name: z.string().min(1).max(120),
        refresh_token: z.string().optional(),
      })
      .parse(req.body);
    const profile = await userService.syncProfile(
      req.identity!.id,
      input.phone_number,
      input.display_name,
    );
    const accessToken = extractAccessToken(req);
    if (accessToken) setAuthCookies(res, accessToken, input.refresh_token);
    return res.json(profile);
  } catch (error) {
    return next(error);
  }
});

router.get("/users", authenticate, async (req: AuthRequest, res, next) => {
  try {
    return res.json(await userService.listDirectoryUsers(req.identity!.id));
  } catch (error) {
    return next(error);
  }
});

router.put("/conversations/:peerId/read", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const peerId = z.string().uuid().parse(req.params.peerId);
    return res.json(await userService.markConversationRead(req.identity!.id, peerId));
  } catch (error) {
    return next(error);
  }
});

router.get("/users/by-phone/:phone/public-key", authenticate, async (req, res, next) => {
  try {
    const phone = z.string().min(3).max(32).parse(req.params.phone);
    return res.json(await userService.getPublicKeyByPhone(phone));
  } catch (error) {
    return next(error);
  }
});

router.put("/users/me/public-key", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { public_key } = z.object({ public_key: z.string().min(1).max(2048) }).parse(req.body);
    return res.json(await userService.updatePublicKey(req.identity!.id, public_key));
  } catch (error) {
    return next(error);
  }
});

router.post("/messages", authenticate, messageRateLimit, upload.single("image"), async (req: AuthRequest, res, next) => {
  try {
    const input = z
      .object({
        sender: z.string().min(3).max(32),
        receiver: z.string().min(3).max(32),
        body_ciphertext: z.string().min(1),
        encryption_iv: z.string().min(1),
        sender_key_fp: z.string().min(1),
      })
      .parse(req.body);
    const key = req.header("Idempotency-Key");
    if (!key) return res.status(400).json({ error: "Idempotency-Key header is required" });

    await userService.assertSenderPhoneMatches(req.identity!.id, input.sender);
    const result = await messageService.submitMessage({
      senderId: req.identity!.id,
      receiverPhone: input.receiver,
      bodyCiphertext: input.body_ciphertext,
      encryptionIv: input.encryption_iv,
      senderKeyFp: input.sender_key_fp,
      idempotencyKey: key,
      attachment: req.file ? { bytes: req.file.buffer, contentType: req.file.mimetype } : undefined,
    });
    return res.status(result.replay ? 200 : 202).json({ id: result.id, status: result.status });
  } catch (error) {
    return next(error);
  }
});

router.get("/messages/:messageId/attachment", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const messageId = z.string().uuid().parse(req.params.messageId);
    const object = await messageService.getMessageAttachment(req.identity!.id, messageId);
    res.setHeader("Content-Type", object.contentType);
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    return res.send(object.bytes);
  } catch (error) {
    return next(error);
  }
});

router.get("/messages", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const receiverPhone = z.string().min(3).parse(req.query.receiver);
    return res.json(await messageService.getConversationMessages(req.identity!.id, receiverPhone));
  } catch (error) {
    return next(error);
  }
});

router.get("/health", (_req, res) => res.json({ status: "ok" }));

export default router;
