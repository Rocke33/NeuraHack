# Intelligence Methodology

## Role 1: Temporal NRW Anomaly Engine (`temporalEngine.ts`)
- Computes 28-day robust reference statistics (**median** and **MAD** scaled by `1.4826`) and 7-day moving average on `night_flow_kl_h`, `inflow_kl`, `metered_consumption_kl`, and `apparent_loss`.
- Computes **tabular CUSUM** (`k = 0.5`) over recent clean observations to detect sustained upward drift (e.g., `DMA-GUL-014` rising `+18.1%`).
- Computes **OLS linear regression residual** (`night_flow ~ inflow`).
- Distinguishes `billing_batch_artifact` (`apparent_loss < -5` with flat night flow and elevated consumption), `heat_demand_surge` (inflow & consumption rise together while night flow stays flat), `night_flow_uplift`, `combined_leak_and_heat_surge`, and `recovering_to_baseline`.

## Role 2: Hydraulic Stress Intelligence (`hydraulicEngine.ts`)
- Evaluates `pressure_events.csv` severity (`low`, `medium`, `high`), kPa drop below nominal `160 kPa`, and active duration.
- Evaluates open work-order age (days) and SLA urgency (`sla_hours_remaining`).
- Computes sensor lag in minutes (`eval_ts - last_live_at`). When `feed_status` is `stale` or `offline`, preserves last known reading and original timestamps, marks the DMA degraded, and attenuates confidence.

## Role 3: Citizen Report NLP Intelligence (`nlpEngine.ts`)
- Supports **English, Bangla (UTF-8 NFC), and Banglish** via canonical cross-script token normalization.
- Classifies complaints into 7 categories (`Low pressure`, `No water supply`, `Suspected leakage`, `Pipeline damage`, `Water overflow`, `Water quality concern`, `Other`).
- Performs TF-IDF vectorization (words + character 3–4-grams) and cosine similarity clustering within 3-hour windows, combined with explicit `duplicate_of` links.
- Applies sublinear cluster weighting (`1 + 0.25 * ln(cluster_size)`) and channel diversity multipliers (`social`-only bursts are discounted relative to multi-channel reports).

## Role 4: Operational Impact & Crew Optimization (`impactEngine.ts`)
- Calculates Haversine proximity (meters) to `critical_sites.csv` (hospitals, clinics, schools), served population, and tightest open SLA.
- Evaluates `crews.csv` shift windows and `max_jobs_per_shift` limits while enforcing human operator confirmation before dispatch.
