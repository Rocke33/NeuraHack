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
}

export interface DMAMetric {
  dma_id: string;
  ts: string;
  metered_consumption_kl: number;
  night_flow_kl_h: number;
  inflow_kl: number | null;
  data_quality_flags: string[];
  ground_truth_tag: string | null;
  source: string;
  overlay_ts: string | null;
}

export interface CitizenReport {
  report_id: string;
  ts: string;
  channel: string;
  text: string;
  normalized_text: string;
  language: string;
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
}

export interface WorkOrder {
  wo_id: string;
  dma_id: string;
  opened_at: string;
  type: string;
  status: string;
  priority_hint: string;
  sla_hours_remaining: number | null;
  assignee_role: string | null;
  closed_at: string | null;
  resolution_code: string | null;
  notes: string | null;
}

export interface Crew {
  crew_id: string;
  crew_name: string;
  crew_type: string;
  assignee_role: string | null;
  shift: string;
  shift_start: string;
  shift_end: string;
  status: 'available' | 'busy' | 'off_shift';
  base_zone_code: string | null;
  max_jobs_per_shift: number;
}

export interface OperatorCase {
  case_id: string;
  dma_id: string;
  wo_id: string | null;
  title: string;
  status: string;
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

export interface PriorityQueueItem {
  dma: DMAMaster;
  priority_rank: number;
  final_risk_score: number;
  risk_category: RiskCategory;
  confidence: number;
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
    temporal: {
      status: string;
      anomaly_detected: boolean;
      pattern_type: string;
      severity: string;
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
      estimated_physical_loss_kl_day: number;
      estimated_demand_surge_kl_day: number;
      evidence: string[];
      confidence: number;
      data_quality: string;
      observation_ts: string;
      overlay_ts: string | null;
      data_quality_flags: string[];
    };
    hydraulic: {
      status: string;
      stress_score: number;
      pattern_type: string;
      feed_status: string;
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
    };
    citizen: {
      status: string;
      score: number;
      unique_reports: number;
      duplicate_reports: number;
      raw_reports: number;
      recent_6h_reports: number;
      complaint_categories: Record<string, number>;
      language_distribution: Record<string, number>;
      channel_distribution: Record<string, number>;
      cluster_detected: boolean;
      severity: string;
      ambiguous_flagged_count: number;
      evidence: string[];
      confidence: number;
    };
    impact: {
      status: string;
      impact_score: number;
      nearby_critical_sites: Array<{ site_id: string; name: string; site_type: string; distance_m: number }>;
      population_est: number;
      pipe_km_est: number;
      sla_urgency_score: number;
      evidence: string[];
    };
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
  linked_case: OperatorCase | null;
  model_version: string;
  policy_version: string;
}

export interface PrioritySnapshot {
  snapshot_id: string;
  eval_ts: string;
  last_sync_at: string;
  model_version: string;
  policy_version: string;
  global_ingest_status: string;
  active_scenarios: string[];
  resilience: {
    disabledRoles: string[];
    fusionFallbackMode: boolean;
    dbFaultReadonly: boolean;
  };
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
  queue: PriorityQueueItem[];
  clusters: Array<{
    cluster_id: string;
    dma_id: string | null;
    representative_id: string;
    category: string;
    report_count: number;
    first_ts: string;
    last_ts: string;
    channels: string[];
  }>;
}
