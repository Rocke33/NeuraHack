import type {
  Crew,
  CriticalSite,
  DMAMaster,
  OperationalImpactOutput,
  WorkOrder,
} from '../../types/domain.js';

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function evaluateOperationalImpact(
  dma: DMAMaster,
  criticalSites: CriticalSite[],
  workOrders: WorkOrder[],
  disabled: boolean
): OperationalImpactOutput {
  if (disabled) {
    return {
      role: 'operational_impact',
      dma_id: dma.dma_id,
      status: 'unavailable',
      impact_score: 0,
      nearby_critical_sites: [],
      population_est: dma.population_est,
      pipe_km_est: dma.pipe_km_est,
      sla_urgency_score: 0,
      evidence: ['Operational impact role disabled'],
    };
  }

  const typeWeights: Record<string, number> = {
    hospital: 1.0,
    clinic: 0.85,
    school: 0.72,
    other: 0.45,
  };

  const nearby = criticalSites
    .map((s) => ({
      site_id: s.site_id,
      name: s.name,
      site_type: s.site_type,
      dma_id: s.dma_id,
      distance_m: Math.round(haversineMeters(dma.centroid_lat, dma.centroid_lon, s.lat, s.lon)),
    }))
    .filter((s) => s.dma_id === dma.dma_id || s.distance_m <= 1200)
    .sort((a, b) => a.distance_m - b.distance_m)
    .map(({ site_id, name, site_type, distance_m }) => ({ site_id, name, site_type, distance_m }));

  let siteScore = 0;
  for (const s of nearby) {
    const w = typeWeights[s.site_type] ?? 0.45;
    const prox = Math.max(0.25, 1 - s.distance_m / 1500);
    siteScore = Math.max(siteScore, w * prox);
  }

  const openWos = workOrders.filter((w) => w.dma_id === dma.dma_id && w.status !== 'closed');
  const minSla = openWos.reduce<number | null>(
    (acc, w) => (w.sla_hours_remaining === null ? acc : acc === null ? w.sla_hours_remaining : Math.min(acc, w.sla_hours_remaining)),
    null
  );
  const slaUrgency = minSla !== null ? Math.max(0, Math.min(1, (120 - minSla) / 100)) : 0;
  const popNorm = Math.min(1, dma.population_est / 65000);
  const impactScore = Math.round((0.45 * siteScore + 0.35 * slaUrgency + 0.2 * popNorm) * 10000) / 10000;

  const evidence: string[] = [
    `Served population est. ${dma.population_est.toLocaleString()} across ${dma.pipe_km_est} km network`,
  ];
  if (nearby.length > 0) {
    evidence.push(`Critical site nearby: ${nearby[0].name} (${nearby[0].site_type}, ${nearby[0].distance_m}m)`);
  }
  if (minSla !== null) {
    evidence.push(`Tightest open work-order SLA: ${minSla}h remaining`);
  }

  return {
    role: 'operational_impact',
    dma_id: dma.dma_id,
    status: 'ok',
    impact_score: impactScore,
    nearby_critical_sites: nearby,
    population_est: dma.population_est,
    pipe_km_est: dma.pipe_km_est,
    sla_urgency_score: Math.round(slaUrgency * 100) / 100,
    evidence,
  };
}

export function planCrewAllocation(
  rankedQueue: Array<{
    dma: DMAMaster;
    risk_category: string;
    recommended_action: string;
    review_required: boolean;
  }>,
  crews: Crew[],
  evalTs: string
) {
  const evalMs = Date.parse(evalTs);
  const evalHour = new Date(evalMs).getUTCHours();
  const remaining = new Map<string, number>();
  const availableCrews: Crew[] = [];

  for (const c of crews) {
    const start = Date.parse(c.shift_start);
    const end = Date.parse(c.shift_end);
    const inShift = (evalMs >= start && evalMs <= end) || (c.status === 'available' && (evalHour >= 16 || evalHour < 2));
    if (c.status === 'available' && inShift) {
      remaining.set(c.crew_id, c.max_jobs_per_shift);
      availableCrews.push(c);
    }
  }

  return rankedQueue.map((item) => {
    if (item.risk_category === 'LOW' || item.risk_category === 'ARTIFACT_REVIEW') {
      return {
        dispatch_recommended: false,
        recommended_crew_id: null,
        recommended_crew_name: null,
        requires_human_confirmation: true,
        constraint_note: 'Hold for monitoring or meter/data review; no acoustic crew required.',
      };
    }
    if (item.recommended_action.toLowerCase().includes('verification-first')) {
      return {
        dispatch_recommended: false,
        recommended_crew_id: null,
        recommended_crew_name: null,
        requires_human_confirmation: true,
        constraint_note: 'Verification-first policy: confirm via callback/spot check before committing limited night crew.',
      };
    }

    const desiredType = item.recommended_action.toLowerCase().includes('meter') ? 'meter_audit' : 'acoustic_survey';
    let best: Crew | null = null;
    let bestRank = -1;

    for (const c of availableCrews) {
      if ((remaining.get(c.crew_id) ?? 0) <= 0) continue;
      const typeScore = c.crew_type === desiredType ? 2 : 0;
      const zoneScore = c.base_zone_code === item.dma.zone_code ? 1 : 0;
      if (typeScore + zoneScore > bestRank) {
        bestRank = typeScore + zoneScore;
        best = c;
      }
    }

    if (best) {
      const left = (remaining.get(best.crew_id) ?? 1) - 1;
      remaining.set(best.crew_id, left);
      return {
        dispatch_recommended: !item.review_required,
        recommended_crew_id: best.crew_id,
        recommended_crew_name: best.crew_name,
        requires_human_confirmation: true,
        constraint_note: `Candidate ${best.crew_id} (${best.crew_name}, ${left} slot(s) left); human operator confirmation required before dispatch.`,
      };
    }

    return {
      dispatch_recommended: false,
      recommended_crew_id: null,
      recommended_crew_name: null,
      requires_human_confirmation: true,
      constraint_note: 'Active shift crew capacity exhausted; schedule for next available shift.',
    };
  });
}
