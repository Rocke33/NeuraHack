"""HTTP REST API, observability endpoints, and static UI server."""

from __future__ import annotations

import json
import mimetypes
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from backend.config import DB_PATH, DEFAULT_HOST, DEFAULT_PORT, FRONTEND_DIR, MODEL_VERSION, POLICY_VERSION
from backend.ingest import IngestService
from backend.logging_utils import get_logger, log_event
from backend.metrics import MetricsRegistry
from backend.pipeline import PlatformPipeline
from backend.schemas_validator import ValidationError
from backend.store import PlatformStore

logger = get_logger("nrw_server")

VALID_RESILIENCE_ROLES = {"temporal_nrw", "hydraulic_stress", "citizen_nlp"}


class HighConcurrencyHTTPServer(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True
    allow_reuse_address = True


class AppContext:
    def __init__(self, db_path: Path | None = DB_PATH) -> None:
        self.store = PlatformStore(db_path=db_path)
        self.metrics = MetricsRegistry()
        self.ingest = IngestService(store=self.store, metrics=self.metrics)
        self.pipeline = PlatformPipeline(store=self.store, metrics=self.metrics)
        self.ingest.load_baseline(include_extended_history=True)
        # Warm initial priority cache
        self.pipeline.evaluate_priorities()


def make_handler(ctx: AppContext, frontend_dir: Path = FRONTEND_DIR) -> type[BaseHTTPRequestHandler]:
    class RequestHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            # Silence default stderr access logs; structured JSON logger handles events.
            return

        def _send_bytes(
            self, status: int, content: bytes, content_type: str, extra_headers: dict[str, str] | None = None
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(content)

        def _send_json(self, status: int, payload: Any, extra_headers: dict[str, str] | None = None) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self._send_bytes(status, body, "application/json; charset=utf-8", extra_headers)

        def _read_json_body(self) -> Any:
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            try:
                return json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError as exc:
                raise ValidationError(f"Invalid JSON request body: {exc}") from exc

        def do_OPTIONS(self) -> None:  # noqa: N802
            self._send_bytes(HTTPStatus.NO_CONTENT, b"", "text/plain")

        def do_GET(self) -> None:  # noqa: N802
            t0 = time.perf_counter()
            status_code = 200
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)
            try:
                if path == "/health":
                    self._send_json(
                        200,
                        {
                            "status": "degraded"
                            if (ctx.store.global_ingest_status != "ok" or ctx.store.resilience.db_fault_readonly)
                            else "ok",
                            "model_version": MODEL_VERSION,
                            "policy_version": POLICY_VERSION,
                            "eval_ts": ctx.store.eval_ts,
                            "global_ingest_status": ctx.store.global_ingest_status,
                            "resilience": ctx.store.resilience.to_dict(),
                        },
                    )
                elif path == "/ready":
                    ready = len(ctx.store.dmas) > 0
                    status_code = 200 if ready else 503
                    self._send_json(
                        status_code,
                        {
                            "ready": ready,
                            "dmas_loaded": len(ctx.store.dmas),
                            "metrics_rows": len(ctx.store.metrics),
                        },
                    )
                elif path == "/metrics":
                    prom = ctx.metrics.to_prometheus().encode("utf-8")
                    self._send_bytes(200, prom, "text/plain; version=0.0.4; charset=utf-8")
                elif path == "/api/v1/metrics":
                    self._send_json(200, ctx.metrics.summary())
                elif path == "/api/v1/priorities":
                    self._send_json(200, ctx.pipeline.evaluate_priorities())
                elif path.startswith("/api/v1/dmas/"):
                    dma_id = path.split("/")[4]
                    self._send_json(200, ctx.pipeline.get_dma_detail(dma_id))
                elif path == "/api/v1/map":
                    snap = ctx.pipeline.evaluate_priorities()
                    self._send_json(
                        200,
                        {
                            "boundaries": ctx.store.boundaries,
                            "critical_sites": ctx.store.critical_sites,
                            "reports": list(ctx.store.reports.values()),
                            "dmas": [
                                {
                                    "dma_id": item["dma"]["dma_id"],
                                    "name": item["dma"]["name"],
                                    "zone_code": item["dma"]["zone_code"],
                                    "lat": item["dma"]["centroid_lat"],
                                    "lon": item["dma"]["centroid_lon"],
                                    "rank": item["rank"],
                                    "priority_score": item["fusion"]["priority_score"],
                                    "priority_tier": item["fusion"]["priority_tier"],
                                    "pattern": item["fusion"]["pattern"],
                                    "is_degraded": item["fusion"]["is_degraded"],
                                    "confidence": item["fusion"]["confidence"],
                                }
                                for item in snap["queue"]
                            ],
                        },
                    )
                elif path == "/api/v1/crews":
                    self._send_json(200, {"eval_ts": ctx.store.eval_ts, "crews": list(ctx.store.crews.values())})
                elif path == "/api/v1/cases":
                    cases = sorted(ctx.store.cases.values(), key=lambda c: c["updated_at"], reverse=True)
                    self._send_json(200, {"cases": cases})
                elif path == "/api/v1/audit":
                    payload = {
                        "cases_count": len(ctx.store.cases),
                        "cases": list(ctx.store.cases.values()),
                        "audit_events": list(reversed(ctx.store.audit_log[-200:])),
                        "ingest_rejections": list(reversed(ctx.store.ingest_rejections[-100:])),
                    }
                    headers = (
                        {"Content-Disposition": 'attachment; filename="nrw_audit_export.json"'}
                        if qs.get("download") == ["1"]
                        else None
                    )
                    self._send_json(200, payload, extra_headers=headers)
                elif path == "/api/v1/resilience":
                    self._send_json(200, ctx.store.resilience.to_dict())
                else:
                    status_code = self._serve_static(path)
            except KeyError as exc:
                status_code = 404
                self._send_json(404, {"error": str(exc)})
            except Exception as exc:
                status_code = 500
                log_event(logger, "http_get_error", path=path, error=str(exc))
                self._send_json(500, {"error": "Internal server error"})
            finally:
                dur_ms = (time.perf_counter() - t0) * 1000.0
                ctx.metrics.observe_http("GET", path, status_code, dur_ms)

        def do_POST(self) -> None:  # noqa: N802
            t0 = time.perf_counter()
            status_code = 200
            path = urlparse(self.path).path
            try:
                body = self._read_json_body()
                if path == "/api/v1/ingest/metrics":
                    records = body.get("records") if isinstance(body, dict) else body
                    if not isinstance(records, list):
                        raise ValidationError("Expected JSON list or {'records': [...]}")
                    res = ctx.ingest.ingest_metric_records(records)
                    snap = ctx.pipeline.evaluate_priorities()
                    self._send_json(200, {"ingest": res, "summary": snap["summary"]})
                elif path == "/api/v1/ingest/reports":
                    records = body.get("records") if isinstance(body, dict) else body
                    if not isinstance(records, list):
                        raise ValidationError("Expected JSON list or {'records': [...]}")
                    res = ctx.ingest.ingest_report_records(records)
                    snap = ctx.pipeline.evaluate_priorities()
                    self._send_json(200, {"ingest": res, "summary": snap["summary"]})
                elif path == "/api/v1/ingest/test-invalid":
                    res = ctx.ingest.run_invalid_ingest_test()
                    self._send_json(200, res)
                elif path == "/api/v1/scenarios/reset":
                    summary = ctx.ingest.load_baseline(include_extended_history=True)
                    snap = ctx.pipeline.evaluate_priorities()
                    self._send_json(200, {"reset": True, "ingest_summary": summary, "priorities": snap})
                elif path.startswith("/api/v1/scenarios/") and path.endswith("/replay"):
                    scenario_id = path.split("/")[4]
                    reset_first = bool(body.get("reset_first", True)) if isinstance(body, dict) else True
                    res = ctx.ingest.replay_scenario(scenario_id, reset_first=reset_first)
                    snap = ctx.pipeline.evaluate_priorities()
                    self._send_json(200, {"replay": res, "priorities": snap})
                elif path == "/api/v1/cases":
                    case = ctx.pipeline.create_or_open_case(body if isinstance(body, dict) else {})
                    self._send_json(201, {"case": case})
                    status_code = 201
                elif path.startswith("/api/v1/cases/") and path.endswith("/transition"):
                    case_id = path.split("/")[4]
                    case = ctx.pipeline.transition_case(case_id, body if isinstance(body, dict) else {})
                    snap = ctx.pipeline.evaluate_priorities()
                    self._send_json(200, {"case": case, "summary": snap["summary"]})
                elif path == "/api/v1/resilience":
                    if not isinstance(body, dict):
                        raise ValidationError("Expected JSON object")
                    if "model_service_down" in body:
                        ctx.store.resilience.model_service_down = bool(body["model_service_down"])
                    if "db_fault_readonly" in body:
                        ctx.store.resilience.db_fault_readonly = bool(body["db_fault_readonly"])
                    if "disabled_roles" in body:
                        roles = set(body["disabled_roles"] or [])
                        invalid = roles - VALID_RESILIENCE_ROLES
                        if invalid:
                            raise ValidationError(f"Invalid role names: {sorted(invalid)}")
                        ctx.store.resilience.disabled_roles = roles
                    ctx.store.state_version += 1
                    snap = ctx.pipeline.evaluate_priorities()
                    log_event(logger, "resilience_updated", flags=ctx.store.resilience.to_dict())
                    self._send_json(200, {"resilience": ctx.store.resilience.to_dict(), "priorities": snap})
                else:
                    status_code = 404
                    self._send_json(404, {"error": f"Unknown POST endpoint '{path}'"})
            except ValidationError as exc:
                status_code = 400
                self._send_json(400, {"error": str(exc)})
            except KeyError as exc:
                status_code = 404
                self._send_json(404, {"error": str(exc)})
            except RuntimeError as exc:
                status_code = 503
                self._send_json(503, {"error": str(exc), "degraded_db_readonly": True})
            except Exception as exc:
                status_code = 500
                log_event(logger, "http_post_error", path=path, error=str(exc))
                self._send_json(500, {"error": "Internal server error"})
            finally:
                dur_ms = (time.perf_counter() - t0) * 1000.0
                ctx.metrics.observe_http("POST", path, status_code, dur_ms)

        def _serve_static(self, path: str) -> int:
            rel = "index.html" if path in ("/", "") else path.lstrip("/")
            target = (frontend_dir / rel).resolve()
            if not str(target).startswith(str(frontend_dir.resolve())) or not target.is_file():
                self._send_json(404, {"error": "Not found"})
                return 404
            ctype, _ = mimetypes.guess_type(str(target))
            self._send_bytes(200, target.read_bytes(), ctype or "application/octet-stream")
            return 200

    return RequestHandler


def run_server(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> None:
    ctx = AppContext()
    handler_cls = make_handler(ctx)
    server = HighConcurrencyHTTPServer((host, port), handler_cls)
    log_event(
        logger,
        "server_started",
        host=host,
        port=port,
        model_version=MODEL_VERSION,
        policy_version=POLICY_VERSION,
    )
    print(f"NRW Command Platform running at http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    run_server()
