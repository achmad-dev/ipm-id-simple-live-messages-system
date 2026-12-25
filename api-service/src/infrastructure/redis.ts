import { createClient } from "redis";
import { logger } from "./logger.js";

export type RedisLike = {
  isOpen: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: { EX?: number }): Promise<unknown>;
  del(key: string | string[]): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number | boolean>;
  ttl(key: string): Promise<number>;
  quit(): Promise<unknown>;
};

let client: RedisLike | undefined;

export async function connectRedis(): Promise<void> {
  const url = process.env.REDIS_URL;
  if (!url) return;
  try {
    const instance = createClient({
      url,
      socket: { connectTimeout: 2000, reconnectStrategy: () => false },
    });
    instance.on("error", (error) => logger.warn({ error }, "optional Redis unavailable"));
    await instance.connect();
    client = instance;
    logger.info("optional Redis connected");
  } catch (error) {
    logger.warn({ error }, "continuing without optional Redis");
    client = undefined;
  }
}

export async function closeRedis(): Promise<void> {
  if (client?.isOpen) {
    await client.quit().catch(() => undefined);
  }
  client = undefined;
}

export function setRedisClientForTest(mockClient?: RedisLike): void {
  client = mockClient;
}

export async function getCache<T>(key: string): Promise<T | null> {
  if (!client?.isOpen) return null;
  try {
    const raw = await client.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch (error) {
    logger.warn({ err: error, key }, "Redis cache get failed");
    return null;
  }
}

export async function setCache(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  if (!client?.isOpen) return;
  try {
    await client.set(key, JSON.stringify(value), { EX: ttlSeconds });
  } catch (error) {
    logger.warn({ err: error, key }, "Redis cache set failed");
  }
}

export async function deleteCache(...keys: string[]): Promise<void> {
  if (!client?.isOpen || keys.length === 0) return;
  try {
    await client.del(keys);
  } catch (error) {
    logger.warn({ err: error, keys }, "Redis cache delete failed");
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<RateLimitResult> {
  // Fail open if Redis is not configured or disconnected
  if (!client?.isOpen) {
    return { allowed: true, remaining: maxRequests, retryAfterSeconds: 0 };
  }
  try {
    const count = await client.incr(key);
    if (count === 1) {
      await client.expire(key, windowSeconds);
    }
    if (count > maxRequests) {
      const ttl = await client.ttl(key);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: ttl > 0 ? ttl : windowSeconds,
      };
    }
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - count),
      retryAfterSeconds: 0,
    };
  } catch (error) {
    logger.warn({ err: error, key }, "Redis rate limit check failed; allowing request");
    return { allowed: true, remaining: maxRequests, retryAfterSeconds: 0 };
  }
}
