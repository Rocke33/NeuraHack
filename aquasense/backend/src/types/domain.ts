export type QualityFlag = 'ok' | 'estimated' | 'stale' | 'interpolated' | 'billing_batch';
export type FeedStatus = 'live' | 'stale' | 'offline';
export type GlobalIngestStatus = 'ok' | 'degraded' | 'down';
export type CaseStatus =
  | 'NEW'
  | 'ACKNOWLEDGED'
  | 'ASSIGNED'
  | 'INVESTIGATING'
  | 'ESCALATED'
  | 'ON_HOLD'
  | 'RESOLVED'
  | 'REOPENED'
  | 'CLOSED';

export type RiskCategory = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'VERIFY_FIRST' | 'ARTIFACT_REVIEW';

export interface DMAMaster {
  dma_id: string;
  name: string;
  zone_code: string;
  centroid_lat: number;
  centroid_lon: number;
  population_est: number;
  pipe_km_est: number;
  parent_dma_id: string | null;
  boundary_geojson?: unknown;
}

export interface DMAMetric {
  dma_id: string;
  ts: string;
  metered_consumption_kl: number;
  night_flow_kl_h: number;
  inflow_kl: number | null;
  data_quality_flags: QualityFlag[];
  ground_truth_tag: string | null;
  source: 'original' | 'synthetic_baseline' | 'scenario_overlay' | 'api_ingest';
  overlay_ts: string | null;
}

export interface PressureEvent {
  event_id: string;
  dma_id: string;
  ts_start: string;
  ts_end: string | null;
  severity: 'low' | 'medium' | 'high';
  pressure_kpa: number;
  sensor_id: string;
  feed_status: FeedStatus;
}

export interface SensorFeedState {
  dma_id: string;
  sensor_id: string;
  feed_status: FeedStatus;
  last_live_at: string;
  overlay_ts: string | null;
}

export interface CitizenReport {
  report_id: string;
  ts: string;
  channel: 'app' | 'call_center' | 'social' | 'ward_booth';
  text: string;
  normalized_text: string;
  language: 'bn' | 'en' | 'mixed';
  detected_category: string;
  landmark: string | null;
  dma_id_hint: string | null;
  resolved_dma_id: string | null;
  resolution_method: string;
  nlp_confidence: number;
  lat: number | null;
  lon: number | null;
  duplicate_of: string | null;
  cluster_id: string | null;
  source: string;
}

export interface CriticalSite {
  site_id: string;
  name: string;
  site_type: 'school' | 'clinic' | 'hospital' | 'other';
  dma_id: string;
  lat: number;
  lon: number;
}

export interface LandmarkEntry {
  landmark_id: string;
  landmark: string;
  aliases: string;
  dma_id: string;
  lat: number;
  lon: number;
}

export interface WorkOrder {
  wo_id: string;
  dma_id: string;
  opened_at: string;
  type: 'suspected_leak' | 'meter_audit' | 'pressure_survey' | 'illegal_connection_review';
  status: 'open' | 'assigned' | 'in_progress' | 'closed' | 'escalated';
  priority_hint: 'low' | 'medium' | 'high';
  sla_hours_remaining: number | null;
  assignee_role: string | null;
  closed_at: string | null;
  resolution_code: string | null;
  notes: string | null;
}

export interface Crew {
  crew_id: string;
  crew_name: string;
  crew_type: 'acoustic_survey' | 'excavation_repair' | 'pressure_survey' | 'meter_audit';
  assignee_role: string | null;
  shift: 'day' | 'night';
  shift_start: string;
  shift_end: string;
  status: 'available' | 'busy' | 'off_shift';
  base_zone_code: string | null;
  max_jobs_per_shift: number;
}

export interface TemporalRoleOutput {
  dma_id: string;
  role: 'temporal_nrw';
  status: 'ok' | 'unavailable' | 'no_data';
  anomaly_detected: boolean;
  pattern_type: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  score: number;
  baseline_value: number;
  current_value: number;
  deviation_percent: number;
  apparent_loss_kl_day: number;
  baseline_apparent_loss_kl_day: number;
  cusum_night_flow: number;
  cusum_apparent_loss: number;
  z_score_night_flow: number;
  is_billing_artifact: boolean;
  is_heat_surge: boolean;
  is_physical_leak: boolean;
  recovering: boolean;
  estimated_physical_loss_kl_day: number;
  estimated_demand_surge_kl_day: number;
  evidence: string[];
  confidence: number;
  data_quality: 'good' | 'artifact' | 'degraded';
  observation_ts: string;
  overlay_ts: string | null;
  data_quality_flags: QualityFlag[];
}

export interface HydraulicRoleOutput {
  dma_id: string;
  role: 'hydraulic_stress';
  status: 'ok' | 'degraded' | 'unavailable';
  stress_score: number;
  raw_stress_score: number;
  pattern_type: string;
  feed_status: FeedStatus | 'unknown';
  sensor_id: string;
  last_live_at: string;
  overlay_ts: string | null;
  lag_minutes: number;
  is_degraded: boolean;
  min_pressure_kpa: number;
  active_pressure_events: number;
  open_work_orders: number;
  max_wo_age_days: number;
  min_sla_hours: number | null;
  evidence: string[];
  confidence: number;
}

export interface CitizenNLPRoleOutput {
  role: 'citizen_nlp';
  dma_id: string;
  status: 'ok' | 'unavailable';
  score: number;
  unique_reports: number;
  duplicate_reports: number;
  raw_reports: number;
  recent_6h_reports: number;
  complaint_categories: Record<string, number>;
  language_distribution: Record<string, number>;
  channel_distribution: Record<string, number>;
  cluster_detected: boolean;
  severity: 'high' | 'medium' | 'low';
  ambiguous_flagged_count: number;
  evidence: string[];
  confidence: number;
}

export interface OperationalImpactOutput {
  role: 'operational_impact';
  dma_id: string;
  status: 'ok' | 'unavailable';
  impact_score: number;
  nearby_critical_sites: Array<{
    site_id: string;
    name: string;
    site_type: string;
    distance_m: number;
  }>;
  population_est: number;
  pipe_km_est: number;
  sla_urgency_score: number;
  evidence: string[];
}

export interface FusionPolicySettings {
  weights: {
    temporal: number;
    hydraulic: number;
    citizen: number;
    impact: number;
  };
  thresholds: {
    nightFlowDeviationPct: number;
    cusumAlert: number;
    duplicateSimilarity: number;
    staleLagMinutes: number;
    criticalScore: number;
    highScore: number;
    mediumScore: number;
    lowConfidenceReview: number;
  };
  slaDefaults: {
    criticalHours: number;
    highHours: number;
    mediumHours: number;
  };
  version: number;
}

export interface ResilienceState {
  disabledRoles: string[];
  fusionFallbackMode: boolean;
  dbFaultReadonly: boolean;
}
