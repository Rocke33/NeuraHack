# AQUASENSE — Water Intelligence & Operations Command Center

> **“See the Signals. Find the Loss. Protect Every Drop.”**

An enterprise TypeScript + React + Node.js/Fastify decision-support platform for municipal water utilities to detect non-revenue water (NRW) loss patterns, fuse multi-source signals, handle conflicting or stale feeds safely, prioritize field investigations under shift crew constraints, and manage human-owned cases with immutable audit trails.

## Technology Stack
- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS, Recharts, React Leaflet, Lucide React, Framer Motion, TanStack Query, React Router, Zustand (28 complete views + Dark/Light themes).
- **Backend**: Node.js 22/24, TypeScript, Fastify, Zod validation, `csv-parse`, SSE live event stream (`/api/events/stream`), Prometheus `/metrics`.
- **Database**: PostgreSQL + Prisma schema (`backend/prisma/schema.prisma`) with automatic embedded `node:sqlite` fallback when `DATABASE_URL` is omitted for zero-setup local operation.
- **CPU-Only Intelligence**: 4 independent modules (Temporal NRW Anomaly, Hydraulic Stress, Citizen NLP, Operational Impact) + Fusion Policy + Bilingual EN/বাংলা Explanations.

## Quick Launch

### Local (Zero External Services Needed)
```bash
cd aquasense/backend && npm install && npm run build && npm start
# Open http://127.0.0.1:4000 (serves built React UI + Fastify API)
```
For frontend hot-reload dev mode:
```bash
cd aquasense/backend && npm run dev
cd aquasense/frontend && npm run dev
```

### Docker Compose (PostgreSQL + AQUASENSE)
```bash
cd aquasense
docker compose up --build
```

## Verification & Load Testing
```bash
cd aquasense/backend
npm test       # Automated unit + E2E pipeline tests
npm run loadtest  # autocannon benchmark at 5, 10, 25, 50 concurrent users
```

## Documentation Index
- [Architecture Overview](docs/ARCHITECTURE.md) & [Mermaid Diagram](docs/architecture-diagram.mmd)
- [Data Methodology & History Extension Note](docs/DATA_NOTE.md)
- [Intelligence Methodology](docs/INTELLIGENCE_METHODOLOGY.md)
- [Fusion Policy](docs/FUSION_POLICY.md)
- [Responsible Design & Guardrails](docs/RESPONSIBLE_DESIGN.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Scenario Replay Guide (A–E, B+C)](docs/SCENARIO_REPLAY.md)
- [Testing Guide](docs/TESTING.md)
- [Load Test Report](docs/LOAD_TEST_REPORT.md)
