import type { DMAMetric, FusionPolicySettings, TemporalRoleOutput } from '../../types/domain.js';

function median(vals: number[]): number {
  if (vals.length === 0) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function mad(vals: number[], med?: number): number {
  if (vals.length === 0) return 1;
  const m = med ?? median(vals);
  const devs = vals.map((v) => Math.abs(v - m));
  return Math.max(median(devs) * 1.4826, 0.25);
}

function olsResidual(xs: number[], ys: number[], xCur: number, yCur: number): number {
  if (xs.length < 3) return yCur - median(ys);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const slope = den > 1e-9 ? num / den : 0;
  const intercept = my - slope * mx;
  return yCur - (slope * xCur + intercept);
}

export function evaluateTemporalNRW(
  dmaId: string,
  series: DMAMetric[],
  settings: FusionPolicySettings,
  disabled: boolean
): TemporalRoleOutput {
  if (disabled) {
    return {
      dma_id: dmaId,
      role: 'temporal_nrw',
      status: 'unavailable',
      anomaly_detected: false,
      pattern_type: 'role_unavailable',
      severity: 'low',
      score: 0,
      baseline_value: 0,
      current_value: 0,
      deviation_percent: 0,
      apparent_loss_kl_day: 0,
      baseline_apparent_loss_kl_day: 0,
      cusum_night_flow: 0,
      cusum_apparent_loss: 0,
      z_score_night_flow: 0,
      is_billing_artifact: false,
      is_heat_surge: false,
      is_physical_leak: false,
      recovering: false,
      estimated_physical_loss_kl_day: 0,
      estimated_demand_surge_kl_day: 0,
      evidence: ['Temporal NRW engine unavailable (degraded mode)'],
      confidence: 0,
      data_quality: 'degraded',
      observation_ts: '',
      overlay_ts: null,
      data_quality_flags: ['ok'],
    };
  }

  if (series.length === 0) {
    return {
      dma_id: dmaId,
      role: 'temporal_nrw',
      status: 'no_data',
      anomaly_detected: false,
      pattern_type: 'insufficient_data',
      severity: 'low',
      score: 0,
      baseline_value: 0,
      current_value: 0,
      deviation_percent: 0,
      apparent_loss_kl_day: 0,
      baseline_apparent_loss_kl_day: 0,
      cusum_night_flow: 0,
      cusum_apparent_loss: 0,
      z_score_night_flow: 0,
      is_billing_artifact: false,
      is_heat_surge: false,
      is_physical_leak: false,
      recovering: false,
      estimated_physical_loss_kl_day: 0,
      estimated_demand_surge_kl_day: 0,
      evidence: ['No DMA metric records available'],
      confidence: 0.2,
      data_quality: 'degraded',
      observation_ts: '',
      overlay_ts: null,
      data_quality_flags: ['ok'],
    };
  }

  const validInflow = series.filter((r) => r.inflow_kl !== null);
  const latest = series[series.length - 1];
  const latestFlags = latest.data_quality_flags;

  // Clean historical baseline: synthetic baseline + early healthy original observations prior to 2025-11-29
  let baselineRows = validInflow.filter(
    (r) =>
      (r.source === 'synthetic_baseline' || r.ts < '2025-11-29T00:00:00Z') &&
      !r.data_quality_flags.includes('billing_batch')
  );
  if (baselineRows.length < 5) {
    baselineRows = validInflow.filter((r) => !r.data_quality_flags.includes('billing_batch'));
  }
  if (baselineRows.length === 0) baselineRows = validInflow;

  const nfBase = baselineRows.map((r) => r.night_flow_kl_h);
  const metBase = baselineRows.map((r) => r.metered_consumption_kl);
  const infBase = baselineRows.map((r) => r.inflow_kl ?? r.metered_consumption_kl);
  const lossBase = baselineRows.map((r) => (r.inflow_kl ?? r.metered_consumption_kl) - r.metered_consumption_kl);

  const nfMed = median(nfBase);
  const nfMad = Math.max(mad(nfBase, nfMed), nfMed * 0.025, 0.25);
  const metMed = median(metBase);
  const metMad = Math.max(mad(metBase, metMed), metMed * 0.025, 2.0);
  const infMed = median(infBase);
  const infMad = Math.max(mad(infBase, infMed), infMed * 0.025, 2.0);
  const lossMed = median(lossBase);
  const lossMad = Math.max(mad(lossBase, lossMed), 2.5);

  // Moving average (7-day rolling window)
  const ma7Rows = baselineRows.slice(-7);
  const nfMa7 = ma7Rows.reduce((acc, r) => acc + r.night_flow_kl_h, 0) / Math.max(1, ma7Rows.length);

  const curNf = latest.night_flow_kl_h;
  const curMet = latest.metered_consumption_kl;
  const curInf = latest.inflow_kl ?? curMet + lossMed;
  const curLoss = curInf - curMet;

  const nfZ = (curNf - nfMed) / nfMad;
  const metZ = (curMet - metMed) / metMad;
  const infZ = (curInf - infMed) / infMad;
  const lossZ = (curLoss - lossMed) / lossMad;
  const nfPctDelta = nfMed > 0 ? ((curNf - nfMed) / nfMed) * 100 : 0;
  const lossExcess = curLoss - lossMed;

  // Tabular CUSUM over recent 8 clean points
  const recentClean = series.slice(-8).filter((r) => !r.data_quality_flags.includes('billing_batch'));
  let cusumNf = 0;
  let cusumLoss = 0;
  const slack = 0.5;
  for (const r of recentClean) {
    const zn = (r.night_flow_kl_h - nfMed) / nfMad;
    const rInf = r.inflow_kl ?? r.metered_consumption_kl + lossMed;
    const zl = (rInf - r.metered_consumption_kl - lossMed) / lossMad;
    cusumNf = Math.max(0, cusumNf + zn - slack);
    cusumLoss = Math.max(0, cusumLoss + zl - slack);
  }

  const nfOlsRes = olsResidual(infBase, nfBase, curInf, curNf);

  const prev = series.length >= 2 ? series[series.length - 2] : latest;
  const recovering =
    (prev.night_flow_kl_h - nfMed) / nfMad >= 2.0 && nfZ < 2.5 && curNf <= prev.night_flow_kl_h * 0.9;

  const isBillingArtifact =
    latestFlags.includes('billing_batch') || (curLoss < -5 && nfZ < 1.5 && metZ > 2.0);

  const isPhysicalLeak =
    !isBillingArtifact &&
    (nfZ >= 2.2 || nfPctDelta >= settings.thresholds.nightFlowDeviationPct || cusumNf >= settings.thresholds.cusumAlert) &&
    (lossZ >= 2.0 || lossExcess >= 20);

  const isHeatSurge =
    !isBillingArtifact && metZ >= 2.2 && infZ >= 2.2 && (Math.abs(lossZ) < 2.0 || isPhysicalLeak);

  let patternType = 'normal_baseline';
  let score = 0;
  if (isBillingArtifact) {
    patternType = 'billing_batch_artifact';
    score = 0.08;
  } else if (isPhysicalLeak && isHeatSurge) {
    patternType = 'combined_leak_and_heat_surge';
  } else if (isPhysicalLeak) {
    patternType = 'night_flow_uplift';
  } else if (isHeatSurge) {
    patternType = 'heat_demand_surge';
  } else if (recovering) {
    patternType = 'recovering_to_baseline';
  } else if (nfZ >= 1.8 || lossZ >= 1.8) {
    patternType = 'mild_nrw_drift';
  }

  if (!isBillingArtifact) {
    const zComp = Math.min(1, Math.max(0, (0.5 * nfZ + 0.5 * lossZ) / 8));
    const cComp = Math.min(1, (0.55 * cusumNf + 0.45 * cusumLoss) / 14);
    const olsComp = Math.min(1, Math.max(0, nfOlsRes / Math.max(1, nfMed * 0.35)));
    let raw = 0.48 * zComp + 0.37 * cComp + 0.15 * olsComp;
    if (isHeatSurge && !isPhysicalLeak) raw = Math.min(raw, 0.25);
    if (recovering) raw = Math.min(raw, 0.20);
    score = Math.round(Math.max(0, Math.min(1, raw)) * 10000) / 10000;
  }

  const isStale = latestFlags.includes('stale') || latestFlags.includes('estimated');
  let confidence = isBillingArtifact ? 0.85 : isPhysicalLeak ? 0.88 : 0.82;
  if (isStale) confidence = Math.min(confidence, 0.52);

  const severity: TemporalRoleOutput['severity'] =
    score >= 0.72 ? 'critical' : score >= 0.48 ? 'high' : score >= 0.25 ? 'medium' : 'low';

  const evidence: string[] = [
    `Night flow ${curNf.toFixed(1)} kL/h vs ${baselineRows.length}d baseline median ${nfMed.toFixed(1)} kL/h (7d MA ${nfMa7.toFixed(1)} kL/h, ${nfPctDelta >= 0 ? '+' : ''}${nfPctDelta.toFixed(1)}%)`,
    `Apparent loss ${curLoss.toFixed(1)} kL/day vs baseline ${lossMed.toFixed(1)} kL/day (excess ${lossExcess >= 0 ? '+' : ''}${lossExcess.toFixed(1)} kL/day)`,
    `CUSUM night-flow=${cusumNf.toFixed(2)}, CUSUM apparent-loss=${cusumLoss.toFixed(2)}, OLS residual=${nfOlsRes >= 0 ? '+' : ''}${nfOlsRes.toFixed(2)} kL/h`,
  ];
  if (isBillingArtifact) {
    evidence.push(`Billing-batch artifact signature: metered consumption=${curMet.toFixed(1)} kL spiked while inflow=${curInf.toFixed(1)} kL & night flow stayed flat (negative apparent loss).`);
  }
  if (isHeatSurge) {
    evidence.push(`Heat demand surge: metered consumption (+${(curMet - metMed).toFixed(1)} kL) and inflow (+${(curInf - infMed).toFixed(1)} kL) rose together.`);
  }
  if (recovering) {
    evidence.push(`Recovery observed: night flow declined from ${prev.night_flow_kl_h.toFixed(1)} to ${curNf.toFixed(1)} kL/h.`);
  }

  return {
    dma_id: dmaId,
    role: 'temporal_nrw',
    status: 'ok',
    anomaly_detected: isPhysicalLeak || isBillingArtifact || isHeatSurge,
    pattern_type: patternType,
    severity,
    score,
    baseline_value: Math.round(nfMed * 100) / 100,
    current_value: Math.round(curNf * 100) / 100,
    deviation_percent: Math.round(nfPctDelta * 10) / 10,
    apparent_loss_kl_day: Math.round(curLoss * 10) / 10,
    baseline_apparent_loss_kl_day: Math.round(lossMed * 10) / 10,
    cusum_night_flow: Math.round(cusumNf * 100) / 100,
    cusum_apparent_loss: Math.round(cusumLoss * 100) / 100,
    z_score_night_flow: Math.round(nfZ * 100) / 100,
    is_billing_artifact: isBillingArtifact,
    is_heat_surge: isHeatSurge,
    is_physical_leak: isPhysicalLeak,
    recovering,
    estimated_physical_loss_kl_day: isBillingArtifact ? 0 : Math.max(0, Math.round(lossExcess * 10) / 10),
    estimated_demand_surge_kl_day: isHeatSurge ? Math.max(0, Math.round((curMet - metMed) * 10) / 10) : 0,
    evidence,
    confidence: Math.round(confidence * 100) / 100,
    data_quality: isBillingArtifact ? 'artifact' : isStale ? 'degraded' : 'good',
    observation_ts: latest.ts,
    overlay_ts: latest.overlay_ts,
    data_quality_flags: latestFlags,
  };
}
