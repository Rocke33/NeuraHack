import { MODEL_VERSION, POLICY_VERSION } from '../../config/env.js';
import type {
  CitizenNLPRoleOutput,
  DMAMaster,
  FusionPolicySettings,
  GlobalIngestStatus,
  HydraulicRoleOutput,
  OperationalImpactOutput,
  RiskCategory,
  TemporalRoleOutput,
} from '../../types/domain.js';

export interface FusionDecision {
  dma: DMAMaster;
  priority_rank: number;
  final_risk_score: number;
  risk_category: RiskCategory;
  confidence: number;
  hydraulic_confidence: number;
  confidence_label: 'high' | 'moderate' | 'low';
  review_required: boolean;
  auto_dispatch_blocked: boolean;
  is_degraded: boolean;
  rank_frozen_at: string | null;
  pattern_summary: string;
  recommended_action: string;
  conflicting_signals: string[];
  missing_signals: string[];
  caveats: string[];
  role_contributions: {
    temporal: { score: number; weight: number; contribution: number; status: string };
    hydraulic: { score: number; weight: number; contribution: number; status: string };
    citizen: { score: number; weight: number; contribution: number; status: string };
    impact: { score: number; weight: number; contribution: number; status: string };
  };
  roles: {
    temporal: TemporalRoleOutput;
    hydraulic: HydraulicRoleOutput;
    citizen: CitizenNLPRoleOutput;
    impact: OperationalImpactOutput;
  };
  explanation: {
    headline: string;
    observed_evidence: string[];
    supporting_intelligence: string[];
    conflicting_evidence: string[];
    alternatives_considered: Array<{ hypothesis: string; status: string }>;
    human_decision: string;
    bengali_summary: string;
  };
  crew_plan: {
    dispatch_recommended: boolean;
    recommended_crew_id: string | null;
    recommended_crew_name: string | null;
    requires_human_confirmation: boolean;
    constraint_note: string;
  };
  model_version: string;
  policy_version: string;
}

