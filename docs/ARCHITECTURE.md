# System Architecture — Water Loss & Leak Prioritization Command Platform

## End-to-End Pipeline

```mermaid
flowchart LR
    subgraph Ingest["1. Validated Ingest Layer"]
        DP["Data_Pack CSV / GeoJSON / JSON"]
        VAL["Schema & Referential Validator"]
        QUAR["Quarantine Log (invalid_ingest.csv)"]
        STORE["SQLite + Versioned Snapshot Cache"]
        DP --> VAL
        VAL -->|Valid| STORE
        VAL -->|Invalid| QUAR
    end

    subgraph Roles["2. Four Distinct Intelligence Roles (CPU)"]
        R1["Role 1: Temporal / NRW Anomaly<br/>28d Median/MAD, CUSUM, OLS, Isolation Forest"]
        R2["Role 2: Hydraulic & Asset Stress<br/>Pressure Events, Feed Lag, WO Age & SLA"]
        R3["Role 3: Citizen Report NLP<br/>BN/EN/Banglish TF-IDF Dedup, Gazetteer, Rumor Discount"]
        R4["Role 4: Constrained Impact Ranker<br/>L2 Logistic Model + Fallback + Crew Optimizer"]
        STORE --> R1
        STORE --> R2
        STORE --> R3
        R1 --> R4
        R2 --> R4
        R3 --> R4
    end

    subgraph Fusion["3. Fusion, Conflict Policy & Explanations"]
        POL["Fusion Policy Layer<br/>Conflict Detection, Degraded Mode, Role-Down"]
        EXP["Evidence-Bound Bilingual Explainer (EN + BN)"]
        R1 --> POL
        R2 --> POL
        R3 --> POL
        R4 --> POL
        POL --> EXP
    end

    subgraph App["4. Operator App & Observability"]
        API["ThreadingHTTPServer REST API"]
        UI["Command Center UI (Queue, Map, Charts, Cases)"]
        OBS["/health, /ready, /metrics (Prometheus), JSON Logs"]
        EXP --> API
        API --> UI
        API --> OBS
    end
```

## Module Mapping

- `backend/ingest.py` + `backend/schemas_validator.py`: Multi-source ingest matching `schemas/*.json`, normalizing quirks (`data_quality_flags` pipe tokens, `assignee_role == "null"`, missing `dma_id_hint`, flag-only overlays, partial work-order merge).
- `backend/roles/temporal_nrw.py`: **Role 1** — 28-day robust baseline, day-of-week seasonal adjustment, tabular CUSUM, OLS night-flow regression, 80-tree pure-Python Isolation Forest, and artifact/surge discrimination.
- `backend/roles/hydraulic_stress.py`: **Role 2** — Pressure event severity & kPa drop, per-DMA sensor feed lag (`live`/`stale`/`offline`), and work-order age/SLA urgency.
- `backend/roles/citizen_nlp.py`: **Role 3** — Bilingual EN/BN/Banglish normalization, word + char n-gram TF-IDF cosine clustering, `landmark_gazetteer.csv` matching with ambiguity flagging, and virality discount.
- `backend/roles/impact_ranker.py`: **Role 4** — L2-regularized logistic ranker (`models/ranker_weights.json`), deterministic fallback ranker, Haversine critical-site proximity, and shift/capacity-constrained crew allocator (`crews.csv`).
- `backend/fusion/policy.py` & `backend/fusion/explainer.py`: Dedicated policy layer resolving inter-role conflicts, enforcing per-DMA degraded mode, handling single-role outages, and generating evidence-bound English + Bengali alerts.
- `backend/pipeline.py`, `backend/store.py`, `backend/server.py`, `backend/metrics.py`, `backend/logging_utils.py`: Case workflow (`open -> assigned -> acknowledged -> in_progress -> escalated/resolved/closed`), SQLite persistence + cached snapshot fallback, Prometheus `/metrics`, and PII-redacted structured JSON logging.
