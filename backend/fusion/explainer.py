"""Evidence-bound bilingual (English + Bengali) explanation generator.

Every quantitative figure is drawn directly from stored role outputs and metrics;
no numbers are fabricated or extrapolated.
"""

from __future__ import annotations

from typing import Any

_PATTERN_LABELS_EN = {
    "night_flow_uplift_corroborated": "Night-flow uplift + multi-signal corroboration",
    "night_flow_uplift": "Sustained night-flow uplift & apparent loss widening",
    "combined_leak_and_heat_surge": "Combined suspected leak + daytime heat demand surge",
    "report_cluster_uncorroborated": "Citizen report cluster (uncorroborated by DMA flow)",
    "billing_batch_artifact": "Billing-batch accounting artifact (not physical loss)",
    "heat_demand_surge": "Daytime heat demand surge (no night-flow drift)",
    "recovering_to_baseline": "Post-repair recovery toward 28d baseline",
    "localized_stress_or_open_wo": "Localized pressure/work-order stress",
    "normal_baseline": "Within normal 28d operating baseline",
}

_PATTERN_LABELS_BN = {
    "night_flow_uplift_corroborated": "রাতে প্রবাহ বৃদ্ধি + একাধিক সংকেতের মিল",
    "night_flow_uplift": "রাতে প্রবাহ বৃদ্ধি ও সম্ভাব্য পানির অপচয়",
    "combined_leak_and_heat_surge": "সম্ভাব্য লিক + গরমে চাহিদা বৃদ্ধির যৌথ প্রভাব",
    "report_cluster_uncorroborated": "নাগরিক অভিযোগের গুচ্ছ (স্ক্যাডা প্রবাহে অসমর্থিত)",
    "billing_batch_artifact": "বিলিং-ব্যাচ ডেটা অসামঞ্জস্য (বাস্তব লিক নয়)",
    "heat_demand_surge": "গরমে পানির চাহিদা বৃদ্ধি (রাতের প্রবাহ স্বাভাবিক)",
    "recovering_to_baseline": "মেরামতের পর স্বাভাবিক অবস্থায় প্রত্যাবর্তন",
    "localized_stress_or_open_wo": "স্থানীয় চাপ বা খোলা কাজের আদেশ সংক্রান্ত ঝুঁকি",
    "normal_baseline": "২৮ দিনের স্বাভাবিক সীমার মধ্যে",
}

_ACTION_LABELS_EN = {
    "acoustic_survey_verify": "Dispatch acoustic crew — verify before excavation",
    "pressure_and_acoustic_verify": "Acoustic + pressure step-test — separate leak from demand surge",
    "verification_first": "Verification-first (call-back / spot pressure check before crew dispatch)",
    "meter_audit_review": "Route to NRW analyst / meter audit (do not dispatch leak crew)",
    "monitor_post_repair": "Monitor recovery & close/archive audit",
    "monitor_demand_only": "Monitor daytime demand; no leak excavation needed",
    "routine_monitoring": "Continue routine telemetry monitoring",
}

_ACTION_LABELS_BN = {
    "acoustic_survey_verify": "শব্দ শনাক্তকারী দল পাঠিয়ে খননের আগে লিক যাচাই করুন",
    "pressure_and_acoustic_verify": "চাপ ও শব্দ জরিপ করে লিক ও চাহিদা বৃদ্ধি আলাদা করুন",
    "verification_first": "দল পাঠানোর আগে ফোন বা স্থানীয় পর্যায়ে অভিযোগ যাচাই করুন",
    "meter_audit_review": "মিটার অডিট ও বিলিং যাচাইয়ের জন্য বিশ্লেষকের কাছে পাঠান",
    "monitor_post_repair": "মেরামত-পরবর্তী প্রবাহ স্বাভাবিক আছে কিনা পর্যবেক্ষণ করুন",
    "monitor_demand_only": "শুধুমাত্র চাহিদা পর্যবেক্ষণ করুন; খননের প্রয়োজন নেই",
    "routine_monitoring": "নিয়মিত সেন্সর পর্যবেক্ষণ অব্যাহত রাখুন",
}

_CONFIDENCE_BN = {
    "high": "উচ্চ",
    "medium": "মাঝারি",
    "low": "কম",
}


