import fs from 'node:fs';
import path from 'node:path';
import { MODEL_VERSION, POLICY_VERSION, SAMPLES_DIR } from '../../config/env.js';
import type { AquaSenseStore, OperatorCase } from '../../database/store.js';
import { logEvent } from '../../middleware/logger.js';
import type { CaseStatus, FusionPolicySettings, QualityFlag } from '../../types/domain.js';
import { evaluateCitizenNLP } from '../citizen-nlp/nlpEngine.js';
import { fuseDmaSignals, type FusionDecision } from '../fusion/fusionEngine.js';
import { evaluateHydraulicStress } from '../hydraulic/hydraulicEngine.js';
import { IngestService, parseCsvText } from '../ingestion/ingestService.js';
import { MetricsService } from '../monitoring/metrics.js';
import { evaluateOperationalImpact, planCrewAllocation } from '../prioritization/impactEngine.js';
import { evaluateTemporalNRW } from '../temporal/temporalEngine.js';

export interface PrioritySnapshotPayload {
  snapshot_id: string;
  eval_ts: string;
  last_sync_at: string;
  model_version: string;
  policy_version: string;
  global_ingest_status: string;
  active_scenarios: string[];
  resilience: AquaSenseStore['resilience'];
  degraded_db_readonly: boolean;
  summary: {
    total_dmas: number;
    active_suspected_leak_cases: number;
    critical_priority_cases: number;
    high_priority_cases: number;
    verify_first_cases: number;
    degraded_dmas: number;
    conflicts_detected: number;
    estimated_nrw_kl_day: number;
    total_citizen_complaints: number;
    unique_complaint_clusters: number;
    open_work_orders: number;
    available_crews: number;
    total_crews: number;
    network_health_score: number;
  };
  queue: Array<FusionDecision & { linked_case: OperatorCase | null }>;
  clusters: ReturnType<typeof evaluateCitizenNLP>['clusters'];
}

export class AquaSenseOrchestrator {
  public ingest: IngestService;

  constructor(
    public store: AquaSenseStore,
    public metrics: MetricsService
  ) {
    this.ingest = new IngestService(store);
    this.ingest.loadBaseline(true);
    this.evaluatePriorities();
  }

