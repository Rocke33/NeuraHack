"""Tests for intelligence roles, fusion policy, resilience, and safety guardrails."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.ingest import IngestService
from backend.logging_utils import redact_pii
from backend.metrics import MetricsRegistry
from backend.pipeline import PlatformPipeline
from backend.roles.citizen_nlp import resolve_report_dma
from backend.store import PlatformStore


class TestIntelligenceAndFusion(unittest.TestCase):
    def setUp(self) -> None:
        self.store = PlatformStore(db_path=None)
        self.metrics = MetricsRegistry()
        self.ingest = IngestService(store=self.store, metrics=self.metrics)
        self.ingest.load_baseline(include_extended_history=True)
        self.pipeline = PlatformPipeline(store=self.store, metrics=self.metrics)

    def test_ambiguous_landmark_flagged_not_guessed(self) -> None:
        amb_report = {
            "report_id": "RPT-AMB-1",
            "ts": "2025-12-01T17:00:00Z",
            "channel": "social",
            "text": "Mirpur area has low pressure today",
            "language": "en",
            "landmark": "Mirpur",
            "dma_id_hint": None,
        }
        dma_id, method, note = resolve_report_dma(amb_report, self.store.landmarks)
        self.assertIsNone(dma_id)
        self.assertEqual(method, "ambiguous_flagged")
        self.assertIsNotNone(note)

    def test_model_service_down_uses_fallback_ranker(self) -> None:
        self.store.resilience.model_service_down = True
        snap = self.pipeline.evaluate_priorities()
        top = snap["queue"][0]
        self.assertEqual(top["roles"]["impact_ranker"]["ranker_mode"], "fallback_rule_based")
        self.assertTrue(top["fusion"]["review_required"])
        self.assertTrue(top["fusion"]["auto_dispatch_blocked"])

    def test_one_role_down_graceful_fusion(self) -> None:
        self.store.resilience.disabled_roles = {"citizen_nlp"}
        snap = self.pipeline.evaluate_priorities()
        top = snap["queue"][0]
        self.assertIn("citizen_nlp", top["fusion"]["missing_roles"])
        self.assertEqual(top["roles"]["citizen_nlp"]["status"], "unavailable")
        self.assertTrue(top["fusion"]["review_required"])
        self.assertLessEqual(top["fusion"]["confidence"], 0.77)

    def test_safe_language_and_pii_redaction(self) -> None:
        snap = self.pipeline.evaluate_priorities()
        for item in snap["queue"]:
            text_blob = (
                item["explanation"]["headline_en"]
                + " "
                + item["explanation"]["next_step_en"]
                + " "
                + item["explanation"]["safe_language_notice"]
            ).lower()
            self.assertNotIn("theft proven", text_blob)
            self.assertNotIn("shutoff valve", text_blob)

        redacted = redact_pii("Call +8801711223344 or user@example.com acct:12345678")
        self.assertNotIn("01711223344", redacted)
        self.assertNotIn("user@example.com", redacted)
        self.assertIn("[REDACTED_PHONE]", redacted)
        self.assertIn("[REDACTED_EMAIL]", redacted)


if __name__ == "__main__":
    unittest.main()
