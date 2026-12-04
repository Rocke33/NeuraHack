# Data Methodology & Baseline Extension Note

## 1. Original vs Extended Records
- **Original rows (`source = "original"`)**: All 17 rows of `Data_Pack/samples/dma_metrics.csv` are preserved verbatim without altering any values or timestamps.
- **Synthetic baseline (`source = "synthetic_baseline"`)**: `backend/src/modules/ingestion/baselineExtender.ts` generates 215 deterministic daily rows (`2025-11-03T00:00:00Z` up to each DMA's earliest original day), yielding `232` total baseline metric observations (`8` DMAs × `29` days through `2025-12-01`).
- **Controlled historical example**: `DMA-MOT-012` includes one labeled `synthetic_billing_batch_example` day (`dayIdx = 12`) in synthetic history to verify historical artifact suppression.

## 2. Generation Assumptions & Invariants
- Baseline medians are calibrated to each DMA's earliest healthy day in `dma_metrics.csv`.
- Weekly Dhaka weekend demand pattern (Fri/Sat `+1.5%`, Sun–Thu `-0.5%`) + mild 7-day sinusoidal cycle (`±0.8%`).
- Co-moving demand noise keeps baseline `apparent_loss = inflow_kl - metered_consumption_kl` steady and positive, and enforces `night_flow_kl_h < inflow_kl / 24`.

## 3. Data Quirks Handled
1. `data_quality_flags` split from pipe-delimited CSV strings into string arrays.
2. Literal `"null"` in `work_orders.csv` `assignee_role` normalized to `null`.
3. Missing `dma_id_hint` resolved via `landmark_gazetteer.csv`; broad ambiguous terms (`"Mirpur"` alone) flagged for review rather than guessed.
4. Mislabelled Banglish texts normalized across Bengali (`NFC`), Banglish (`pani`, `chap`, `kom`, `nei`), and English before TF-IDF clustering.
5. Unmarked duplicate complaints clustered within 3-hour windows via TF-IDF cosine similarity (`>= 0.38`, or `>= 0.26` for social posts).
6. Scenario C flag-only overlays preserve last known metric values and original observation timestamps while recording `overlay_ts`.
7. `samples/invalid_ingest.csv` rejects all 6 invalid rows and logs row-level error reasons.

## 4. Limitations
- Coordinates, DMAs, and volumes are synthetic per `Data_Pack/README.md`.
- `dma_boundaries.geojson` covers 2 of 8 DMAs (`DMA-GUL-014`, `DMA-MDP-007`); the remaining 6 DMAs are rendered via centroids without fabricated polygons.
- `ground_truth_tag` is strictly excluded from production inference and used only for offline holdout validation (`samples/holdout_injection.csv`).
