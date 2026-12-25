# Product Requirements Document

## Problem
Messaging integrations need to accept outbound messages quickly while delivery happens asynchronously. Users need a clear way to see each message move from queued to its final delivery state, and message contents should remain private from backend services.

## Goals
- Provide a small, runnable messaging platform with a clear TypeScript full stack.
- Support interchangeable authentication providers: local email/password auth for offline review and Supabase Auth for deployment, both mapped to application users.
- Encrypt message text in the browser before submission; keep private keys in the user's browser.
- Persist encrypted outbound messages and process delivery asynchronously through RabbitMQ.
- Show message status changes in real time over Socket.io.
- Keep optional image processing isolated and gracefully degradable.
- Demonstrate maintainable DDD-style boundaries and local Docker setup.

## Scope

### In scope
- Authenticate with local email/password in Docker Compose or Supabase Auth in deployment; resolve both to application profiles.
- Let any registered platform user send an encrypted message to any other registered user by phone number, with an optional image attachment.
- List conversations by selecting any user from the left directory panel (or via `GET /messages?receiver=<phone_number>`) and expose encrypted fields to the sender and recipient only.
- Track per-conversation unread counts in PostgreSQL (`conversation_reads`) and show WhatsApp-style unread notification badges and client-decrypted last-message previews.
- Track `queued`, `processing`, `sent`, and `failed` states with status history.
- Make submission idempotent using a pending/resolved key lifecycle.
- Process delivery asynchronously and broadcast status changes over WebSocket.
- Optionally resize/compress an attached image through a Rust media service at `POST /process`.
- Use optional Redis for caching, rate limiting, and future Socket.io horizontal scaling.
- Configure services with environment variables and run the stack locally.

### Out of scope
- Integration with WhatsApp, Meta, SMS, or real carrier delivery.
- Server-side message decryption or storage of raw private keys.
- Production-grade media storage/CDN, malware scanning, and advanced image editing.
- Guaranteed exactly-once external delivery or multi-region deployment.
- WebRTC calls in the initial product.

## High-level user flows
1. In local mode, two demo accounts are seeded automatically; users can also register. Any authenticated platform user can message another registered user. User authenticates through the configured provider: local email/password with a PostgreSQL password hash for the reviewer stack, or Supabase Auth for deployment. Both modes resolve to an application user ID.
2. Browser creates or loads a non-extractable private key from IndexedDB and obtains the receiver's public key from the API.
3. Browser encrypts the message using Web Crypto and submits ciphertext, IV/nonce, sender key fingerprint, receiver phone number, and optional image.
4. API resolves phone numbers to user IDs, records a queued message and pending/resolved idempotency lifecycle, then enqueues work. The API and broker see ciphertext only.
5. Worker marks the message processing, simulates delivery for 2–5 seconds, safely records sent or failed, and emits a status event.
6. API consumes status events and broadcasts updates to connected dashboards over Socket.io; the client decrypts messages only when it has the appropriate key material.
7. If an image is attached, the API may request preprocessing from the Rust media service. If media processing is unavailable, text messaging continues and image failure is surfaced according to the request outcome policy.
