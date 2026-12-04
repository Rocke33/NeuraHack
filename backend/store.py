"""Thread-safe platform state store backed by SQLite with snapshot fallback."""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from backend.config import DEFAULT_EVAL_TS, ResilienceFlags


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class PlatformStore:
    """Holds operational entities, cases, audit logs, and resilience snapshot cache."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.lock = threading.RLock()
        self.db_path = db_path
        self.state_version: int = 1
        self.cached_priority_version: int = 0
        self.resilience = ResilienceFlags()
        self.eval_ts: str = DEFAULT_EVAL_TS
        self.active_scenarios: list[str] = []
        self.global_ingest_status: str = "ok"

        # Master & reference datasets
        self.dmas: dict[str, dict[str, Any]] = {}
        self.boundaries: dict[str, Any] = {"type": "FeatureCollection", "features": []}
        self.critical_sites: list[dict[str, Any]] = []
        self.crews: dict[str, dict[str, Any]] = {}
        self.landmarks: list[dict[str, Any]] = []

        # Operational time-series and signals
        # metrics[(dma_id, ts)] -> dict
        self.metrics: dict[tuple[str, str], dict[str, Any]] = {}
        self.reports: dict[str, dict[str, Any]] = {}
        self.work_orders: dict[str, dict[str, Any]] = {}
        self.pressure_events: dict[str, dict[str, Any]] = {}
        # sensor_status[dma_id] -> dict(sensor_id, dma_id, feed_status, last_live_at, overlay_ts)
        self.sensor_status: dict[str, dict[str, Any]] = {}

        # Case management & audit logs
        self.cases: dict[str, dict[str, Any]] = {}
        self.audit_log: list[dict[str, Any]] = []
        self.ingest_rejections: list[dict[str, Any]] = []
        self.ingest_batches: list[dict[str, Any]] = []

        # Cached snapshot for DB-fault degraded read-only mode
        self.cached_priority_snapshot: dict[str, Any] | None = None

        if self.db_path is not None:
            self._init_sqlite()

    def _init_sqlite(self) -> None:
        assert self.db_path is not None
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS cases (
                    case_id TEXT PRIMARY KEY,
                    dma_id TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts TEXT NOT NULL,
                    entity_type TEXT NOT NULL,
                    entity_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    actor TEXT NOT NULL,
                    details_json TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ingest_rejections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts TEXT NOT NULL,
                    source_name TEXT NOT NULL,
                    row_number INTEGER NOT NULL,
                    reason TEXT NOT NULL,
                    raw_preview TEXT NOT NULL
                )
                """
            )
            conn.commit()

    def persist_case(self, case: dict[str, Any]) -> None:
        if self.resilience.db_fault_readonly:
            raise RuntimeError("Database in degraded read-only mode; write rejected")
        if self.db_path is None:
            return
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                """
                INSERT INTO cases (case_id, dma_id, payload_json, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(case_id) DO UPDATE SET
                    dma_id=excluded.dma_id,
                    payload_json=excluded.payload_json,
                    updated_at=excluded.updated_at
                """,
                (case["case_id"], case["dma_id"], json.dumps(case), utc_now_iso()),
            )
            conn.commit()

    def persist_audit(
        self, entity_type: str, entity_id: str, action: str, actor: str, details: dict[str, Any]
    ) -> dict[str, Any]:
        entry = {
            "ts": utc_now_iso(),
            "entity_type": entity_type,
            "entity_id": entity_id,
            "action": action,
            "actor": actor,
            "details": details,
        }
        with self.lock:
            self.audit_log.append(entry)
            if self.db_path is not None and not self.resilience.db_fault_readonly:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        """
                        INSERT INTO audit_events (ts, entity_type, entity_id, action, actor, details_json)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (entry["ts"], entity_type, entity_id, action, actor, json.dumps(details)),
                    )
                    conn.commit()
        return entry

    def record_rejection(self, source_name: str, row_number: int, reason: str, raw_preview: str) -> None:
        rec = {
            "ts": utc_now_iso(),
            "source_name": source_name,
            "row_number": row_number,
            "reason": reason,
            "raw_preview": raw_preview,
        }
        with self.lock:
            self.ingest_rejections.append(rec)
            if self.db_path is not None and not self.resilience.db_fault_readonly:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute(
                        """
                        INSERT INTO ingest_rejections (ts, source_name, row_number, reason, raw_preview)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (rec["ts"], source_name, row_number, reason, raw_preview),
                    )
                    conn.commit()

    def reset_operational_state(self) -> None:
        with self.lock:
            self.eval_ts = DEFAULT_EVAL_TS
            self.active_scenarios = []
            self.global_ingest_status = "ok"
            self.dmas.clear()
            self.boundaries = {"type": "FeatureCollection", "features": []}
            self.critical_sites.clear()
            self.crews.clear()
            self.landmarks.clear()
            self.metrics.clear()
            self.reports.clear()
            self.work_orders.clear()
            self.pressure_events.clear()
            self.sensor_status.clear()
            self.cases.clear()
            self.audit_log.clear()
            self.ingest_rejections.clear()
            self.ingest_batches.clear()
            self.cached_priority_snapshot = None
            self.state_version += 1
            if self.db_path is not None and not self.resilience.db_fault_readonly:
                with sqlite3.connect(self.db_path) as conn:
                    conn.execute("DELETE FROM cases")
                    conn.execute("DELETE FROM audit_events")
                    conn.execute("DELETE FROM ingest_rejections")
                    conn.commit()

    def get_dma_metrics_series(self, dma_id: str) -> list[dict[str, Any]]:
        with self.lock:
            rows = [m for (d, _), m in self.metrics.items() if d == dma_id]
            rows.sort(key=lambda r: r["ts"])
            return rows