export function fuseDmaSignals(
  dma: DMAMaster,
  temporal: TemporalRoleOutput,
  hydraulic: HydraulicRoleOutput,
  citizen: CitizenNLPRoleOutput,
  impact: OperationalImpactOutput,
  globalIngestStatus: GlobalIngestStatus,
  settings: FusionPolicySettings,
  disabledRoles: string[],
  fusionFallbackMode: boolean
): Omit<FusionDecision, 'priority_rank' | 'crew_plan'> {
  const tAvail = temporal.status === 'ok';
  const hAvail = hydraulic.status !== 'unavailable';
  const cAvail = citizen.status === 'ok';
  const iAvail = impact.status === 'ok';

  const missingSignals = [...disabledRoles];
  if (!tAvail && !missingSignals.includes('temporal_nrw')) missingSignals.push('temporal_nrw');
  if (!hAvail && !missingSignals.includes('hydraulic_stress')) missingSignals.push('hydraulic_stress');
  if (!cAvail && !missingSignals.includes('citizen_nlp')) missingSignals.push('citizen_nlp');

  const rawWeights = {
    temporal: tAvail ? settings.weights.temporal : 0,
    hydraulic: hAvail ? settings.weights.hydraulic : 0,
    citizen: cAvail ? settings.weights.citizen : 0,
    impact: iAvail ? settings.weights.impact : 0,
  };
  const wSum = rawWeights.temporal + rawWeights.hydraulic + rawWeights.citizen + rawWeights.impact || 1;
  const normW = {
    temporal: rawWeights.temporal / wSum,
    hydraulic: rawWeights.hydraulic / wSum,
    citizen: rawWeights.citizen / wSum,
    impact: rawWeights.impact / wSum,
  };

  let weightedScore =
    temporal.score * normW.temporal +
    hydraulic.stress_score * normW.hydraulic +
    citizen.score * normW.citizen +
    impact.impact_score * normW.impact;

  if (fusionFallbackMode) {
    // Deterministic rule-based fallback ranking
    weightedScore = 0.45 * temporal.score + 0.30 * hydraulic.stress_score + 0.15 * citizen.score + 0.10 * impact.impact_score;
  }

  let finalScore = Math.round(weightedScore * 1000) / 10; // 0-100 scale
  const conflictingSignals: string[] = [];
  const caveats: string[] = [];
  let reviewRequired = false;
  let autoDispatchBlocked = true; // Human operator always confirms dispatch

  let riskCategory: RiskCategory = 'LOW';
  let patternSummary = 'Within normal 28-day operating baseline';
  let recommendedAction = 'Continue routine telemetry monitoring';
  let confidence = 0.85;
  let hydraulicConfidence = hydraulic.confidence;

  if (temporal.is_billing_artifact) {
    riskCategory = 'ARTIFACT_REVIEW';
    patternSummary = 'Billing-batch accounting artifact (not physical loss)';
    recommendedAction = 'Data-quality & meter audit review (do not dispatch leak crew)';
    finalScore = Math.min(finalScore, 28);
    confidence = 0.46;
    hydraulicConfidence = Math.min(hydraulicConfidence, 0.45);
    reviewRequired = true;
    conflictingSignals.push(
      `Metered consumption spiked while inflow and night flow stayed flat (apparent loss ${temporal.apparent_loss_kl_day} kL/day).`
    );
  } else if (citizen.score >= 0.48 && temporal.score < 0.3 && hydraulic.stress_score < 0.35) {
    riskCategory = 'VERIFY_FIRST';
    patternSummary = 'Citizen complaint cluster uncorroborated by DMA flow metrics';
    recommendedAction = 'Verification-first (callback / spot pressure check before crew dispatch)';
    finalScore = Math.min(Math.max(finalScore, 34), 48);
    confidence = 0.38;
    hydraulicConfidence = Math.min(hydraulicConfidence, 0.35);
    reviewRequired = true;
    conflictingSignals.push(
      `${citizen.raw_reports} citizen reports (${citizen.unique_reports} unique cluster(s)) conflict with flat night flow (${temporal.current_value} kL/h, ${temporal.deviation_percent >= 0 ? '+' : ''}${temporal.deviation_percent}%). Hydraulic confidence reduced to ${Math.round(hydraulicConfidence * 100)}%.`
    );
  } else if (temporal.is_physical_leak && temporal.is_heat_surge) {
    riskCategory = finalScore >= settings.thresholds.criticalScore - 8 ? 'CRITICAL' : 'HIGH';
    patternSummary = 'Combined suspected physical leak + daytime heat demand surge';
    recommendedAction = 'Acoustic verification + pressure step-test to separate leak from heat demand';
    confidence = 0.84;
    caveats.push(
      `Multi-cause separation: ~${temporal.estimated_physical_loss_kl_day} kL/day apparent loss co-occurs with ~${temporal.estimated_demand_surge_kl_day} kL/day daytime demand surge.`
    );
  } else if (temporal.is_physical_leak && (hydraulic.stress_score >= 0.3 || citizen.score >= 0.2)) {
    riskCategory = finalScore >= settings.thresholds.criticalScore - 10 ? 'CRITICAL' : 'HIGH';
    patternSummary = 'Night-flow uplift with multi-signal corroboration';
    recommendedAction = 'Acoustic verification before excavation (operator confirmation required)';
    confidence = 0.88;
  } else if (temporal.is_physical_leak) {
    riskCategory = finalScore >= settings.thresholds.highScore - 8 ? 'HIGH' : 'MEDIUM';
    patternSummary = 'Sustained night-flow uplift & widening apparent loss';
    recommendedAction = 'Acoustic survey & DMA boundary check';
    confidence = 0.78;
  } else if (temporal.recovering) {
    riskCategory = 'LOW';
    patternSummary = 'Post-repair normalization toward 28-day baseline';
    recommendedAction = 'Monitor recovery & audit case closure';
    finalScore = Math.min(finalScore, 24);
    confidence = 0.83;
  } else if (temporal.is_heat_surge) {
    riskCategory = 'LOW';
    patternSummary = 'Daytime heat demand surge (night flow stable)';
    recommendedAction = 'Monitor supply demand; no leak excavation needed';
    finalScore = Math.min(finalScore, 30);
    confidence = 0.8;
  } else if (hydraulic.stress_score >= 0.3 || citizen.score >= 0.25) {
    riskCategory = 'MEDIUM';
    patternSummary = 'Localized pressure / maintenance backlog stress';
    recommendedAction = 'Verification-first field check';
    confidence = 0.62;
    reviewRequired = true;
  }

  // Fallback category scaling
  if (riskCategory === 'LOW' && finalScore >= settings.thresholds.mediumScore) {
    riskCategory = 'MEDIUM';
  }

  // Degraded pressure / stale telemetry policy (Scenario C)
  const isDegraded = hydraulic.is_degraded || temporal.data_quality === 'degraded';
  if (isDegraded) {
    reviewRequired = true;
    confidence = Math.min(confidence, hydraulic.feed_status === 'offline' ? 0.45 : 0.52);
    caveats.push(
      `Degraded telemetry (${hydraulic.feed_status.toUpperCase()}): last live ${hydraulic.last_live_at} (lag ${hydraulic.lag_minutes} min); metric observation preserved at ${temporal.observation_ts}.`
    );
  }

  if (globalIngestStatus !== 'ok' && !isDegraded) {
    confidence = Math.min(confidence, 0.68);
    caveats.push(`Global ingest status is '${globalIngestStatus}'.`);
  }

  if (missingSignals.length > 0) {
    confidence = Math.max(0.22, confidence - 0.18 * missingSignals.length);
    reviewRequired = true;
    caveats.push(`Degraded intelligence coverage: missing role(s) ${missingSignals.join(', ')}.`);
  }

  if (fusionFallbackMode) {
    confidence = Math.min(confidence, 0.54);
    reviewRequired = true;
    caveats.push('Deterministic fallback ranker active; manual review required.');
  }

  if (confidence < settings.thresholds.lowConfidenceReview) {
    reviewRequired = true;
  }

  confidence = Math.round(Math.max(0.1, Math.min(0.95, confidence)) * 100) / 100;
  const confidenceLabel: 'high' | 'moderate' | 'low' =
    confidence >= 0.75 ? 'high' : confidence >= 0.5 ? 'moderate' : 'low';

  if (riskCategory === 'CRITICAL' || riskCategory === 'HIGH') {
    autoDispatchBlocked = isDegraded || reviewRequired;
  }

  const supportingIntel = [
    `Temporal engine: ${temporal.status === 'ok' ? `${temporal.severity} (${(temporal.score * 100).toFixed(0)}%) — ${temporal.pattern_type}` : 'unavailable'}`,
    `Hydraulic engine: ${hydraulic.status !== 'unavailable' ? `${(hydraulic.stress_score * 100).toFixed(0)}% stress (${hydraulic.feed_status})` : 'unavailable'}`,
    `Citizen NLP: ${citizen.status === 'ok' ? `${citizen.unique_reports} unique / ${citizen.raw_reports} raw reports (${(citizen.score * 100).toFixed(0)}%)` : 'unavailable'}`,
    `Operational impact: ${(impact.impact_score * 100).toFixed(0)}% (${impact.nearby_critical_sites.length} nearby critical site(s))`,
  ];

  const bnConf = confidenceLabel === 'high' ? 'উচ্চ' : confidenceLabel === 'moderate' ? 'মাঝারি' : 'কম';
  const bengaliSummary =
    `${dma.name} (${dma.dma_id}) এলাকায় শনাক্তকৃত অবস্থা: ${patternSummary}। ` +
    `রাতের প্রবাহ স্বাভাবিকের চেয়ে ${temporal.deviation_percent >= 0 ? '+' : ''}${temporal.deviation_percent}% ` +
    `(${temporal.current_value} kL/h) এবং আপাত অপচয় ${temporal.apparent_loss_kl_day} kL/দিন। ` +
    (citizen.raw_reports > 0
      ? `মোট ${citizen.raw_reports}টি নাগরিক অভিযোগ (${citizen.unique_reports}টি স্বতন্ত্র গুচ্ছ)। `
      : '') +
    (isDegraded ? `সেন্সর তথ্য ${hydraulic.lag_minutes} মিনিট বিলম্বিত। ` : '') +
    `আস্থা: ${bnConf} (${Math.round(confidence * 100)}%)। পরবর্তী পদক্ষেপ: ${recommendedAction}।`;

  return {
    dma,
    final_risk_score: finalScore,
    risk_category: riskCategory,
    confidence,
    hydraulic_confidence: Math.round(hydraulicConfidence * 100) / 100,
    confidence_label: confidenceLabel,
    review_required: reviewRequired,
    auto_dispatch_blocked: autoDispatchBlocked,
    is_degraded: isDegraded,
    rank_frozen_at: isDegraded ? hydraulic.last_live_at : null,
    pattern_summary: patternSummary,
    recommended_action: recommendedAction,
    conflicting_signals: conflictingSignals,
    missing_signals: missingSignals,
    caveats,
    role_contributions: {
      temporal: {
        score: Math.round(temporal.score * 1000) / 10,
        weight: Math.round(normW.temporal * 100),
        contribution: Math.round(temporal.score * normW.temporal * 1000) / 10,
        status: temporal.status,
      },
      hydraulic: {
        score: Math.round(hydraulic.stress_score * 1000) / 10,
        weight: Math.round(normW.hydraulic * 100),
        contribution: Math.round(hydraulic.stress_score * normW.hydraulic * 1000) / 10,
        status: hydraulic.status,
      },
      citizen: {
        score: Math.round(citizen.score * 1000) / 10,
        weight: Math.round(normW.citizen * 100),
        contribution: Math.round(citizen.score * normW.citizen * 1000) / 10,
        status: citizen.status,
      },
      impact: {
        score: Math.round(impact.impact_score * 1000) / 10,
        weight: Math.round(normW.impact * 100),
        contribution: Math.round(impact.impact_score * normW.impact * 1000) / 10,
        status: impact.status,
      },
    },
    roles: { temporal, hydraulic, citizen, impact },
    explanation: {
      headline: `${dma.dma_id} — ${dma.name}`,
      observed_evidence: [
        ...temporal.evidence,
        ...hydraulic.evidence,
        ...citizen.evidence,
        ...impact.evidence,
      ],
      supporting_intelligence: supportingIntel,
      conflicting_evidence: conflictingSignals.length > 0 ? conflictingSignals : caveats,
      alternatives_considered: [
        { hypothesis: 'Physical pipe leak', status: temporal.is_physical_leak ? 'supported' : 'not_primary' },
        { hypothesis: 'Billing-batch artifact', status: temporal.is_billing_artifact ? 'supported' : 'ruled_out' },
        { hypothesis: 'Heat demand surge', status: temporal.is_heat_surge ? 'supported' : 'ruled_out' },
        { hypothesis: 'Uncorroborated report spike', status: riskCategory === 'VERIFY_FIRST' ? 'supported' : 'not_primary' },
      ],
      human_decision: reviewRequired
        ? 'Human operator verification & approval required before crew dispatch.'
        : 'Coordinator confirmation required to authorize field crew assignment.',
      bengali_summary: bengaliSummary,
    },
    model_version: MODEL_VERSION,
    policy_version: `${POLICY_VERSION}-cfg${settings.version}`,
  };
}
