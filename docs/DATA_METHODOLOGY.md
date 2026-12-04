# Data Methodology & Baseline Extension Note

## 1. Starter Data Summary & Limitations
The provided `Data_Pack/samples/dma_metrics.csv` contains 17 rows across 8 DMAs:
- `DMA-GUL-014`, `DMA-DHN-003`, and `DMA-MDP-007` cover 4 days (`2025-11-28` to `2025-12-01`).
- The remaining 5 DMAs (`DMA-JTR-002`, `DMA-UTT-011`, `DMA-BRD-005`, `DMA-MOT-012`, `DMA-MDP-019`) cover only a single day (`2025-12-01`).
- `dma_boundaries.geojson` provides polygons for 2 of the 8 DMAs (`DMA-GUL-014` and `DMA-MDP-007`).

Because statistical control charts (CUSUM, MAD z-scores, Isolation Forest) require a multi-week reference window to avoid overreacting to single-day noise, we extended the history cleanly using `scripts/generate_baseline.py`.

## 2. 28-Day Extended Baseline Generation (`data/extended_baseline.csv`)
- **Preservation rule**: All 17 original rows from `samples/dma_metrics.csv` are kept **completely unchanged** and labeled `source="original"`.
- **Synthetic backfill (`source="synthetic_baseline"`)**: 215 daily rows (`2025-11-03T00:00:00Z` through the day before each DMA's earliest original observation) are generated deterministically (seed `20260412`).
- **Calibration**: Baseline medians for each DMA match its earliest healthy original observation in `samples/dma_metrics.csv` (e.g., `DMA-GUL-014` night flow ~`18.2 kL/h`, metered ~`700 kL/day`, inflow ~`735 kL/day`; `DMA-MDP-007` night flow ~`15.0 kL/h`, metered ~`510 kL/day`, inflow ~`520 kL/day`).
- **Physical invariants enforced**:
  - Mild Dhaka Friday/Saturday weekend cycle (`+1.5%` / `-0.5%`) and 7-day sinusoidal demand wave (`±0.8%`).
  - Co-moving demand jitter (`σ = 0.9%`) on metered consumption and inflow so baseline `apparent_loss = inflow_kl - metered_consumption_kl` remains small and steady.
  - `night_flow_kl_h < inflow_kl / 24` in every generated row.
- **Total rows**: `232` (`17 original + 215 synthetic_baseline`).

## 3. Data Quirks Handled in Ingest (`backend/ingest.py` & `backend/schemas_validator.py`)
1. `data_quality_flags`: CSV string tokens split on `|` into validated JSON arrays (`["ok"]`, `["stale", "estimated"]`, etc.).
2. `work_orders.csv`: Literal string `"null"` in `assignee_role` normalized to `None`.
3. Citizen reports without `dma_id_hint`: Resolved via `landmark_gazetteer.csv` across Bangla, English, and Banglish aliases; ambiguous broad terms (e.g., `"Mirpur"` alone) are explicitly flagged for analyst review rather than guessed.
4. Mislabelled language tags (e.g., Banglish labeled `en`): Cross-script normalization maps Banglish tokens (`pani`, `chap`, `kom`, `nei`, `beribadh`, `dhanmondi`) alongside Unicode Bengali (`NFC`) and English before TF-IDF character/word n-gram clustering.
5. `duplicate_of` partial coverage: Explicit `duplicate_of` links are honored AND unmarked duplicates within a 3-hour window are clustered using TF-IDF cosine similarity (`>= 0.38`, or `>= 0.25` for social media).
6. Scenario C flag-only overlay: `pressure_feed_status.json` merges `"stale"`/`"estimated"` flags onto each affected DMA's latest metric row **without overwriting** its last known `metered_consumption_kl`, `night_flow_kl_h`, `inflow_kl`, or original observation `ts`, while recording `overlay_ts`.
7. `invalid_ingest.csv`: Tested via `POST /api/v1/ingest/test-invalid`; all 6 invalid rows (negative consumption, bad timestamp, unknown DMA `DMA-XXX-999`, unknown quality flag, non-numeric string `abc`, missing `dma_id`) are rejected and logged.
8. `ground_truth_tag`: Never used in inference or ranking; used strictly offline in `scripts/train_and_validate.py` against `samples/holdout_injection.csv`.

## 4. Holdout Validation (`samples/holdout_injection.csv`)
Executed via `python3 scripts/train_and_validate.py` (supplying consistent `metered_consumption_kl` and proportional `inflow_kl` for the partial holdout records):
- `DMA-BRD-005` (`2025-12-02T00:00:00Z`, `night_flow_kl_h = 14.2`, `ground_truth_tag = physical_leak_onset`): predicted `is_physical_leak = True`, `anomaly_score = 0.8982`, patterns `["night_flow_uplift", "apparent_loss_widening"]` -> **PASS**.
- `DMA-UTT-011` (`2025-12-02T00:00:00Z`, `night_flow_kl_h = 11.1`, `ground_truth_tag = ok`): predicted `is_physical_leak = False`, `anomaly_score = 0.0`, pattern `["normal_baseline"]` -> **PASS**.

## 5. Assumptions & Limitations
- All IDs, coordinates, and water volumes are synthetic per `Data_Pack/README.md`.
- Map polygons cover only `DMA-GUL-014` and `DMA-MDP-007`; remaining DMAs are plotted via centroid coordinates and critical-site pins.
- No hydraulic pipe-network solver (EPANET) is run; hydraulic stress relies on pressure sensor events, feed health, and work-order backlog.
