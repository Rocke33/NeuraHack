# Testing & Validation Guide

## Automated Test Suite (`tests/aquasense.test.ts`)
Run via:
```bash
cd aquasense/backend && npm test
```
Covers all 20 required verification checks:
- Baseline CSV ingestion & 28-day history labeling (`17 original + 215 synthetic_baseline`)
- Schema validation & `invalid_ingest.csv` rejection (6/6 invalid rows rejected & logged)
- Bangla/Banglish normalization, TF-IDF deduplication, and ambiguous landmark flagging
- Billing artifact discrimination (Scenario A), report-flood conflict (Scenario B), stale/offline pressure degradation (Scenario C), and case closure recovery (Scenario E)
- Fallback ranker mode, PII log redaction, and full HTTP E2E pipeline (`health -> ingest -> intelligence -> fusion -> prioritization -> case creation -> crew assignment -> DB outage snapshot`).
