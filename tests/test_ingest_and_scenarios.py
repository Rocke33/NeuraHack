"""Tests for Data_Pack ingest, schema validation, quirks, and Scenarios A-E."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.ingest import IngestService
from backend.metrics import MetricsRegistry
from backend.pipeline import PlatformPipeline
from backend.store import PlatformStore


class TestIngestAndScenarios(unittest.TestCase):
    def setUp(self) -> None:
        self.store = PlatformStore(db_path=None)
        self.metrics = MetricsRegistry()
        self.ingest = IngestService(store=self.store, metrics=self.metrics)
        self.summary = self.ingest.load_baseline(include_extended_history=True)
        self.pipeline = PlatformPipeline(store=self.store, metrics=self.metrics)

    def test_baseline_loads_all_entities_and_preserves_original_rows(self) -> None:
        self.assertEqual(self.summary["accepted"]["dma_master"], 8)
        self.assertEqual(self.summary["accepted"]["dma_metrics"], 232)
        self.assertEqual(self.summary["accepted"]["citizen_reports"], 5)
        self.assertEqual(self.summary["accepted"]["work_orders"], 4)
        self.assertEqual(self.summary["accepted"]["pressure_events"], 3)
        self.assertEqual(self.summary["accepted"]["critical_sites"], 5)
        self.assertEqual(self.summary["accepted"]["crews"], 5)
        self.assertEqual(self.summary["accepted"]["landmark_gazetteer"], 8)
        self.assertEqual(self.store.work_orders["WO-9100"]["assignee_role"], None)

        orig_count = sum(1 for m in self.store.metrics.values() if m["source"] == "original")
        synth_count = sum(1 for m in self.store.metrics.values() if m["source"] == "synthetic_baseline")
        self.assertEqual(orig_count, 17)
        self.assertEqual(synth_count, 215)

    def test_invalid_ingest_rejects_all_bad_rows(self) -> None:
        res = self.ingest.run_invalid_ingest_test()
        self.assertEqual(res["accepted"], 0)
        self.assertEqual(res["rejected"], 6)
        self.assertEqual(len(res["rejections"]), 6)

    def test_scenario_a_billing_spike_detected_as_artifact(self) -> None:
        self.ingest.replay_scenario("A")
        snap = self.pipeline.evaluate_priorities()
        jtr = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-JTR-002")
        self.assertEqual(jtr["fusion"]["pattern"], "billing_batch_artifact")
        self.assertEqual(jtr["fusion"]["priority_tier"], "ARTIFACT_REVIEW")
        self.assertEqual(jtr["fusion"]["recommended_action"], "meter_audit_review")
        self.assertTrue(jtr["fusion"]["review_required"])

    def test_scenario_b_report_flood_conflicts_with_flat_metrics(self) -> None:
        self.ingest.replay_scenario("B")
        snap = self.pipeline.evaluate_priorities()
        dhn = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-DHN-003")
        self.assertEqual(dhn["fusion"]["pattern"], "report_cluster_uncorroborated")
        self.assertEqual(dhn["fusion"]["recommended_action"], "verification_first")
        self.assertLess(dhn["fusion"]["confidence"], 0.50)
        self.assertTrue(dhn["fusion"]["review_required"])
        # 10 burst reports + 1 baseline report in DHN should cluster down significantly
        nlp = dhn["roles"]["citizen_nlp"]
        self.assertGreaterEqual(nlp["raw_report_count"], 10)
        self.assertLess(nlp["unique_clusters"], nlp["raw_report_count"])

    def test_scenario_c_stale_and_offline_pressure_degrades_safely(self) -> None:
        self.ingest.replay_scenario("C")
        snap = self.pipeline.evaluate_priorities()
        self.assertEqual(snap["global_ingest_status"], "degraded")

        gul = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-GUL-014")
        mdp = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-MDP-007")
        dhn = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-DHN-003")

        self.assertTrue(gul["fusion"]["is_degraded"])
        self.assertTrue(mdp["fusion"]["is_degraded"])
        self.assertFalse(dhn["fusion"]["is_degraded"])
        # Original observation timestamp retained while overlay_ts recorded
        self.assertEqual(gul["roles"]["temporal_nrw"]["evidence"]["observation_ts"], "2025-12-01T00:00:00Z")
        self.assertEqual(gul["roles"]["temporal_nrw"]["evidence"]["overlay_ts"], "2025-12-01T18:00:00Z")
        # Never show high certainty on stale/offline feeds
        self.assertLessEqual(gul["fusion"]["confidence"], 0.55)
        self.assertLessEqual(mdp["fusion"]["confidence"], 0.50)
        self.assertNotEqual(gul["fusion"]["confidence_band"], "high")
        self.assertTrue(gul["fusion"]["review_required"])

    def test_scenario_b_and_c_combined_replay(self) -> None:
        self.ingest.replay_scenario("B+C")
        snap = self.pipeline.evaluate_priorities()
        dhn = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-DHN-003")
        gul = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-GUL-014")
        self.assertEqual(dhn["fusion"]["pattern"], "report_cluster_uncorroborated")
        self.assertTrue(gul["fusion"]["is_degraded"])

    def test_scenario_d_combined_stress_multi_cause(self) -> None:
        self.ingest.replay_scenario("D")
        snap = self.pipeline.evaluate_priorities()
        mdp = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-MDP-007")
        self.assertEqual(mdp["fusion"]["pattern"], "combined_leak_and_heat_surge")
        self.assertGreater(mdp["roles"]["temporal_nrw"]["evidence"]["estimated_physical_loss_kl_day"], 100.0)
        self.assertGreater(mdp["roles"]["temporal_nrw"]["evidence"]["estimated_demand_surge_kl_day"], 40.0)

    def test_scenario_e_case_closure_and_rank_refresh(self) -> None:
        self.ingest.replay_scenario("E")
        snap = self.pipeline.evaluate_priorities()
        wo = self.store.work_orders["WO-8831"]
        self.assertEqual(wo["status"], "closed")
        self.assertEqual(wo["assignee_role"], "crew_lead_night")  # Preserved owner!
        self.assertEqual(wo["resolution_code"], "leak_repaired")

        gul = next(q for q in snap["queue"] if q["dma"]["dma_id"] == "DMA-GUL-014")
        self.assertEqual(gul["fusion"]["pattern"], "recovering_to_baseline")
        self.assertEqual(gul["linked_case"]["status"], "closed")


if __name__ == "__main__":
    unittest.main()
