# NRW & Leak Prioritization Command Platform (NeuraHack 2026)

A CPU-only decision-support command platform for municipal water utilities (e.g., WASA) that fuses multi-source telemetry, hydraulic stress, citizen complaints (Bangla/English/Banglish), and crew constraints into an explainable, human-owned priority queue.

## Quick Start (One-Command Launch)

### Option A: Local Python (Zero external dependencies, Python 3.11+)
```bash
./run_platform.sh
```
Open `http://127.0.0.1:8080` in your browser.

### Option B: Docker Compose
```bash
docker-compose up --build
```
(Or `docker compose up --build` if using the Compose v2 plugin.)

### Verify Health & Observability
```bash
curl http://127.0.0.1:8080/health
curl http://127.0.0.1:8080/ready
curl http://127.0.0.1:8080/metrics
```

## Loading Data_Pack & Reproducing Tests
1. **Generate 28-day extended baseline** (`data/extended_baseline.csv`):
   ```bash
   python3 scripts/generate_baseline.py
   ```
2. **Train ranker weights & validate `holdout_injection.csv`**:
   ```bash
   python3 scripts/train_and_validate.py
   ```
3. **Run unit & integration test suite (14 tests)**:
   ```bash
   python3 -m unittest discover -s tests -v
   ```
4. **Run concurrent load test**:
   ```bash
   python3 scripts/load_test.py --concurrency 20 --requests 400
   ```

## Live Demo Walkthrough (Scenarios A–E & B+C)
- **Baseline**: `DMA-MDP-007` and `DMA-GUL-014` lead the queue with multi-signal leak evidence (`+18.1%` night flow on GUL, `WO-8831` open 13d, `SITE-001` clinic within ~147m, `CREW-N1` available). Toggle `EN / বাংলা` in the Inspector to inspect the Bengali operational alert.
- **Scenario B (`B: Report Flood`)**: Click **B: Report Flood** (or `POST /api/v1/scenarios/B/replay`). 10 citizen reports flood `DMA-DHN-003`; TF-IDF clustering deduplicates them, Fusion Policy flags conflict with flat night flow (`12.4 kL/h`), lowers confidence (`36%`), and recommends `verification_first`.
- **Scenario C (`C: Stale Pressure`)**: Click **C: Stale Pressure** (or `POST /api/v1/scenarios/C/replay`). `DMA-GUL-014` (`stale` since `14:32Z`) and `DMA-MDP-007` (`offline` since `10:05Z`) enter per-DMA degraded mode with original timestamps preserved and confidence capped (`<= 54%`, `review_required=true`).
- **Scenario B+C Combined**: Click **B+C: Combined** to replay both B and C simultaneously on the same baseline.
- **Scenario A / D / E**: Replay billing spike suppression (`A`), heat + leak decomposition (`D`), and work-order closure + normalization (`E`).
- **Resilience & Invalid Ingest**: Click **Run invalid_ingest.csv** to verify all 6 malformed rows are rejected and logged, and use **Resilience & Observability** switches to simulate ML ranker outage (fallback ranker), DB read-only snapshot mode, or single-role outage.

## Documentation Index
- [Architecture Diagram & Modules](docs/ARCHITECTURE.md)
- [Data Methodology & Holdout Validation](docs/DATA_METHODOLOGY.md)
- [Responsible Design & Guardrails](docs/RESPONSIBLE_DESIGN.md)
- [Load Test Method & Results](docs/LOAD_TEST_REPORT.md)
