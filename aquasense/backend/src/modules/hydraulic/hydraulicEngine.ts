import type {
  FusionPolicySettings,
  HydraulicRoleOutput,
  PressureEvent,
  QualityFlag,
  SensorFeedState,
  WorkOrder,
} from '../../types/domain.js';

const NOMINAL_PRESSURE_KPA = 160;

export function evaluateHydraulicStress(
  dmaId: string,
  evalTs: string,
  pressureEvents: PressureEvent[],
  sensorState: SensorFeedState | undefined,
  workOrders: WorkOrder[],
  latestMetricFlags: QualityFlag[],
  settings: FusionPolicySettings,
  disabled: boolean
): HydraulicRoleOutput {
  if (disabled) {
    return {
      dma_id: dmaId,
      role: 'hydraulic_stress',
      status: 'unavailable',
      stress_score: 0,
      raw_stress_score: 0,
      pattern_type: 'role_unavailable',
      feed_status: 'unknown',
      sensor_id: `SNS-${dmaId.slice(-3)}`,
      last_live_at: evalTs,
      overlay_ts: null,
      lag_minutes: 0,
      is_degraded: true,
      min_pressure_kpa: NOMINAL_PRESSURE_KPA,
      active_pressure_events: 0,
      open_work_orders: 0,
      max_wo_age_days: 0,
      min_sla_hours: null,
      evidence: ['Hydraulic stress engine unavailable (degraded mode)'],
      confidence: 0,
    };
  }

  const evalMs = Date.parse(evalTs);
  const feedStatus = sensorState?.feed_status ?? 'live';
  const sensorId = sensorState?.sensor_id ?? `SNS-${dmaId.slice(-3)}`;
  const lastLiveAt = sensorState?.last_live_at ?? evalTs;
  const overlayTs = sensorState?.overlay_ts ?? null;
  const lagMinutes = Math.max(0, Math.round((evalMs - Date.parse(lastLiveAt)) / 60000));

  const isDegraded =
    feedStatus === 'stale' ||
    feedStatus === 'offline' ||
    lagMinutes > settings.thresholds.staleLagMinutes ||
    latestMetricFlags.includes('stale') ||
    latestMetricFlags.includes('estimated');

  const sevWeights: Record<string, number> = { low: 0.25, medium: 0.58, high: 0.88 };
  const dmaEvents = pressureEvents.filter((pe) => pe.dma_id === dmaId);
  const activeEvents = dmaEvents.filter((pe) => pe.ts_end === null);

  let eventScore = 0;
  let minPressure = NOMINAL_PRESSURE_KPA;
  let topEventDesc = '';
  for (const pe of dmaEvents) {
    minPressure = Math.min(minPressure, pe.pressure_kpa);
    const dropRatio = Math.max(0, (NOMINAL_PRESSURE_KPA - pe.pressure_kpa) / 50);
    const recencyMult = pe.ts_end === null ? 1.0 : 0.65;
    const s = Math.min(1, (0.6 * (sevWeights[pe.severity] ?? 0.3) + 0.4 * dropRatio) * recencyMult);
    if (s > eventScore) {
      eventScore = s;
      topEventDesc = `${pe.event_id} (${pe.severity}, ${pe.pressure_kpa} kPa, ${pe.ts_end === null ? 'active' : 'ended'})`;
    }
  }

  const openWos = workOrders.filter((w) => w.dma_id === dmaId && w.status !== 'closed');
  let woScore = 0;
  let maxAgeDays = 0;
  let minSlaHours: number | null = null;
  const woEvidence: string[] = [];

  for (const wo of openWos) {
    const ageDays = Math.max(0, (evalMs - Date.parse(wo.opened_at)) / 86400000);
    maxAgeDays = Math.max(maxAgeDays, ageDays);
    if (wo.sla_hours_remaining !== null) {
      minSlaHours = minSlaHours === null ? wo.sla_hours_remaining : Math.min(minSlaHours, wo.sla_hours_remaining);
    }
    const slaUrgency = Math.max(0, Math.min(1, (120 - (wo.sla_hours_remaining ?? 96)) / 100));
    const ageFactor = Math.max(0, Math.min(1, ageDays / 14));
    const typeMult =
      wo.type === 'suspected_leak' ? 1.0 : wo.type === 'pressure_survey' ? 0.85 : wo.type === 'meter_audit' ? 0.4 : 0.55;
    woScore = Math.max(woScore, Math.min(1, (0.5 * slaUrgency + 0.5 * ageFactor) * typeMult));
    woEvidence.push(`${wo.wo_id} (${wo.type}, ${wo.status}, open ${ageDays.toFixed(1)}d, SLA ${wo.sla_hours_remaining ?? 'n/a'}h)`);
  }

  const rawStress = Math.min(1, 0.58 * eventScore + 0.42 * woScore);
  const feedMult = feedStatus === 'live' ? 1.0 : feedStatus === 'stale' ? 0.72 : 0.58;
  const effectiveStress = Math.round(rawStress * feedMult * 10000) / 10000;

  let patternType = 'normal_hydraulic_state';
  if (isDegraded && rawStress > 0.3) patternType = 'degraded_feed_with_prior_stress';
  else if (isDegraded) patternType = 'telemetry_feed_degraded';
  else if (eventScore >= 0.5 && woScore >= 0.4) patternType = 'persistent_hydraulic_stress';
  else if (eventScore >= 0.4) patternType = 'pressure_instability';
  else if (woScore >= 0.35) patternType = 'long_open_maintenance_backlog';

  const evidence: string[] = [];
  if (topEventDesc) evidence.push(`Pressure event ${topEventDesc}; min observed ${minPressure.toFixed(1)} kPa`);
  if (woEvidence.length > 0) evidence.push(`Open work order(s): ${woEvidence.join('; ')}`);
  if (isDegraded) {
    evidence.push(`Sensor ${sensorId} is ${feedStatus.toUpperCase()} (last live ${lastLiveAt}, lag ${lagMinutes} min${overlayTs ? `, overlay ${overlayTs}` : ''})`);
  } else {
    evidence.push(`Sensor ${sensorId} live (${lastLiveAt})`);
  }

  const confidence = feedStatus === 'live' ? 0.88 : feedStatus === 'stale' ? 0.48 : 0.32;

  return {
    dma_id: dmaId,
    role: 'hydraulic_stress',
    status: isDegraded ? 'degraded' : 'ok',
    stress_score: effectiveStress,
    raw_stress_score: Math.round(rawStress * 10000) / 10000,
    pattern_type: patternType,
    feed_status: feedStatus,
    sensor_id: sensorId,
    last_live_at: lastLiveAt,
    overlay_ts: overlayTs,
    lag_minutes: lagMinutes,
    is_degraded: isDegraded,
    min_pressure_kpa: Math.round(minPressure * 10) / 10,
    active_pressure_events: activeEvents.length,
    open_work_orders: openWos.length,
    max_wo_age_days: Math.round(maxAgeDays * 10) / 10,
    min_sla_hours: minSlaHours,
    evidence,
    confidence,
  };
}