  public evaluatePriorities(): PrioritySnapshotPayload {
    if (this.store.resilience.dbFaultReadonly && this.store.cachedPrioritySnapshot) {
      return {
        ...(this.store.cachedPrioritySnapshot as unknown as PrioritySnapshotPayload),
        degraded_db_readonly: true,
      };
    }

    if (
      this.store.cachedPrioritySnapshot &&
      this.store.cachedPriorityVersion === this.store.stateVersion
    ) {
      return this.store.cachedPrioritySnapshot as unknown as PrioritySnapshotPayload;
    }

    const dmaIds = [...this.store.dmas.keys()].sort();
    const disabled = new Set(this.store.resilience.disabledRoles);

    const nlpBatch = evaluateCitizenNLP(
      this.store.evalTs,
      [...this.store.reports.values()],
      this.store.landmarks,
      dmaIds,
      this.store.settings,
      disabled.has('citizen_nlp')
    );

    // Sync enriched NLP annotations onto reports in memory
    for (const rep of nlpBatch.enrichedReports) {
      this.store.reports.set(rep.report_id, rep);
    }

    const pressureEvents = [...this.store.pressureEvents.values()];
    const workOrders = [...this.store.workOrders.values()];

    const decisions: Array<Omit<FusionDecision, 'priority_rank' | 'crew_plan'>> = [];

    for (const dmaId of dmaIds) {
      const dma = this.store.dmas.get(dmaId)!;
      const series = this.store.getMetricsForDma(dmaId);
      const latestFlags: QualityFlag[] =
        series.length > 0 ? series[series.length - 1].data_quality_flags : ['ok'];

      const temporal = evaluateTemporalNRW(dmaId, series, this.store.settings, disabled.has('temporal_nrw'));
      const hydraulic = evaluateHydraulicStress(
        dmaId,
        this.store.evalTs,
        pressureEvents,
        this.store.sensorStatus.get(dmaId),
        workOrders,
        latestFlags,
        this.store.settings,
        disabled.has('hydraulic_stress')
      );
      const citizen = nlpBatch.byDma.get(dmaId)!;
      const impact = evaluateOperationalImpact(
        dma,
        this.store.criticalSites,
        workOrders,
        disabled.has('operational_impact')
      );

      decisions.push(
        fuseDmaSignals(
          dma,
          temporal,
          hydraulic,
          citizen,
          impact,
          this.store.globalIngestStatus,
          this.store.settings,
          this.store.resilience.disabledRoles,
          this.store.resilience.fusionFallbackMode
        )
      );
    }

    decisions.sort((a, b) =>
      b.final_risk_score !== a.final_risk_score
        ? b.final_risk_score - a.final_risk_score
        : a.dma.dma_id.localeCompare(b.dma.dma_id)
    );

    const crewPlans = planCrewAllocation(
      decisions.map((d) => ({
        dma: d.dma,
        risk_category: d.risk_category,
        recommended_action: d.recommended_action,
        review_required: d.review_required,
      })),
      [...this.store.crews.values()],
      this.store.evalTs
    );

    const casesList = [...this.store.cases.values()];
    const queue = decisions.map((d, idx) => {
      const linked = casesList
        .filter((c) => c.dma_id === d.dma.dma_id)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? null;
      return {
        ...d,
        priority_rank: idx + 1,
        crew_plan: crewPlans[idx],
        linked_case: linked,
      };
    });

    const totalNrw = Math.round(
      queue.reduce((acc, q) => acc + Math.max(0, q.roles.temporal.apparent_loss_kl_day), 0) * 10
    ) / 10;
    const avgRisk = queue.reduce((acc, q) => acc + q.final_risk_score, 0) / Math.max(1, queue.length);
    const degradedDmas = queue.filter((q) => q.is_degraded).length;
    const healthScore = Math.max(15, Math.round(100 - avgRisk * 0.75 - degradedDmas * 5));

    const payload: PrioritySnapshotPayload = {
      snapshot_id: `SNAP-${this.store.stateVersion}`,
      eval_ts: this.store.evalTs,
      last_sync_at: this.store.lastSyncAt,
      model_version: MODEL_VERSION,
      policy_version: `${POLICY_VERSION}-cfg${this.store.settings.version}`,
      global_ingest_status: this.store.globalIngestStatus,
      active_scenarios: [...this.store.activeScenarios],
      resilience: { ...this.store.resilience, disabledRoles: [...this.store.resilience.disabledRoles] },
      degraded_db_readonly: false,
      summary: {
        total_dmas: queue.length,
        active_suspected_leak_cases: queue.filter((q) => q.roles.temporal.is_physical_leak).length,
        critical_priority_cases: queue.filter((q) => q.risk_category === 'CRITICAL').length,
        high_priority_cases: queue.filter((q) => q.risk_category === 'HIGH').length,
        verify_first_cases: queue.filter((q) => q.risk_category === 'VERIFY_FIRST').length,
        degraded_dmas: degradedDmas,
        conflicts_detected: queue.filter((q) => q.conflicting_signals.length > 0).length,
        estimated_nrw_kl_day: totalNrw,
        total_citizen_complaints: this.store.reports.size,
        unique_complaint_clusters: nlpBatch.clusters.length,
        open_work_orders: workOrders.filter((w) => w.status !== 'closed').length,
        available_crews: [...this.store.crews.values()].filter((c) => c.status === 'available').length,
        total_crews: this.store.crews.size,
        network_health_score: healthScore,
      },
      queue,
      clusters: nlpBatch.clusters,
    };

    this.store.cachedPrioritySnapshot = payload as unknown as Record<string, unknown>;
    this.store.cachedPriorityVersion = this.store.stateVersion;
    return payload;
  }

