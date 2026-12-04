"""Integration tests for HTTP REST API, case workflow, and DB-fault resilience."""

from __future__ import annotations

import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.server import AppContext, make_handler


class TestApiAndResilience(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.ctx = AppContext(db_path=None)
        handler = make_handler(cls.ctx)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def _req(self, method: str, path: str, body: dict | None = None) -> tuple[int, str]:
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if body is not None else {}
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            return err.code, err.read().decode("utf-8")

    def test_health_ready_metrics_and_priorities(self) -> None:
        st, raw = self._req("GET", "/health")
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(raw)["status"], "ok")

        st, raw = self._req("GET", "/ready")
        self.assertEqual(st, 200)
        self.assertTrue(json.loads(raw)["ready"])

        st, raw = self._req("GET", "/metrics")
        self.assertEqual(st, 200)
        self.assertIn("nrw_http_requests_total", raw)

        st, raw = self._req("GET", "/api/v1/priorities")
        self.assertEqual(st, 200)
        prio = json.loads(raw)
        self.assertEqual(len(prio["queue"]), 8)
        self.assertIn("alert_bn", prio["queue"][0]["explanation"])

    def test_case_transition_and_db_fault_snapshot(self) -> None:
        st, raw = self._req(
            "POST",
            "/api/v1/cases/CASE-WO-8831/transition",
            {
                "status": "acknowledged",
                "owner": "crew_lead_night",
                "assigned_crew_id": "CREW-N1",
                "notes": "Night Acoustic Crew 1 acknowledged dispatch",
            },
        )
        self.assertEqual(st, 200)
        case = json.loads(raw)["case"]
        self.assertEqual(case["status"], "acknowledged")
        self.assertGreaterEqual(len(case["audit_history"]), 2)

        # Simulate DB outage -> GET /api/v1/priorities still succeeds using cached snapshot
        st, _ = self._req("POST", "/api/v1/resilience", {"db_fault_readonly": True})
        self.assertEqual(st, 200)
        st, raw = self._req("GET", "/api/v1/priorities")
        self.assertEqual(st, 200)
        self.assertTrue(json.loads(raw)["degraded_db_readonly"])

        # Write mutation returns 503 safely
        st, _ = self._req(
            "POST",
            "/api/v1/cases/CASE-WO-8831/transition",
            {"status": "closed", "notes": "Should fail in readonly"},
        )
        self.assertEqual(st, 503)

        # Restore DB mode
        st, _ = self._req("POST", "/api/v1/resilience", {"db_fault_readonly": False})
        self.assertEqual(st, 200)


if __name__ == "__main__":
    unittest.main()
