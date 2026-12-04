"""Thread-safe observability metrics with Prometheus exposition."""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from typing import Any


class MetricsRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.start_time = time.time()
        self.http_requests_total: dict[tuple[str, str, int], int] = defaultdict(int)
        self.http_latencies_ms: dict[str, deque[float]] = defaultdict(lambda: deque(maxlen=2000))
        self.ingest_accepted_total: dict[str, int] = defaultdict(int)
        self.ingest_rejected_total: dict[str, int] = defaultdict(int)
        self.fusion_runs_total: int = 0
        self.fusion_conflicts_total: int = 0
        self.degraded_dmas_gauge: int = 0
        self.fallback_ranker_active_gauge: int = 0
        self.case_transitions_total: dict[str, int] = defaultdict(int)
        self.scenario_replays_total: dict[str, int] = defaultdict(int)

    def observe_http(self, method: str, path: str, status: int, duration_ms: float) -> None:
        norm_path = self._normalize_path(path)
        with self._lock:
            self.http_requests_total[(method, norm_path, status)] += 1
            self.http_latencies_ms[norm_path].append(duration_ms)

    def record_ingest(self, entity: str, accepted: int, rejected: int) -> None:
        with self._lock:
            self.ingest_accepted_total[entity] += accepted
            self.ingest_rejected_total[entity] += rejected

    def record_fusion(self, conflicts: int, degraded_dmas: int, fallback_active: bool) -> None:
        with self._lock:
            self.fusion_runs_total += 1
            self.fusion_conflicts_total += conflicts
            self.degraded_dmas_gauge = degraded_dmas
            self.fallback_ranker_active_gauge = 1 if fallback_active else 0

    def record_case_transition(self, to_status: str) -> None:
        with self._lock:
            self.case_transitions_total[to_status] += 1

    def record_scenario(self, scenario_id: str) -> None:
        with self._lock:
            self.scenario_replays_total[scenario_id] += 1

    @staticmethod
    def _normalize_path(path: str) -> str:
        clean = path.split("?")[0]
        if clean.startswith("/api/v1/cases/") and clean.count("/") >= 4:
            parts = clean.split("/")
            parts[4] = "{case_id}"
            return "/".join(parts)
        if clean.startswith("/api/v1/dmas/") and clean.count("/") >= 4:
            parts = clean.split("/")
            parts[4] = "{dma_id}"
            return "/".join(parts)
        return clean

    def summary(self) -> dict[str, Any]:
        with self._lock:
            latency_stats: dict[str, dict[str, float]] = {}
            for path, vals in self.http_latencies_ms.items():
                if not vals:
                    continue
                s = sorted(vals)
                n = len(s)
                latency_stats[path] = {
                    "count": n,
                    "p50_ms": round(s[int(0.50 * (n - 1))], 3),
                    "p95_ms": round(s[int(0.95 * (n - 1))], 3),
                    "p99_ms": round(s[int(0.99 * (n - 1))], 3),
                    "max_ms": round(s[-1], 3),
                }
            return {
                "uptime_seconds": round(time.time() - self.start_time, 1),
                "http_requests_total": sum(self.http_requests_total.values()),
                "http_errors_total": sum(
                    v for (_, _, st), v in self.http_requests_total.items() if st >= 500
                ),
                "latency_by_route": latency_stats,
                "ingest_accepted": dict(self.ingest_accepted_total),
                "ingest_rejected": dict(self.ingest_rejected_total),
                "fusion_runs_total": self.fusion_runs_total,
                "fusion_conflicts_total": self.fusion_conflicts_total,
                "degraded_dmas": self.degraded_dmas_gauge,
                "fallback_ranker_active": bool(self.fallback_ranker_active_gauge),
                "case_transitions": dict(self.case_transitions_total),
                "scenario_replays": dict(self.scenario_replays_total),
            }

    def to_prometheus(self) -> str:
        lines: list[str] = []
        with self._lock:
            lines.append("# HELP nrw_uptime_seconds Platform uptime in seconds")
            lines.append("# TYPE nrw_uptime_seconds gauge")
            lines.append(f"nrw_uptime_seconds {time.time() - self.start_time:.2f}")

            lines.append("# HELP nrw_http_requests_total Total HTTP requests handled")
            lines.append("# TYPE nrw_http_requests_total counter")
            for (method, path, status), count in sorted(self.http_requests_total.items()):
                lines.append(
                    f'nrw_http_requests_total{{method="{method}",path="{path}",status="{status}"}} {count}'
                )

            lines.append("# HELP nrw_ingest_accepted_total Accepted ingest records by entity")
            lines.append("# TYPE nrw_ingest_accepted_total counter")
            for entity, count in sorted(self.ingest_accepted_total.items()):
                lines.append(f'nrw_ingest_accepted_total{{entity="{entity}"}} {count}')

            lines.append("# HELP nrw_ingest_rejected_total Rejected ingest records by entity")
            lines.append("# TYPE nrw_ingest_rejected_total counter")
            for entity, count in sorted(self.ingest_rejected_total.items()):
                lines.append(f'nrw_ingest_rejected_total{{entity="{entity}"}} {count}')

            lines.append("# HELP nrw_fusion_runs_total Total fusion evaluations")
            lines.append("# TYPE nrw_fusion_runs_total counter")
            lines.append(f"nrw_fusion_runs_total {self.fusion_runs_total}")

            lines.append("# HELP nrw_fusion_conflicts_total Detected signal conflicts")
            lines.append("# TYPE nrw_fusion_conflicts_total counter")
            lines.append(f"nrw_fusion_conflicts_total {self.fusion_conflicts_total}")

            lines.append("# HELP nrw_degraded_dmas Number of DMAs currently in degraded mode")
            lines.append("# TYPE nrw_degraded_dmas gauge")
            lines.append(f"nrw_degraded_dmas {self.degraded_dmas_gauge}")

            lines.append("# HELP nrw_fallback_ranker_active 1 if fallback ranker is active")
            lines.append("# TYPE nrw_fallback_ranker_active gauge")
            lines.append(f"nrw_fallback_ranker_active {self.fallback_ranker_active_gauge}")
        return "\n".join(lines) + "\n"
