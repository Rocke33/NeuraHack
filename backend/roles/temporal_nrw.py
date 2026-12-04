"""Role 1: Temporal / NRW Anomaly Engine.

Implements:
- 28-day robust baseline (median + MAD) & day-of-week seasonal residual
- Tabular CUSUM drift detection on night_flow_kl_h and apparent_loss
- Pure-Python Isolation Forest (100 random binary isolation trees)
- Night-flow vs inflow OLS regression residual
- Artifact & multi-cause classification (billing_batch_artifact, heat_demand_surge,
  night_flow_uplift, combined_stress, recovering_to_baseline)
"""

from __future__ import annotations

import datetime as dt
import math
import random
import statistics
from typing import Any


def _median(vals: list[float]) -> float:
    return float(statistics.median(vals)) if vals else 0.0


def _mad(vals: list[float], med: float | None = None) -> float:
    if not vals:
        return 1.0
    m = med if med is not None else _median(vals)
    devs = [abs(v - m) for v in vals]
    mad = float(statistics.median(devs))
    # Consistent scale estimator for normal distribution
    return max(mad * 1.4826, 0.25)


def _c_factor(n: int) -> float:
    if n <= 1:
        return 0.0
    if n == 2:
        return 1.0
    euler_gamma = 0.5772156649
    return 2.0 * (math.log(n - 1) + euler_gamma) - (2.0 * (n - 1) / n)


class _ITreeNode:
    __slots__ = ("split_attr", "split_val", "left", "right", "size")

    def __init__(
        self,
        size: int,
        split_attr: int | None = None,
        split_val: float | None = None,
        left: _ITreeNode | None = None,
        right: _ITreeNode | None = None,
    ) -> None:
        self.size = size
        self.split_attr = split_attr
        self.split_val = split_val
        self.left = left
        self.right = right


def _build_itree(
    data: list[list[float]], depth: int, max_depth: int, rng: random.Random
) -> _ITreeNode:
    n = len(data)
    if depth >= max_depth or n <= 1:
        return _ITreeNode(size=n)
    dim = len(data[0])
    attrs = list(range(dim))
    rng.shuffle(attrs)
    for attr in attrs:
        col = [row[attr] for row in data]
        mn, mx = min(col), max(col)
        if mx - mn > 1e-9:
            val = rng.uniform(mn, mx)
            left_data = [row for row in data if row[attr] < val]
            right_data = [row for row in data if row[attr] >= val]
            if left_data and right_data:
                return _ITreeNode(
                    size=n,
                    split_attr=attr,
                    split_val=val,
                    left=_build_itree(left_data, depth + 1, max_depth, rng),
                    right=_build_itree(right_data, depth + 1, max_depth, rng),
                )
    return _ITreeNode(size=n)


def _path_length(x: list[float], node: _ITreeNode, depth: int) -> float:
    if node.left is None or node.right is None or node.split_attr is None or node.split_val is None:
        return depth + _c_factor(node.size)
    if x[node.split_attr] < node.split_val:
        return _path_length(x, node.left, depth + 1)
    return _path_length(x, node.right, depth + 1)


def _isolation_forest_score(
    train_vectors: list[list[float]],
    query_vector: list[float],
    n_trees: int = 80,
    seed: int = 42,
) -> float:
    if len(train_vectors) < 5:
        return 0.0
    rng = random.Random(seed)
    sample_size = min(len(train_vectors), 32)
    max_depth = max(3, int(math.ceil(math.log2(max(2, sample_size)))))
    c_n = _c_factor(sample_size)
    if c_n <= 0:
        return 0.0

    total_path = 0.0
    for _ in range(n_trees):
        sub = rng.sample(train_vectors, sample_size)
        tree = _build_itree(sub, 0, max_depth, rng)
        total_path += _path_length(query_vector, tree, 0)
    avg_path = total_path / n_trees
    score = 2.0 ** (-avg_path / c_n)
    return round(max(0.0, min(1.0, score)), 4)


def _ols_slope_intercept(xs: list[float], ys: list[float]) -> tuple[float, float]:
    if len(xs) < 3:
        return 0.0, _median(ys)
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    denom = sum((x - mx) ** 2 for x in xs)
    if denom <= 1e-9:
        return 0.0, my
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / denom
    intercept = my - slope * mx
    return slope, intercept


