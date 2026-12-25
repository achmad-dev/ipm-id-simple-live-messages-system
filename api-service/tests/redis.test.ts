import { afterEach, describe, expect, test } from "bun:test";
import {
  checkRateLimit,
  deleteCache,
  getCache,
  setCache,
  setRedisClientForTest,
  type RedisLike,
} from "../src/infrastructure/redis.js";

function createFakeRedis(): RedisLike {
  const store = new Map<string, string>();
  const counters = new Map<string, number>();
  const ttls = new Map<string, number>();

  return {
    isOpen: true,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
      return "OK";
    },
    async del(key) {
      const keys = Array.isArray(key) ? key : [key];
      let removed = 0;
      for (const k of keys) {
        if (store.delete(k)) removed += 1;
      }
      return removed;
    },
    async incr(key) {
      const next = (counters.get(key) ?? 0) + 1;
      counters.set(key, next);
      return next;
    },
    async expire(key, seconds) {
      ttls.set(key, seconds);
      return 1;
    },
    async ttl(key) {
      return ttls.get(key) ?? -1;
    },
    async quit() {
      return "OK";
    },
  };
}

describe("Redis cache & rate limit helpers", () => {
  afterEach(() => {
    setRedisClientForTest(undefined);
  });

  test("fails open when Redis is not connected", async () => {
    setRedisClientForTest(undefined);
    expect(await getCache("pubkey:abc")).toBeNull();
    await setCache("pubkey:abc", { id: "1" }, 300);
    await deleteCache("pubkey:abc");

    const limit = await checkRateLimit("rl:auth:127.0.0.1", 10, 60);
    expect(limit).toEqual({ allowed: true, remaining: 10, retryAfterSeconds: 0 });
  });

  test("caches, reads, and deletes JSON values", async () => {
    setRedisClientForTest(createFakeRedis());
    await setCache("pubkey:hash1", { id: "u1", public_key: "{\"kty\":\"EC\"}" }, 300);
    expect(await getCache<{ id: string; public_key: string }>("pubkey:hash1")).toEqual({
      id: "u1",
      public_key: "{\"kty\":\"EC\"}",
    });

    await deleteCache("pubkey:hash1");
    expect(await getCache("pubkey:hash1")).toBeNull();
  });

  test("enforces fixed-window rate limits and reports retryAfterSeconds", async () => {
    setRedisClientForTest(createFakeRedis());
    const first = await checkRateLimit("rl:auth:1.2.3.4", 2, 60);
    const second = await checkRateLimit("rl:auth:1.2.3.4", 2, 60);
    const third = await checkRateLimit("rl:auth:1.2.3.4", 2, 60);

    expect(first).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 0 });
    expect(second).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 0 });
    expect(third).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 60 });
  });
});
