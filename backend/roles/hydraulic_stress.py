"""Role 2: Hydraulic & Asset Stress Engine.

Combines:
- Pressure event severity, kPa drop below nominal 160 kPa, and active status
- Sensor feed health (live / stale / offline) and observation lag vs eval_ts
- Open work-order age (days), SLA urgency (hours remaining), and work-order type
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from backend.schemas_validator import parse_utc_iso

NOMINAL_PRESSURE_KPA = 160.0


def evaluate_hydraulic_stress(
    dma_id: str,
    eval_ts: str,
    pressure_events: list[dict[str, Any]],
    sensor_status: dict[str, Any] | None,
    work_orders: list[dict[str, Any]],
    latest_metric_flags: list[str],
    disabled: bool = False,
) -> dict[str, Any]:
    if disabled:
        return {
            "role": "hydraulic_stress",
            "status": "unavailable",
            "stress_score": 0.0,
            "feed_status": "unknown",
            "lag_minutes": None,
            "is_degraded": True,
            "evidence": {"reason": "Hydraulic/stress role disabled or unavailable"},
        }

    eval_dt: datetime = parse_utc_iso(eval_ts, "eval_ts")

    # 1. Sensor health & staleness calculation
    feed_status = "live"
    sensor_id = f"SNS-{dma_id[-3:]}"
    last_live_at = eval_ts
    overlay_ts = None
    if sensor_status:
        feed_status = sensor_status.get("feed_status", "live")
        sensor_id = sensor_status.get("sensor_id", sensor_id)
        last_live_at = sensor_status.get("last_live_at", eval_ts)
        overlay_ts = sensor_status.get("overlay_ts")

    last_live_dt = parse_utc_iso(last_live_at, "last_live_at")
    lag_minutes = max(0, int(round((eval_dt - last_live_dt).total_seconds() / 60.0)))
    is_degraded = (
        feed_status in ("stale", "offline")
        or "stale" in latest_metric_flags
        or "estimated" in latest_metric_flags
    )

    # 2. Pressure events signal
    sev_weights = {"low": 0.25, "medium": 0.58, "high": 0.88}
    dma_events = [pe for pe in pressure_events if pe["dma_id"] == dma_id]
    active_events = [pe for pe in dma_events if pe.get("ts_end") is None]
    event_score = 0.0
    min_pressure_kpa = NOMINAL_PRESSURE_KPA
    top_event_id = None
    top_event_sev = None

    for pe in dma_events:
        p_kpa = float(pe["pressure_kpa"])
        min_pressure_kpa = min(min_pressure_kpa, p_kpa)
        drop_ratio = max(0.0, (NOMINAL_PRESSURE_KPA - p_kpa) / 50.0)
        is_active = pe.get("ts_end") is None
        recency_mult = 1.0 if is_active else 0.65
        s = min(1.0, (0.60 * sev_weights.get(pe["severity"], 0.3) + 0.40 * drop_ratio) * recency_mult)
        if s > event_score:
            event_score = s
            top_event_id = pe["event_id"]
            top_event_sev = pe["severity"]

    # 3. Open work orders signal
    open_wos = [wo for wo in work_orders if wo["dma_id"] == dma_id and wo["status"] != "closed"]
    wo_score = 0.0
    wo_summaries = []
    min_sla_hours = None
    max_age_days = 0.0

    for wo in open_wos:
        opened_dt = parse_utc_iso(wo["opened_at"], "opened_at")
        age_days = max(0.0, (eval_dt - opened_dt).total_seconds() / 86400.0)
        max_age_days = max(max_age_days, age_days)
        sla_h = wo.get("sla_hours_remaining")
        if sla_h is not None:
            min_sla_hours = sla_h if min_sla_hours is None else min(min_sla_hours, float(sla_h))
        sla_urgency = max(0.0, min(1.0, (120.0 - float(sla_h or 96.0)) / 100.0))
        age_factor = max(0.0, min(1.0, age_days / 14.0))
        type_mult = {
            "suspected_leak": 1.0,
            "pressure_survey": 0.85,
            "meter_audit": 0.40,
            "illegal_connection_review": 0.55,
        }.get(wo["type"], 0.6)
        w_s = min(1.0, (0.50 * sla_urgency + 0.50 * age_factor) * type_mult)
        wo_score = max(wo_score, w_s)
        wo_summaries.append(
            {
                "wo_id": wo["wo_id"],
                "type": wo["type"],
                "status": wo["status"],
                "age_days": round(age_days, 1),
                "sla_hours_remaining": sla_h,
                "assignee_role": wo.get("assignee_role"),
            }
        )

    # 4. Combined hydraulic + asset stress score; attenuated if feed is stale/offline
    raw_stress = min(1.0, 0.58 * event_score + 0.42 * wo_score)
    feed_multiplier = {"live": 1.0, "stale": 0.72, "offline": 0.58}.get(feed_status, 0.7)
    effective_stress = round(raw_stress * feed_multiplier, 4)

    return {
        "role": "hydraulic_stress",
        "status": "degraded" if is_degraded else "ok",
        "stress_score": effective_stress,
        "raw_stress_score": round(raw_stress, 4),
        "feed_status": feed_status,
        "sensor_id": sensor_id,
        "last_live_at": last_live_at,
        "overlay_ts": overlay_ts,
        "lag_minutes": lag_minutes,
        "is_degraded": is_degraded,
        "evidence": {
            "active_pressure_events": len(active_events),
            "total_pressure_events": len(dma_events),
            "min_pressure_kpa": round(min_pressure_kpa, 1),
            "top_event_id": top_event_id,
            "top_event_severity": top_event_sev,
            "open_work_orders_count": len(open_wos),
            "open_work_orders": wo_summaries,
            "max_wo_age_days": round(max_age_days, 1),
            "min_sla_hours_remaining": min_sla_hours,
            "feed_status": feed_status,
            "lag_minutes": lag_minutes,
            "last_live_at": last_live_at,
        },
    }
