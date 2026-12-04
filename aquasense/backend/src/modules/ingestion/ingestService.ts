import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { SAMPLES_DIR, SCENARIOS_DIR } from '../../config/env.js';
import type { AquaSenseStore, IngestionJobRecord, OperatorCase } from '../../database/store.js';
import { logEvent } from '../../middleware/logger.js';
import type { CitizenReport, DMAMetric } from '../../types/domain.js';
import { classifyComplaintCategory, normalizeReportText } from '../citizen-nlp/nlpEngine.js';
import { generateExtendedHistory } from './baselineExtender.js';
import {
  validateCitizenReport,
  validateCrew,
  validateCriticalSite,
  validateDmaMaster,
  validateDmaMetric,
  validateLandmark,
  validatePressureEvent,
  validatePressureFeedStatus,
  validateWorkOrder,
  validateWorkOrderUpdate,
} from './validators.js';

export function parseCsvText(csvText: string): Record<string, string>[] {
  return parse(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as Record<string, string>[];
}

export class IngestService {
  constructor(
    private store: AquaSenseStore,
    private samplesDir: string = SAMPLES_DIR,
    private scenariosDir: string = SCENARIOS_DIR
  ) {}

  public loadBaseline(extendHistory = true): Record<string, { accepted: number; rejected: number }> {
    this.store.resetOperationalData();
    const summary: Record<string, { accepted: number; rejected: number }> = {};

    // 1. dma_master
    summary.dma_master = this.ingestCsvFile('dma_master', path.join(this.samplesDir, 'dma_master.csv'), (r) => {
      const m = validateDmaMaster(r);
      this.store.dmas.set(m.dma_id, m);
    });
    const knownDmas = new Set(this.store.dmas.keys());

    // 2. dma_boundaries.geojson
    const geoPath = path.join(this.samplesDir, 'dma_boundaries.geojson');
    if (fs.existsSync(geoPath)) {
      const geo = JSON.parse(fs.readFileSync(geoPath, 'utf-8')) as { type: 'FeatureCollection'; features: unknown[] };
      this.store.boundariesGeoJson = geo;
    }

    // 3. dma_metrics + 28d extended baseline
    const originalMetrics: DMAMetric[] = [];
    summary.dma_metrics = this.ingestCsvFile('dma_metrics', path.join(this.samplesDir, 'dma_metrics.csv'), (r) => {
      const m = validateDmaMetric({ ...r, source: 'original' }, knownDmas);
      originalMetrics.push(m);
    });
    const finalMetrics = extendHistory ? generateExtendedHistory(originalMetrics) : originalMetrics;
    for (const m of finalMetrics) {
      this.store.metrics.set(`${m.dma_id}|${m.ts}`, m);
    }
    summary.dma_metrics_extended = { accepted: finalMetrics.length, rejected: summary.dma_metrics.rejected };

    // 4. citizen_reports
    summary.citizen_reports = this.ingestCsvFile(
      'citizen_reports',
      path.join(this.samplesDir, 'citizen_reports.csv'),
      (r) => {
        const rep = validateCitizenReport({ ...r, source: 'original' }, knownDmas);
        const norm = normalizeReportText(rep.text);
        const enriched: CitizenReport = {
          ...rep,
          normalized_text: norm,
          detected_category: classifyComplaintCategory(norm),
          resolved_dma_id: rep.dma_id_hint,
          resolution_method: rep.dma_id_hint ? 'dma_id_hint' : 'pending',
          nlp_confidence: rep.dma_id_hint ? 0.95 : 0.5,
          cluster_id: null,
        };
        this.store.reports.set(enriched.report_id, enriched);
      }
    );

    // 5. work_orders
    summary.work_orders = this.ingestCsvFile('work_orders', path.join(this.samplesDir, 'work_orders.csv'), (r) => {
      const wo = validateWorkOrder(r, knownDmas);
      this.store.workOrders.set(wo.wo_id, wo);
    });

    // 6. pressure_events
    summary.pressure_events = this.ingestCsvFile(
      'pressure_events',
      path.join(this.samplesDir, 'pressure_events.csv'),
      (r) => {
        const pe = validatePressureEvent(r, knownDmas);
        this.store.pressureEvents.set(pe.event_id, pe);
        this.store.sensorStatus.set(pe.dma_id, {
          dma_id: pe.dma_id,
          sensor_id: pe.sensor_id,
          feed_status: pe.feed_status,
          last_live_at: pe.feed_status === 'live' ? this.store.evalTs : (pe.ts_end ?? pe.ts_start),
          overlay_ts: null,
        });
      }
    );

    for (const dmaId of knownDmas) {
      if (!this.store.sensorStatus.has(dmaId)) {
        this.store.sensorStatus.set(dmaId, {
          dma_id: dmaId,
          sensor_id: `SNS-${dmaId.slice(-3)}`,
          feed_status: 'live',
          last_live_at: this.store.evalTs,
          overlay_ts: null,
        });
      }
    }

    // 7. critical_sites
    summary.critical_sites = this.ingestCsvFile(
      'critical_sites',
      path.join(this.samplesDir, 'critical_sites.csv'),
      (r) => {
        this.store.criticalSites.push(validateCriticalSite(r, knownDmas));
      }
    );

    // 8. crews
    summary.crews = this.ingestCsvFile('crews', path.join(this.samplesDir, 'crews.csv'), (r) => {
      const c = validateCrew(r);
      this.store.crews.set(c.crew_id, c);
    });

    // 9. landmark_gazetteer
    summary.landmarks = this.ingestCsvFile(
      'landmark_gazetteer',
      path.join(this.samplesDir, 'landmark_gazetteer.csv'),
      (r) => {
        this.store.landmarks.push(validateLandmark(r, knownDmas));
      }
    );

    this.seedCasesFromWorkOrders();
    this.store.bumpVersion();
    this.store.addSystemEvent('INFO', 'BASELINE_LOADED', `Loaded ${knownDmas.size} DMAs and ${finalMetrics.length} metric records.`);
    logEvent('INFO', 'BASELINE_LOADED', 'Data_Pack baseline ingested', { summary });
    return summary;
  }

  private seedCasesFromWorkOrders(): void {
    for (const wo of this.store.workOrders.values()) {
      const caseId = `CASE-${wo.wo_id}`;
      const statusMap: Record<string, OperatorCase['status']> = {
        open: 'NEW',
        assigned: 'ASSIGNED',
        in_progress: 'INVESTIGATING',
        escalated: 'ESCALATED',
        closed: 'CLOSED',
      };
      const nextStepMap: Record<string, string> = {
        suspected_leak: 'Acoustic verification before excavation',
        pressure_survey: 'Pressure step-test & valve boundary inspection',
        meter_audit: 'Verify billing batch & meter calibration',
        illegal_connection_review: 'Non-punitive field audit review required',
      };
      const c: OperatorCase = {
        case_id: caseId,
        dma_id: wo.dma_id,
        wo_id: wo.wo_id,
        title: `${wo.wo_id} — ${wo.type.replace(/_/g, ' ')}`,
        status: statusMap[wo.status] ?? 'NEW',
        priority_tier: wo.priority_hint.toUpperCase(),
        risk_category: wo.priority_hint.toUpperCase(),
        owner: wo.assignee_role ?? 'unassigned',
        assigned_crew_id: wo.assignee_role === 'crew_lead_night' ? 'CREW-N1' : null,
        next_step: nextStepMap[wo.type] ?? 'Operator review',
        resolution_code: wo.resolution_code,
        notes: wo.notes ?? 'Initialized from baseline work_orders.csv',
        sla_deadline: wo.sla_hours_remaining !== null ? `${wo.sla_hours_remaining}h remaining` : null,
        evidence: [`Linked work order ${wo.wo_id} opened ${wo.opened_at}`],
        caveats: [],
        created_at: wo.opened_at,
        updated_at: wo.opened_at,
        audit_history: [
          {
            ts: wo.opened_at,
            actor: 'system_ingest',
            action: 'CASE_INITIALIZED',
            prev_value: null,
            new_value: statusMap[wo.status] ?? 'NEW',
            notes: `Created from ${wo.wo_id} (owner=${wo.assignee_role ?? 'unassigned'})`,
          },
        ],
      };
      this.store.cases.set(caseId, c);
      try {
        this.store.persistCase(c);
      } catch {
        // Ignore if ephemeral/readonly
      }
    }
  }

  private ingestCsvFile(
    datasetType: string,
    filePath: string,
    onRow: (row: Record<string, unknown>) => void
  ): { accepted: number; rejected: number; job: IngestionJobRecord } {
    const text = fs.readFileSync(filePath, 'utf-8');
    return this.ingestCsvString(datasetType, path.basename(filePath), text, onRow);
  }

  public ingestCsvString(
    datasetType: string,
    sourceName: string,
    csvText: string,
    onRow: (row: Record<string, unknown>) => void,
    dryRun = false
  ): { accepted: number; rejected: number; job: IngestionJobRecord } {
    const rows = parseCsvText(csvText);
    let accepted = 0;
    let rejected = 0;
    const errors: IngestionJobRecord['errors'] = [];

    rows.forEach((row, idx) => {
      const rowNumber = idx + 2;
      try {
        if (!dryRun) {
          onRow(row);
        } else {
          // Validate via dry-run hook
          onRow(row);
        }
        accepted += 1;
      } catch (err) {
        rejected += 1;
        const reason = err instanceof Error ? err.message : String(err);
        errors.push({
          row_number: rowNumber,
          reason,
          raw_preview: JSON.stringify(row).slice(0, 220),
        });
        logEvent('WARN', 'INGEST_ROW_REJECTED', `Rejected ${sourceName} row ${rowNumber}: ${reason}`, {
          datasetType,
          sourceName,
          rowNumber,
        });
      }
    });

    const job: IngestionJobRecord = {
      job_id: `JOB-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      source_name: sourceName,
      dataset_type: datasetType,
      total_rows: rows.length,
      accepted_rows: accepted,
      rejected_rows: rejected,
      status: rejected === 0 ? 'completed' : accepted > 0 ? 'partial' : 'failed',
      created_at: new Date().toISOString(),
      errors,
    };

    if (!dryRun) {
      this.store.recordIngestionJob(job);
      if (accepted > 0) this.store.bumpVersion();
    }
    return { accepted, rejected, job };
  }

  public ingestMetricsRows(records: Array<Record<string, unknown>>, sourceName = 'api_metrics', dryRun = false) {
    this.store.assertWritable();
    const known = new Set(this.store.dmas.keys());
    let accepted = 0;
    let rejected = 0;
    const errors: IngestionJobRecord['errors'] = [];

    records.forEach((raw, idx) => {
      try {
        const rec = validateDmaMetric({ ...raw, source: raw.source ?? 'api_ingest' }, known);
        if (!dryRun) {
          this.store.metrics.set(`${rec.dma_id}|${rec.ts}`, rec);
        }
        accepted += 1;
      } catch (err) {
        rejected += 1;
        errors.push({
          row_number: idx + 1,
          reason: err instanceof Error ? err.message : String(err),
          raw_preview: JSON.stringify(raw).slice(0, 220),
        });
      }
    });

    const job: IngestionJobRecord = {
      job_id: `JOB-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      source_name: sourceName,
      dataset_type: 'dma_metrics',
      total_rows: records.length,
      accepted_rows: accepted,
      rejected_rows: rejected,
      status: rejected === 0 ? 'completed' : accepted > 0 ? 'partial' : 'failed',
      created_at: new Date().toISOString(),
      errors,
    };
    if (!dryRun) {
      this.store.recordIngestionJob(job);
      if (accepted > 0) this.store.bumpVersion();
    }
    return job;
  }

  public ingestReportsRows(records: Array<Record<string, unknown>>, sourceName = 'api_reports', dryRun = false) {
    this.store.assertWritable();
    const known = new Set(this.store.dmas.keys());
    let accepted = 0;
    let rejected = 0;
    const errors: IngestionJobRecord['errors'] = [];

    records.forEach((raw, idx) => {
      try {
        const rep = validateCitizenReport({ ...raw, source: raw.source ?? 'api_ingest' }, known);
        if (!dryRun) {
          const norm = normalizeReportText(rep.text);
          this.store.reports.set(rep.report_id, {
            ...rep,
            normalized_text: norm,
            detected_category: classifyComplaintCategory(norm),
            resolved_dma_id: rep.dma_id_hint,
            resolution_method: rep.dma_id_hint ? 'dma_id_hint' : 'pending',
            nlp_confidence: rep.dma_id_hint ? 0.95 : 0.5,
            cluster_id: null,
          });
        }
        accepted += 1;
      } catch (err) {
        rejected += 1;
        errors.push({
          row_number: idx + 1,
          reason: err instanceof Error ? err.message : String(err),
          raw_preview: JSON.stringify(raw).slice(0, 220),
        });
      }
    });

    const job: IngestionJobRecord = {
      job_id: `JOB-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      source_name: sourceName,
      dataset_type: 'citizen_reports',
      total_rows: records.length,
      accepted_rows: accepted,
      rejected_rows: rejected,
      status: rejected === 0 ? 'completed' : accepted > 0 ? 'partial' : 'failed',
      created_at: new Date().toISOString(),
      errors,
    };
    if (!dryRun) {
      this.store.recordIngestionJob(job);
      if (accepted > 0) this.store.bumpVersion();
    }
    return job;
  }

  public runInvalidIngestTest(): IngestionJobRecord {
    const known = new Set(this.store.dmas.keys());
    const text = fs.readFileSync(path.join(this.samplesDir, 'invalid_ingest.csv'), 'utf-8');
    const { job } = this.ingestCsvString('dma_metrics', 'invalid_ingest.csv', text, (r) => {
      const m = validateDmaMetric(r, known);
      this.store.metrics.set(`${m.dma_id}|${m.ts}`, m);
    });
    this.store.addSystemEvent(
      'WARN',
      'INVALID_INGEST_TEST',
      `invalid_ingest.csv processed: ${job.accepted_rows} accepted, ${job.rejected_rows} rejected.`
    );
    return job;
  }

  public replayScenario(scenarioId: string, resetFirst = true): { scenario: string; events: string[] } {
    this.store.assertWritable();
    const key = scenarioId.trim().toUpperCase();
    if (!['A', 'B', 'C', 'B+C', 'D', 'E'].includes(key)) {
      throw new Error(`Unsupported scenario '${scenarioId}'. Valid: A, B, C, B+C, D, E`);
    }

    if (resetFirst) {
      this.loadBaseline(true);
    } else {
      const requestedParts = key.split('+');
      for (const part of requestedParts) {
        if (this.store.activeScenarios.includes(part)) {
          throw new Error(
            `DUPLICATE_SCENARIO: Scenario ${part} is already applied on the current baseline. Reset before replaying again.`
          );
        }
      }
    }

    const known = new Set(this.store.dmas.keys());
    const events: string[] = [];

    const runA = () => {
      const p = path.join(this.scenariosDir, 'scenario_a_billing_spike', 'dma_metrics_overlay.csv');
      const res = this.ingestCsvFile('scenario_a_metrics', p, (r) => {
        const m = validateDmaMetric({ ...r, source: 'scenario_overlay' }, known);
        this.store.metrics.set(`${m.dma_id}|${m.ts}`, m);
      });
      this.store.evalTs = '2025-12-02T00:00:00Z';
      this.store.activeScenarios.push('A');
      events.push(`Scenario A: ingested ${res.accepted} billing-batch metric row(s) for DMA-JTR-002`);
    };

    const runB = () => {
      const rp = path.join(this.scenariosDir, 'scenario_b_report_flood', 'citizen_reports_burst.csv');
      const mp = path.join(this.scenariosDir, 'scenario_b_report_flood', 'dma_metrics_overlay.csv');
      const rRes = this.ingestCsvFile('scenario_b_reports', rp, (r) => {
        const rep = validateCitizenReport({ ...r, source: 'scenario_b' }, known);
        const norm = normalizeReportText(rep.text);
        this.store.reports.set(rep.report_id, {
          ...rep,
          normalized_text: norm,
          detected_category: classifyComplaintCategory(norm),
          resolved_dma_id: rep.dma_id_hint,
          resolution_method: rep.dma_id_hint ? 'dma_id_hint' : 'pending',
          nlp_confidence: rep.dma_id_hint ? 0.95 : 0.5,
          cluster_id: null,
        });
      });
      const mRes = this.ingestCsvFile('scenario_b_metrics', mp, (r) => {
        const m = validateDmaMetric({ ...r, source: 'scenario_overlay' }, known);
        this.store.metrics.set(`${m.dma_id}|${m.ts}`, m);
      });
      this.store.evalTs = '2025-12-01T18:00:00Z';
      this.store.activeScenarios.push('B');
      events.push(`Scenario B: ingested ${rRes.accepted} burst reports and ${mRes.accepted} flat DMA check(s)`);
    };

    const runC = () => {
      const cp = path.join(this.scenariosDir, 'scenario_c_stale_pressure', 'pressure_feed_status.json');
      const raw = JSON.parse(fs.readFileSync(cp, 'utf-8')) as Record<string, unknown>;
      const parsed = validatePressureFeedStatus(raw, known);
      this.store.globalIngestStatus = parsed.global_ingest_status;

      for (const s of parsed.sensors) {
        this.store.sensorStatus.set(s.dma_id, {
          dma_id: s.dma_id,
          sensor_id: s.sensor_id,
          feed_status: s.feed_status,
          last_live_at: s.last_live_at,
          overlay_ts: null,
        });
      }

      for (const ov of parsed.dma_metric_overlay) {
        const series = this.store.getMetricsForDma(ov.dma_id);
        if (series.length > 0) {
          const latest = series[series.length - 1];
          const merged = [...new Set([...latest.data_quality_flags, ...ov.data_quality_flags])].filter(
            (f, _, arr) => !(f === 'ok' && arr.length > 1)
          );
          latest.data_quality_flags = merged;
          latest.overlay_ts = ov.ts;
          const sens = this.store.sensorStatus.get(ov.dma_id);
          if (sens) sens.overlay_ts = ov.ts;
          events.push(
            `Scenario C: ${ov.dma_id} flagged [${merged.join('|')}] at overlay ${ov.ts}, preserving reading at ${latest.ts}`
          );
        }
      }

      this.store.evalTs = '2025-12-01T18:00:00Z';
      this.store.activeScenarios.push('C');
    };

    const runD = () => {
      const dp = path.join(this.scenariosDir, 'scenario_d_combined_stress', 'dma_metrics_overlay.csv');
      const res = this.ingestCsvFile('scenario_d_metrics', dp, (r) => {
        const m = validateDmaMetric({ ...r, source: 'scenario_overlay' }, known);
        this.store.metrics.set(`${m.dma_id}|${m.ts}`, m);
      });
      this.store.evalTs = '2025-12-03T00:00:00Z';
      this.store.activeScenarios.push('D');
      events.push(`Scenario D: ingested ${res.accepted} combined leak + heat stress row(s) for DMA-MDP-007`);
    };

    const runE = () => {
      const wp = path.join(this.scenariosDir, 'scenario_e_case_closure', 'work_order_update.json');
      const mp = path.join(this.scenariosDir, 'scenario_e_case_closure', 'dma_metrics_normalize.csv');
      const upd = validateWorkOrderUpdate(JSON.parse(fs.readFileSync(wp, 'utf-8')) as Record<string, unknown>);
      const wo = this.store.workOrders.get(upd.wo_id);
      if (!wo) throw new Error(`Work order '${upd.wo_id}' not found`);
      const prevWoStatus = wo.status;
      wo.status = upd.status;
      wo.closed_at = upd.closed_at;
      wo.resolution_code = upd.resolution_code;
      wo.notes = upd.notes;

      const caseObj = this.store.cases.get(`CASE-${wo.wo_id}`);
      if (caseObj) {
        const prevCaseStatus = caseObj.status;
        caseObj.status = 'CLOSED';
        caseObj.resolution_code = upd.resolution_code;
        caseObj.notes = upd.notes ?? caseObj.notes;
        caseObj.updated_at = upd.closed_at ?? new Date().toISOString();
        caseObj.audit_history.push({
          ts: caseObj.updated_at,
          actor: caseObj.owner,
          action: 'SCENARIO_E_WO_MERGE_CLOSE',
          prev_value: prevCaseStatus,
          new_value: 'CLOSED',
          notes: `Resolution=${upd.resolution_code}: ${upd.notes ?? ''}`,
        });
        this.store.persistCase(caseObj);
        this.store.persistCaseAudit(
          caseObj.case_id,
          caseObj.owner,
          'SCENARIO_E_WO_MERGE_CLOSE',
          prevCaseStatus,
          'CLOSED',
          caseObj.updated_at,
          upd.notes ?? ''
        );
      }

      const mRes = this.ingestCsvFile('scenario_e_metrics', mp, (r) => {
        const m = validateDmaMetric({ ...r, source: 'scenario_overlay' }, known);
        this.store.metrics.set(`${m.dma_id}|${m.ts}`, m);
      });
      this.store.evalTs = '2025-12-02T00:00:00Z';
      this.store.activeScenarios.push('E');
      events.push(
        `Scenario E: merged ${wo.wo_id} (${prevWoStatus} -> closed, owner ${wo.assignee_role ?? 'unassigned'} preserved) & ingested ${mRes.accepted} normalization row(s)`
      );
    };

    if (key === 'A') runA();
    else if (key === 'B') runB();
    else if (key === 'C') runC();
    else if (key === 'B+C') {
      runB();
      runC();
    } else if (key === 'D') runD();
    else if (key === 'E') runE();

    this.store.bumpVersion();
    this.store.addSystemEvent('INFO', `SCENARIO_${key}`, events.join(' | '));
    logEvent('INFO', 'SCENARIO_REPLAYED', `Replayed scenario ${key}`, { events });
    return { scenario: key, events };
  }
}
