import type { NextFunction, Request, Response } from "express";
import { logger } from "../infrastructure/logger.js";
import { checkRateLimit } from "../infrastructure/redis.js";

export interface RateLimiterOptions {
  prefix: string;
  max: number;
  windowSeconds: number;
  keyBy?: (req: Request) => string;
}

export function createRateLimiter(options: RateLimiterOptions) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const identity = (req as Request & { identity?: { id: string } }).identity;
    const keyPart = options.keyBy
      ? options.keyBy(req)
      : identity?.id ?? req.ip ?? "unknown";
    const redisKey = `rl:${options.prefix}:${keyPart}`;
    const result = await checkRateLimit(redisKey, options.max, options.windowSeconds);

    res.setHeader("X-RateLimit-Limit", String(options.max));
    res.setHeader("X-RateLimit-Remaining", String(result.remaining));

    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
      logger.warn(
        {
          event: "rate_limit.exceeded",
          limiter: options.prefix,
          requestId: res.locals.requestId,
        },
        "rate limit exceeded",
      );
      res.status(429).json({
        error: "Too many requests. Please try again later.",
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    next();
  };
}
