"""Role 3: Citizen Report NLP, Deduplication, and Gazetteer Resolver.

Implements:
- Bilingual EN / BN / Banglish text normalization
- TF-IDF vectorization over word + character 3-4-grams + cosine similarity clustering
- Explicit `duplicate_of` + implicit time/text similarity deduplication
- Gazetteer alias matching (Bangla, English, Banglish) + ambiguous-location review flag
- Virality / rumor discounting so social floods do not masquerade as SCADA proof
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter, defaultdict
from typing import Any

from backend.schemas_validator import parse_utc_iso

# Banglish & Bangla normalization map for cross-script clustering
_CANONICAL_TERMS = {
    "pani": "water",
    "paani": "water",
    "জল": "water",
    "পানি": "water",
    "chap": "pressure",
    "chaap": "pressure",
    "চাপ": "pressure",
    "kom": "low",
    "কম": "low",
    "একদম": "very",
    "খুব": "very",
    "nei": "no_water",
    "nai": "no_water",
    "নেই": "no_water",
    "আসে": "no_water",
    "না": "not",
    "trickle": "low",
    "dry": "no_water",
    "beribadh": "beribadh",
    "beribandh": "beribadh",
    "বেড়িবাঁধ": "beribadh",
    "বেড়িবাধ": "beribadh",
    "বেড়িবাঁধ": "beribadh",
    "বেড়িবাধ": "beribadh",
    "mohammadpur": "mohammadpur",
    "মোহাম্মদপুর": "mohammadpur",
    "dhanmondi": "dhanmondi",
    "dhanmandi": "dhanmondi",
    "ধানমন্ডি": "dhanmondi",
    "mirpur": "mirpur",
    "মিরপুর": "mirpur",
    "২৭": "27",
    "১০": "10",
    "১২": "12",
}

# Ambiguous broad area tokens that span multiple DMAs if used alone
_AMBIGUOUS_BROAD_TOKENS = {"mirpur", "মিরপুর", "dhaka", "ঢাকা"}


def normalize_text(text: str) -> str:
    s = unicodedata.normalize("NFC", text).lower()
    s = re.sub(r"[-_/.,!?;:()\[\]{}\"']+", " ", s)
    tokens = s.split()
    mapped = [_CANONICAL_TERMS.get(tok, tok) for tok in tokens]
    return " ".join(mapped)


def _extract_ngrams(norm_text: str) -> list[str]:
    words = norm_text.split()
    grams = list(words)
    compact = norm_text.replace(" ", "_")
    for n in (3, 4):
        if len(compact) >= n:
            for i in range(len(compact) - n + 1):
                grams.append(f"c{n}:{compact[i:i+n]}")
    return grams


def _build_tfidf_vectors(docs: list[str]) -> list[dict[str, float]]:
    n_docs = len(docs)
    if n_docs == 0:
        return []
    tokenized = [_extract_ngrams(d) for d in docs]
    df: Counter[str] = Counter()
    for toks in tokenized:
        for tok in set(toks):
            df[tok] += 1

    vectors: list[dict[str, float]] = []
    for toks in tokenized:
        tf = Counter(toks)
        total = max(1, len(toks))
        vec: dict[str, float] = {}
        norm_sq = 0.0
        for tok, cnt in tf.items():
            idf = math.log((1.0 + n_docs) / (1.0 + df[tok])) + 1.0
            w = (cnt / total) * idf
            vec[tok] = w
            norm_sq += w * w
        norm = math.sqrt(norm_sq) or 1.0
        vectors.append({k: v / norm for k, v in vec.items()})
    return vectors


def _cosine_sim(v1: dict[str, float], v2: dict[str, float]) -> float:
    if len(v1) > len(v2):
        v1, v2 = v2, v1
    return sum(val * v2.get(tok, 0.0) for tok, val in v1.items())


def resolve_report_dma(
    report: dict[str, Any],
    landmarks: list[dict[str, Any]],
) -> tuple[str | None, str, str | None]:
    """Resolve DMA for a citizen report using dma_id_hint or landmark gazetteer.

    Returns (dma_id, resolution_method, ambiguity_note).
    """
    if report.get("dma_id_hint"):
        return report["dma_id_hint"], "dma_id_hint", None

    haystack = unicodedata.normalize(
        "NFC", f"{report.get('landmark') or ''} {report.get('text') or ''}".lower()
    )
    matched_dmas: set[str] = set()
    matched_names: list[str] = []

    for lm in landmarks:
        aliases = [unicodedata.normalize("NFC", a.strip().lower()) for a in lm["aliases"].split("|") if a.strip()]
        for alias in aliases:
            if alias and alias in haystack:
                matched_dmas.add(lm["dma_id"])
                matched_names.append(lm["landmark"])
                break

    if len(matched_dmas) == 1:
        return next(iter(matched_dmas)), f"gazetteer:{matched_names[0]}", None

    # Check if broad ambiguous term like "Mirpur" alone appears without number
    tokens = set(re.findall(r"[\w\u0980-\u09FF]+", haystack))
    if len(matched_dmas) > 1 or (tokens & _AMBIGUOUS_BROAD_TOKENS and not matched_dmas):
        return (
            None,
            "ambiguous_flagged",
            f"Ambiguous location reference in report {report['report_id']}; human review required",
        )

    return (
        None,
        "unresolved_flagged",
        f"No matching DMA or gazetteer alias for report {report['report_id']}; review required",
    )


def evaluate_citizen_reports(
    eval_ts: str,
    reports: list[dict[str, Any]],
    landmarks: list[dict[str, Any]],
    dma_ids: list[str],
    disabled: bool = False,
) -> dict[str, dict[str, Any]]:
    """Evaluate and cluster citizen reports across all DMAs."""
    if disabled:
        return {
            dma_id: {
                "role": "citizen_nlp",
                "status": "unavailable",
                "report_signal_score": 0.0,
                "raw_report_count": 0,
                "recent_6h_count": 0,
                "unique_clusters": 0,
                "effective_clusters": 0.0,
                "ambiguous_reports": [],
                "evidence": {"reason": "Citizen NLP role disabled or unavailable"},
            }
            for dma_id in dma_ids
        }

    eval_dt = parse_utc_iso(eval_ts, "eval_ts")

    # Resolve each report's DMA and track ambiguities
    resolved_by_dma: dict[str, list[dict[str, Any]]] = defaultdict(list)
    ambiguous_global: list[dict[str, str]] = []

    for rpt in reports:
        dma_id, method, amb_note = resolve_report_dma(rpt, landmarks)
        if dma_id:
            enriched = dict(rpt)
            enriched["_resolved_via"] = method
            enriched["_norm_text"] = normalize_text(rpt["text"])
            enriched["_dt"] = parse_utc_iso(rpt["ts"], "ts")
            resolved_by_dma[dma_id].append(enriched)
        elif amb_note:
            ambiguous_global.append({"report_id": rpt["report_id"], "note": amb_note})

    results: dict[str, dict[str, Any]] = {}
    for dma_id in dma_ids:
        dma_reports = sorted(resolved_by_dma.get(dma_id, []), key=lambda r: r["_dt"])
        if not dma_reports:
            results[dma_id] = {
                "role": "citizen_nlp",
                "status": "ok",
                "report_signal_score": 0.0,
                "raw_report_count": 0,
                "recent_6h_count": 0,
                "unique_clusters": 0,
                "effective_clusters": 0.0,
                "ambiguous_reports": ambiguous_global,
                "evidence": {
                    "raw_count": 0,
                    "recent_6h_count": 0,
                    "recent_24h_count": 0,
                    "unique_clusters": 0,
                    "dedup_ratio": 0.0,
                    "channels": {},
                    "languages": {},
                    "sample_texts": [],
                },
            }
            continue

        # Filter reports within 72h up to eval_ts (or all if eval_ts is earlier)
        recent_72h = [
            r for r in dma_reports if -3600 <= (eval_dt - r["_dt"]).total_seconds() <= 72 * 3600
        ]
        recent_6h = [
            r for r in dma_reports if -3600 <= (eval_dt - r["_dt"]).total_seconds() <= 6 * 3600
        ]
        recent_24h = [
            r for r in dma_reports if -3600 <= (eval_dt - r["_dt"]).total_seconds() <= 24 * 3600
        ]
        active_window = recent_72h if recent_72h else dma_reports

        # Build TF-IDF vectors for similarity deduplication
        vecs = _build_tfidf_vectors([r["_norm_text"] for r in active_window])
        # Union-find / leader clustering
        clusters: list[list[int]] = []
        id_to_idx = {r["report_id"]: idx for idx, r in enumerate(active_window)}
        assigned_cluster: dict[int, int] = {}

        for idx, r in enumerate(active_window):
            dup_target = r.get("duplicate_of")
            if dup_target and dup_target in id_to_idx:
                root_idx = id_to_idx[dup_target]
                c_id = assigned_cluster.get(root_idx)
                if c_id is not None:
                    clusters[c_id].append(idx)
                    assigned_cluster[idx] = c_id
                    continue

            # Implicit TF-IDF cosine + 3h temporal proximity clustering
            placed = False
            for c_id, members in enumerate(clusters):
                rep_idx = members[0]
                dt_diff_h = abs((r["_dt"] - active_window[rep_idx]["_dt"]).total_seconds()) / 3600.0
                sim = _cosine_sim(vecs[idx], vecs[rep_idx])
                if dt_diff_h <= 3.0 and (sim >= 0.38 or r.get("channel") == "social" and sim >= 0.25):
                    clusters[c_id].append(idx)
                    assigned_cluster[idx] = c_id
                    placed = True
                    break
            if not placed:
                assigned_cluster[idx] = len(clusters)
                clusters.append([idx])

        unique_clusters = len(clusters)
        channels = Counter(r["channel"] for r in active_window)
        languages = Counter(r["language"] for r in active_window)

        # Channel diversity factor: social-only floods get discounted vs multi-channel
        non_social_channels = sum(1 for ch in channels if ch != "social")
        channel_diversity_mult = min(1.25, 0.70 + 0.25 * non_social_channels)

        # Sublinear cluster weighting: sqrt(cluster_size) penalty prevents viral spam inflation
        effective_clusters = sum(1.0 + 0.25 * math.log1p(len(m) - 1) for m in clusters)
        # Weight recency heavily (6h burst)
        recency_boost = min(1.0, len(recent_6h) / 5.0) * 0.25
        raw_score = min(
            1.0,
            ((effective_clusters * channel_diversity_mult) / 4.5) * 0.75 + recency_boost,
        )

        sample_texts = [
            {
                "report_id": r["report_id"],
                "channel": r["channel"],
                "language": r["language"],
                "resolved_via": r["_resolved_via"],
                "text": r["text"],
            }
            for r in active_window[-4:]
        ]

        results[dma_id] = {
            "role": "citizen_nlp",
            "status": "ok",
            "report_signal_score": round(raw_score, 4),
            "raw_report_count": len(active_window),
            "recent_6h_count": len(recent_6h),
            "recent_24h_count": len(recent_24h),
            "unique_clusters": unique_clusters,
            "effective_clusters": round(effective_clusters, 2),
            "channel_diversity_mult": round(channel_diversity_mult, 2),
            "ambiguous_reports": ambiguous_global,
            "evidence": {
                "raw_count": len(active_window),
                "recent_6h_count": len(recent_6h),
                "recent_24h_count": len(recent_24h),
                "unique_clusters": unique_clusters,
                "dedup_ratio": round(1.0 - (unique_clusters / max(1, len(active_window))), 2),
                "channels": dict(channels),
                "languages": dict(languages),
                "gazetteer_resolved_count": sum(
                    1 for r in active_window if r["_resolved_via"].startswith("gazetteer:")
                ),
                "sample_texts": sample_texts,
            },
        }
    return results
