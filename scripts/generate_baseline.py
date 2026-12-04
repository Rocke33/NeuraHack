#!/usr/bin/env python3
"""Deterministic 28-day extended baseline generator for Data_Pack.

Preserves all original rows from samples/dma_metrics.csv unchanged (marked
source='original') and backfills synthetic healthy baseline days from
2025-11-03T00:00:00Z through the day prior to each DMA's earliest original
observation (marked source='synthetic_baseline').
"""

from __future__ import annotations

import csv
import datetime as dt
import math
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT / "samples"
OUT_PATH = ROOT / "data" / "extended_baseline.csv"

# Healthy baseline parameters per DMA calibrated to the earliest normal days
# in samples/dma_metrics.csv so baseline statistics match the starter pack.
DMA_BASELINES = {
    "DMA-GUL-014": {"metered": 700.0, "night_flow": 18.2, "inflow": 735.0},
    "DMA-DHN-003": {"metered": 380.5, "night_flow": 12.4, "inflow": 390.5},
    "DMA-MDP-007": {"metered": 510.0, "night_flow": 15.0, "inflow": 520.0},
    "DMA-JTR-002": {"metered": 445.0, "night_flow": 14.1, "inflow": 460.0},
    "DMA-UTT-011": {"metered": 398.0, "night_flow": 11.2, "inflow": 405.0},
    "DMA-BRD-005": {"metered": 378.0, "night_flow": 8.5, "inflow": 400.0},
    "DMA-MOT-012": {"metered": 238.0, "night_flow": 7.1, "inflow": 250.0},
    "DMA-MDP-019": {"metered": 590.0, "night_flow": 16.2, "inflow": 600.0},
}

START_DATE = dt.datetime(2025, 11, 3, 0, 0, 0, tzinfo=dt.timezone.utc)


def generate_extended_baseline(
    samples_dir: Path = SAMPLES_DIR,
    out_path: Path = OUT_PATH,
    seed: int = 20260412,
) -> list[dict[str, str]]:
    rng = random.Random(seed)
    metrics_path = samples_dir / "dma_metrics.csv"

    original_rows: list[dict[str, str]] = []
    earliest_by_dma: dict[str, dt.datetime] = {}

    with metrics_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            row_copy = {
                "dma_id": row["dma_id"].strip(),
                "ts": row["ts"].strip(),
                "metered_consumption_kl": row["metered_consumption_kl"].strip(),
                "night_flow_kl_h": row["night_flow_kl_h"].strip(),
                "inflow_kl": row["inflow_kl"].strip(),
                "data_quality_flags": row["data_quality_flags"].strip(),
                "ground_truth_tag": (row.get("ground_truth_tag") or "").strip(),
                "source": "original",
            }
            original_rows.append(row_copy)
            ts_val = dt.datetime.fromisoformat(row_copy["ts"].replace("Z", "+00:00"))
            dma_id = row_copy["dma_id"]
            if dma_id not in earliest_by_dma or ts_val < earliest_by_dma[dma_id]:
                earliest_by_dma[dma_id] = ts_val

    synthetic_rows: list[dict[str, str]] = []
    for dma_id, base in DMA_BASELINES.items():
        cutoff = earliest_by_dma[dma_id]
        cur = START_DATE
        day_idx = 0
        while cur < cutoff:
            # Mild weekly cycle (Fri/Sat weekend in Dhaka: weekday 4=Fri, 5=Sat)
            weekday = cur.weekday()
            weekend_factor = 1.015 if weekday in (4, 5) else 0.995
            seasonal = 1.0 + 0.008 * math.sin(2.0 * math.pi * day_idx / 7.0)
            demand_mult = weekend_factor * seasonal

            # Co-moving demand noise keeps apparent loss steady
            demand_noise = rng.gauss(0.0, 0.009)
            metered = round(base["metered"] * demand_mult * (1.0 + demand_noise), 1)
            base_loss = base["inflow"] - base["metered"]
            loss_noise = rng.gauss(0.0, max(0.8, base_loss * 0.04))
            inflow = round(metered + max(2.0, base_loss + loss_noise), 1)

            # Night flow stays stable with tiny measurement jitter and below inflow/24
            nf_noise = rng.gauss(0.0, max(0.12, base["night_flow"] * 0.015))
            night_flow = round(
                min((inflow / 24.0) - 0.5, max(1.0, base["night_flow"] + nf_noise)), 1
            )

            synthetic_rows.append(
                {
                    "dma_id": dma_id,
                    "ts": cur.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "metered_consumption_kl": f"{metered:.1f}",
                    "night_flow_kl_h": f"{night_flow:.1f}",
                    "inflow_kl": f"{inflow:.1f}",
                    "data_quality_flags": "ok",
                    "ground_truth_tag": "",
                    "source": "synthetic_baseline",
                }
            )
            cur += dt.timedelta(days=1)
            day_idx += 1

    all_rows = synthetic_rows + original_rows
    all_rows.sort(key=lambda r: (r["dma_id"], r["ts"]))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "dma_id",
        "ts",
        "metered_consumption_kl",
        "night_flow_kl_h",
        "inflow_kl",
        "data_quality_flags",
        "ground_truth_tag",
        "source",
    ]
    with out_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(all_rows)

    return all_rows


if __name__ == "__main__":
    rows = generate_extended_baseline()
    orig_count = sum(1 for r in rows if r["source"] == "original")
    synth_count = sum(1 for r in rows if r["source"] == "synthetic_baseline")
    print(
        f"Generated {OUT_PATH}: total={len(rows)} rows "
        f"(original={orig_count}, synthetic_baseline={synth_count})"
    )
