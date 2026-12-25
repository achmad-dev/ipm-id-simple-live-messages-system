# Mini Asynchronous Messaging Platform

## 1. Assumptions
- I approached this take-home test as a simulation of several core functions of a messaging platform like WhatsApp (asynchronous architecture, real-time status updates, end-to-end encryption for text messages, and simulated delivery to an external provider).
- Delivery to external providers (WhatsApp/SMS/Meta) is **simulated** with a 2–5 second delay.
- **E2EE for text messages:** Private keys are stored as non-extractable keys on the client (IndexedDB), and only public keys are stored on the server. Encryption and decryption happen entirely in the browser, so message contents remain unreadable even if the request is intercepted or inspected by our own server.
- **Separate image processing:** Image upload, resizing (max 800px), and WebP conversion are separated into `media-service` (Rust) and stored privately in **RustFS**. Due to time constraints, **E2EE for images has not been implemented yet**. If image encryption is moved to the client side in the future, the *trade-off* is that performance will depend on the user's hardware.
- **Dual Auth (`local` vs `supabase`):** `local` mode lets reviewers run the entire system offline with `docker compose up` without any external setup. `supabase` mode is used for cloud deployment to keep infrastructure costs low using free tiers without adding load to the VM.
- **User directory UX:** All registered users are shown in the left panel so messages can be sent directly without manually typing phone numbers. A refresh button (or manual page reload) picks up newly registered users.
- **API contract compliance:** `POST /messages` and `GET /messages?receiver=<phone>` continue to use phone numbers as required by the take-home specification.
- **CI/CD & cost-efficient cloud setup:** The frontend is hosted on GitHub Pages, backend services and RustFS run on GCP Compute Engine, Redis uses Upstash, and RabbitMQ uses CloudAMQP. All cloud resources are placed in US regions to minimize cost and keep inter-service latency low.
- **Resource efficiency:** Choosing **Bun**, **Rust** (`media-service`), and **RustFS** keeps CPU and memory usage low so the entire backend fits comfortably on an **`e2-micro`** instance (1 GB RAM + 2 GB swap).
- **Observability & lightweight SIEM simulation:** Monitoring uses **Vector, Loki, LogQL, and Grafana** to track application logs, *failed logins*, *idempotency conflicts*, and *dead-letter queue* (DLQ) events. This acts as a lightweight SIEM simulation since setting up a full Wazuh stack was out of scope for the time limit; the *trade-off* is simpler detection rules that do not match a full enterprise SIEM.

## 2. Diagrams

### Database ERD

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

## Service Topology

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

## End-to-End Asynchronous Flow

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

## 3. Architecture & Message Flow

```text
Browser (Web Crypto E2EE)
  → API Service (Express + TS on Bun, HttpOnly Cookies, Rate Limit & Cache via Redis)
  → PostgreSQL (status: queued + message_outbox event)
  → RabbitMQ (message.send)
  → Worker Service (NestJS on Bun: processing → delay 2–5s → sent / failed + outbox)
  → RabbitMQ (message.status_updated)
  → API Service (Socket.IO broadcast)
  → Browser (live refresh + local decrypt)
```

- **Optional image attachments:** Sent to `media-service` (Rust/Axum) → resized to max 800px & converted to WebP → stored privately in **RustFS** (S3-compatible) → streamed via the authenticated `GET /messages/:id/attachment` endpoint.

## 4. Service Responsibilities

