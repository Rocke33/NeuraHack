import { z } from 'zod';
import type { QualityFlag } from '../../types/domain.js';

export const VALID_QUALITY_FLAGS = ['ok', 'estimated', 'stale', 'interpolated', 'billing_batch'] as const;
export const DMA_ID_REGEX = /^DMA-[A-Z]{3}-[0-9]{3}$/;

function optStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (s === '' || s.toLowerCase() === 'null') return null;
  return s;
}

export function parseUtcIso(val: unknown, field = 'ts'): string {
  const s = optStr(val);
  if (!s) throw new Error(`Missing required timestamp '${field}'`);
  if (!/(Z|[+-]\d{2}:\d{2})$/.test(s)) {
    throw new Error(`Timestamp '${s}' in '${field}' must include UTC timezone`);
  }
  const ms = Date.parse(s);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO-8601 timestamp '${s}' in '${field}'`);
  }
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseQualityFlags(raw: unknown): QualityFlag[] {
  let tokens: string[] = [];
  if (Array.isArray(raw)) {
    tokens = raw.map((t) => String(t).trim()).filter(Boolean);
  } else if (typeof raw === 'string') {
    tokens = raw
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  if (tokens.length === 0) {
    throw new Error('data_quality_flags must contain at least one valid flag');
  }
  const invalid = tokens.filter((t) => !(VALID_QUALITY_FLAGS as readonly string[]).includes(t));
  if (invalid.length > 0) {
    throw new Error(`Invalid data_quality_flags token(s): ${invalid.join(', ')}`);
  }
  return tokens as QualityFlag[];
}

function reqNumber(val: unknown, field: string, min?: number): number {
  const s = optStr(val);
  if (s === null) throw new Error(`Missing required numeric field '${field}'`);
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`Invalid numeric value '${s}' for '${field}'`);
  if (min !== undefined && n < min) throw new Error(`Field '${field}'=${n} violates minimum ${min}`);
  return n;
}

function optNumber(val: unknown, field: string, min?: number): number | null {
  const s = optStr(val);
  if (s === null) return null;
  return reqNumber(s, field, min);
}

const dmaMasterSchema = z.object({
  dma_id: z.string().regex(DMA_ID_REGEX),
  name: z.string().min(1),
  zone_code: z.string().min(1),
  centroid_lat: z.number(),
  centroid_lon: z.number(),
  population_est: z.number().int().min(0),
  pipe_km_est: z.number().min(0),
  parent_dma_id: z.string().nullable(),
});

export function validateDmaMaster(row: Record<string, unknown>) {
  return dmaMasterSchema.parse({
    dma_id: optStr(row.dma_id) ?? '',
    name: optStr(row.name) ?? '',
    zone_code: optStr(row.zone_code) ?? '',
    centroid_lat: reqNumber(row.centroid_lat, 'centroid_lat'),
    centroid_lon: reqNumber(row.centroid_lon, 'centroid_lon'),
    population_est: Math.trunc(optNumber(row.population_est, 'population_est', 0) ?? 0),
    pipe_km_est: optNumber(row.pipe_km_est, 'pipe_km_est', 0) ?? 0,
    parent_dma_id: optStr(row.parent_dma_id),
  });
}

export function validateDmaMetric(row: Record<string, unknown>, knownDmas: Set<string>) {
  const dma_id = optStr(row.dma_id);
  if (!dma_id) throw new Error("Missing required 'dma_id'");
  if (knownDmas.size > 0 && !knownDmas.has(dma_id)) {
    throw new Error(`Unknown dma_id '${dma_id}' absent from dma_master`);
  }
  const ts = parseUtcIso(row.ts, 'ts');
  const metered_consumption_kl = reqNumber(row.metered_consumption_kl, 'metered_consumption_kl', 0);
  const night_flow_kl_h = reqNumber(row.night_flow_kl_h, 'night_flow_kl_h', 0);
  const inflow_kl = optNumber(row.inflow_kl, 'inflow_kl', 0);
  const data_quality_flags = parseQualityFlags(row.data_quality_flags);
  const ground_truth_tag = optStr(row.ground_truth_tag);
  const source = (optStr(row.source) as 'original' | 'synthetic_baseline' | 'scenario_overlay' | 'api_ingest') ?? 'original';
  const overlay_ts = optStr(row.overlay_ts);
  return {
    dma_id,
    ts,
    metered_consumption_kl,
    night_flow_kl_h,
    inflow_kl,
    data_quality_flags,
    ground_truth_tag,
    source,
    overlay_ts,
  };
}

const channelSchema = z.enum(['app', 'call_center', 'social', 'ward_booth']);
const langSchema = z.enum(['bn', 'en', 'mixed']);

export function validateCitizenReport(row: Record<string, unknown>, knownDmas: Set<string>) {
  const report_id = optStr(row.report_id);
  if (!report_id) throw new Error("Missing required 'report_id'");
  const ts = parseUtcIso(row.ts, 'ts');
  const channel = channelSchema.parse(optStr(row.channel));
  const text = optStr(row.text);
  if (!text || text.length > 2000) throw new Error('Missing or oversized report text');
  const language = langSchema.parse(optStr(row.language));
  const dma_id_hint = optStr(row.dma_id_hint);
  if (dma_id_hint && knownDmas.size > 0 && !knownDmas.has(dma_id_hint)) {
    throw new Error(`Unknown dma_id_hint '${dma_id_hint}'`);
  }
  return {
    report_id,
    ts,
    channel,
    text,
    language,
    landmark: optStr(row.landmark),
    dma_id_hint,
    lat: optNumber(row.lat, 'lat'),
    lon: optNumber(row.lon, 'lon'),
    duplicate_of: optStr(row.duplicate_of),
    source: optStr(row.source) ?? 'original',
  };
}

const woTypeSchema = z.enum(['suspected_leak', 'meter_audit', 'pressure_survey', 'illegal_connection_review']);
const woStatusSchema = z.enum(['open', 'assigned', 'in_progress', 'closed', 'escalated']);
const prioHintSchema = z.enum(['low', 'medium', 'high']);

export function validateWorkOrder(row: Record<string, unknown>, knownDmas: Set<string>) {
  const wo_id = optStr(row.wo_id);
  const dma_id = optStr(row.dma_id);
  if (!wo_id || !dma_id) throw new Error("Missing required 'wo_id' or 'dma_id'");
  if (knownDmas.size > 0 && !knownDmas.has(dma_id)) {
    throw new Error(`Unknown dma_id '${dma_id}'`);
  }
  const opened_at = parseUtcIso(row.opened_at, 'opened_at');
  const type = woTypeSchema.parse(optStr(row.type));
  const status = woStatusSchema.parse(optStr(row.status));
  const prioRaw = optStr(row.priority_hint);
  const priority_hint = prioRaw ? prioHintSchema.parse(prioRaw) : 'medium';
  const closedRaw = optStr(row.closed_at);
  return {
    wo_id,
    dma_id,
    opened_at,
    type,
    status,
    priority_hint,
    sla_hours_remaining: optNumber(row.sla_hours_remaining, 'sla_hours_remaining'),
    assignee_role: optStr(row.assignee_role),
    closed_at: closedRaw ? parseUtcIso(closedRaw, 'closed_at') : null,
    resolution_code: optStr(row.resolution_code),
    notes: optStr(row.notes),
  };
}

export function validateWorkOrderUpdate(payload: Record<string, unknown>) {
  const wo_id = optStr(payload.wo_id);
  if (!wo_id) throw new Error("Missing 'wo_id' in work_order_update");
  const status = woStatusSchema.parse(optStr(payload.status));
  const closedRaw = optStr(payload.closed_at);
  return {
    wo_id,
    status,
    closed_at: closedRaw ? parseUtcIso(closedRaw, 'closed_at') : null,
    resolution_code: optStr(payload.resolution_code),
    notes: optStr(payload.notes),
  };
}

const sevSchema = z.enum(['low', 'medium', 'high']);
const feedSchema = z.enum(['live', 'stale', 'offline']);

export function validatePressureEvent(row: Record<string, unknown>, knownDmas: Set<string>) {
  const event_id = optStr(row.event_id);
  const dma_id = optStr(row.dma_id);
  if (!event_id || !dma_id) throw new Error("Missing required 'event_id' or 'dma_id'");
  if (knownDmas.size > 0 && !knownDmas.has(dma_id)) {
    throw new Error(`Unknown dma_id '${dma_id}'`);
  }
  const ts_start = parseUtcIso(row.ts_start, 'ts_start');
  const tsEndRaw = optStr(row.ts_end);
  return {
    event_id,
    dma_id,
    ts_start,
    ts_end: tsEndRaw ? parseUtcIso(tsEndRaw, 'ts_end') : null,
    severity: sevSchema.parse(optStr(row.severity)),
    pressure_kpa: reqNumber(row.pressure_kpa, 'pressure_kpa'),
    sensor_id: optStr(row.sensor_id) ?? `SNS-${dma_id.slice(-3)}`,
    feed_status: feedSchema.parse(optStr(row.feed_status) ?? 'live'),
  };
}

const globalIngestSchema = z.enum(['ok', 'degraded', 'down']);

export function validatePressureFeedStatus(payload: Record<string, unknown>, knownDmas: Set<string>) {
  const global_ingest_status = globalIngestSchema.parse(optStr(payload.global_ingest_status));
  if (!Array.isArray(payload.sensors) || !Array.isArray(payload.dma_metric_overlay)) {
    throw new Error("'sensors' and 'dma_metric_overlay' must be arrays");
  }
  const sensors = payload.sensors.map((s: Record<string, unknown>) => {
    const dma_id = optStr(s.dma_id);
    if (!dma_id || (knownDmas.size > 0 && !knownDmas.has(dma_id))) {
      throw new Error(`Unknown dma_id '${dma_id}' in sensors`);
    }
    return {
      sensor_id: optStr(s.sensor_id) ?? '',
      dma_id,
      feed_status: feedSchema.parse(optStr(s.feed_status)),
      last_live_at: parseUtcIso(s.last_live_at, 'last_live_at'),
    };
  });
  const dma_metric_overlay = payload.dma_metric_overlay.map((ov: Record<string, unknown>) => {
    const dma_id = optStr(ov.dma_id);
    if (!dma_id || (knownDmas.size > 0 && !knownDmas.has(dma_id))) {
      throw new Error(`Unknown dma_id '${dma_id}' in dma_metric_overlay`);
    }
    return {
      dma_id,
      ts: parseUtcIso(ov.ts, 'ts'),
      data_quality_flags: parseQualityFlags(ov.data_quality_flags),
    };
  });
  return { global_ingest_status, sensors, dma_metric_overlay };
}

const siteTypeSchema = z.enum(['school', 'clinic', 'hospital', 'other']);
export function validateCriticalSite(row: Record<string, unknown>, knownDmas: Set<string>) {
  const site_id = optStr(row.site_id);
  const name = optStr(row.name);
  const dma_id = optStr(row.dma_id);
  if (!site_id || !name || !dma_id) throw new Error('Missing required critical_site fields');
  if (knownDmas.size > 0 && !knownDmas.has(dma_id)) throw new Error(`Unknown dma_id '${dma_id}'`);
  return {
    site_id,
    name,
    site_type: siteTypeSchema.parse(optStr(row.site_type)),
    dma_id,
    lat: reqNumber(row.lat, 'lat'),
    lon: reqNumber(row.lon, 'lon'),
  };
}

const crewTypeSchema = z.enum(['acoustic_survey', 'excavation_repair', 'pressure_survey', 'meter_audit']);
const shiftSchema = z.enum(['day', 'night']);
const crewStatusSchema = z.enum(['available', 'busy', 'off_shift']);

export function validateCrew(row: Record<string, unknown>) {
  const crew_id = optStr(row.crew_id);
  const crew_name = optStr(row.crew_name);
  if (!crew_id || !crew_name) throw new Error('Missing crew_id or crew_name');
  return {
    crew_id,
    crew_name,
    crew_type: crewTypeSchema.parse(optStr(row.crew_type)),
    assignee_role: optStr(row.assignee_role),
    shift: shiftSchema.parse(optStr(row.shift)),
    shift_start: parseUtcIso(row.shift_start, 'shift_start'),
    shift_end: parseUtcIso(row.shift_end, 'shift_end'),
    status: crewStatusSchema.parse(optStr(row.status)),
    base_zone_code: optStr(row.base_zone_code),
    max_jobs_per_shift: Math.max(1, Math.trunc(optNumber(row.max_jobs_per_shift, 'max_jobs_per_shift', 1) ?? 1)),
  };
}

export function validateLandmark(row: Record<string, unknown>, knownDmas: Set<string>) {
  const landmark_id = optStr(row.landmark_id);
  const landmark = optStr(row.landmark);
  const aliases = optStr(row.aliases);
  const dma_id = optStr(row.dma_id);
  if (!landmark_id || !landmark || !aliases || !dma_id) {
    throw new Error('Missing required landmark_gazetteer fields');
  }
  if (knownDmas.size > 0 && !knownDmas.has(dma_id)) throw new Error(`Unknown dma_id '${dma_id}'`);
  return {
    landmark_id,
    landmark,
    aliases,
    dma_id,
    lat: reqNumber(row.lat, 'lat'),
    lon: reqNumber(row.lon, 'lon'),
  };
}
