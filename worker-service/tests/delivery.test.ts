import { afterEach, describe, expect, test } from "bun:test";
import { canTransition } from "../src/domain/delivery.js";
import { deliveryDelayMs, simulatedOutcome } from "../src/application/delivery-policy.js";

describe("worker delivery transitions", () => {
  test("allows queued -> processing -> sent/failed", () => {
    expect(canTransition("queued", "processing")).toBe(true);
    expect(canTransition("queued", "failed")).toBe(true);
    expect(canTransition("processing", "sent")).toBe(true);
    expect(canTransition("processing", "failed")).toBe(true);
  });

  test("blocks invalid backwards transitions", () => {
    expect(canTransition("sent", "processing")).toBe(false);
    expect(canTransition("failed", "sent")).toBe(false);
    expect(canTransition("queued", "sent")).toBe(false);
  });
});

describe("delivery policy", () => {
  const originalMin = process.env.DELIVERY_MIN_DELAY_MS;
  const originalMax = process.env.DELIVERY_MAX_DELAY_MS;

  afterEach(() => {
    if (originalMin === undefined) delete process.env.DELIVERY_MIN_DELAY_MS;
    else process.env.DELIVERY_MIN_DELAY_MS = originalMin;
    if (originalMax === undefined) delete process.env.DELIVERY_MAX_DELAY_MS;
    else process.env.DELIVERY_MAX_DELAY_MS = originalMax;
  });

  test("keeps delivery delay within configured bounds", () => {
    process.env.DELIVERY_MIN_DELAY_MS = "100";
    process.env.DELIVERY_MAX_DELAY_MS = "250";
    for (let i = 0; i < 20; i += 1) {
      const delay = deliveryDelayMs();
      expect(delay).toBeGreaterThanOrEqual(100);
      expect(delay).toBeLessThanOrEqual(250);
    }
  });

  test("simulatedOutcome returns only sent or failed", () => {
    for (let i = 0; i < 20; i += 1) {
      expect(["sent", "failed"]).toContain(simulatedOutcome());
    }
  });
});