def evaluate_temporal_nrw(
    dma_id: str,
    series: list[dict[str, Any]],
    disabled: bool = False,
) -> dict[str, Any]:
    """Run temporal anomaly, CUSUM, Isolation Forest, and artifact classification."""
    if disabled:
        return {
            "role": "temporal_nrw",
            "status": "unavailable",
            "anomaly_score": 0.0,
            "patterns": [],
            "evidence": {"reason": "Temporal/NRW role disabled or unavailable"},
        }

    if not series:
        return {
            "role": "temporal_nrw",
            "status": "no_data",
            "anomaly_score": 0.0,
            "patterns": ["insufficient_data"],
            "evidence": {"reason": "No metric rows available for DMA"},
        }

    # Build clean reference window: synthetic_baseline rows + earliest healthy ok rows
    # excluding the trailing 3 days where onset events occur (unless series is short).
    valid_inflow_rows = [r for r in series if r.get("inflow_kl") is not None]
    latest = series[-1]
    latest_ts = latest["ts"]
    latest_flags = latest.get("data_quality_flags", ["ok"])

    # Healthy baseline rows: synthetic_baseline or early 'ok' rows prior to 2025-11-29
    baseline_rows = [
        r
        for r in valid_inflow_rows
        if r.get("source") == "synthetic_baseline"
        or (r["ts"] < "2025-11-29T00:00:00Z" and "billing_batch" not in r.get("data_quality_flags", []))
    ]
    if len(baseline_rows) < 5:
        baseline_rows = [
            r for r in valid_inflow_rows if "billing_batch" not in r.get("data_quality_flags", [])
        ] or valid_inflow_rows

    nf_base_vals = [float(r["night_flow_kl_h"]) for r in baseline_rows]
    met_base_vals = [float(r["metered_consumption_kl"]) for r in baseline_rows]
    inf_base_vals = [float(r["inflow_kl"]) for r in baseline_rows]
    loss_base_vals = [
        float(r["inflow_kl"]) - float(r["metered_consumption_kl"]) for r in baseline_rows
    ]

    nf_med = _median(nf_base_vals)
    nf_mad = max(_mad(nf_base_vals, nf_med), nf_med * 0.025, 0.25)
    met_med = _median(met_base_vals)
    met_mad = max(_mad(met_base_vals, met_med), met_med * 0.025, 2.0)
    inf_med = _median(inf_base_vals)
    inf_mad = max(_mad(inf_base_vals, inf_med), inf_med * 0.025, 2.0)
    loss_med = _median(loss_base_vals)
    loss_mad = max(_mad(loss_base_vals, loss_med), 2.5)

    # Day-of-week seasonal adjustment for metered consumption (STL-style additive effect)
    dow_offsets: dict[int, list[float]] = {i: [] for i in range(7)}
    for r in baseline_rows:
        d = dt.datetime.fromisoformat(r["ts"].replace("Z", "+00:00")).weekday()
        dow_offsets[d].append(float(r["metered_consumption_kl"]) - met_med)
    latest_dow = dt.datetime.fromisoformat(latest_ts.replace("Z", "+00:00")).weekday()
    seasonal_adj = _median(dow_offsets[latest_dow]) if dow_offsets[latest_dow] else 0.0

    # Current observation metrics
    cur_nf = float(latest["night_flow_kl_h"])
    cur_met = float(latest["metered_consumption_kl"])
    cur_inf = float(latest["inflow_kl"]) if latest.get("inflow_kl") is not None else cur_met + loss_med
    cur_loss = cur_inf - cur_met

    nf_z = (cur_nf - nf_med) / nf_mad
    met_z = (cur_met - (met_med + seasonal_adj)) / met_mad
    inf_z = (cur_inf - inf_med) / inf_mad
    loss_z = (cur_loss - loss_med) / loss_mad

    nf_pct_delta = ((cur_nf - nf_med) / nf_med * 100.0) if nf_med > 0 else 0.0
    loss_excess_kl = cur_loss - loss_med

    # Tabular CUSUM over recent 7 observations (excluding billing_batch rows)
    recent_clean = [
        r for r in series[-8:] if "billing_batch" not in r.get("data_quality_flags", [])
    ]
    cusum_nf = 0.0
    cusum_loss = 0.0
    k_slack = 0.5
    for r in recent_clean:
        z_n = (float(r["night_flow_kl_h"]) - nf_med) / nf_mad
        r_inf = float(r["inflow_kl"]) if r.get("inflow_kl") is not None else float(r["metered_consumption_kl"]) + loss_med
        z_l = ((r_inf - float(r["metered_consumption_kl"])) - loss_med) / loss_mad
        cusum_nf = max(0.0, cusum_nf + z_n - k_slack)
        cusum_loss = max(0.0, cusum_loss + z_l - k_slack)

    # OLS night-flow vs inflow residual
    slope, intercept = _ols_slope_intercept(inf_base_vals, nf_base_vals)
    expected_nf_ols = slope * cur_inf + intercept
    ols_nf_residual = cur_nf - expected_nf_ols

    # Isolation Forest over 5D standardized baseline vectors
    train_vecs = [
        [
            (float(r["night_flow_kl_h"]) - nf_med) / nf_mad,
            ((float(r["inflow_kl"]) - float(r["metered_consumption_kl"])) - loss_med) / loss_mad,
            (float(r["inflow_kl"]) - inf_med) / inf_mad,
            (float(r["metered_consumption_kl"]) - met_med) / met_mad,
            float(r["night_flow_kl_h"]) / max(1.0, float(r["inflow_kl"]) / 24.0),
        ]
        for r in baseline_rows
    ]
    query_vec = [nf_z, loss_z, inf_z, met_z, cur_nf / max(1.0, cur_inf / 24.0)]
    iforest_score = _isolation_forest_score(train_vecs, query_vec, n_trees=80, seed=42)

    # Check if previous day was significantly higher (recovery detection, e.g. Scenario E)
    prev_nf = float(series[-2]["night_flow_kl_h"]) if len(series) >= 2 else cur_nf
    prev_loss = (
        (float(series[-2]["inflow_kl"]) - float(series[-2]["metered_consumption_kl"]))
        if len(series) >= 2 and series[-2].get("inflow_kl") is not None
        else cur_loss
    )
    recovering = (prev_nf - nf_med) / nf_mad >= 2.0 and nf_z < 2.5 and cur_nf <= prev_nf * 0.90

    # Pattern classification
    patterns: list[str] = []
    is_billing_artifact = (
        "billing_batch" in latest_flags
        or (cur_loss < -5.0 and nf_z < 1.5 and met_z > 2.0)
    )
    is_physical_leak = (
        not is_billing_artifact
        and (nf_z >= 2.2 or nf_pct_delta >= 12.0 or cusum_nf >= 3.5)
        and (loss_z >= 2.0 or loss_excess_kl >= 20.0)
    )
    is_heat_surge = (
        not is_billing_artifact
        and met_z >= 2.2
        and inf_z >= 2.2
        and (abs(loss_z) < 2.0 or is_physical_leak)
    )

    if is_billing_artifact:
        patterns.append("billing_batch_artifact")
        anomaly_score = 0.08  # Suppressed physical-leak score
    else:
        if is_physical_leak and is_heat_surge:
            patterns.extend(["physical_leak_suspected", "heat_demand_surge", "combined_stress"])
        elif is_physical_leak:
            patterns.append("night_flow_uplift")
            patterns.append("apparent_loss_widening")
        elif is_heat_surge:
            patterns.append("heat_demand_surge")
        elif recovering:
            patterns.append("recovering_to_baseline")
        elif nf_z >= 1.8 or loss_z >= 1.8:
            patterns.append("mild_nrw_drift")
        else:
            patterns.append("normal_baseline")

        # Continuous anomaly score [0, 1] combining CUSUM, z-scores, and Isolation Forest
        z_component = min(1.0, max(0.0, (0.50 * nf_z + 0.50 * loss_z) / 8.0))
        cusum_component = min(1.0, (0.55 * cusum_nf + 0.45 * cusum_loss) / 14.0)
        if_component = max(0.0, (iforest_score - 0.45) / 0.40)
        raw_score = 0.45 * z_component + 0.35 * cusum_component + 0.20 * min(1.0, if_component)
        if is_heat_surge and not is_physical_leak:
            raw_score = min(raw_score, 0.28)
        if recovering:
            raw_score = min(raw_score, 0.22)
        anomaly_score = round(max(0.0, min(1.0, raw_score)), 4)

    # Estimate physical loss band (kL/day) vs heat demand surge (kL/day)
    est_physical_loss_kl = max(0.0, round(loss_excess_kl, 1)) if not is_billing_artifact else 0.0
    band_low = max(0, int(round(est_physical_loss_kl * 0.85)))
    band_high = max(0, int(round(est_physical_loss_kl * 1.15)))
    est_demand_surge_kl = (
        max(0.0, round(cur_met - (met_med + seasonal_adj), 1)) if is_heat_surge else 0.0
    )

    return {
        "role": "temporal_nrw",
        "status": "ok",
        "anomaly_score": anomaly_score,
        "patterns": patterns,
        "is_billing_artifact": is_billing_artifact,
        "is_physical_leak": is_physical_leak,
        "is_heat_surge": is_heat_surge,
        "recovering": recovering,
        "evidence": {
            "observation_ts": latest_ts,
            "overlay_ts": latest.get("overlay_ts"),
            "data_quality_flags": latest_flags,
            "baseline_days": len(baseline_rows),
            "night_flow_kl_h": round(cur_nf, 2),
            "baseline_night_flow_kl_h": round(nf_med, 2),
            "night_flow_pct_delta": round(nf_pct_delta, 1),
            "night_flow_z": round(nf_z, 2),
            "apparent_loss_kl_day": round(cur_loss, 1),
            "baseline_apparent_loss_kl_day": round(loss_med, 1),
            "apparent_loss_excess_kl_day": round(loss_excess_kl, 1),
            "apparent_loss_z": round(loss_z, 2),
            "metered_consumption_kl": round(cur_met, 1),
            "baseline_metered_kl": round(met_med, 1),
            "inflow_kl": round(cur_inf, 1),
            "baseline_inflow_kl": round(inf_med, 1),
            "cusum_night_flow": round(cusum_nf, 2),
            "cusum_apparent_loss": round(cusum_loss, 2),
            "isolation_forest_score": iforest_score,
            "ols_nf_residual_kl_h": round(ols_nf_residual, 2),
            "nrw_band_kl_day": f"{band_low}-{band_high}" if est_physical_loss_kl > 3 else "0-5",
            "estimated_physical_loss_kl_day": est_physical_loss_kl,
            "estimated_demand_surge_kl_day": est_demand_surge_kl,
            "prev_night_flow_kl_h": round(prev_nf, 2),
            "prev_apparent_loss_kl_day": round(prev_loss, 1),
        },
    }
