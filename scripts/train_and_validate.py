#!/usr/bin/env python3
"""Offline training & validation for the Constrained Impact Ranker.

1. Trains an L2-regularized logistic regression model (gradient descent) over
   the 7 normalized multi-role features on synthetic labeled episodes.
2. Saves calibrated weights to models/ranker_weights.json.
3. Validates the full Temporal/NRW + Fusion pipeline against samples/holdout_injection.csv
   (filling metered_consumption_kl and inflow_kl consistently for a complete test record).
"""

from __future__ import annotations

import csv
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from backend.config import RANKER_WEIGHTS_PATH, SAMPLES_DIR
from backend.metrics import MetricsRegistry
from backend.ingest import IngestService
from backend.roles.temporal_nrw import evaluate_temporal_nrw
from backend.store import PlatformStore

FEATURE_NAMES = [
    "temporal_anomaly",
    "hydraulic_stress",
    "citizen_report_signal",
    "nrw_volume_norm",
    "critical_site_impact",
    "sla_urgency",
    "population_norm",
]

# Representative labeled episodes (feature dicts -> target priority label 1=dispatch/investigate, 0=suppress/monitor)
TRAINING_EPISODES = [
    # Confirmed physical leaks (high temporal + hydraulic + nrw)
    ({"temporal_anomaly": 0.90, "hydraulic_stress": 0.80, "citizen_report_signal": 0.45, "nrw_volume_norm": 0.95, "critical_site_impact": 0.70, "sla_urgency": 0.60, "population_norm": 0.85}, 1.0),
    ({"temporal_anomaly": 0.72, "hydraulic_stress": 0.65, "citizen_report_signal": 0.55, "nrw_volume_norm": 0.55, "critical_site_impact": 0.85, "sla_urgency": 0.84, "population_norm": 0.65}, 1.0),
    ({"temporal_anomaly": 0.68, "hydraulic_stress": 0.25, "citizen_report_signal": 0.15, "nrw_volume_norm": 0.45, "critical_site_impact": 0.60, "sla_urgency": 0.50, "population_norm": 0.50}, 1.0),
    ({"temporal_anomaly": 0.82, "hydraulic_stress": 0.55, "citizen_report_signal": 0.00, "nrw_volume_norm": 0.75, "critical_site_impact": 0.90, "sla_urgency": 0.70, "population_norm": 0.70}, 1.0),
    # Mild/moderate stress with high SLA + hospital nearby
    ({"temporal_anomaly": 0.45, "hydraulic_stress": 0.50, "citizen_report_signal": 0.25, "nrw_volume_norm": 0.25, "critical_site_impact": 0.95, "sla_urgency": 0.75, "population_norm": 0.72}, 1.0),
    # Uncorroborated report flood (flat temporal, flat hydraulic) -> verify first, not top leak priority
    ({"temporal_anomaly": 0.05, "hydraulic_stress": 0.15, "citizen_report_signal": 0.78, "nrw_volume_norm": 0.02, "critical_site_impact": 0.75, "sla_urgency": 0.00, "population_norm": 0.48}, 0.0),
    # Billing-batch artifact -> suppress
    ({"temporal_anomaly": 0.08, "hydraulic_stress": 0.10, "citizen_report_signal": 0.10, "nrw_volume_norm": 0.00, "critical_site_impact": 0.85, "sla_urgency": 0.60, "population_norm": 0.72}, 0.0),
    # Heat demand surge alone -> monitor
    ({"temporal_anomaly": 0.18, "hydraulic_stress": 0.12, "citizen_report_signal": 0.05, "nrw_volume_norm": 0.05, "critical_site_impact": 0.65, "sla_urgency": 0.20, "population_norm": 0.75}, 0.0),
    # Normal baselines
    ({"temporal_anomaly": 0.04, "hydraulic_stress": 0.00, "citizen_report_signal": 0.00, "nrw_volume_norm": 0.02, "critical_site_impact": 0.30, "sla_urgency": 0.00, "population_norm": 0.55}, 0.0),
    ({"temporal_anomaly": 0.09, "hydraulic_stress": 0.08, "citizen_report_signal": 0.05, "nrw_volume_norm": 0.04, "critical_site_impact": 0.40, "sla_urgency": 0.10, "population_norm": 0.45}, 0.0),
]


