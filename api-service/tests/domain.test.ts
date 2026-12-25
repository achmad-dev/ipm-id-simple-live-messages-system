import { describe, expect, test } from "bun:test";
import { canTransition, messageStatuses } from "../src/domain/message.js";
import { decryptPrivate, encryptPrivate, privateLookup } from "../src/infrastructure/private-data.js";

describe("message status state machine", () => {
  test("allows valid lifecycle transitions", () => {
    expect(canTransition("queued", "processing")).toBe(true);
    expect(canTransition("queued", "failed")).toBe(true);
    expect(canTransition("processing", "sent")).toBe(true);
    expect(canTransition("processing", "failed")).toBe(true);
  });

  test("rejects skipping or regressing from terminal states", () => {
    expect(canTransition("queued", "sent")).toBe(false);
    expect(canTransition("sent", "processing")).toBe(false);
    expect(canTransition("sent", "queued")).toBe(false);
    expect(canTransition("sent", "failed")).toBe(false);
    expect(canTransition("failed", "sent")).toBe(false);
    expect(canTransition("failed", "processing")).toBe(false);
  });

  test("defines the four expected statuses", () => {
    expect(messageStatuses).toEqual(["queued", "processing", "sent", "failed"]);
  });
});

describe("private-data encryption helpers", () => {
  test("encrypts and decrypts values with AES-256-GCM", () => {
    const plaintext = "+6281234567890";
    const first = encryptPrivate(plaintext);
    const second = encryptPrivate(plaintext);

    expect(first.startsWith("enc:v1:")).toBe(true);
    expect(first).not.toBe(plaintext);
    expect(first).not.toBe(second); // random IV per write
    expect(decryptPrivate(first)).toBe(plaintext);
    expect(decryptPrivate(second)).toBe(plaintext);
  });

  test("passes through legacy unencrypted strings", () => {
    expect(decryptPrivate("legacy-value")).toBe("legacy-value");
  });

  test("produces deterministic normalized lookup hashes", () => {
    const a = privateLookup("  Alice@Example.com ");
    const b = privateLookup("alice@example.com");
    const c = privateLookup("bob@example.com");

    expect(a).toHaveLength(64);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
