# Architecture

## Database ERD

```mermaid
erDiagram
  users ||--o{ messages : sends
  users ||--o{ messages : receives
  users ||--o| local_auth_credentials : authenticates_with
  users ||--o{ conversation_reads : tracks_read_state
  messages ||--o| media_attachments : has
  messages ||--o{ message_status_logs : records
  messages o|..o{ idempotency_keys : resolves_to

  users {
    uuid id PK "Supabase auth.users.id in supabase mode; local UUID otherwise"
    text phone_number "AES-256-GCM ciphertext"
    char phone_number_hash UK "keyed HMAC lookup index"
    text display_name "AES-256-GCM ciphertext"
    text public_key "client-generated public key; no private keys"
    timestamptz created_at
  }
  local_auth_credentials {
    uuid user_id PK,FK "local mode only"
    text email "AES-256-GCM ciphertext"
    char email_hash UK "keyed HMAC lookup index"
    varchar password_hash "never plaintext"
    timestamptz created_at
  }
  messages {
    uuid id PK
    uuid sender_id FK
    uuid receiver_id FK
    text body_ciphertext "encrypted in frontend"
    varchar encryption_iv "AES-GCM IV/Nonce"
    varchar sender_key_fp "key fingerprint/agreement reference"
    varchar status "queued | processing | sent | failed"
    timestamptz created_at
    timestamptz updated_at
  }
  idempotency_keys {
    varchar key PK
    uuid message_id FK "nullable while pending"
    varchar status "pending | resolved"
    timestamptz resolved_at "nullable"
    timestamptz expires_at
    timestamptz created_at
  }
  message_status_logs {
    uuid id PK
    uuid message_id FK
    varchar status
    text detail
    timestamptz created_at
  }
  message_outbox {
    uuid id PK
    varchar routing_key
    jsonb payload
    timestamptz created_at
    timestamptz dispatched_at
  }
  media_attachments {
    uuid id PK
    uuid message_id FK
    varchar storage_key
    varchar content_type
    bigint size_bytes
    varchar processing_status
    timestamptz created_at
  }
  conversation_reads {
    uuid user_id PK,FK
    uuid peer_id PK,FK
    timestamptz last_read_at
  }
```

## Service topology

```mermaid
flowchart LR
  Auth[Local email password or Supabase Auth] -->|JWT identity| F[React frontend]
  F <-->|HTTP + Socket.io / ciphertext| A[API service]
  A <-->|SQL; provider-aware user profiles| DB[(PostgreSQL / Supabase)]
  A <-->|optional cache, rate limit, Socket.io adapter readiness| R[(Redis / Upstash)]
  A -->|message.send ciphertext| Q{{RabbitMQ message exchange}}
  Q --> W[NestJS worker service]
  W <-->|SQL status updates| DB
  W -->|message.status_updated| S{{RabbitMQ status exchange}}
  S --> A
  Q -. retries exhausted .-> DQ[(Delivery DLQ)]
  A -. optional POST /process .-> M[Rust media service]
  M -. processed image result .-> A
  F -. public key lookup and client-side Web Crypto .-> A
```

## End-to-end asynchronous flow

```mermaid
sequenceDiagram
  actor User
  participant UI as Frontend
  participant API as APIService
  participant DB as PostgreSQL
  participant MQ as RabbitMQ
  participant Media as MediaService
  participant Worker as WorkerService

  Note over UI,API: Auth uses local email/password in Compose or Supabase Auth in deployment
  User->>UI: Compose message for receiver phone number
  UI->>API: Request receiver public key
  API->>DB: Resolve phone number and read public key
  DB-->>API: Return public key
  API-->>UI: Return public key
  UI->>UI: Encrypt plaintext with Web Crypto AES-GCM
  opt Image supplied
    UI->>API: Submit image for processing
    API->>Media: POST process
    Media-->>API: Return processed image metadata
  end
  UI->>API: POST messages with ciphertext and idempotency key
  API->>DB: Reserve key and save queued message
  API->>DB: Resolve idempotency key with message ID
  API->>MQ: Publish ciphertext delivery work
  API-->>UI: Return message ID and queued status
  API-->>UI: Broadcast queued status over Socket.io
  MQ->>Worker: Deliver queued work
  Worker->>DB: Conditionally set processing status
  Worker->>MQ: Publish processing status event
  Worker->>Worker: Simulate delivery for 2 to 5 seconds
  Worker->>DB: Conditionally set sent or failed status
  Worker->>MQ: Publish final status event
  MQ->>API: Deliver status event
  API-->>UI: Broadcast status over Socket.io
  UI->>UI: Decrypt locally when matching private key is available
  UI-->>User: Display decrypted content and current status
```

## Runtime stack

The API is an Express application written entirely in TypeScript on Bun, using Drizzle schema definitions over PostgreSQL plus parameterized SQL for atomic message/outbox transactions. The worker is a NestJS TypeScript application on Bun. The browser client is a React single-page app built with Vite and Tailwind using Bun. Socket.io and Web Crypto run in the browser. Media processing is isolated in Rust with Axum.

## Optional observability profile