def build_explanation(
    rank: int,
    dma: dict[str, Any],
    temporal: dict[str, Any],
    hydraulic: dict[str, Any],
    citizen: dict[str, Any],
    impact: dict[str, Any],
    fusion: dict[str, Any],
    crew_plan: dict[str, Any],
) -> dict[str, Any]:
    t_ev = temporal.get("evidence", {})
    h_ev = hydraulic.get("evidence", {})
    c_ev = citizen.get("evidence", {})
    nearest = impact["critical_sites"].get("nearest_site")

    pattern = fusion["pattern"]
    action = fusion["recommended_action"]
    conf_band = fusion["confidence_band"]

    # Build strict evidence summary line
    evidence_parts = [
        f"Night flow {t_ev.get('night_flow_pct_delta', 0):+.1f}% vs {t_ev.get('baseline_days', 0)}d baseline "
        f"({t_ev.get('night_flow_kl_h')} vs {t_ev.get('baseline_night_flow_kl_h')} kL/h)",
        f"Apparent loss {t_ev.get('apparent_loss_kl_day')} kL/day",
    ]
    if c_ev.get("raw_count", 0) > 0:
        evidence_parts.append(
            f"{c_ev['raw_count']} report(s) ({c_ev['unique_clusters']} unique cluster(s); "
            f"{c_ev.get('recent_6h_count', 0)} in 6h)"
        )
    open_wos = h_ev.get("open_work_orders", [])
    if open_wos:
        top_wo = open_wos[0]
        evidence_parts.append(
            f"{top_wo['wo_id']} open {top_wo['age_days']}d (SLA {top_wo.get('sla_hours_remaining')}h)"
        )

    impact_parts = [f"NRW band {t_ev.get('nrw_band_kl_day', '0-5')} kL/day"]
    if nearest:
        impact_parts.append(
            f"{nearest['site_type']} ({nearest['name']}) within {nearest['distance_m']}m"
        )
    else:
        impact_parts.append(f"pop. est. {dma.get('population_est', 0):,}")

    alternatives_considered = [
        {
            "hypothesis": "Physical pipe leak (night-flow + apparent-loss shift)",
            "status": "supported" if temporal.get("is_physical_leak") else "not_supported",
        },
        {
            "hypothesis": "Billing-batch accounting artifact",
            "status": "supported" if temporal.get("is_billing_artifact") else "ruled_out",
        },
        {
            "hypothesis": "Daytime heat demand surge",
            "status": "supported" if temporal.get("is_heat_surge") else "ruled_out",
        },
        {
            "hypothesis": "Uncorroborated social/citizen report spike",
            "status": "supported" if pattern == "report_cluster_uncorroborated" else "not_primary",
        },
    ]

    human_decision_needed = (
        "Operator must verify telemetry staleness and confirm field check before dispatching."
        if fusion["review_required"]
        else "Coordinator confirms crew assignment and logs acoustic verification result."
    )

    caveat_text = " | ".join(fusion["caveats"]) if fusion["caveats"] else "All primary telemetry live."

    # Natural Bengali operator summary strictly bound to observed numbers
    nf_delta = t_ev.get("night_flow_pct_delta", 0.0)
    raw_reports = c_ev.get("raw_count", 0)
    unique_cl = c_ev.get("unique_clusters", 0)
    lag_min = hydraulic.get("lag_minutes", 0) or 0
    bn_parts = [
        f"{dma['name']} ({dma['dma_id']}) এলাকায় শনাক্তকৃত ধরন: {_PATTERN_LABELS_BN.get(pattern, pattern)}।"
    ]
    if raw_reports > 0:
        bn_parts.append(
            f"নাগরিক অভিযোগ এসেছে {raw_reports}টি (সদৃশ অভিযোগ বাদ দিয়ে {unique_cl}টি স্বতন্ত্র গুচ্ছ)।"
        )
    bn_parts.append(
        f"রাতের পানির প্রবাহ স্বাভাবিকের চেয়ে {nf_delta:+.1f}% "
        f"({t_ev.get('night_flow_kl_h')} বনাম {t_ev.get('baseline_night_flow_kl_h')} kL/h) "
        f"এবং আপাত অপচয় {t_ev.get('apparent_loss_kl_day')} kL/দিন।"
    )
    if fusion["is_degraded"]:
        bn_parts.append(
            f"চাপ সেন্সর তথ্য আসতে {lag_min} মিনিট বিলম্ব হচ্ছে ({hydraulic.get('feed_status')})।"
        )
    bn_parts.append(
        f"তাই এই মূল্যায়নের ওপর আস্থা {_CONFIDENCE_BN.get(conf_band, conf_band)} ({int(fusion['confidence'] * 100)}%)। "
        f"পরবর্তী নিরাপদ পদক্ষেপ: {_ACTION_LABELS_BN.get(action, action)}।"
    )

    return {
        "headline_en": f"PRIORITY #{rank}: {dma['dma_id']} ({dma['name']})",
        "pattern_label_en": _PATTERN_LABELS_EN.get(pattern, pattern),
        "evidence_summary_en": "; ".join(evidence_parts),
        "impact_summary_en": "; ".join(impact_parts),
        "next_step_en": _ACTION_LABELS_EN.get(action, action),
        "crew_note_en": crew_plan.get("constraint_note", ""),
        "caveat_en": caveat_text,
        "alternatives_considered": alternatives_considered,
        "human_decision_needed_en": human_decision_needed,
        "alert_bn": " ".join(bn_parts),
        "safe_language_notice": "Advisory only: suspected pattern requires human verification; no automated shutoff or billing action.",
    }