- **`api-service` (Express + TS + Bun):** Auth (`local` / `supabase` `ES256` JWKS), `HttpOnly` cookie session + refresh, `repositories/` + `services/`, outbox dispatcher, idempotency key handling, Zod validation, Redis cache & rate limit, Socket.IO server, private RustFS attachment proxy.
- **`worker-service` (NestJS + TS + Bun):** RabbitMQ consumer (`message.delivery`), simulated 2–5s delivery, conditional transitions (`queued → processing → sent/failed`), exponential retry + Dead Letter Queue (`message.dead`).
- **`media-service` (Rust + Axum):** Isolated image processing (resize 800px + WebP encoding). Does not affect text-only message delivery.
- **`frontend` (React + Vite + Tailwind):** Responsive WhatsApp-style dark mode UI, Atomic Design + React Context/hooks, E2EE Web Crypto (`ECDH P-256` + `AES-GCM`), decrypted message previews in the sidebar, and PostgreSQL-backed unread badges.
- **Local infrastructure:** PostgreSQL, RabbitMQ (+ management UI `15672`), Redis, RustFS (+ console `9001`). Optional `observability` profile: Vector, Loki, Grafana (`3003`).

## 5. How to Run Locally

- **Docker Compose:**
  ```sh
  cp .env.example .env   # optional
  docker compose up --build
  ```
- **Podman Compose (rootless):**
  ```sh
  podman compose -f docker-compose.yml -f docker-compose.podman.yml up --build
  ```
- **With observability (optional):**
  ```sh
  docker compose --profile observability up --build
  ```
- **Local URLs:** Frontend `http://localhost:3000`, API `http://localhost:3001/health`, RabbitMQ UI `http://localhost:15672`, RustFS Console `http://localhost:9001`, Grafana `http://localhost:3003`.
- **Running tests & lint:**
  - Lint (Biome): `bun run lint` inside `api-service/`, `worker-service/`, or `frontend/`
  - Migrations (Drizzle): `cd migrations && bun run migrate` (runs automatically before services start in Compose & CI/CD)
  - Unit tests: `cd api-service && bun run test` and `cd worker-service && bun run test`
  - Integration tests (requires `DATABASE_URL`): `cd api-service && bun run test:integration`

### Local Demo Accounts (Auto-Seeded)

In `AUTH_PROVIDER=local` mode, Compose automatically seeds two demo accounts on first startup:

| Account | Email | Phone |
| --- | --- | --- |
| Demo Alice | `demo.alice@messaging.local` | `+15550001001` |
| Demo Bob | `demo.bob@messaging.local` | `+15550001002` |

Both accounts use the password from `LOCAL_SEED_PASSWORD` (default: `MessagingDemo123!`). It is recommended to sign in using two regular browser profiles (not incognito) to try real-time delivery side by side. Any registered user can send messages to any other user, and only the sender and recipient can read that conversation.

## 6. Design Decisions & Trade-offs

- **Transactional Outbox + Idempotency Key:** Prevents *dual-writes* (crashes between PostgreSQL commit and RabbitMQ publish) and prevents duplicate messages on client retries. *Trade-off:* requires an extra outbox table and a 1.5s polling interval.
- **Socket.IO as trigger + REST fetch:** Socket only sends status update metadata, while message payloads are fetched via REST so state stays consistent. *Trade-off:* 1 extra HTTP request per update, but much simpler and safer.
- **Text-only E2EE with keys in IndexedDB (`extractable: false`):** The server never sees plaintext message bodies and private keys never leave the browser. *Trade-off:* images are not E2EE yet (processed server-side), *forward secrecy* is not supported yet (static ECDH), and clearing IndexedDB (e.g., closing incognito) makes older messages undecryptable.
- **Redis fail-open:** Used for public key caching (`5m`), directory caching (`10s`), and rate limiting (`10/m` auth, `30/m` messages, `120/m` general). *Trade-off:* if Redis is down, the app stays available instead of blocking requests (*fail-open*, not *fail-closed*).
- **Private RustFS + API proxy:** Keeps the bucket private and avoids CORS and presigned URL signature mismatches between `rustfs:9000` and `localhost:9000`. *Trade-off:* image streaming traffic passes through `api-service`.
- **Rust (`Axum`) for `media-service`:** Offloads CPU/memory-heavy image processing and WebP conversion from the `api-service` event loop to save resources. *Trade-off:* adds 1 separate service, longer image builds, and a language with a different ecosystem and philosophy from TypeScript.
- **Backend DDD + Repository–Service Pattern:** Separates `repositories/` (database access & transactions) and `services/` (business logic) for readability and unit testing. *Trade-off:* adds several abstraction layers to maintain.
- **Frontend Atomic Design + Context/Hooks:** Splits the UI into `atoms`, `molecules`, `organisms`, `templates`, and `pages` with centralized state in React Context and custom hooks. *Trade-off:* more files than monolithic components, but much easier to maintain and evolve.
- **Cloud deployment (GCP `e2-micro` + GHCR + Caddy + GitHub Pages):** Cost-effective with no *cold starts*; the VM only pulls and runs images built in GitHub Actions. *Trade-off:* limited RAM (1 GB + 2 GB swap) and single-VM setup (not yet *high availability* or running on Kubernetes for high traffic and container replication).