  public getDashboardTrends() {
    const allMetrics = [...this.store.metrics.values()];
    const byDate = new Map<
      string,
      { date: string; inflow_kl: number; metered_kl: number; apparent_loss_kl: number; avg_night_flow: number; count: number; synthetic_count: number }
    >();

    for (const m of allMetrics) {
      const date = m.ts.slice(0, 10);
      const cur = byDate.get(date) ?? {
        date,
        inflow_kl: 0,
        metered_kl: 0,
        apparent_loss_kl: 0,
        avg_night_flow: 0,
        count: 0,
        synthetic_count: 0,
      };
      const inf = m.inflow_kl ?? m.metered_consumption_kl;
      cur.inflow_kl += inf;
      cur.metered_kl += m.metered_consumption_kl;
      if (!m.data_quality_flags.includes('billing_batch')) {
        cur.apparent_loss_kl += Math.max(0, inf - m.metered_consumption_kl);
      }
      cur.avg_night_flow += m.night_flow_kl_h;
      cur.count += 1;
      if (m.source === 'synthetic_baseline') cur.synthetic_count += 1;
      byDate.set(date, cur);
    }

    const dailyTrends = [...byDate.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        date: d.date,
        inflow_kl: Math.round(d.inflow_kl * 10) / 10,
        metered_kl: Math.round(d.metered_kl * 10) / 10,
        apparent_loss_kl: Math.round(d.apparent_loss_kl * 10) / 10,
        avg_night_flow: Math.round((d.avg_night_flow / Math.max(1, d.count)) * 10) / 10,
        is_synthetic_majority: d.synthetic_count > d.count / 2,
      }));

    return { dailyTrends };
  }

  public createCase(payload: {
    dma_id: string;
    owner?: string;
    assigned_crew_id?: string | null;
    next_step?: string;
    notes?: string;
    actor?: string;
  }): OperatorCase {
    this.store.assertWritable();
    const dma = this.store.dmas.get(payload.dma_id);
    if (!dma) throw new Error(`Unknown dma_id '${payload.dma_id}'`);

    const snap = this.evaluatePriorities();
    const item = snap.queue.find((q) => q.dma.dma_id === payload.dma_id);
    const now = new Date().toISOString();
    const caseId = `CASE-${payload.dma_id.slice(-3)}-${Date.now().toString().slice(-4)}`;
    const status: CaseStatus = payload.assigned_crew_id ? 'ASSIGNED' : 'NEW';
    const actor = payload.actor || payload.owner || 'coordinator_night';

    const newCase: OperatorCase = {
      case_id: caseId,
      dma_id: payload.dma_id,
      wo_id: null,
      title: `${dma.dma_id} — ${item?.pattern_summary ?? 'Investigation'}`,
      status,
      priority_tier: item?.risk_category ?? 'MEDIUM',
      risk_category: item?.risk_category ?? 'MEDIUM',
      owner: payload.owner || 'coordinator_night',
      assigned_crew_id: payload.assigned_crew_id ?? null,
      next_step: payload.next_step || item?.recommended_action || 'Operator verification',
      resolution_code: null,
      notes: payload.notes || 'Created from AquaSense Command Center',
      sla_deadline: null,
      evidence: item?.explanation.observed_evidence.slice(0, 4) ?? [],
      caveats: item?.caveats ?? [],
      created_at: now,
      updated_at: now,
      audit_history: [
        {
          ts: now,
          actor,
          action: 'CASE_CREATED',
          prev_value: null,
          new_value: status,
          notes: payload.notes || `Opened for ${dma.dma_id}`,
        },
      ],
    };

    this.store.cases.set(caseId, newCase);
    this.store.persistCase(newCase);
    this.store.persistCaseAudit(caseId, actor, 'CASE_CREATED', null, status, now, newCase.notes);
    this.store.bumpVersion();
    this.store.addSystemEvent('INFO', 'CASE_CREATED', `Case ${caseId} created for ${dma.dma_id} by ${actor}`);
    this.metrics.broadcast('case_update', { case_id: caseId, dma_id: dma.dma_id, status });
    return newCase;
  }

  public transitionCase(
    caseId: string,
    payload: {
      status?: CaseStatus;
      owner?: string;
      assigned_crew_id?: string | null;
      next_step?: string;
      resolution_code?: string | null;
      notes?: string;
      actor?: string;
    }
  ): OperatorCase {
    this.store.assertWritable();
    const existing = this.store.cases.get(caseId);
    if (!existing) throw new Error(`Case '${caseId}' not found`);

    const prevStatus = existing.status;
    const newStatus = payload.status ?? existing.status;
    const actor = payload.actor || payload.owner || existing.owner || 'operator';
    const now = new Date().toISOString();

    if (payload.owner) existing.owner = payload.owner;
    if (payload.assigned_crew_id !== undefined) existing.assigned_crew_id = payload.assigned_crew_id;
    if (payload.next_step) existing.next_step = payload.next_step;
    if (payload.resolution_code !== undefined) existing.resolution_code = payload.resolution_code;
    const note = payload.notes || `Transitioned ${prevStatus} -> ${newStatus}`;
    existing.notes = note;
    existing.status = newStatus;
    existing.updated_at = now;

    existing.audit_history.push({
      ts: now,
      actor,
      action: `STATUS_${newStatus}`,
      prev_value: prevStatus,
      new_value: newStatus,
      notes: note,
    });

    this.store.persistCase(existing);
    this.store.persistCaseAudit(caseId, actor, `STATUS_${newStatus}`, prevStatus, newStatus, now, note);

    if (existing.wo_id && this.store.workOrders.has(existing.wo_id)) {
      const wo = this.store.workOrders.get(existing.wo_id)!;
      if (newStatus === 'CLOSED' || newStatus === 'RESOLVED') {
        wo.status = 'closed';
        wo.closed_at = now;
        wo.resolution_code = existing.resolution_code;
      } else if (newStatus === 'ESCALATED') {
        wo.status = 'escalated';
      } else if (newStatus === 'ASSIGNED') {
        wo.status = 'assigned';
      } else if (newStatus === 'INVESTIGATING' || newStatus === 'ACKNOWLEDGED') {
        wo.status = 'in_progress';
      }
      if (existing.owner && existing.owner !== 'unassigned') {
        wo.assignee_role = existing.owner;
      }
      wo.notes = note;
    }

    this.store.bumpVersion();
    this.store.addSystemEvent('INFO', 'CASE_TRANSITION', `${caseId}: ${prevStatus} -> ${newStatus} (${actor})`);
    this.metrics.broadcast('case_update', { case_id: caseId, status: newStatus, owner: existing.owner });
    logEvent('INFO', 'CASE_TRANSITION', `Case ${caseId} moved ${prevStatus} -> ${newStatus}`, {
      caseId,
      actor,
      owner: existing.owner,
    });
    return existing;
  }

  public replayScenarioWithDiff(scenarioId: string, resetFirst = true) {
    const before = this.evaluatePriorities();
    const beforeSummary = {
      eval_ts: before.eval_ts,
      top_dma: before.queue[0]?.dma.dma_id,
      top_score: before.queue[0]?.final_risk_score,
      critical: before.summary.critical_priority_cases,
      degraded: before.summary.degraded_dmas,
      conflicts: before.summary.conflicts_detected,
    };

    const res = this.ingest.replayScenario(scenarioId, resetFirst);
    const after = this.evaluatePriorities();
    const afterSummary = {
      eval_ts: after.eval_ts,
      top_dma: after.queue[0]?.dma.dma_id,
      top_score: after.queue[0]?.final_risk_score,
      critical: after.summary.critical_priority_cases,
      degraded: after.summary.degraded_dmas,
      conflicts: after.summary.conflicts_detected,
    };

    const replayRec = {
      replay_id: `RPL-${Date.now()}`,
      scenario_id: res.scenario,
      status: 'completed' as const,
      created_at: new Date().toISOString(),
      before_summary: beforeSummary,
      after_summary: afterSummary,
      events: res.events,
    };
    this.store.recordScenarioReplay(replayRec);
    this.metrics.broadcast('scenario_replayed', replayRec);
    return { replay: replayRec, priorities: after };
  }

  public updateSettings(partial: Partial<FusionPolicySettings>, actor = 'admin'): FusionPolicySettings {
    this.store.assertWritable();
    const next: FusionPolicySettings = {
      weights: { ...this.store.settings.weights, ...(partial.weights ?? {}) },
      thresholds: { ...this.store.settings.thresholds, ...(partial.thresholds ?? {}) },
      slaDefaults: { ...this.store.settings.slaDefaults, ...(partial.slaDefaults ?? {}) },
      version: this.store.settings.version + 1,
    };
    this.store.settings = next;
    this.store.settingsHistory.unshift({
      version: next.version,
      updatedAt: new Date().toISOString(),
      updatedBy: actor,
      settings: structuredClone(next),
    });
    this.store.bumpVersion();
    this.store.addSystemEvent('INFO', 'POLICY_UPDATED', `Fusion policy updated to v${next.version} by ${actor}`);
    return next;
  }

  public runHoldoutValidation() {
    const holdoutPath = path.join(SAMPLES_DIR, 'holdout_injection.csv');
    if (!fs.existsSync(holdoutPath)) return [];
    const rows = parseCsvText(fs.readFileSync(holdoutPath, 'utf-8'));
    return rows.map((r) => {
      const dmaId = r.dma_id.trim();
      const nf = Number(r.night_flow_kl_h);
      const series = this.store.getMetricsForDma(dmaId);
      const prev = series[series.length - 1];
      const deltaNf = Math.max(0, nf - (prev?.night_flow_kl_h ?? nf));
      const inflowEst = Math.round(((prev?.inflow_kl ?? 400) + deltaNf * 24 * 0.45) * 10) / 10;
      const syntheticHoldoutPoint = {
        dma_id: dmaId,
        ts: r.ts.trim(),
        metered_consumption_kl: prev?.metered_consumption_kl ?? 380,
        night_flow_kl_h: nf,
        inflow_kl: inflowEst,
        data_quality_flags: ['ok' as const],
        ground_truth_tag: null,
        source: 'api_ingest' as const,
        overlay_ts: null,
      };
      const out = evaluateTemporalNRW(dmaId, [...series, syntheticHoldoutPoint], this.store.settings, false);
      const expectedLeak = r.ground_truth_tag.trim() === 'physical_leak_onset';
      return {
        dma_id: dmaId,
        ts: r.ts.trim(),
        night_flow_kl_h: nf,
        ground_truth_tag: r.ground_truth_tag.trim(),
        predicted_leak: out.is_physical_leak,
        score: out.score,
        pattern_type: out.pattern_type,
        passed: out.is_physical_leak === expectedLeak,
      };
    });
  }
}
