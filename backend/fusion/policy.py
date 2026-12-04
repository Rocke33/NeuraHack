"""Dedicated Fusion & Conflict Policy Layer.

Combines Temporal/NRW, Hydraulic/Stress, Citizen NLP, and Impact Ranker outputs:
- Detects agreement vs conflict (e.g., report burst vs flat SCADA metrics)
- Distinguishes billing-batch artifacts and heat demand surges from physical leaks
- Enforces Per-DMA Degraded Mode when telemetry is stale or offline (no high certainty)
- Handles single-role outage gracefully by fusing remaining roles and surfacing the gap
- Emits confidence score, confidence band, review_required, and safe recommended action
"""

from __future__ import annotations

from typing import Any


def fuse_signals(
    dma: dict[str, Any],
    temporal: dict[str, Any],
    hydraulic: dict[str, Any],
    citizen: dict[str, Any],
    impact: dict[str, Any],
    global_ingest_status: str,
    disabled_roles: set[str],
    model_service_down: bool,
) -> dict[str, Any]:
    t_avail = temporal.get("status") not in ("unavailable", "no_data")
    h_avail = hydraulic.get("status") not in ("unavailable",)
    c_avail = citizen.get("status") not in ("unavailable",)

    missing_roles = sorted(disabled_roles)
    if not t_avail and "temporal_nrw" not in missing_roles:
        missing_roles.append("temporal_nrw")
    if not h_avail and "hydraulic_stress" not in missing_roles:
        missing_roles.append("hydraulic_stress")
    if not c_avail and "citizen_nlp" not in missing_roles:
        missing_roles.append("citizen_nlp")

    t_score = float(temporal.get("anomaly_score", 0.0)) if t_avail else 0.0
    h_score = float(hydraulic.get("stress_score", 0.0)) if h_avail else 0.0
    c_score = float(citizen.get("report_signal_score", 0.0)) if c_avail else 0.0

    is_billing = bool(temporal.get("is_billing_artifact", False))
    is_leak = bool(temporal.get("is_physical_leak", False))
    is_heat = bool(temporal.get("is_heat_surge", False))
    is_recovering = bool(temporal.get("recovering", False))
    is_degraded = bool(hydraulic.get("is_degraded", False))
    feed_status = hydraulic.get("feed_status", "live")
    lag_minutes = hydraulic.get("lag_minutes", 0) or 0

    t_ev = temporal.get("evidence", {})
    c_ev = citizen.get("evidence", {})
    h_ev = hydraulic.get("evidence", {})

    conflicts: list[str] = []
    caveats: list[str] = []
    review_required = False
    auto_dispatch_blocked = False

    # Base priority score from impact ranker
    fused_score = float(impact["base_priority_score"])

    # Determine dominant pattern & conflict policy
    if is_billing:
        pattern = "billing_batch_artifact"
        recommended_action = "meter_audit_review"
        priority_tier = "ARTIFACT_REVIEW"
        fused_score = min(fused_score, 28.0)
        confidence = 0.86 if not is_degraded else 0.50
        review_required = True
        auto_dispatch_blocked = True
        conflicts.append(
            f"Metered consumption jumped to {t_ev.get('metered_consumption_kl')} kL while inflow "
            f"({t_ev.get('inflow_kl')} kL) and night flow ({t_ev.get('night_flow_kl_h')} kL/h) stayed flat; "
            f"apparent loss is {t_ev.get('apparent_loss_kl_day')} kL/day (artifact signature)."
        )
    elif c_score >= 0.50 and t_score < 0.30 and (h_score < 0.35 or not h_avail):
        # Scenario B: Report flood while SCADA DMA metrics remain flat
        pattern = "report_cluster_uncorroborated"
        recommended_action = "verification_first"
        priority_tier = "VERIFY_FIRST"
        fused_score = min(max(fused_score, 32.0), 49.0)
        confidence = 0.36
        review_required = True
        auto_dispatch_blocked = True
        conflicts.append(
            f"Citizen report burst ({c_ev.get('raw_count', 0)} raw reports clustered into "
            f"{c_ev.get('unique_clusters', 0)} unique issue(s)) conflicts with flat DMA night flow "
            f"({t_ev.get('night_flow_kl_h')} kL/h, {t_ev.get('night_flow_pct_delta'):+.1f}% vs baseline) "
            f"and flat apparent loss ({t_ev.get('apparent_loss_kl_day')} kL/day)."
        )
    elif is_leak and is_heat:
        # Scenario D: Combined physical leak + heat demand surge
        pattern = "combined_leak_and_heat_surge"
        recommended_action = "pressure_and_acoustic_verify"
        priority_tier = "CRITICAL" if fused_score >= 70 else "HIGH"
        confidence = 0.84
        caveats.append(
            f"Multi-cause separation: ~{t_ev.get('estimated_physical_loss_kl_day')} kL/day apparent loss "
            f"co-occurs with ~{t_ev.get('estimated_demand_surge_kl_day')} kL/day daytime heat demand surge."
        )
    elif is_leak and (c_score >= 0.20 or h_score >= 0.35):
        pattern = "night_flow_uplift_corroborated"
        recommended_action = "acoustic_survey_verify"
        priority_tier = "CRITICAL" if fused_score >= 72 else "HIGH"
        confidence = 0.88
    elif is_leak:
        pattern = "night_flow_uplift"
        recommended_action = "acoustic_survey_verify"
        priority_tier = "HIGH" if fused_score >= 55 else "MEDIUM"
        confidence = 0.78
    elif is_recovering:
        pattern = "recovering_to_baseline"
        recommended_action = "monitor_post_repair"
        priority_tier = "RECOVERED"
        fused_score = min(fused_score, 25.0)
        confidence = 0.82
        caveats.append(
            f"Night flow dropped from {t_ev.get('prev_night_flow_kl_h')} to {t_ev.get('night_flow_kl_h')} kL/h; "
            f"apparent loss normalized to {t_ev.get('apparent_loss_kl_day')} kL/day."
        )
    elif is_heat:
        pattern = "heat_demand_surge"
        recommended_action = "monitor_demand_only"
        priority_tier = "MONITOR"
        fused_score = min(fused_score, 30.0)
        confidence = 0.79
        caveats.append("Inflow and metered consumption rose together while night flow remained flat.")
    elif h_score >= 0.35 or c_score >= 0.25:
        pattern = "localized_stress_or_open_wo"
        recommended_action = "verification_first"
        priority_tier = "MEDIUM"
        confidence = 0.62
        review_required = True
    else:
        pattern = "normal_baseline"
        recommended_action = "routine_monitoring"
        priority_tier = "MONITOR"
        confidence = 0.85

    # Per-DMA Degraded Telemetry Policy (Scenario C)
    if is_degraded:
        review_required = True
        auto_dispatch_blocked = True
        confidence = min(confidence, 0.48 if feed_status == "offline" else 0.54)
        obs_ts = t_ev.get("observation_ts", "unknown")
        ov_ts = t_ev.get("overlay_ts") or hydraulic.get("overlay_ts")
        last_live = hydraulic.get("last_live_at", "unknown")
        caveats.append(
            f"DEGRADED TELEMETRY ({feed_status.upper()}): Pressure feed delayed {lag_minutes} min "
            f"(last live {last_live}; metric observation held at {obs_ts}"
            + (f", overlay applied {ov_ts}" if ov_ts else "")
            + "). Confidence capped; human verification required."
        )

    # Global ingest status check
    if global_ingest_status != "ok" and not is_degraded:
        confidence = min(confidence, 0.68)
        caveats.append(f"Global telemetry ingest status is '{global_ingest_status}'.")

    # One-role-down resilience penalty
    if missing_roles:
        confidence = max(0.25, confidence - 0.18 * len(missing_roles))
        review_required = True
        caveats.append(
            f"Fused with degraded intelligence coverage; unavailable role(s): {', '.join(missing_roles)}."
        )

    # Model fallback resilience rule
    if model_service_down:
        confidence = min(confidence, 0.55)
        review_required = True
        auto_dispatch_blocked = True
        caveats.append("ML ranker unavailable; running deterministic fallback ranker (manual review required).")

    # Ambiguous citizen report landmarks flag
    if citizen.get("ambiguous_reports"):
        amb_count = len(citizen["ambiguous_reports"])
        caveats.append(f"{amb_count} citizen report(s) have ambiguous landmarks flagged for analyst review.")

    # Safe human-in-the-loop boundary: high/medium priority leak recommendations always require
    # field verification before excavation or valve action.
    if confidence < 0.60:
        review_required = True
        auto_dispatch_blocked = True

    confidence = round(max(0.10, min(0.95, confidence)), 2)
    if confidence >= 0.75:
        confidence_band = "high"
    elif confidence >= 0.50:
        confidence_band = "medium"
    else:
        confidence_band = "low"

    return {
        "priority_score": round(fused_score, 2),
        "priority_tier": priority_tier,
        "pattern": pattern,
        "recommended_action": recommended_action,
        "confidence": confidence,
        "confidence_band": confidence_band,
        "review_required": review_required,
        "auto_dispatch_blocked": auto_dispatch_blocked,
        "is_degraded": is_degraded,
        "rank_frozen_at": hydraulic.get("last_live_at") if is_degraded else None,
        "missing_roles": missing_roles,
        "conflicts": conflicts,
        "caveats": caveats,
        "role_contributions": {
            "temporal_nrw": round(t_score, 3),
            "hydraulic_stress": round(h_score, 3),
            "citizen_nlp": round(c_score, 3),
            "open_wo_count": h_ev.get("open_work_orders_count", 0),
        },
    }
