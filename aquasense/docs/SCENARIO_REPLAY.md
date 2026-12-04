# Scenario Replay Guide (A–E & B+C)

Use the **Scenario Replay** page (`/data/scenarios`) or `POST /api/scenarios/:id/replay`:

- **Scenario A (`A`)**: Replays `scenario_a_billing_spike/dma_metrics_overlay.csv`. `DMA-JTR-002` shows negative apparent loss (`-150 kL/day`) with flat night flow (`14.1 kL/h`) and is classified as `ARTIFACT_REVIEW`, suppressing false leak dispatch.
- **Scenario B (`B`)**: Replays `scenario_b_report_flood/citizen_reports_burst.csv` + `dma_metrics_overlay.csv`. 10 reports cluster in Dhanmondi 27 (`DMA-DHN-003`) while night flow stays flat (`12.4 kL/h`). Fusion emits `VERIFY_FIRST`, reduces confidence (`38%`), and recommends verification before dispatch.
- **Scenario C (`C`)**: Replays `scenario_c_stale_pressure/pressure_feed_status.json`. Marks `DMA-GUL-014` `stale` (`14:32Z`), `DMA-MDP-007` `offline` (`10:05Z`), and `DMA-DHN-003` `live`, preserves original observation timestamps, caps confidence (`<= 52%`), and displays degraded warnings across the UI.
- **Scenario B+C (`B+C`)**: Replays Scenario B and Scenario C together on the same baseline.
- **Scenario D (`D`)**: Replays `scenario_d_combined_stress/dma_metrics_overlay.csv`, surfacing multi-cause decomposition for `DMA-MDP-007` (active leak + daytime heat demand surge).
- **Scenario E (`E`)**: Merges `work_order_update.json` into `WO-8831` (preserving owner `crew_lead_night`, recording closure time, resolution code `leak_repaired`, and audit entry) and ingests `dma_metrics_normalize.csv` so `DMA-GUL-014` recovers and re-ranks down.
- **Reset (`POST /api/scenarios/reset`)**: Restores the clean 28-day extended baseline.
