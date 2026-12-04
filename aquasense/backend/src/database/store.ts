import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { DATABASE_URL, DEFAULT_EVAL_TS, LOCAL_SQLITE_PATH } from '../config/env.js';
import type {
  CaseStatus,
  CitizenReport,
  Crew,
  CriticalSite,
  DMAMaster,
  DMAMetric,
  FusionPolicySettings,
  GlobalIngestStatus,
  LandmarkEntry,
  PressureEvent,
  ResilienceState,
  SensorFeedState,
  WorkOrder,
} from '../types/domain.js';

export interface OperatorCase {
  case_id: string;
  dma_id: string;
  wo_id: string | null;
  title: string;
  status: CaseStatus;
  priority_tier: string;
  risk_category: string;
  owner: string;
  assigned_crew_id: string | null;
  next_step: string;
  resolution_code: string | null;
  notes: string;
  sla_deadline: string | null;
  evidence: string[];
  caveats: string[];
  created_at: string;
  updated_at: string;
  audit_history: Array<{
    ts: string;
    actor: string;
    action: string;
    prev_value: string | null;
    new_value: string;
    notes: string;
  }>;
}

export interface IngestionJobRecord {
  job_id: string;
  source_name: string;
  dataset_type: string;
  total_rows: number;
  accepted_rows: number;
  rejected_rows: number;
  status: 'completed' | 'partial' | 'failed';
  created_at: string;
  errors: Array<{ row_number: number; reason: string; raw_preview: string }>;
}

export interface ScenarioReplayRecord {
  replay_id: string;
  scenario_id: string;
  status: 'completed' | 'failed';
  created_at: string;
  before_summary: Record<string, unknown>;
  after_summary: Record<string, unknown>;
  events: string[];
}

export const DEFAULT_POLICY_SETTINGS: FusionPolicySettings = {
  weights: {
    temporal: 0.35,
    hydraulic: 0.30,
    citizen: 0.20,
    impact: 0.15,
  },
  thresholds: {
    nightFlowDeviationPct: 12,
    cusumAlert: 3.5,
    duplicateSimilarity: 0.38,
    staleLagMinutes: 30,
    criticalScore: 72,
    highScore: 55,
    mediumScore: 35,
    lowConfidenceReview: 0.60,
  },
  slaDefaults: {
    criticalHours: 12,
    highHours: 24,
    mediumHours: 48,
  },
  version: 1,
};

export class AquaSenseStore {
  private sqlite: DatabaseSync | null = null;
  private pgPool: Pool | null = null;
  public dbMode: 'postgres' | 'sqlite' | 'memory' = 'memory';

  public stateVersion = 1;
  public cachedPriorityVersion = 0;
  public cachedPrioritySnapshot: Record<string, unknown> | null = null;

  public evalTs: string = DEFAULT_EVAL_TS;
  public globalIngestStatus: GlobalIngestStatus = 'ok';
  public activeScenarios: string[] = [];
  public lastSyncAt: string = new Date().toISOString();

  public resilience: ResilienceState = {
    disabledRoles: [],
    fusionFallbackMode: false,
    dbFaultReadonly: false,
  };

  public settings: FusionPolicySettings = structuredClone(DEFAULT_POLICY_SETTINGS);
  public settingsHistory: Array<{ version: number; updatedAt: string; updatedBy: string; settings: FusionPolicySettings }> = [];

  public dmas = new Map<string, DMAMaster>();
  public boundariesGeoJson: { type: 'FeatureCollection'; features: unknown[] } = {
    type: 'FeatureCollection',
    features: [],
  };
  public metrics = new Map<string, DMAMetric>(); // key: `${dma_id}|${ts}`
  public pressureEvents = new Map<string, PressureEvent>();
  public sensorStatus = new Map<string, SensorFeedState>();
  public reports = new Map<string, CitizenReport>();
  public criticalSites: CriticalSite[] = [];
  public landmarks: LandmarkEntry[] = [];
  public workOrders = new Map<string, WorkOrder>();
  public crews = new Map<string, Crew>();
  public cases = new Map<string, OperatorCase>();
  public ingestionJobs: IngestionJobRecord[] = [];
  public scenarioReplays: ScenarioReplayRecord[] = [];
  public systemEvents: Array<{ ts: string; level: string; eventType: string; message: string }> = [];

  constructor(options?: { ephemeral?: boolean; sqlitePath?: string }) {
    if (options?.ephemeral) {
      this.dbMode = 'memory';
      return;
    }

    if (DATABASE_URL.startsWith('postgresql://') || DATABASE_URL.startsWith('postgres://')) {
      this.pgPool = new Pool({ connectionString: DATABASE_URL });
      this.dbMode = 'postgres';
    } else {
      const target = options?.sqlitePath || LOCAL_SQLITE_PATH;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      this.sqlite = new DatabaseSync(target);
      this.dbMode = 'sqlite';
      this.initSqliteSchema();
    }
  }

