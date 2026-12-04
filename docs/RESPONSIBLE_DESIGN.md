# Responsible Design & Human Review Boundaries

## 1. Human-in-the-Loop Guardrails (Non-Negotiable)
- **No autonomous physical or billing actions**: The platform never closes valves, alters SCADA setpoints, issues customer shutoffs, or modifies billing ledgers.
- **No theft/fraud verdicts**: Even when `work_orders.csv` contains `illegal_connection_review`, it is surfaced strictly as a non-punitive analyst review item.
- **Safe operational wording**: Recommendations use advisory terms (`suspected loss`, `needs verification`, `verification-first`, `review_required`).
- **Privacy & PII hygiene**: All identities in `Data_Pack` are synthetic role IDs (`crew_lead_night`, `zone_engineer_mirpur`). In addition, `backend/logging_utils.py` applies regex redaction (`[REDACTED_PHONE]`, `[REDACTED_EMAIL]`, `[REDACTED_ID]`) before writing structured JSON logs.

## 2. Documented False Positives & Conflict Policies
1. **Billing-Batch Consumption Spikes (Scenario A, `DMA-DHN-003` Nov 30 & `DMA-JTR-002` Dec 2)**:
   - *Signature*: `metered_consumption_kl` spikes while `inflow_kl` and `night_flow_kl_h` remain flat, driving `apparent_loss < 0`.
   - *Safeguard*: Classified as `billing_batch_artifact`, suppressed from physical leak dispatch, and routed to `meter_audit_review`.
2. **Viral Citizen Report Floods (Scenario B, `DMA-DHN-003`)**:
   - *Signature*: 10 citizen reports cluster in 18 minutes (mostly social media) while DMA night flow (`12.4 kL/h`) and apparent loss (`9.5 kL/day`) stay completely flat.
   - *Safeguard*: TF-IDF + time clustering collapses duplicates; sublinear cluster weighting and social-channel discounting prevent panic inflation; Fusion Policy detects the conflict, sets `recommended_action = verification_first`, caps confidence (`0.36`, `low`), and blocks auto-dispatch.
3. **Daytime Heat Demand Surges (`DMA-MDP-007` Nov 29 & Scenario D Dec 3)**:
   - *Signature*: Both `inflow_kl` and `metered_consumption_kl` rise together while `night_flow_kl_h` and `apparent_loss` stay steady (or in Scenario D, add on top of a pre-existing leak).
   - *Safeguard*: Decomposes daytime demand surge separately from physical loss.
4. **Stale / Offline Pressure Feeds (Scenario C)**:
   - *Signature*: `SNS-GUL-14A` stale since `14:32Z` and `SNS-MDP-007` offline since `10:05Z`.
   - *Safeguard*: Per-DMA degraded mode keeps original observation timestamps, displays exact lag in minutes, caps confidence (`<= 0.54`, never `high`), and forces `review_required = True`.
5. **Ambiguous Citizen Report Landmarks**:
   - *Safeguard*: Broad locations like `"Mirpur"` alone match multiple DMAs (`DMA-MDP-007`, `DMA-MDP-019`) and are flagged `ambiguous_flagged` for human triage rather than guessed.