```mermaid
flowchart LR
  App[API, worker, media container logs] --> Vector[Vector docker_logs + VRL redaction]
  Vector --> Loki[(Loki)]
  Loki --> Grafana[Grafana dashboard + LogQL alert rules]
```

Run `docker compose --profile observability up` to start Vector, Loki, and Grafana; plain Compose startup does not start them. Vector reads Docker-compatible container logs, parses structured JSON, removes authorization, password, ciphertext, and IV fields, then sends the remaining events to Loki. The dashboard and Grafana-managed rules are provisioned from `observability/grafana/`. The pipeline is sink-oriented: a later CrowdSec or Wazuh output can be added to `observability/vector.toml` without changing application code. The opt-in Vector container needs access to the Docker-compatible engine socket; set `CONTAINER_ENGINE_SOCKET` for a rootless Podman socket. This is a local development configuration, with Loki filesystem storage and no authentication.

## Authentication modes

`AUTH_PROVIDER=local` is the Docker Compose default. The API owns local email/password registration and login, stores only password hashes in PostgreSQL, and issues a signed JWT for authenticated API and Socket.io access. This path works without a Supabase account or network access. `AUTH_PROVIDER=supabase` is the deployment setting: the frontend authenticates with Supabase Auth, sends its access JWT, and the API verifies that token before syncing/using an application profile whose `users.id` equals the Supabase `auth.users.id`. The API uses a provider-specific auth adapter; tokens are not interchangeable between modes.

Phone numbers, display names, and local-auth emails are encrypted by the API with AES-256-GCM before database writes. Keyed HMAC hashes support exact phone/email lookup and uniqueness without storing those values in plaintext. `DATA_ENCRYPTION_KEY` must remain stable and backed up; losing or rotating it without re-encrypting the rows makes existing profile fields unreadable and lookup hashes unusable. Compose includes a development-only key; deployments must provide their own 32-byte hex secret. Existing plaintext rows are encrypted during API startup migration.

## Design decisions and trade-offs

- **WebSocket (`socket.io`) over SSE:** Socket.io supports bidirectional chat events and room-based fan-out, aligning with future typing indicators, read receipts, and WebRTC signaling. SSE is simpler for one-way status feeds; WebSocket adds connection lifecycle and scaling needs. Redis adapter readiness is included for multi-instance broadcast.
- **Client-side E2EE and private key storage:** The frontend encrypts with Web Crypto before submission. Private keys stay in IndexedDB as `CryptoKey` objects with `extractable: false`, never in the database, Supabase, or localStorage. This prevents backend compromise from directly exposing private keys, but makes account recovery and cross-device access harder. Public keys are stored on user profiles for lookup.
- **Incognito/private tabs and multiple devices:** Ephemeral browser contexts can remove IndexedDB when closed. The MVP handles this through key regeneration and optional manual backup export, with the trade-off that old messages may become undecryptable if the original key is lost. The production roadmap adds a passphrase-encrypted key backup: derive a wrapping key client-side with PBKDF2 or Argon2, encrypt the private key with AES-GCM, and store only `encrypted_private_key` on the server. Each device needs its own key lifecycle and backup/recovery flow.
- **Rust for media:** Axum and the Rust image crate provide an isolated service for bounded resize/compression work such as an 800px WebP thumbnail. A separate process adds deployment cost; the API treats it as optional and gracefully handles unavailability so text-only sending continues.
- **DDD layering:** Domain and application boundaries keep delivery and transition rules testable while adapters for Express, PostgreSQL, RabbitMQ, Redis, and Socket.io can change independently. This adds structure to a small take-home.
- **Scale path:** Multiple API and worker replicas can share PostgreSQL and RabbitMQ; Redis can back Socket.io fan-out, caching, and rate limiting. WebRTC signaling is a future feature, not part of message delivery.
- **Database-backed unread tracking & encrypted sidebar previews:** `GET /users` joins `conversation_reads` to compute exact per-conversation `unread_count` server-side and returns only the latest message's ciphertext/IV plus the peer's public key. The browser decrypts previews locally, preserving E2EE while syncing unread badges across devices via `PUT /conversations/:peerId/read` (which advances `last_read_at` monotonically with `GREATEST`).
- **Redis caching & rate limiting (fail-open):** `api-service` uses a shared Redis helper (`infrastructure/redis.ts`) to cache public key lookups (`pubkey:<phoneHash>`, 5 min TTL, invalidated on key/profile updates) and directory listings (`directory:<userId>`, 10s TTL, invalidated on message submit, mark-read, profile updates, and `message.status_updated`). Fixed-window rate limiting (`presentation/rate-limit.ts`) protects auth (`10/min` per IP), message sending (`30/min` per user), and general API routes (`120/min` per IP), returning `429` with `Retry-After` and emitting `rate_limit.exceeded` logs. If Redis is unavailable, caching falls through to PostgreSQL and rate limiting fails open.

## Event and consistency notes

RabbitMQ delivery is at least once, so worker handling and status transitions must be idempotent. Conditional updates prevent stale events from moving a terminal message backward. The implementation should address the database-commit/publish gap (for example with an outbox) and define retry, DLQ, and media failure semantics. E2EE means delivery services can track metadata and status but cannot inspect message plaintext.
