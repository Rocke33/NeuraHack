"""Schema and semantic validators matching Data_Pack/schemas/*.json."""

from __future__ import annotations

import datetime as dt
import re
from typing import Any

DMA_ID_RE = re.compile(r"^DMA-[A-Z]{3}-[0-9]{3}$")

VALID_QUALITY_FLAGS = {"ok", "estimated", "stale", "interpolated", "billing_batch"}
VALID_CHANNELS = {"app", "call_center", "social", "ward_booth"}
VALID_LANGUAGES = {"bn", "en", "mixed"}
VALID_WO_TYPES = {"suspected_leak", "meter_audit", "pressure_survey", "illegal_connection_review"}
VALID_WO_STATUS = {"open", "assigned", "in_progress", "closed", "escalated"}
VALID_PRIORITY_HINTS = {"low", "medium", "high"}
VALID_SEVERITIES = {"low", "medium", "high"}
VALID_FEED_STATUS = {"live", "stale", "offline"}
VALID_GLOBAL_INGEST_STATUS = {"ok", "degraded", "down"}
VALID_SITE_TYPES = {"school", "clinic", "hospital", "other"}
VALID_CREW_TYPES = {"acoustic_survey", "excavation_repair", "pressure_survey", "meter_audit"}
VALID_SHIFTS = {"day", "night"}
VALID_CREW_STATUS = {"available", "busy", "off_shift"}


class ValidationError(ValueError):
    """Raised when an ingest record fails schema or referential validation."""


def parse_utc_iso(value: Any, field: str = "ts") -> dt.datetime:
    if not isinstance(value, str) or not value.strip():
        raise ValidationError(f"Missing or invalid timestamp for '{field}'")
    raw = value.strip()
    if raw.endswith("Z"):
        iso = raw[:-1] + "+00:00"
    else:
        iso = raw
    try:
        parsed = dt.datetime.fromisoformat(iso)
    except ValueError as exc:
        raise ValidationError(f"Invalid ISO-8601 timestamp '{raw}' in '{field}'") from exc
    if parsed.tzinfo is None:
        raise ValidationError(f"Timestamp '{raw}' in '{field}' must include timezone (UTC Z)")
    return parsed.astimezone(dt.timezone.utc)


def _opt_str(val: Any) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    if s == "" or s.lower() == "null":
        return None
    return s


def _req_float(val: Any, field: str, minimum: float | None = None) -> float:
    if val is None or str(val).strip() == "":
        raise ValidationError(f"Missing required numeric field '{field}'")
    try:
        num = float(val)
    except (TypeError, ValueError) as exc:
        raise ValidationError(f"Invalid numeric value '{val}' for '{field}'") from exc
    if minimum is not None and num < minimum:
        raise ValidationError(f"Field '{field}'={num} violates minimum {minimum}")
    return num


def _opt_float(val: Any, field: str, minimum: float | None = None) -> float | None:
    s = _opt_str(val)
    if s is None:
        return None
    return _req_float(s, field, minimum=minimum)


def _opt_int(val: Any, field: str, minimum: int | None = None) -> int | None:
    s = _opt_str(val)
    if s is None:
        return None
    try:
        num = int(float(s))
    except (TypeError, ValueError) as exc:
        raise ValidationError(f"Invalid integer value '{val}' for '{field}'") from exc
    if minimum is not None and num < minimum:
        raise ValidationError(f"Field '{field}'={num} violates minimum {minimum}")
    return num


def validate_dma_master(row: dict[str, Any]) -> dict[str, Any]:
    dma_id = _opt_str(row.get("dma_id"))
    if not dma_id or not DMA_ID_RE.match(dma_id):
        raise ValidationError(f"Invalid dma_id '{dma_id}'")
    name = _opt_str(row.get("name"))
    zone_code = _opt_str(row.get("zone_code"))
    if not name or not zone_code:
        raise ValidationError("Missing required 'name' or 'zone_code'")
    return {
        "dma_id": dma_id,
        "name": name,
        "zone_code": zone_code,
        "centroid_lat": _req_float(row.get("centroid_lat"), "centroid_lat"),
        "centroid_lon": _req_float(row.get("centroid_lon"), "centroid_lon"),
        "population_est": _opt_int(row.get("population_est"), "population_est", minimum=0) or 0,
        "pipe_km_est": _opt_float(row.get("pipe_km_est"), "pipe_km_est", minimum=0.0) or 0.0,
        "parent_dma_id": _opt_str(row.get("parent_dma_id")),
    }