## 7. Production Roadmap

- Passphrase-encrypted E2EE key backup on the server (safe across devices/incognito sessions).
- Client-side image encryption before upload.
- Socket.IO Redis adapter for horizontal scaling across multiple `api-service` replicas.
- Deep readiness health check (`/health/ready` verifying PostgreSQL & RabbitMQ).
- Full E2E integration test covering `API → RabbitMQ → Worker → RustFS`.
- Replace phone number parameter in `GET /messages` with UUID for better PII hygiene.
- Separate delivery states (`accepted` / `sent` / `delivered` / `read`), including pushing *read receipts* from `conversation_reads` back to the sender for grey vs. blue double ticks like WhatsApp.

## 8. Folder Structure

```mermaid
flowchart LR
  root["repo root"]

  root --> api["api-service/"]
  api --> api_src["src/"]
  api_src --> api_dom["domain/ (status rules)"]
  api_src --> api_repo["repositories/ (user, message, outbox)"]
  api_src --> api_svc["services/ (business logic)"]
  api_src --> api_inf["infrastructure/ (db, auth, cookies, redis, broker, storage, supabase-auth, private-data)"]
  api_src --> api_pres["presentation/ (routes, rate-limit)"]
  api --> api_test["tests/ (domain, redis, integration)"]

  root --> worker["worker-service/"]
  worker --> w_src["src/"]
  w_src --> w_dom["domain/ (delivery rules)"]
  w_src --> w_app["application/ (delivery policy)"]
  w_src --> w_repo["repositories/ (delivery repo)"]
  w_src --> w_svc["services/ (delivery service)"]
  w_src --> w_inf["infrastructure/ (RabbitMQ consumer)"]
  worker --> w_test["tests/ (delivery)"]

  root --> media["media-service/"]
  media --> media_src["src/main.rs (Rust Axum WebP)"]

  root --> mig["migrations/ (Drizzle SQL migrations & runner)"]

  root --> fe["frontend/"]
  fe --> fe_src["src/"]
  fe_src --> fe_comp["components/ (atoms, molecules, organisms, templates)"]
  fe_src --> fe_pages["pages/ (AuthPage, ChatPage)"]
  fe_src --> fe_ctx["contexts/ (AuthContext, ChatContext)"]
  fe_src --> fe_hooks["hooks/ (useAuth, useChat)"]
  fe_src --> fe_lib["lib/ (config, crypto, format)"]
  fe_src --> fe_types["types/ (chat)"]

  root --> infra["infra/terraform/ (GCP VM, static IP, firewall)"]
  root --> obs["observability/ (vector, loki, grafana)"]
  root --> gh[".github/workflows/ (ci, deploy-images, deploy-pages)"]
  root --> docs["docs/ (PRD, ARCHITECTURE, REQUIREMENTS)"]
  root --> compose["docker-compose*.yml + Caddyfile"]
```

## Demo Video

<video src="docs/assets/demo.webm" controls width="100%"></video>

If the inline player does not load in your viewer, open [docs/assets/demo.webm](docs/assets/demo.webm) directly.

For deeper background, see [docs/PRD.md](docs/PRD.md), [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [observability/README.md](observability/README.md).
