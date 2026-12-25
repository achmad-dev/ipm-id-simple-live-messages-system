# Functional & Non-Functional Requirements

## Functional requirements

- **FR-0 Service stack:** API uses Express with TypeScript on Bun and Drizzle/PostgreSQL, worker uses NestJS with TypeScript on Bun, frontend uses React with Tailwind and Bun tooling, and media processing uses Rust with Axum.

- **FR-1 Authentication and users:** Select authentication through `AUTH_PROVIDER=local|supabase`. Local mode provides email/password registration and login backed by PostgreSQL password hashes and signed JWTs, with no external auth dependency. Supabase mode uses Supabase Auth in the frontend and API-side JWT verification. Maintain application `users` profiles; in Supabase mode, `users.id` matches `auth.users.id`. In local mode, the application creates the UUID and associates it with the local credential record.
- **FR-2 Public key lookup:** Provide an authenticated API operation to retrieve a receiver's public key by phone number for client-side encryption.
- **FR-3 Message submission:** `POST /messages` accepts sender/receiver phone numbers and encrypted fields `body_ciphertext`, `encryption_iv`, and `sender_key_fp`, plus an optional image. Resolve phone numbers to `users.id`; return message ID and initial `queued` status. Plaintext is never submitted to or processed by the server.
- **FR-4 Message listing:** `GET /messages?receiver=<phone_number>` resolves the phone number to `receiver_id` and returns matching messages, including encrypted content fields, status, and timestamps.
- **FR-5 Status lifecycle:** A message transitions from `queued` to `processing`, then to `sent` or `failed`. Persist status changes in `message_status_logs` and reject or ignore out-of-order transitions such as `sent` to `processing`.
- **FR-6 Asynchronous delivery:** API publishes accepted work to RabbitMQ. Worker consumes it, simulates delivery for 2–5 seconds, persists a valid outcome, and publishes `message.status_updated`.
- **FR-7 Live updates:** API consumes status events and broadcasts message updates through Socket.io to authorized frontend clients.
- **FR-8 Idempotent submission:** `Idempotency-Key` uses `pending` then `resolved` status. A key is reserved before work is accepted; resolution stores the message ID and `resolved_at`. Replays return the existing result, concurrent duplicate requests do not create duplicate messages, and expired keys may be reclaimed.
- **FR-9 Optional media processing:** Rust/Axum exposes `POST /process` to resize/compress an optional image (for example, maximum 800px WebP thumbnail). Media failure is handled gracefully and does not block text-only messages.
- **FR-10 Dashboard and key handling:** Frontend provides a send form, receiver-filtered list, and live status updates. Web Crypto performs client-side encryption/decryption. Private `CryptoKey` material is stored only in IndexedDB with `extractable: false` and never in localStorage, PostgreSQL, or Supabase.

## Non-functional requirements

- **NFR-1 Separation:** Each Node service uses `domain/`, `application/`, `infrastructure/`, and `presentation/` boundaries. Domain rules must not depend on network, database, or framework details.
- **NFR-2 E2EE privacy:** The browser encrypts before `POST /messages`; API, PostgreSQL message storage, logs, RabbitMQ, and worker handle ciphertext only. Store public keys only; never persist raw private keys server-side.
- **NFR-3 Safe transitions and idempotency:** Apply conditional status updates to prevent stale/out-of-order event overwrites. Consumers tolerate redelivery, and idempotency reservation/resolution is transactional.
- **NFR-4 Resilience:** RabbitMQ work uses bounded retry with backoff and a dead-letter queue for exhausted deliveries. Define acknowledgements and avoid acknowledging before durable state handling.
- **NFR-5 Observability:** Emit structured Pino logs with request/correlation and message IDs where available; do not log message content, ciphertext, keys, or secrets by default.
- **NFR-6 Errors and shutdown:** Validate inputs at boundaries and return consistent HTTP errors without leaking internals. Handle `SIGINT` and `SIGTERM` with graceful shutdown of HTTP/WebSocket servers, broker consumers/connections, and database/Redis clients.
- **NFR-7 Configuration and CORS:** Service URLs, credentials, ports, allowed origins, media limits, and Redis URL are environment-configurable. CORS allows explicitly configured frontend origins; cloud configuration must not require local-only hostnames.
- **NFR-8 Local readiness:** Docker Compose starts PostgreSQL, RabbitMQ with management UI, Redis, API, worker, media, and frontend with suitable health/dependency configuration. Media and Redis outages do not prevent core text messaging from starting.
- **NFR-9 Media isolation:** Media processing has bounded input size and resource use, and its failure is explicit and gracefully degradable.
- **NFR-10 Browser key lifecycle:** Generate/load private keys in IndexedDB with `extractable: false`. Incognito/private contexts may lose IndexedDB on close; MVP supports key regeneration; a manual encrypted backup export is a planned recovery improvement. Production key backup is passphrase-encrypted client-side before server storage.
- **NFR-11 Cloud portability:** Services use environment variables for deployment with Supabase Auth/PostgreSQL, CloudAMQP, Upstash Redis, and Render/Zeabur or equivalent.
- **NFR-12 Authentication strategy:** `AUTH_PROVIDER` selects one provider consistently. Compose defaults to `local`, so reviewer startup and email/password auth require no Supabase project or internet access. Cloud deployment sets `supabase`; never accept a token from one provider using the other provider's verifier. Store local password hashes with a suitable password hashing algorithm, never plaintext.
