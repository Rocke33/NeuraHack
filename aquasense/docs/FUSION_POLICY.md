# Signal Fusion Policy (`fusionEngine.ts`)

## Base Weighted Formula (Configurable in `/system/settings`)
```
Final Risk Score = 100 * (
  Temporal Score * 0.35 +
  Hydraulic Stress Score * 0.30 +
  Citizen NLP Score * 0.20 +
  Operational Impact Score * 0.15
)
```
If any role is unavailable (`disabledRoles`), weights automatically re-normalize across active roles, confidence is reduced by `-0.18` per missing role, and `review_required` is forced `true`.

## Explicit Conflict & Degraded Telemetry Rules
1. **Billing-Batch Artifact**: `is_billing_artifact == true` → category `ARTIFACT_REVIEW`, score capped `<= 28`, action `Data-quality & meter audit review`, `review_required = true`.
2. **Citizen Report Burst vs Flat SCADA (Scenario B)**: `citizen.score >= 0.48` while `temporal.score < 0.30` and `hydraulic.stress_score < 0.35` → category `VERIFY_FIRST`, score bounded `[34, 48]`, confidence `0.38` (`low`), action `Verification-first`, `review_required = true`.
3. **Stale / Offline Pressure Feed (Scenario C)**: `feed_status` is `stale` or `offline` or `lag > staleLagMinutes` → confidence capped (`<= 0.52` stale, `<= 0.45` offline), `is_degraded = true`, `rank_frozen_at = last_live_at`, `review_required = true`, `auto_dispatch_blocked = true`.
4. **Deterministic Fallback Mode**: When `fusionFallbackMode = true`, uses rule-based weights (`0.45 / 0.30 / 0.15 / 0.10`), caps confidence `<= 0.54`, and requires manual review.