def parse_quality_flags(raw: Any) -> list[str]:
    if isinstance(raw, list):
        tokens = [str(t).strip() for t in raw if str(t).strip()]
    elif isinstance(raw, str):
        tokens = [t.strip() for t in raw.split("|") if t.strip()]
    else:
        tokens = []
    if not tokens:
        raise ValidationError("data_quality_flags must contain at least one valid flag")
    invalid = [t for t in tokens if t not in VALID_QUALITY_FLAGS]
    if invalid:
        raise ValidationError(f"Invalid data_quality_flags token(s): {invalid}")
    return tokens


def validate_dma_metric(row: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    dma_id = _opt_str(row.get("dma_id"))
    if not dma_id:
        raise ValidationError("Missing required 'dma_id'")
    if known_dmas and dma_id not in known_dmas:
        raise ValidationError(f"Unknown dma_id '{dma_id}' not present in dma_master")
    ts_dt = parse_utc_iso(row.get("ts"), "ts")
    metered = _req_float(row.get("metered_consumption_kl"), "metered_consumption_kl", minimum=0.0)
    night_flow = _req_float(row.get("night_flow_kl_h"), "night_flow_kl_h", minimum=0.0)
    inflow = _opt_float(row.get("inflow_kl"), "inflow_kl", minimum=0.0)
    flags = parse_quality_flags(row.get("data_quality_flags"))
    gt_tag = _opt_str(row.get("ground_truth_tag"))
    source = _opt_str(row.get("source")) or "original"
    return {
        "dma_id": dma_id,
        "ts": ts_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "metered_consumption_kl": metered,
        "night_flow_kl_h": night_flow,
        "inflow_kl": inflow,
        "data_quality_flags": flags,
        "ground_truth_tag": gt_tag,
        "source": source,
        "overlay_ts": _opt_str(row.get("overlay_ts")),
    }


def validate_citizen_report(row: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    report_id = _opt_str(row.get("report_id"))
    if not report_id:
        raise ValidationError("Missing required 'report_id'")
    ts_dt = parse_utc_iso(row.get("ts"), "ts")
    channel = _opt_str(row.get("channel"))
    if channel not in VALID_CHANNELS:
        raise ValidationError(f"Invalid channel '{channel}'")
    text = _opt_str(row.get("text"))
    if not text or len(text) > 2000:
        raise ValidationError("Missing or oversized report text (>2000 chars)")
    language = _opt_str(row.get("language"))
    if language not in VALID_LANGUAGES:
        raise ValidationError(f"Invalid language '{language}'")
    dma_hint = _opt_str(row.get("dma_id_hint"))
    if dma_hint and known_dmas and dma_hint not in known_dmas:
        raise ValidationError(f"Unknown dma_id_hint '{dma_hint}'")
    return {
        "report_id": report_id,
        "ts": ts_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "channel": channel,
        "text": text,
        "language": language,
        "landmark": _opt_str(row.get("landmark")),
        "dma_id_hint": dma_hint,
        "lat": _opt_float(row.get("lat"), "lat"),
        "lon": _opt_float(row.get("lon"), "lon"),
        "duplicate_of": _opt_str(row.get("duplicate_of")),
    }


def validate_work_order(row: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    wo_id = _opt_str(row.get("wo_id"))
    dma_id = _opt_str(row.get("dma_id"))
    if not wo_id or not dma_id:
        raise ValidationError("Missing required 'wo_id' or 'dma_id'")
    if known_dmas and dma_id not in known_dmas:
        raise ValidationError(f"Unknown dma_id '{dma_id}'")
    opened_dt = parse_utc_iso(row.get("opened_at"), "opened_at")
    wo_type = _opt_str(row.get("type"))
    if wo_type not in VALID_WO_TYPES:
        raise ValidationError(f"Invalid work order type '{wo_type}'")
    status = _opt_str(row.get("status"))
    if status not in VALID_WO_STATUS:
        raise ValidationError(f"Invalid work order status '{status}'")
    prio = _opt_str(row.get("priority_hint"))
    if prio is not None and prio not in VALID_PRIORITY_HINTS:
        raise ValidationError(f"Invalid priority_hint '{prio}'")
    closed_raw = _opt_str(row.get("closed_at"))
    closed_iso = parse_utc_iso(closed_raw, "closed_at").strftime("%Y-%m-%dT%H:%M:%SZ") if closed_raw else None
    return {
        "wo_id": wo_id,
        "dma_id": dma_id,
        "opened_at": opened_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "type": wo_type,
        "status": status,
        "priority_hint": prio or "medium",
        "sla_hours_remaining": _opt_float(row.get("sla_hours_remaining"), "sla_hours_remaining"),
        "assignee_role": _opt_str(row.get("assignee_role")),
        "closed_at": closed_iso,
        "resolution_code": _opt_str(row.get("resolution_code")),
        "notes": _opt_str(row.get("notes")),
    }


def validate_work_order_update(payload: dict[str, Any]) -> dict[str, Any]:
    wo_id = _opt_str(payload.get("wo_id"))
    status = _opt_str(payload.get("status"))
    if not wo_id:
        raise ValidationError("Missing 'wo_id' in work_order_update")
    if status not in VALID_WO_STATUS:
        raise ValidationError(f"Invalid status '{status}' in work_order_update")
    closed_raw = _opt_str(payload.get("closed_at"))
    closed_iso = parse_utc_iso(closed_raw, "closed_at").strftime("%Y-%m-%dT%H:%M:%SZ") if closed_raw else None
    return {
        "wo_id": wo_id,
        "status": status,
        "closed_at": closed_iso,
        "resolution_code": _opt_str(payload.get("resolution_code")),
        "notes": _opt_str(payload.get("notes")),
    }


def validate_pressure_event(row: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    event_id = _opt_str(row.get("event_id"))
    dma_id = _opt_str(row.get("dma_id"))
    if not event_id or not dma_id:
        raise ValidationError("Missing required 'event_id' or 'dma_id'")
    if known_dmas and dma_id not in known_dmas:
        raise ValidationError(f"Unknown dma_id '{dma_id}'")
    ts_start = parse_utc_iso(row.get("ts_start"), "ts_start").strftime("%Y-%m-%dT%H:%M:%SZ")
    ts_end_raw = _opt_str(row.get("ts_end"))
    ts_end = parse_utc_iso(ts_end_raw, "ts_end").strftime("%Y-%m-%dT%H:%M:%SZ") if ts_end_raw else None
    sev = _opt_str(row.get("severity"))
    if sev not in VALID_SEVERITIES:
        raise ValidationError(f"Invalid severity '{sev}'")
    feed_status = _opt_str(row.get("feed_status")) or "live"
    if feed_status not in VALID_FEED_STATUS:
        raise ValidationError(f"Invalid feed_status '{feed_status}'")
    return {
        "event_id": event_id,
        "dma_id": dma_id,
        "ts_start": ts_start,
        "ts_end": ts_end,
        "severity": sev,
        "pressure_kpa": _req_float(row.get("pressure_kpa"), "pressure_kpa"),
        "sensor_id": _opt_str(row.get("sensor_id")) or f"SNS-{dma_id[-3:]}",
        "feed_status": feed_status,
    }


def validate_pressure_feed_status(payload: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    g_status = _opt_str(payload.get("global_ingest_status"))
    if g_status not in VALID_GLOBAL_INGEST_STATUS:
        raise ValidationError(f"Invalid global_ingest_status '{g_status}'")
    sensors_in = payload.get("sensors")
    overlays_in = payload.get("dma_metric_overlay")
    if not isinstance(sensors_in, list) or not isinstance(overlays_in, list):
        raise ValidationError("'sensors' and 'dma_metric_overlay' must be lists")

    sensors = []
    for s in sensors_in:
        dma_id = _opt_str(s.get("dma_id"))
        if known_dmas and dma_id not in known_dmas:
            raise ValidationError(f"Unknown dma_id '{dma_id}' in sensors")
        f_status = _opt_str(s.get("feed_status"))
        if f_status not in VALID_FEED_STATUS:
            raise ValidationError(f"Invalid feed_status '{f_status}'")
        last_live = parse_utc_iso(s.get("last_live_at"), "last_live_at").strftime("%Y-%m-%dT%H:%M:%SZ")
        sensors.append(
            {
                "sensor_id": _opt_str(s.get("sensor_id")) or "",
                "dma_id": dma_id,
                "feed_status": f_status,
                "last_live_at": last_live,
            }
        )

    overlays = []
    for ov in overlays_in:
        dma_id = _opt_str(ov.get("dma_id"))
        if known_dmas and dma_id not in known_dmas:
            raise ValidationError(f"Unknown dma_id '{dma_id}' in dma_metric_overlay")
        ov_ts = parse_utc_iso(ov.get("ts"), "ts").strftime("%Y-%m-%dT%H:%M:%SZ")
        flags = parse_quality_flags(ov.get("data_quality_flags"))
        overlays.append({"dma_id": dma_id, "ts": ov_ts, "data_quality_flags": flags})

    return {
        "global_ingest_status": g_status,
        "sensors": sensors,
        "dma_metric_overlay": overlays,
    }


def validate_critical_site(row: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    site_id = _opt_str(row.get("site_id"))
    name = _opt_str(row.get("name"))
    site_type = _opt_str(row.get("site_type"))
    dma_id = _opt_str(row.get("dma_id"))
    if not site_id or not name or not dma_id:
        raise ValidationError("Missing required critical site field")
    if site_type not in VALID_SITE_TYPES:
        raise ValidationError(f"Invalid site_type '{site_type}'")
    if known_dmas and dma_id not in known_dmas:
        raise ValidationError(f"Unknown dma_id '{dma_id}'")
    return {
        "site_id": site_id,
        "name": name,
        "site_type": site_type,
        "dma_id": dma_id,
        "lat": _req_float(row.get("lat"), "lat"),
        "lon": _req_float(row.get("lon"), "lon"),
    }


def validate_crew(row: dict[str, Any]) -> dict[str, Any]:
    crew_id = _opt_str(row.get("crew_id"))
    crew_name = _opt_str(row.get("crew_name"))
    crew_type = _opt_str(row.get("crew_type"))
    shift = _opt_str(row.get("shift"))
    status = _opt_str(row.get("status"))
    if not crew_id or not crew_name:
        raise ValidationError("Missing required crew_id or crew_name")
    if crew_type not in VALID_CREW_TYPES:
        raise ValidationError(f"Invalid crew_type '{crew_type}'")
    if shift not in VALID_SHIFTS:
        raise ValidationError(f"Invalid shift '{shift}'")
    if status not in VALID_CREW_STATUS:
        raise ValidationError(f"Invalid crew status '{status}'")
    return {
        "crew_id": crew_id,
        "crew_name": crew_name,
        "crew_type": crew_type,
        "assignee_role": _opt_str(row.get("assignee_role")),
        "shift": shift,
        "shift_start": parse_utc_iso(row.get("shift_start"), "shift_start").strftime("%Y-%m-%dT%H:%M:%SZ"),
        "shift_end": parse_utc_iso(row.get("shift_end"), "shift_end").strftime("%Y-%m-%dT%H:%M:%SZ"),
        "status": status,
        "base_zone_code": _opt_str(row.get("base_zone_code")),
        "max_jobs_per_shift": _opt_int(row.get("max_jobs_per_shift"), "max_jobs_per_shift", minimum=1) or 1,
    }


def validate_landmark(row: dict[str, Any], known_dmas: set[str]) -> dict[str, Any]:
    landmark_id = _opt_str(row.get("landmark_id"))
    landmark = _opt_str(row.get("landmark"))
    aliases = _opt_str(row.get("aliases"))
    dma_id = _opt_str(row.get("dma_id"))
    if not landmark_id or not landmark or not aliases or not dma_id:
        raise ValidationError("Missing required landmark_gazetteer field")
    if known_dmas and dma_id not in known_dmas:
        raise ValidationError(f"Unknown dma_id '{dma_id}'")
    return {
        "landmark_id": landmark_id,
        "landmark": landmark,
        "aliases": aliases,
        "dma_id": dma_id,
        "lat": _req_float(row.get("lat"), "lat"),
        "lon": _req_float(row.get("lon"), "lon"),
    }
