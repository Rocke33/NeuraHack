"""End-to-end intelligence pipeline, case workflow manager, and audit export."""

from __future__ import annotations

from typing import Any

from backend.config import MODEL_VERSION, POLICY_VERSION, RANKER_WEIGHTS_PATH
from backend.fusion.explainer import build_explanation
from backend.fusion.policy import fuse_signals
from backend.logging_utils import get_logger, log_event
from backend.metrics import MetricsRegistry
from backend.roles.citizen_nlp import evaluate_citizen_reports
from backend.roles.hydraulic_stress import evaluate_hydraulic_stress
from backend.roles.impact_ranker import allocate_crews, load_ranker_model, score_dma_impact
from backend.roles.temporal_nrw import evaluate_temporal_nrw
from backend.schemas_validator import VALID_WO_STATUS, ValidationError
from backend.store import PlatformStore, utc_now_iso

logger = get_logger("nrw_pipeline")


class PlatformPipeline:
    def __init__(self, store: PlatformStore, metrics: MetricsRegistry) -> None:
        self.store = store
        self.metrics = metrics
        self.model_weights = load_ranker_model(RANKER_WEIGHTS_PATH)

    def evaluate_priorities(self) -> dict[str, Any]:
        """Run all 4 intelligence roles + Fusion Policy + Explanations across all DMAs."""
        with self.store.lock:
            if self.store.resilience.db_fault_readonly and self.store.cached_priority_snapshot:
                snap = dict(self.store.cached_priority_snapshot)
                snap["degraded_db_readonly"] = True
                snap["system_notice"] = (
                    "Database fault simulated: serving last cached priority snapshot in read-only mode."
                )
                return snap

            if (
                self.store.cached_priority_snapshot is not None
                and self.store.cached_priority_version == self.store.state_version
            ):
                return self.store.cached_priority_snapshot

            dma_ids = sorted(self.store.dmas.keys())
            disabled = self.store.resilience.disabled_roles
            model_down = self.store.resilience.model_service_down

            # Role 3 runs across all reports & gazetteer first
            citizen_by_dma = evaluate_citizen_reports(
                eval_ts=self.store.eval_ts,
                reports=list(self.store.reports.values()),
                landmarks=self.store.landmarks,
                dma_ids=dma_ids,
                disabled=("citizen_nlp" in disabled),
            )

            all_pressure_events = list(self.store.pressure_events.values())
            all_work_orders = list(self.store.work_orders.values())
            all_sites = self.store.critical_sites

            items: list[dict[str, Any]] = []
            conflicts_count = 0
            degraded_count = 0

            for dma_id in dma_ids:
                dma = self.store.dmas[dma_id]
                series = self.store.get_dma_metrics_series(dma_id)
                latest_flags = series[-1]["data_quality_flags"] if series else ["ok"]

                # Role 1: Temporal / NRW Anomaly
                temporal = evaluate_temporal_nrw(
                    dma_id=dma_id,
                    series=series,
                    disabled=("temporal_nrw" in disabled),
                )

                # Role 2: Hydraulic & Asset Stress
                hydraulic = evaluate_hydraulic_stress(
                    dma_id=dma_id,
                    eval_ts=self.store.eval_ts,
                    pressure_events=all_pressure_events,
                    sensor_status=self.store.sensor_status.get(dma_id),
                    work_orders=all_work_orders,
                    latest_metric_flags=latest_flags,
                    disabled=("hydraulic_stress" in disabled),
                )

                # Role 3: Citizen NLP
                citizen = citizen_by_dma[dma_id]

                # Role 4: Impact & Crew-Aware Ranker (scoring step)
                impact = score_dma_impact(
                    dma=dma,
                    temporal=temporal,
                    hydraulic=hydraulic,
                    citizen=citizen,
                    critical_sites=all_sites,
                    model_weights=self.model_weights,
                    model_service_down=model_down,
                )

                # Dedicated Fusion & Conflict Policy Layer
                fusion = fuse_signals(
                    dma=dma,
                    temporal=temporal,
                    hydraulic=hydraulic,
                    citizen=citizen,
                    impact=impact,
                    global_ingest_status=self.store.global_ingest_status,
                    disabled_roles=disabled,
                    model_service_down=model_down,
                )

                if fusion["conflicts"]:
                    conflicts_count += 1
                if fusion["is_degraded"]:
                    degraded_count += 1

                # Linked operator case (if any)
                linked_cases = [
                    c for c in self.store.cases.values() if c["dma_id"] == dma_id
                ]
                linked_cases.sort(key=lambda c: c["updated_at"], reverse=True)

                items.append(
                    {
                        "dma": dma,
                        "roles": {
                            "temporal_nrw": temporal,
                            "hydraulic_stress": hydraulic,
                            "citizen_nlp": citizen,
                            "impact_ranker": impact,
                        },
                        "fusion": fusion,
                        "linked_case": linked_cases[0] if linked_cases else None,
                    }
                )

            # Sort ranked queue: priority_score desc, then DMA id asc
            items.sort(key=lambda x: (-x["fusion"]["priority_score"], x["dma"]["dma_id"]))

            # Crew constraint allocation across ranked items
            allocate_crews(items, list(self.store.crews.values()), self.store.eval_ts)

            # Attach rank index and evidence-bound bilingual explanations
            for idx, item in enumerate(items, start=1):
                item["rank"] = idx
                item["explanation"] = build_explanation(
                    rank=idx,
                    dma=item["dma"],
                    temporal=item["roles"]["temporal_nrw"],
                    hydraulic=item["roles"]["hydraulic_stress"],
                    citizen=item["roles"]["citizen_nlp"],
                    impact=item["roles"]["impact_ranker"],
                    fusion=item["fusion"],
                    crew_plan=item["crew_plan"],
                )

            self.metrics.record_fusion(conflicts_count, degraded_count, model_down)

            snapshot = {
                "eval_ts": self.store.eval_ts,
                "model_version": MODEL_VERSION,
                "policy_version": POLICY_VERSION,
                "active_scenarios": list(self.store.active_scenarios),
                "global_ingest_status": self.store.global_ingest_status,
                "resilience": self.store.resilience.to_dict(),
                "degraded_db_readonly": False,
                "summary": {
                    "total_dmas": len(items),
                    "critical_or_high": sum(
                        1 for it in items if it["fusion"]["priority_tier"] in ("CRITICAL", "HIGH")
                    ),
                    "verify_first": sum(
                        1 for it in items if it["fusion"]["priority_tier"] == "VERIFY_FIRST"
                    ),
                    "degraded_dmas": degraded_count,
                    "conflicts_detected": conflicts_count,
                    "available_crews": sum(
                        1 for c in self.store.crews.values() if c["status"] == "available"
                    ),
                },
                "queue": items,
            }
            self.store.cached_priority_snapshot = snapshot
            self.store.cached_priority_version = self.store.state_version
            return snapshot

    def get_dma_detail(self, dma_id: str) -> dict[str, Any]:
        with self.store.lock:
            dma = self.store.dmas.get(dma_id)
            if not dma:
                raise KeyError(f"Unknown DMA '{dma_id}'")
            series = self.store.get_dma_metrics_series(dma_id)
            # Re-use priority snapshot to ensure consistent role & fusion details
            snap = self.evaluate_priorities()
            queue_item = next((it for it in snap["queue"] if it["dma"]["dma_id"] == dma_id), None)
            events = [pe for pe in self.store.pressure_events.values() if pe["dma_id"] == dma_id]
            wos = [wo for wo in self.store.work_orders.values() if wo["dma_id"] == dma_id]
            sites = [s for s in self.store.critical_sites if s["dma_id"] == dma_id]
            return {
                "dma": dma,
                "priority_item": queue_item,
                "metrics_series": series,
                "pressure_events": events,
                "work_orders": wos,
                "critical_sites": sites,
                "sensor_status": self.store.sensor_status.get(dma_id),
            }

    def create_or_open_case(self, payload: dict[str, Any]) -> dict[str, Any]:
        if self.store.resilience.db_fault_readonly:
            raise RuntimeError("Database in degraded read-only mode; cannot create case")
        dma_id = str(payload.get("dma_id", "")).strip()
        if dma_id not in self.store.dmas:
            raise ValidationError(f"Unknown dma_id '{dma_id}'")
        owner = str(payload.get("owner", "")).strip() or "coordinator_night"
        next_step = str(payload.get("next_step", "")).strip() or "Field verification required"
        assigned_crew_id = payload.get("assigned_crew_id")
        notes = str(payload.get("notes", "")).strip() or "Case opened from priority queue"
        now = utc_now_iso()

        with self.store.lock:
            case_id = f"CASE-{dma_id}-{len(self.store.cases) + 1:03d}"
            status = "assigned" if assigned_crew_id or owner != "unassigned" else "open"
            case = {
                "case_id": case_id,
                "dma_id": dma_id,
                "wo_id": payload.get("wo_id"),
                "status": status,
                "owner": owner,
                "assigned_crew_id": assigned_crew_id,
                "next_step": next_step,
                "resolution_code": None,
                "notes": notes,
                "created_at": now,
                "updated_at": now,
                "audit_history": [
                    {
                        "ts": now,
                        "action": "case_created",
                        "actor": owner,
                        "from_status": None,
                        "to_status": status,
                        "owner": owner,
                        "notes": notes,
                    }
                ],
            }
            self.store.cases[case_id] = case
            self.store.state_version += 1
            self.store.persist_case(case)
            self.store.persist_audit("case", case_id, "case_created", owner, {"dma_id": dma_id, "status": status})
            self.metrics.record_case_transition(status)
            log_event(logger, "case_created", case_id=case_id, dma_id=dma_id, owner=owner)
            return case

    def transition_case(self, case_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        if self.store.resilience.db_fault_readonly:
            raise RuntimeError("Database in degraded read-only mode; cannot update case")
        with self.store.lock:
            case = self.store.cases.get(case_id)
            if not case:
                raise KeyError(f"Case '{case_id}' not found")

            new_status = str(payload.get("status", case["status"])).strip()
            allowed_case_statuses = VALID_WO_STATUS | {"acknowledged", "resolved"}
            if new_status not in allowed_case_statuses:
                raise ValidationError(f"Invalid case status '{new_status}'")

            actor = str(payload.get("actor") or payload.get("owner") or case["owner"] or "operator").strip()
            prev_status = case["status"]
            if "owner" in payload and payload["owner"]:
                case["owner"] = str(payload["owner"]).strip()
            if "assigned_crew_id" in payload:
                case["assigned_crew_id"] = payload["assigned_crew_id"]
            if "next_step" in payload and payload["next_step"]:
                case["next_step"] = str(payload["next_step"]).strip()
            if "resolution_code" in payload:
                case["resolution_code"] = payload["resolution_code"]
            note = str(payload.get("notes") or f"Transitioned {prev_status} -> {new_status}").strip()
            case["notes"] = note
            case["status"] = new_status
            now = utc_now_iso()
            case["updated_at"] = now

            audit_entry = {
                "ts": now,
                "action": f"transition_to_{new_status}",
                "actor": actor,
                "from_status": prev_status,
                "to_status": new_status,
                "owner": case["owner"],
                "assigned_crew_id": case["assigned_crew_id"],
                "notes": note,
            }
            case["audit_history"].append(audit_entry)
            self.store.state_version += 1
            self.store.persist_case(case)

            # Sync linked work order status if applicable
            wo_id = case.get("wo_id")
            if wo_id and wo_id in self.store.work_orders:
                wo = self.store.work_orders[wo_id]
                mapped_wo_status = (
                    "in_progress"
                    if new_status == "acknowledged"
                    else ("closed" if new_status == "resolved" else new_status)
                )
                if mapped_wo_status in VALID_WO_STATUS:
                    wo["status"] = mapped_wo_status
                if case["owner"] and case["owner"] != "unassigned":
                    wo["assignee_role"] = case["owner"]
                if mapped_wo_status == "closed":
                    wo["closed_at"] = now
                    wo["resolution_code"] = case.get("resolution_code")
                    wo["notes"] = note

            self.store.persist_audit(
                "case",
                case_id,
                "case_transition",
                actor,
                {"from": prev_status, "to": new_status, "owner": case["owner"], "notes": note},
            )
            self.metrics.record_case_transition(new_status)
            log_event(
                logger,
                "case_transitioned",
                case_id=case_id,
                from_status=prev_status,
                to_status=new_status,
                owner=case["owner"],
            )
            return case