def _sigmoid(z: float) -> float:
    return 1.0 / (1.0 + math.exp(-max(-20.0, min(20.0, z))))


def train_logistic_ranker(epochs: int = 800, lr: float = 0.25, l2: float = 0.02) -> dict:
    w = {name: 0.5 for name in FEATURE_NAMES}
    b = -1.0
    n = len(TRAINING_EPISODES)

    for _ in range(epochs):
        grad_w = {name: 0.0 for name in FEATURE_NAMES}
        grad_b = 0.0
        for feats, y in TRAINING_EPISODES:
            z = b + sum(w[k] * feats[k] for k in FEATURE_NAMES)
            pred = _sigmoid(z)
            err = pred - y
            grad_b += err
            for k in FEATURE_NAMES:
                grad_w[k] += err * feats[k]
        b -= lr * (grad_b / n)
        for k in FEATURE_NAMES:
            w[k] -= lr * ((grad_w[k] / n) + l2 * w[k])

    # Evaluate training accuracy & Brier score
    correct = 0
    brier = 0.0
    for feats, y in TRAINING_EPISODES:
        p = _sigmoid(b + sum(w[k] * feats[k] for k in FEATURE_NAMES))
        brier += (p - y) ** 2
        if (p >= 0.5 and y == 1.0) or (p < 0.5 and y == 0.0):
            correct += 1

    model_doc = {
        "version": "1.2.0-l2-logistic",
        "trained_episodes": n,
        "train_accuracy": round(correct / n, 4),
        "brier_score": round(brier / n, 4),
        "bias": round(b, 4),
        "weights": {k: round(v, 4) for k, v in w.items()},
    }
    RANKER_WEIGHTS_PATH.parent.mkdir(parents=True, exist_ok=True)
    RANKER_WEIGHTS_PATH.write_text(json.dumps(model_doc, indent=2), encoding="utf-8")
    return model_doc


def validate_holdout() -> list[dict]:
    """Evaluate samples/holdout_injection.csv against the 28d extended baseline."""
    store = PlatformStore(db_path=None)
    metrics = MetricsRegistry()
    ingest = IngestService(store=store, metrics=metrics)
    ingest.load_baseline(include_extended_history=True)

    holdout_path = SAMPLES_DIR / "holdout_injection.csv"
    results = []
    with holdout_path.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            dma_id = row["dma_id"].strip()
            nf = float(row["night_flow_kl_h"])
            gt = row["ground_truth_tag"].strip()

            series = store.get_dma_metrics_series(dma_id)
            prev = series[-1]
            prev_nf = float(prev["night_flow_kl_h"])
            prev_met = float(prev["metered_consumption_kl"])
            prev_inf = float(prev["inflow_kl"])

            # Complete partial holdout record: scale inflow excess proportionally with night-flow jump
            nf_delta = max(0.0, nf - prev_nf)
            inflow_est = round(prev_inf + nf_delta * 24.0 * 0.45, 1)
            injected_row = {
                "dma_id": dma_id,
                "ts": row["ts"].strip(),
                "metered_consumption_kl": prev_met,
                "night_flow_kl_h": nf,
                "inflow_kl": inflow_est,
                "data_quality_flags": ["ok"],
                "source": "holdout_validation",
            }
            eval_res = evaluate_temporal_nrw(dma_id, series + [injected_row])
            predicted_leak = bool(eval_res["is_physical_leak"])
            expected_leak = gt == "physical_leak_onset"
            results.append(
                {
                    "dma_id": dma_id,
                    "ts": row["ts"].strip(),
                    "night_flow_kl_h": nf,
                    "ground_truth_tag": gt,
                    "predicted_is_physical_leak": predicted_leak,
                    "anomaly_score": eval_res["anomaly_score"],
                    "patterns": eval_res["patterns"],
                    "passed": predicted_leak == expected_leak,
                }
            )
    return results


if __name__ == "__main__":
    model = train_logistic_ranker()
    print("Trained ranker model:", json.dumps(model, indent=2))
    holdout = validate_holdout()
    print("Holdout validation results:", json.dumps(holdout, indent=2))
    assert all(r["passed"] for r in holdout), "Holdout validation failed!"
