"""Data_Pack ingest, validation, quirk normalization, and scenario replay engine."""

from __future__ import annotations

import csv
import json
from pathlib import Path
from typing import Any

from backend.config import EXTENDED_BASELINE_PATH, SAMPLES_DIR, SCENARIOS_DIR
from backend.logging_utils import get_logger, log_event
from backend.metrics import MetricsRegistry
from backend.schemas_validator import (
    ValidationError,
    validate_citizen_report,
    validate_crew,
    validate_critical_site,
    validate_dma_master,
    validate_dma_metric,
    validate_landmark,
    validate_pressure_event,
    validate_pressure_feed_status,
    validate_work_order,
    validate_work_order_update,
)
from backend.store import PlatformStore, utc_now_iso

logger = get_logger("nrw_ingest")


def _read_csv_rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


class IngestService:
    def __init__(
        self,
        store: PlatformStore,
        metrics: MetricsRegistry,
        samples_dir: Path = SAMPLES_DIR,
        scenarios_dir: Path = SCENARIOS_DIR,
        extended_baseline_path: Path = EXTENDED_BASELINE_PATH,
    ) -> None:
        self.store = store
        self.metrics = metrics
        self.samples_dir = samples_dir
        self.scenarios_dir = scenarios_dir
        self.extended_baseline_path = extended_baseline_path

    def load_baseline(self, include_extended_history: bool = True) -> dict[str, Any]:
        """Reset store and load all baseline Data_Pack files + extended 28d history."""
        with self.store.lock:
            self.store.reset_operational_state()
            summary: dict[str, Any] = {"accepted": {}, "rejected": {}}

            # 1. dma_master
            acc, rej = self._ingest_csv(
                "dma_master",
                self.samples_dir / "dma_master.csv",
                lambda r: validate_dma_master(r),
                lambda rec: self.store.dmas.__setitem__(rec["dma_id"], rec),
            )
            summary["accepted"]["dma_master"] = acc
            summary["rejected"]["dma_master"] = rej
            known_dmas = set(self.store.dmas.keys())

            # 2. dma_boundaries.geojson
            geojson_path = self.samples_dir / "dma_boundaries.geojson"
            if geojson_path.exists():
                self.store.boundaries = json.loads(geojson_path.read_text(encoding="utf-8"))

            # 3. dma_metrics (extended baseline if available, else samples/dma_metrics.csv)
            metrics_file = (
                self.extended_baseline_path
                if include_extended_history and self.extended_baseline_path.exists()
                else self.samples_dir / "dma_metrics.csv"
            )
            acc, rej = self._ingest_csv(
                "dma_metrics",
                metrics_file,
                lambda r: validate_dma_metric(r, known_dmas),
                lambda rec: self.store.metrics.__setitem__((rec["dma_id"], rec["ts"]), rec),
            )
            summary["accepted"]["dma_metrics"] = acc
            summary["rejected"]["dma_metrics"] = rej

            # 4. citizen_reports
            acc, rej = self._ingest_csv(
                "citizen_reports",
                self.samples_dir / "citizen_reports.csv",
                lambda r: validate_citizen_report(r, known_dmas),
                lambda rec: self.store.reports.__setitem__(rec["report_id"], rec),
            )
            summary["accepted"]["citizen_reports"] = acc
            summary["rejected"]["citizen_reports"] = rej

            # 5. work_orders
            acc, rej = self._ingest_csv(
                "work_orders",
                self.samples_dir / "work_orders.csv",
                lambda r: validate_work_order(r, known_dmas),
                lambda rec: self.store.work_orders.__setitem__(rec["wo_id"], rec),
            )
            summary["accepted"]["work_orders"] = acc
            summary["rejected"]["work_orders"] = rej

            # 6. pressure_events
            acc, rej = self._ingest_csv(
                "pressure_events",
                self.samples_dir / "pressure_events.csv",
                lambda r: validate_pressure_event(r, known_dmas),
                self._store_pressure_event,
            )
            summary["accepted"]["pressure_events"] = acc
            summary["rejected"]["pressure_events"] = rej

            # Initialize default sensor status for DMAs without explicit pressure events
            for dma_id in known_dmas:
                if dma_id not in self.store.sensor_status:
                    self.store.sensor_status[dma_id] = {
                        "sensor_id": f"SNS-{dma_id[-3:]}",
                        "dma_id": dma_id,
                        "feed_status": "live",
                        "last_live_at": self.store.eval_ts,
                        "overlay_ts": None,
                    }

            # 7. critical_sites
            acc, rej = self._ingest_csv(
                "critical_sites",
                self.samples_dir / "critical_sites.csv",
                lambda r: validate_critical_site(r, known_dmas),
                lambda rec: self.store.critical_sites.append(rec),
            )
            summary["accepted"]["critical_sites"] = acc
            summary["rejected"]["critical_sites"] = rej

            # 8. crews
            acc, rej = self._ingest_csv(
                "crews",
                self.samples_dir / "crews.csv",
                lambda r: validate_crew(r),
                lambda rec: self.store.crews.__setitem__(rec["crew_id"], rec),
            )
            summary["accepted"]["crews"] = acc
            summary["rejected"]["crews"] = rej

            # 9. landmark_gazetteer
            acc, rej = self._ingest_csv(
                "landmark_gazetteer",
                self.samples_dir / "landmark_gazetteer.csv",
                lambda r: validate_landmark(r, known_dmas),
                lambda rec: self.store.landmarks.append(rec),
            )
            summary["accepted"]["landmark_gazetteer"] = acc
            summary["rejected"]["landmark_gazetteer"] = rej

            # Seed initial operator cases from work orders so ownership/audit is immediately visible
            self._seed_initial_cases()
            self.store.ingest_batches.append(
                {
                    "ts": utc_now_iso(),
                    "batch_type": "baseline_load",
                    "summary": summary,
                }
            )
            log_event(logger, "baseline_loaded", summary=summary)
            return summary

    def _store_pressure_event(self, rec: dict[str, Any]) -> None:
        self.store.pressure_events[rec["event_id"]] = rec
        self.store.sensor_status[rec["dma_id"]] = {
            "sensor_id": rec["sensor_id"],
            "dma_id": rec["dma_id"],
            "feed_status": rec["feed_status"],
            "last_live_at": rec["ts_end"] or rec["ts_start"],
            "overlay_ts": None,
        }

    def _seed_initial_cases(self) -> None:
        """Create initial operator cases linked to existing work orders."""
        for wo_id, wo in self.store.work_orders.items():
            dma_id = wo["dma_id"]
            case_id = f"CASE-{wo_id}"
            status = wo["status"]
            owner = wo["assignee_role"] or "unassigned"
            next_step = {
                "suspected_leak": "Acoustic survey - verify leak before excavation",
                "pressure_survey": "Pressure step-test & valve boundary check",
                "meter_audit": "Verify billing batch & meter calibration",
                "illegal_connection_review": "Field audit (review required; non-punitive)",
            }.get(wo["type"], "Operator verification")

            case = {
                "case_id": case_id,
                "dma_id": dma_id,
                "wo_id": wo_id,
                "status": status,
                "owner": owner,
                "assigned_crew_id": "CREW-N1" if wo["assignee_role"] == "crew_lead_night" else None,
                "next_step": next_step,
                "resolution_code": wo.get("resolution_code"),
                "notes": wo.get("notes") or "Seeded from baseline work_orders.csv",
                "created_at": wo["opened_at"],
                "updated_at": wo["opened_at"],
                "audit_history": [
                    {
                        "ts": wo["opened_at"],
                        "action": "case_initialized",
                        "actor": "system_ingest",
                        "from_status": None,
                        "to_status": status,
                        "owner": owner,
                        "notes": f"Linked to {wo_id} ({wo['type']})",
                    }
                ],
            }
            self.store.cases[case_id] = case
            try:
                self.store.persist_case(case)
            except RuntimeError:
                pass

    def _ingest_csv(
        self,
        entity: str,
        path: Path,
        validator: Any,
        on_valid: Any,
        source_label: str | None = None,
    ) -> tuple[int, int]:
        rows = _read_csv_rows(path)
        accepted = 0
        rejected = 0
        src = source_label or str(path.name)
        for idx, row in enumerate(rows, start=2):
            try:
                rec = validator(row)
                on_valid(rec)
                accepted += 1
            except ValidationError as exc:
                rejected += 1
                preview = json.dumps(row, ensure_ascii=False)[:240]
                self.store.record_rejection(src, idx, str(exc), preview)
                log_event(
                    logger,
                    "ingest_row_rejected",
                    entity=entity,
                    source=src,
                    row_number=idx,
                    reason=str(exc),
                )
        self.metrics.record_ingest(entity, accepted, rejected)
        return accepted, rejected

    def run_invalid_ingest_test(self) -> dict[str, Any]:
        """Run samples/invalid_ingest.csv through the strict validator and return rejection log."""
        path = self.samples_dir / "invalid_ingest.csv"
        known_dmas = set(self.store.dmas.keys())
        before_count = len(self.store.ingest_rejections)
        accepted, rejected = self._ingest_csv(
            "dma_metrics_invalid_test",
            path,
            lambda r: validate_dma_metric(r, known_dmas),
            lambda rec: self.store.metrics.__setitem__((rec["dma_id"], rec["ts"]), rec),
            source_label="invalid_ingest.csv",
        )
        new_rejections = self.store.ingest_rejections[before_count:]
        return {
            "file": "samples/invalid_ingest.csv",
            "accepted": accepted,
            "rejected": rejected,
            "rejections": new_rejections,
        }

    def ingest_metric_records(self, records: list[dict[str, Any]], source: str = "api") -> dict[str, Any]:
        if self.store.resilience.db_fault_readonly:
            raise RuntimeError("Database in degraded read-only mode; write ingest blocked")
        known_dmas = set(self.store.dmas.keys())
        accepted = 0
        rejected = 0
        errors = []
        with self.store.lock:
            for idx, raw in enumerate(records, start=1):
                try:
                    rec = validate_dma_metric(raw, known_dmas)
                    self.store.metrics[(rec["dma_id"], rec["ts"])] = rec
                    accepted += 1
                except ValidationError as exc:
                    rejected += 1
                    err = {"row": idx, "reason": str(exc)}
                    errors.append(err)
                    self.store.record_rejection(source, idx, str(exc), json.dumps(raw, ensure_ascii=False)[:240])
            if accepted > 0:
                self.store.state_version += 1
            self.metrics.record_ingest("dma_metrics", accepted, rejected)
        return {"accepted": accepted, "rejected": rejected, "errors": errors}

    def ingest_report_records(self, records: list[dict[str, Any]], source: str = "api") -> dict[str, Any]:
        if self.store.resilience.db_fault_readonly:
            raise RuntimeError("Database in degraded read-only mode; write ingest blocked")
        known_dmas = set(self.store.dmas.keys())
        accepted = 0
        rejected = 0
        errors = []
        with self.store.lock:
            for idx, raw in enumerate(records, start=1):
                try:
                    rec = validate_citizen_report(raw, known_dmas)
                    self.store.reports[rec["report_id"]] = rec
                    accepted += 1
                except ValidationError as exc:
                    rejected += 1
                    err = {"row": idx, "reason": str(exc)}
                    errors.append(err)
                    self.store.record_rejection(source, idx, str(exc), json.dumps(raw, ensure_ascii=False)[:240])
            if accepted > 0:
                self.store.state_version += 1
            self.metrics.record_ingest("citizen_reports", accepted, rejected)
        return {"accepted": accepted, "rejected": rejected, "errors": errors}

    def replay_scenario(self, scenario_id: str, reset_first: bool = True) -> dict[str, Any]:
        """Replay Scenario A, B, C, B+C, D, or E on the baseline."""
        key = scenario_id.strip().upper()
        if key not in {"A", "B", "C", "B+C", "D", "E"}:
            raise ValidationError(f"Unsupported scenario '{scenario_id}'. Choose A, B, C, B+C, D, E.")
        if self.store.resilience.db_fault_readonly:
            raise RuntimeError("Cannot replay scenario while DB is in degraded read-only mode")

        with self.store.lock:
            if reset_first:
                self.load_baseline(include_extended_history=True)

            known_dmas = set(self.store.dmas.keys())
            details: dict[str, Any] = {"scenario": key, "actions": []}

            def apply_a() -> None:
                p = self.scenarios_dir / "scenario_a_billing_spike" / "dma_metrics_overlay.csv"
                acc, rej = self._ingest_csv(
                    "scenario_a_metrics",
                    p,
                    lambda r: validate_dma_metric(r, known_dmas),
                    lambda rec: self.store.metrics.__setitem__((rec["dma_id"], rec["ts"]), rec),
                    source_label="scenario_a/dma_metrics_overlay.csv",
                )
                self.store.eval_ts = "2025-12-02T00:00:00Z"
                self.store.active_scenarios.append("A")
                details["actions"].append({"scenario": "A", "metrics_accepted": acc, "rejected": rej})

            def apply_b() -> None:
                rp = self.scenarios_dir / "scenario_b_report_flood" / "citizen_reports_burst.csv"
                mp = self.scenarios_dir / "scenario_b_report_flood" / "dma_metrics_overlay.csv"
                r_acc, r_rej = self._ingest_csv(
                    "scenario_b_reports",
                    rp,
                    lambda r: validate_citizen_report(r, known_dmas),
                    lambda rec: self.store.reports.__setitem__(rec["report_id"], rec),
                    source_label="scenario_b/citizen_reports_burst.csv",
                )
                m_acc, m_rej = self._ingest_csv(
                    "scenario_b_metrics",
                    mp,
                    lambda r: validate_dma_metric(r, known_dmas),
                    lambda rec: self.store.metrics.__setitem__((rec["dma_id"], rec["ts"]), rec),
                    source_label="scenario_b/dma_metrics_overlay.csv",
                )
                self.store.eval_ts = "2025-12-01T18:00:00Z"
                self.store.active_scenarios.append("B")
                details["actions"].append(
                    {"scenario": "B", "reports_accepted": r_acc, "metrics_accepted": m_acc, "rejected": r_rej + m_rej}
                )

            def apply_c() -> None:
                cp = self.scenarios_dir / "scenario_c_stale_pressure" / "pressure_feed_status.json"
                raw = json.loads(cp.read_text(encoding="utf-8"))
                parsed = validate_pressure_feed_status(raw, known_dmas)
                self.store.global_ingest_status = parsed["global_ingest_status"]

                for sens in parsed["sensors"]:
                    self.store.sensor_status[sens["dma_id"]] = {
                        "sensor_id": sens["sensor_id"],
                        "dma_id": sens["dma_id"],
                        "feed_status": sens["feed_status"],
                        "last_live_at": sens["last_live_at"],
                        "overlay_ts": None,
                    }

                # Apply dma_metric_overlay flags while retaining last known values and original ts
                flagged_dmas = []
                for ov in parsed["dma_metric_overlay"]:
                    dma_id = ov["dma_id"]
                    series = self.store.get_dma_metrics_series(dma_id)
                    if series:
                        latest = series[-1]
                        merged_flags = list(dict.fromkeys(latest["data_quality_flags"] + ov["data_quality_flags"]))
                        if "ok" in merged_flags and len(merged_flags) > 1:
                            merged_flags = [f for f in merged_flags if f != "ok"]
                        latest["data_quality_flags"] = merged_flags
                        latest["overlay_ts"] = ov["ts"]
                        if dma_id in self.store.sensor_status:
                            self.store.sensor_status[dma_id]["overlay_ts"] = ov["ts"]
                        flagged_dmas.append({"dma_id": dma_id, "kept_ts": latest["ts"], "overlay_ts": ov["ts"]})

                self.store.eval_ts = "2025-12-01T18:00:00Z"
                self.store.active_scenarios.append("C")
                details["actions"].append(
                    {
                        "scenario": "C",
                        "global_ingest_status": self.store.global_ingest_status,
                        "flagged_dmas": flagged_dmas,
                    }
                )

            def apply_d() -> None:
                dp = self.scenarios_dir / "scenario_d_combined_stress" / "dma_metrics_overlay.csv"
                acc, rej = self._ingest_csv(
                    "scenario_d_metrics",
                    dp,
                    lambda r: validate_dma_metric(r, known_dmas),
                    lambda rec: self.store.metrics.__setitem__((rec["dma_id"], rec["ts"]), rec),
                    source_label="scenario_d/dma_metrics_overlay.csv",
                )
                self.store.eval_ts = "2025-12-03T00:00:00Z"
                self.store.active_scenarios.append("D")
                details["actions"].append({"scenario": "D", "metrics_accepted": acc, "rejected": rej})

            def apply_e() -> None:
                wp = self.scenarios_dir / "scenario_e_case_closure" / "work_order_update.json"
                mp = self.scenarios_dir / "scenario_e_case_closure" / "dma_metrics_normalize.csv"
                upd_raw = json.loads(wp.read_text(encoding="utf-8"))
                upd = validate_work_order_update(upd_raw)
                wo = self.store.work_orders.get(upd["wo_id"])
                if not wo:
                    raise ValidationError(f"Work order '{upd['wo_id']}' not found for Scenario E")
                prev_status = wo["status"]
                wo["status"] = upd["status"]
                wo["closed_at"] = upd["closed_at"]
                wo["resolution_code"] = upd["resolution_code"]
                wo["notes"] = upd["notes"]

                # Sync linked operator case while preserving owner/assignee_role
                case_id = f"CASE-{wo['wo_id']}"
                case = self.store.cases.get(case_id)
                if case:
                    case_prev = case["status"]
                    case["status"] = upd["status"]
                    case["resolution_code"] = upd["resolution_code"]
                    case["notes"] = upd["notes"] or case["notes"]
                    case["updated_at"] = upd["closed_at"] or utc_now_iso()
                    case["audit_history"].append(
                        {
                            "ts": case["updated_at"],
                            "action": "scenario_e_wo_merge",
                            "actor": case["owner"],
                            "from_status": case_prev,
                            "to_status": upd["status"],
                            "owner": case["owner"],
                            "notes": f"Resolution={upd['resolution_code']}: {upd['notes']}",
                        }
                    )
                    self.store.persist_case(case)
                self.store.persist_audit(
                    "work_order",
                    wo["wo_id"],
                    "work_order_closed",
                    wo.get("assignee_role") or "operator",
                    {"from_status": prev_status, "to_status": upd["status"], "resolution_code": upd["resolution_code"]},
                )
                acc, rej = self._ingest_csv(
                    "scenario_e_metrics",
                    mp,
                    lambda r: validate_dma_metric(r, known_dmas),
                    lambda rec: self.store.metrics.__setitem__((rec["dma_id"], rec["ts"]), rec),
                    source_label="scenario_e/dma_metrics_normalize.csv",
                )
                self.store.eval_ts = "2025-12-02T00:00:00Z"
                self.store.active_scenarios.append("E")
                details["actions"].append(
                    {"scenario": "E", "wo_updated": wo["wo_id"], "metrics_accepted": acc, "rejected": rej}
                )

            if key == "A":
                apply_a()
            elif key == "B":
                apply_b()
            elif key == "C":
                apply_c()
            elif key == "B+C":
                apply_b()
                apply_c()
            elif key == "D":
                apply_d()
            elif key == "E":
                apply_e()

            self.store.state_version += 1
            self.metrics.record_scenario(key)
            log_event(logger, "scenario_replayed", scenario=key, details=details)
            return details