  private initSqliteSchema(): void {
    if (!this.sqlite) return;
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS kv_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS cases (
        case_id TEXT PRIMARY KEY,
        dma_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS case_audits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        prev_value TEXT,
        new_value TEXT NOT NULL,
        ts TEXT NOT NULL,
        notes TEXT
      );
      CREATE TABLE IF NOT EXISTS ingestion_jobs (
        job_id TEXT PRIMARY KEY,
        source_name TEXT NOT NULL,
        dataset_type TEXT NOT NULL,
        accepted_rows INTEGER NOT NULL,
        rejected_rows INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scenario_replays (
        replay_id TEXT PRIMARY KEY,
        scenario_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  public async checkDbConnectivity(): Promise<boolean> {
    if (this.resilience.dbFaultReadonly) return false;
    if (this.pgPool) {
      try {
        await this.pgPool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    }
    if (this.sqlite) {
      try {
        this.sqlite.prepare('SELECT 1').get();
        return true;
      } catch {
        return false;
      }
    }
    return true;
  }

  public assertWritable(): void {
    if (this.resilience.dbFaultReadonly) {
      throw new Error('DB_UNAVAILABLE: Database is in simulated outage / read-only cached snapshot mode');
    }
  }

  public bumpVersion(): void {
    this.stateVersion += 1;
    this.lastSyncAt = new Date().toISOString();
  }

  public resetOperationalData(): void {
    this.evalTs = DEFAULT_EVAL_TS;
    this.globalIngestStatus = 'ok';
    this.activeScenarios = [];
    this.dmas.clear();
    this.boundariesGeoJson = { type: 'FeatureCollection', features: [] };
    this.metrics.clear();
    this.pressureEvents.clear();
    this.sensorStatus.clear();
    this.reports.clear();
    this.criticalSites = [];
    this.landmarks = [];
    this.workOrders.clear();
    this.crews.clear();
    this.cases.clear();
    this.cachedPrioritySnapshot = null;
    this.bumpVersion();

    if (this.sqlite && !this.resilience.dbFaultReadonly) {
      this.sqlite.exec('DELETE FROM cases; DELETE FROM case_audits;');
    }
  }

  public getMetricsForDma(dmaId: string): DMAMetric[] {
    const rows: DMAMetric[] = [];
    for (const m of this.metrics.values()) {
      if (m.dma_id === dmaId) rows.push(m);
    }
    rows.sort((a, b) => a.ts.localeCompare(b.ts));
    return rows;
  }

  public persistCase(c: OperatorCase): void {
    this.assertWritable();
    if (this.sqlite) {
      this.sqlite
        .prepare(
          `INSERT INTO cases (case_id, dma_id, status, payload_json, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(case_id) DO UPDATE SET
             status=excluded.status,
             payload_json=excluded.payload_json,
             updated_at=excluded.updated_at`
        )
        .run(c.case_id, c.dma_id, c.status, JSON.stringify(c), c.updated_at);
    }
  }

  public persistCaseAudit(
    caseId: string,
    actor: string,
    action: string,
    prevValue: string | null,
    newValue: string,
    ts: string,
    notes: string
  ): void {
    this.assertWritable();
    if (this.sqlite) {
      this.sqlite
        .prepare(
          `INSERT INTO case_audits (case_id, actor, action, prev_value, new_value, ts, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(caseId, actor, action, prevValue, newValue, ts, notes);
    }
  }

  public recordIngestionJob(job: IngestionJobRecord): void {
    this.ingestionJobs.unshift(job);
    if (this.ingestionJobs.length > 100) this.ingestionJobs.length = 100;
    if (this.sqlite && !this.resilience.dbFaultReadonly) {
      this.sqlite
        .prepare(
          `INSERT OR REPLACE INTO ingestion_jobs
           (job_id, source_name, dataset_type, accepted_rows, rejected_rows, payload_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          job.job_id,
          job.source_name,
          job.dataset_type,
          job.accepted_rows,
          job.rejected_rows,
          JSON.stringify(job),
          job.created_at
        );
    }
  }

  public recordScenarioReplay(rec: ScenarioReplayRecord): void {
    this.scenarioReplays.unshift(rec);
    if (this.scenarioReplays.length > 50) this.scenarioReplays.length = 50;
    if (this.sqlite && !this.resilience.dbFaultReadonly) {
      this.sqlite
        .prepare(
          `INSERT OR REPLACE INTO scenario_replays (replay_id, scenario_id, payload_json, created_at)
           VALUES (?, ?, ?, ?)`
        )
        .run(rec.replay_id, rec.scenario_id, JSON.stringify(rec), rec.created_at);
    }
  }

  public addSystemEvent(level: string, eventType: string, message: string): void {
    this.systemEvents.unshift({
      ts: new Date().toISOString(),
      level,
      eventType,
      message,
    });
    if (this.systemEvents.length > 200) this.systemEvents.length = 200;
  }

  public close(): void {
    this.sqlite?.close();
    this.pgPool?.end().catch(() => {});
  }
}
