# AQUASENSE REST & SSE API Documentation

## Dashboard & Priorities
- `GET /api/dashboard/overview` — KPIs, top-risk DMAs, trends, recent reports, work orders, crews, system events
- `GET /api/dashboard/kpis` — Computed KPI summary
- `GET /api/dashboard/trends` — Daily inflow, metered consumption, apparent loss, average night flow
- `GET /api/priorities` — Full ranked queue, 4-role outputs, fusion decisions, bilingual explanations, crew plans
- `POST /api/priorities/refresh` — Recompute priority snapshot

## DMAs & Geography
- `GET /api/dmas` — List all DMAs with latest telemetry & risk scores
- `GET /api/dmas/:id` — Full DMA profile, metrics, pressure events, reports, work orders, cases
- `GET /api/dmas/:id/metrics` — Raw + synthetic metric series
- `GET /api/dmas/:id/intelligence` — Full intelligence breakdown for one DMA
- `GET /api/map` — GeoJSON boundaries, critical sites, landmarks, report markers, DMA statuses

## Intelligence & Reports
- `GET /api/intelligence/roles` | `/anomalies` | `/fusion` | `/explanations` | `/performance`
- `POST /api/intelligence/run` — Trigger fresh intelligence evaluation
- `GET /api/reports` | `POST /api/reports/ingest`

## Cases, Work Orders & Crews
- `GET /api/cases` | `POST /api/cases` | `GET /api/cases/:id` | `PATCH /api/cases/:id`
- `POST /api/cases/:id/assign` | `/acknowledge` | `/investigate` | `/escalate` | `/resolve` | `/reopen` | `/close`
- `GET /api/work-orders` | `PATCH /api/work-orders/:id`
- `GET /api/crews` | `GET /api/crews/availability` | `POST /api/crews/assign`

## Ingestion, Scenarios & Monitoring
- `POST /api/ingest/csv` | `POST /api/ingest/json` | `POST /api/ingest/test-invalid` | `GET /api/ingest/history`
- `GET /api/scenarios` | `POST /api/scenarios/:id/replay` | `POST /api/scenarios/reset` | `GET /api/scenarios/history`
- `GET /api/events/stream` — Server-Sent Events live stream
- `GET /api/monitoring/overview` | `GET /api/audit` | `GET/POST /api/resilience` | `GET/POST /api/settings`
- `GET /health` | `GET /ready` | `GET /metrics`
