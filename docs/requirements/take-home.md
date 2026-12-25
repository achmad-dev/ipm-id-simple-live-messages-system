# Technical Take-Home Test: Mini Messaging Platform

**Position:** Software Engineer (Fullstack)  
**Submission:** Email to `hr.support@1engage.ai` (CC: `gabriel.caesario@ipm.id`)  
**Deadline:** 3 days after receiving the test (Expected Effort: 6–10 hours)  
**Deliverable:** Git repository with source code + clear `README.md` (and optional live cloud demo)

---

## 1. Overview & Scenario

Build a mini messaging platform that simulates asynchronous message delivery and real-time status updates on a dashboard, reflecting patterns used in messaging/chat integration platforms (e.g., WhatsApp Business Platform / Meta ecosystem).

### Core Objectives
- Structured fullstack solution with TypeScript
- Clean backend service design & separation of concerns
- Asynchronous processing via message broker (RabbitMQ)
- Real-time status updates to the frontend (WebSocket or SSE)
- Readable, maintainable, and documented code

---

## 2. Tech Stack & Architecture

### Preferred / Chosen Stack
- **Backend (`api-service` & `worker-service`):** TypeScript, Node.js or Bun.sh (Express / Fastify / Elysia / NestJS)
- **Frontend (`frontend`):** Next.js, React, Tailwind CSS
- **Database:** PostgreSQL (or MongoDB)
- **Queue / Broker:** RabbitMQ
- **Real-time Communication:** Server-Sent Events (SSE) or WebSocket

### Required Architecture (Minimum 2 Backend Services)
1. **API Service (`api-service`)**
   - Receives send-message requests
   - Persists message data in the database
   - Publishes messages to RabbitMQ
   - Provides endpoints to read message data
   - Broadcasts real-time status updates to the frontend (SSE/WebSocket)
2. **Worker Service (`worker-service`)**
   - Consumes messages from RabbitMQ
   - Simulates message delivery (2–5 second delay)
   - Updates message status in the database
   - Triggers real-time status update events (e.g., via RabbitMQ status queue/exchange consumed by `api-service`)

### Expected Message Flow
```text
Client
  → API Service
  → Database (status: queued)
  → RabbitMQ
  → Worker Service (status: processing → delay 2–5s → sent / failed)
  → Update Message Status in Database
  → Realtime Notification to Frontend (SSE / WebSocket)
```

---

## 3. Functional Requirements

### 3.1 API Endpoints
- **`POST /messages`**
  - Request body: `{ "sender": string, "receiver": string, "message": string }`
  - Response: Generated `id` and initial `status: "queued"`
- **`GET /messages?receiver=<number>`**
  - Returns the list of messages for a specific `receiver`

### 3.2 Message Status Lifecycle
Each message must support at least:
- `queued`
- `processing`
- `sent`
- `failed`

### 3.3 Queue Processing
- Worker consumes messages from RabbitMQ
- Simulates a **2–5 second** processing delay
- Updates message status in the database (`queued` → `processing` → `sent` / `failed`)

### 3.4 Real-time Update
- Frontend receives message status updates **without a page refresh**

---

## 4. Frontend Requirements

Build a simple **Messaging Dashboard** page containing:
- **Send Message Form:** fields for `sender`, `receiver`, and `message`
- **Message List:** displays `sender`, `receiver`, `message`, `status`, and `created_at`
- **Real-time UI Updates:** status updates automatically (e.g., `queued` → `processing` → `sent`)

---

## 5. Project Structure

```text
messaging-test/
├── api-service/
├── worker-service/
├── frontend/
└── docker-compose.yml
```

---

## 6. Evaluation Criteria (Weights)

| Area | Weight |
| :--- | :---: |
| Backend Architecture & Design | 25% |
| Code Quality & Maintainability | 20% |
| Event-driven / Queue Implementation | 20% |
| Frontend Implementation | 15% |
| Real-time Communication | 10% |
| Documentation & Setup Clarity | 10% |

---

## 7. Non-Functional Expectations & Environment

- **Assessment Focus:** Project structure, TypeScript usage, readability, maintainability, error handling, separation of concerns.
- **Local Setup (Required):** Cloud deployment is *not* required, but the project must be runnable locally. `docker-compose.yml` is recommended; otherwise provide clear manual setup steps in `README.md`.
- **UI Note:** A highly polished UI is not required; prioritize stability, clarity, and maintainability.

### Optional / Bonus Enhancements (High-Value Picks)
- [x] Docker & Docker Compose (`docker compose up --build`)
- [x] Retry mechanism or Dead Letter Queue (DLQ) in RabbitMQ
- [x] Idempotency handling & request validation (e.g., Zod + `Idempotency-Key`)
- [x] Structured logging (e.g., Pino) & health check endpoints
- [x] ORM / Query Builder (e.g., Prisma or Drizzle)
- [x] Unit tests or integration tests
- [x] Redis / CI/CD configuration / basic cloud readiness
- [x] Brief note in README on architecture considerations (e.g., scaling / WebRTC future call pipeline)

---

## 8. Submission & README Checklist

Your `README.md` must include:
- [x] How to run the project locally (Docker Compose + manual option)
- [x] Short architecture overview (with flow diagram)
- [x] Service responsibilities (`api-service`, `worker-service`, `frontend`)
- [x] Design decisions, assumptions, and trade-offs
- [ ] *(Optional)* Live demo links & note about free-tier cold start

---

## 9. Planned Deployment (Optional Live Demo)

- **Local:** `docker-compose.yml` (API + Worker + Frontend + Media + PostgreSQL + RabbitMQ + Redis)
- **Frontend (Cloud):** GitHub Actions → GitHub Pages (`.github/workflows/deploy-pages.yaml`)
- **Database (Cloud):** Supabase PostgreSQL (Free tier)
- **RabbitMQ (Cloud):** CloudAMQP (*Little Lemur* free tier)
- **API, Worker & Media (Cloud):** GCP Compute Engine (`infra/terraform/`, `docker-compose.prod.yml`, Caddy HTTPS) running GHCR images built by GitHub Actions