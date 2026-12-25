# Mini asynchronous messaging platform

A small event-driven messaging demo. The API and worker are TypeScript services running on Bun (Express and NestJS), the frontend is a React/Vite app built with Bun, and image preprocessing is an isolated Rust service.

## Local startup

The API, worker, and frontend each include a `bun.lock`; their Docker images use the official Bun runtime. Rust dependencies remain managed by Cargo.

Docker Compose defaults mirror `.env.example`, select `AUTH_PROVIDER=local`, and start PostgreSQL, RabbitMQ, Redis, API, worker, media, and frontend. No Supabase account is needed for local review. Copy `.env.example` to `.env` to customize values; Compose automatically reads `.env`.

```sh
docker compose up --build
```

For rootless Podman, include the Podman volume-ownership overlay (Docker users should use the standard command above):

```sh
podman compose -f docker-compose.yml -f docker-compose.podman.yml up --build
```

Open the dashboard at <http://localhost:3000>. RabbitMQ management is at <http://localhost:15672> (`messaging` / `messaging`). API health is at <http://localhost:3001/health>.

In local mode, Compose seeds these two accounts automatically on first startup:

| Account | Email | Phone |
| --- | --- | --- |
| Demo Alice | `demo.alice@messaging.local` | `+15550001001` |
| Demo Bob | `demo.bob@messaging.local` | `+15550001002` |

Both use the `LOCAL_SEED_PASSWORD` value from `.env` (default: `MessagingDemo123!`). Sign in to each account in separate browser profiles so each can keep its own IndexedDB encryption key. Any registered platform user can send to any other user's phone number; only the sender and recipient can read that conversation.

## Authentication modes

- **Local:** `AUTH_PROVIDER=local`; Compose seeds the two demo accounts by default. New users can also register with email, password, phone number, and display name. The API stores a bcrypt-compatible password hash in PostgreSQL and issues a signed JWT. Set `SEED_LOCAL_USERS=false` to disable demo seeding.
- **Supabase:** set `AUTH_PROVIDER=supabase`, configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_JWT_SECRET`, and build the frontend with the matching Vite environment values. Supabase Auth handles email/password; API verifies the access token and syncs the application profile.

For a cloud deployment, copy `.env.example` to an ignored `.env`, set real secrets and managed service URLs, and set `VITE_API_URL`, `VITE_SOCKET_URL`, `VITE_AUTH_PROVIDER=supabase`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY` before building the frontend image. `CORS_ORIGINS` must include the deployed frontend origin.

The API encrypts phone numbers, display names, and local-auth emails in PostgreSQL with AES-256-GCM and uses keyed HMAC indexes for lookup. Set a private, stable 64-character hex `DATA_ENCRYPTION_KEY` for deployments and back it up securely; the sample key is only for local development. API startup migrates existing plaintext profile fields to encrypted values.

## CI/CD & Cloud Deployment (GCP + GitHub Pages)

- **CI:** [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml) builds `api-service`, `worker-service`, `frontend`, and `media-service`, runs unit tests for `api-service` and `worker-service`, and runs PostgreSQL integration tests for `api-service` on pushes and pull requests to `main`.
- **Infrastructure (Terraform):** [`infra/terraform/`](infra/terraform/) provisions a GCP Compute Engine VM (default `e2-micro` Always Free in `us-central1-a`), static IP, and HTTP/HTTPS/SSH firewall rules with Docker pre-installed.
- **Images & Auto-Deploy (GHCR):** [`.github/workflows/deploy-images.yaml`](.github/workflows/deploy-images.yaml) builds and pushes `api`, `worker`, and `media` images to GitHub Container Registry (`ghcr.io`). When `vars.GCP_DEPLOY_ENABLED == 'true'`, it copies [`docker-compose.prod.yml`](docker-compose.prod.yml) and [`Caddyfile`](Caddyfile) to `/opt/messaging`, writes `.env` from the `PROD_ENV_FILE` GitHub secret (based on [`.env.prod.example`](.env.prod.example)), pulls the latest images, and restarts the stack with Caddy handling HTTPS/WSS.
- **Managed services:** Supabase (PostgreSQL + Auth), CloudAMQP (RabbitMQ), Upstash (Redis).
- **GitHub Pages (Frontend):** [`.github/workflows/deploy-pages.yaml`](.github/workflows/deploy-pages.yaml) builds `frontend/` with Vite using `VITE_BASE_PATH` from `actions/configure-pages` (automatically `/` for custom subdomains) and deploys it on pushes to `main`. Enable **Settings → Pages → Source: GitHub Actions** (optionally set a custom domain), then add repository **Variables**:
  - `VITE_API_URL` (required — e.g., `https://api.example.com`)
  - `VITE_SOCKET_URL` (optional — defaults to `VITE_API_URL`)
  - `VITE_AUTH_PROVIDER` (optional — `local` or `supabase`)
  - `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (required when `VITE_AUTH_PROVIDER=supabase`)

## Message flow

The browser looks up the receiver public key, encrypts the text with Web Crypto, then submits ciphertext and an idempotency key. The API persists a queued message and an outbox event. RabbitMQ delivers the event to the NestJS worker, which conditionally moves the message through `processing` to `sent` or `failed`. The API consumes status events and broadcasts them to the sender and receiver over Socket.io. Private keys are stored in IndexedDB as non-extractable CryptoKeys.

The frontend uses a responsive WhatsApp-style dark chat layout (desktop split view and mobile chat navigation). All other users appear in the left panel via `GET /users` with client-decrypted last-message previews and PostgreSQL-backed unread badges (`conversation_reads` / `PUT /conversations/:peerId/read`).

When `REDIS_URL` is configured, `api-service` caches receiver public keys (`5m` TTL) and user directories (`10s` TTL) with immediate invalidation on writes/status events, and enforces fixed-window rate limits (`10/min` auth, `30/min` message send, `120/min` general API). If Redis is unavailable, the API fails open and continues normally.

The optional Rust endpoint accepts image bytes at `POST /process`, creates an 800px-bounded WebP, and returns the result. Text-only message flow has no media-service dependency.

## Service folders

- `api-service/src/domain`, `application`, `infrastructure`, and `presentation`
- `worker-service/src/domain`, `application`, `infrastructure`, and `presentation`
- `media-service/src/main.rs`
- `frontend/src` (React UI and browser cryptography)

See [the PRD](docs/PRD.md), [requirements](docs/REQUIREMENTS.md), and [architecture](docs/ARCHITECTURE.md) for full decisions and schema.

## Optional observability

Start the app with the observability profile:

```sh
docker compose --profile observability up --build
```

For rootless Podman, enable its user socket, set `CONTAINER_ENGINE_SOCKET` in `.env` to the socket path (usually `$XDG_RUNTIME_DIR/podman/podman.sock`), and include the Podman overlay:

```sh
systemctl --user enable --now podman.socket
podman compose -f docker-compose.yml -f docker-compose.podman.yml --profile observability up --build
```

Grafana is at <http://localhost:3003> (`admin` / `admin` by default), Loki is at <http://localhost:3100>, and the provisioned **Messaging Services Observability** dashboard includes application logs, failed-login counts, idempotency conflicts, and DLQ events. Grafana also provisions LogQL alert rules for login spikes, idempotency conflicts, and dead-letter events. Local alert state is visible in Grafana; no external notification destination is configured.

All observability settings live under `observability/`. Vector reads the Docker-compatible engine socket and masks sensitive fields before forwarding logs. This profile is opt-in; its Vector container requires access to the engine socket. For rootless Podman, set `CONTAINER_ENGINE_SOCKET` in `.env` to the Podman API socket path.
