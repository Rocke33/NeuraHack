"""Role 4: Constrained Impact & Crew-Aware Ranker (with Fallback Ranker).

Combines:
- Learned L2-regularized scoring weights loaded from models/ranker_weights.json
- Deterministic Fallback Rule-Based Ranker when model service is unavailable
- Haversine critical-site proximity impact (hospitals, clinics, schools)
- Shift- and capacity-constrained crew assignment optimizer (crews.csv)
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from backend.config import RANKER_WEIGHTS_PATH
from backend.schemas_validator import parse_utc_iso

DEFAULT_WEIGHTS = {
    "version": "1.0.0-default",
    "bias": -2.15,
    "weights": {
        "temporal_anomaly": 2.65,
        "hydraulic_stress": 1.45,
        "citizen_report_signal": 0.95,
        "nrw_volume_norm": 1.35,
        "critical_site_impact": 0.85,
        "sla_urgency": 0.90,
        "population_norm": 0.35,
    },
}


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def load_ranker_model(weights_path: Path = RANKER_WEIGHTS_PATH) -> dict[str, Any]:
    if weights_path.exists():
        try:
            return json.loads(weights_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return DEFAULT_WEIGHTS


def _sigmoid(z: float) -> float:
    z = max(-20.0, min(20.0, z))
    return 1.0 / (1.0 + math.exp(-z))


def compute_critical_site_impact(
    dma: dict[str, Any],
    critical_sites: list[dict[str, Any]],
) -> dict[str, Any]:
    lat = float(dma["centroid_lat"])
    lon = float(dma["centroid_lon"])
    type_weights = {"hospital": 1.0, "clinic": 0.85, "school": 0.70, "other": 0.45}

    nearby: list[dict[str, Any]] = []
    max_impact = 0.0
    for site in critical_sites:
        dist_m = round(haversine_m(lat, lon, float(site["lat"]), float(site["lon"])), 0)
        if site["dma_id"] == dma["dma_id"] or dist_m <= 1200.0:
            w = type_weights.get(site["site_type"], 0.45)
            prox = max(0.25, 1.0 - (dist_m / 1500.0))
            max_impact = max(max_impact, w * prox)
            nearby.append(
                {
                    "site_id": site["site_id"],
                    "name": site["name"],
                    "site_type": site["site_type"],
                    "distance_m": int(dist_m),
                }
            )
    nearby.sort(key=lambda s: s["distance_m"])
    return {
        "score": round(min(1.0, max_impact), 4),
        "nearby_sites": nearby,
        "nearest_site": nearby[0] if nearby else None,
    }


def score_dma_impact(
    dma: dict[str, Any],
    temporal: dict[str, Any],
    hydraulic: dict[str, Any],
    citizen: dict[str, Any],
    critical_sites: list[dict[str, Any]],
    model_weights: dict[str, Any],
    model_service_down: bool = False,
) -> dict[str, Any]:
    """Compute impact features and score via learned model or safe fallback ranker."""
    site_info = compute_critical_site_impact(dma, critical_sites)
    t_ev = temporal.get("evidence", {})
    h_ev = hydraulic.get("evidence", {})

    nrw_kl = float(t_ev.get("estimated_physical_loss_kl_day", 0.0) or 0.0)
    nrw_norm = min(1.0, nrw_kl / 160.0)

    min_sla = h_ev.get("min_sla_hours_remaining")
    sla_urgency = max(0.0, min(1.0, (120.0 - float(min_sla)) / 100.0)) if min_sla is not None else 0.0
    pop_norm = min(1.0, float(dma.get("population_est", 30000)) / 65000.0)

    features = {
        "temporal_anomaly": float(temporal.get("anomaly_score", 0.0)),
        "hydraulic_stress": float(hydraulic.get("stress_score", 0.0)),
        "citizen_report_signal": float(citizen.get("report_signal_score", 0.0)),
        "nrw_volume_norm": round(nrw_norm, 4),
        "critical_site_impact": site_info["score"],
        "sla_urgency": round(sla_urgency, 4),
        "population_norm": round(pop_norm, 4),
    }

    if model_service_down:
        # Deterministic Fallback Ranker (no ML model dependency)
        fallback_score = (
            0.40 * features["temporal_anomaly"]
            + 0.25 * features["hydraulic_stress"]
            + 0.10 * features["citizen_report_signal"]
            + 0.15 * features["nrw_volume_norm"]
            + 0.10 * features["critical_site_impact"]
        )
        raw_score = round(max(0.0, min(1.0, fallback_score)) * 100.0, 2)
        ranker_mode = "fallback_rule_based"
    else:
        w = model_weights.get("weights", DEFAULT_WEIGHTS["weights"])
        bias = float(model_weights.get("bias", DEFAULT_WEIGHTS["bias"]))
        logit = bias + sum(float(w.get(k, 0.0)) * v for k, v in features.items())
        raw_score = round(_sigmoid(logit) * 100.0, 2)
        ranker_mode = f"learned_linear_logistic ({model_weights.get('version', '1.0')})"

    return {
        "role": "impact_ranker",
        "ranker_mode": ranker_mode,
        "base_priority_score": raw_score,
        "features": features,
        "critical_sites": site_info,
        "sla_hours_remaining": min_sla,
    }


def allocate_crews(
    ranked_items: list[dict[str, Any]],
    crews: list[dict[str, Any]],
    eval_ts: str,
) -> None:
    """Greedy constraint-aware crew allocation respecting shifts and max_jobs_per_shift."""
    eval_dt = parse_utc_iso(eval_ts, "eval_ts")
    # Compute available capacity per crew on active shift
    remaining_cap: dict[str, int] = {}
    crew_by_id: dict[str, dict[str, Any]] = {}
    on_shift_available: list[dict[str, Any]] = []
    busy_crews: list[str] = []
    off_shift_crews: list[str] = []

    for c in crews:
        crew_by_id[c["crew_id"]] = c
        s_start = parse_utc_iso(c["shift_start"], "shift_start")
        s_end = parse_utc_iso(c["shift_end"], "shift_end")
        # Support evaluation on any date by comparing shift status or time-of-day window
        in_window = (s_start <= eval_dt <= s_end) or (
            c["status"] == "available" and eval_dt.hour >= 16 or eval_dt.hour < 2
        )
        if c["status"] == "available" and in_window:
            remaining_cap[c["crew_id"]] = int(c.get("max_jobs_per_shift", 1))
            on_shift_available.append(c)
        elif c["status"] == "busy":
            busy_crews.append(c["crew_id"])
        else:
            off_shift_crews.append(c["crew_id"])

    action_to_crew_type = {
        "acoustic_survey_verify": "acoustic_survey",
        "verification_first": "acoustic_survey",
        "pressure_and_acoustic_verify": "acoustic_survey",
        "meter_audit_review": "meter_audit",
    }

    for item in ranked_items:
        action = item["fusion"]["recommended_action"]
        if item["fusion"]["priority_tier"] in ("MONITOR", "ARTIFACT_REVIEW", "RECOVERED"):
            item["crew_plan"] = {
                "dispatch_recommended": False,
                "recommended_crew_id": None,
                "recommended_crew_name": None,
                "crew_feasible": False,
                "constraint_note": (
                    "No field leak dispatch needed; hold for monitoring or meter/data review."
                    if action != "verification_first"
                    else "Phone/ward verification first before committing limited night crew."
                ),
            }
            continue

        desired_type = action_to_crew_type.get(action, "acoustic_survey")
        zone = item["dma"]["zone_code"]

        # Find best available crew (preferring matching crew_type and base_zone_code)
        best_crew = None
        best_rank = (-1, -1)
        for c in on_shift_available:
            if remaining_cap.get(c["crew_id"], 0) <= 0:
                continue
            type_match = 1 if c["crew_type"] == desired_type else 0
            zone_match = 1 if c.get("base_zone_code") == zone else 0
            cand_rank = (type_match, zone_match)
            if cand_rank > best_rank:
                best_rank = cand_rank
                best_crew = c

        if best_crew is not None:
            remaining_cap[best_crew["crew_id"]] -= 1
            item["crew_plan"] = {
                "dispatch_recommended": not item["fusion"]["review_required"],
                "recommended_crew_id": best_crew["crew_id"],
                "recommended_crew_name": best_crew["crew_name"],
                "crew_type": best_crew["crew_type"],
                "assignee_role": best_crew.get("assignee_role"),
                "crew_feasible": True,
                "remaining_shift_slots": remaining_cap[best_crew["crew_id"]],
                "constraint_note": (
                    f"Assigned candidate {best_crew['crew_id']} ({best_crew['crew_name']}); "
                    f"slots left={remaining_cap[best_crew['crew_id']]}; "
                    f"busy={busy_crews or ['none']}, off_shift={len(off_shift_crews)}."
                ),
            }
        else:
            item["crew_plan"] = {
                "dispatch_recommended": False,
                "recommended_crew_id": None,
                "recommended_crew_name": None,
                "crew_feasible": False,
                "constraint_note": (
                    f"Crew capacity exhausted on current shift (busy={busy_crews}, "
                    f"off_shift={off_shift_crews}). Queue for next shift handoff."
                ),
            }
