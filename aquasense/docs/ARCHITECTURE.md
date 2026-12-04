# AQUASENSE Architecture

See [architecture-diagram.mmd](architecture-diagram.mmd) for the complete flow diagram.

## Layer Breakdown
1. **Data Sources & Ingestion (`backend/src/modules/ingestion/`)**: Parses CSV, JSON, and GeoJSON payloads from `Data_Pack/`, enforces Zod schemas (`validators.ts`), normalizes known quirks, rejects invalid rows into `IngestionError`, and extends starter metrics to a 28-day labeled baseline (`baselineExtender.ts`).
2. **Database & Caching (`backend/src/database/store.ts`, `backend/prisma/schema.prisma`)**: Normalized relational schema (21 models). Runs on PostgreSQL when `DATABASE_URL` is configured or embedded `node:sqlite` locally, paired with a version-stamped priority snapshot cache for read resilience.
3. **Four Independent CPU Intelligence Roles**:
   - `temporal/temporalEngine.ts`: Temporal NRW Anomaly Engine
   - `hydraulic/hydraulicEngine.ts`: Hydraulic Stress Intelligence
   - `citizen-nlp/nlpEngine.ts`: Multilingual Citizen Report NLP Intelligence
   - `prioritization/impactEngine.ts`: Operational Impact & Crew Constraint Intelligence
4. **Signal Fusion & Prioritization (`fusion/fusionEngine.ts`)**: Configurable weighted fusion (`0.35 / 0.30 / 0.20 / 0.15`), conflict rules, per-DMA degraded telemetry mode, deterministic fallback ranking, and evidence-bound EN/বাংলা explanations.
5. **Fastify API & SSE (`backend/src/server.ts`)**: REST endpoints for all operational workflows plus Server-Sent Events (`/api/events/stream`) and Prometheus `/metrics`.
6. **React + TypeScript Enterprise Frontend (`frontend/src/`)**: 28 operational, intelligence, data-management, and observability screens using Tailwind CSS, Recharts, React Leaflet, TanStack Query, and Zustand.
