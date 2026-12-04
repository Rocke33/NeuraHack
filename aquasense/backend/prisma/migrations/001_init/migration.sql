-- AQUASENSE Initial PostgreSQL Migration (matching prisma/schema.prisma)

CREATE TABLE IF NOT EXISTS dmas (
  dma_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  zone_code TEXT NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  centroid_lon DOUBLE PRECISION NOT NULL,
  population_est INTEGER NOT NULL DEFAULT 0,
  pipe_km_est DOUBLE PRECISION NOT NULL DEFAULT 0,
  parent_dma_id TEXT,
  boundary_json TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dma_metrics (
  id SERIAL PRIMARY KEY,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  ts TEXT NOT NULL,
  metered_consumption_kl DOUBLE PRECISION NOT NULL,
  night_flow_kl_h DOUBLE PRECISION NOT NULL,
  inflow_kl DOUBLE PRECISION,
  data_quality_flags TEXT NOT NULL,
  ground_truth_tag TEXT,
  source TEXT NOT NULL DEFAULT 'original',
  overlay_ts TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dma_id, ts)
);
CREATE INDEX IF NOT EXISTS idx_dma_metrics_dma_ts ON dma_metrics(dma_id, ts);

CREATE TABLE IF NOT EXISTS pressure_events (
  event_id TEXT PRIMARY KEY,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  ts_start TEXT NOT NULL,
  ts_end TEXT,
  severity TEXT NOT NULL,
  pressure_kpa DOUBLE PRECISION NOT NULL,
  sensor_id TEXT NOT NULL,
  feed_status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pressure_feed_statuses (
  dma_id TEXT PRIMARY KEY REFERENCES dmas(dma_id) ON DELETE CASCADE,
  sensor_id TEXT NOT NULL,
  feed_status TEXT NOT NULL,
  last_live_at TEXT NOT NULL,
  overlay_ts TEXT,
  global_ingest_status TEXT NOT NULL DEFAULT 'ok'
);

CREATE TABLE IF NOT EXISTS citizen_reports (
  report_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  channel TEXT NOT NULL,
  text TEXT NOT NULL,
  normalized_text TEXT NOT NULL,
  language TEXT NOT NULL,
  detected_category TEXT NOT NULL,
  landmark TEXT,
  dma_id_hint TEXT,
  resolved_dma_id TEXT REFERENCES dmas(dma_id) ON DELETE SET NULL,
  resolution_method TEXT NOT NULL,
  nlp_confidence DOUBLE PRECISION NOT NULL,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  duplicate_of TEXT,
  cluster_id TEXT,
  source TEXT NOT NULL DEFAULT 'original'
);

CREATE TABLE IF NOT EXISTS report_clusters (
  cluster_id TEXT PRIMARY KEY,
  dma_id TEXT REFERENCES dmas(dma_id) ON DELETE SET NULL,
  representative_id TEXT NOT NULL,
  category TEXT NOT NULL,
  report_count INTEGER NOT NULL,
  unique_flag BOOLEAN NOT NULL,
  first_ts TEXT NOT NULL,
  last_ts TEXT NOT NULL,
  channels_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS critical_sites (
  site_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  site_type TEXT NOT NULL,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS landmarks (
  landmark_id TEXT PRIMARY KEY,
  landmark TEXT NOT NULL,
  aliases TEXT NOT NULL,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS work_orders (
  wo_id TEXT PRIMARY KEY,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  opened_at TEXT NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  priority_hint TEXT NOT NULL,
  sla_hours_remaining DOUBLE PRECISION,
  assignee_role TEXT,
  closed_at TEXT,
  resolution_code TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS crews (
  crew_id TEXT PRIMARY KEY,
  crew_name TEXT NOT NULL,
  crew_type TEXT NOT NULL,
  assignee_role TEXT,
  shift TEXT NOT NULL,
  shift_start TEXT NOT NULL,
  shift_end TEXT NOT NULL,
  status TEXT NOT NULL,
  base_zone_code TEXT,
  max_jobs_per_shift INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS cases (
  case_id TEXT PRIMARY KEY,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  wo_id TEXT,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  priority_tier TEXT NOT NULL,
  risk_category TEXT NOT NULL,
  owner TEXT NOT NULL,
  assigned_crew_id TEXT,
  next_step TEXT NOT NULL,
  resolution_code TEXT,
  notes TEXT,
  sla_deadline TEXT,
  evidence_json TEXT NOT NULL,
  caveats_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_assignments (
  id SERIAL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
  crew_id TEXT NOT NULL REFERENCES crews(crew_id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL,
  assigned_at TEXT NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS case_audits (
  id SERIAL PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  prev_value TEXT,
  new_value TEXT NOT NULL,
  ts TEXT NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS intelligence_results (
  id SERIAL PRIMARY KEY,
  snapshot_id TEXT NOT NULL,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  score DOUBLE PRECISION NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  payload_json TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fusion_results (
  id SERIAL PRIMARY KEY,
  snapshot_id TEXT NOT NULL,
  dma_id TEXT NOT NULL REFERENCES dmas(dma_id) ON DELETE CASCADE,
  priority_rank INTEGER NOT NULL,
  final_score DOUBLE PRECISION NOT NULL,
  risk_category TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  review_required BOOLEAN NOT NULL,
  payload_json TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS priority_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  eval_ts TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  job_id TEXT PRIMARY KEY,
  source_name TEXT NOT NULL,
  dataset_type TEXT NOT NULL,
  total_rows INTEGER NOT NULL,
  accepted_rows INTEGER NOT NULL,
  rejected_rows INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ingestion_errors (
  id SERIAL PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES ingestion_jobs(job_id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL,
  reason TEXT NOT NULL,
  raw_preview TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scenario_replays (
  replay_id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL,
  status TEXT NOT NULL,
  before_json TEXT NOT NULL,
  after_json TEXT NOT NULL,
  events_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS system_events (
  id SERIAL PRIMARY KEY,
  ts TEXT NOT NULL,
  level TEXT NOT NULL,
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  details_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_health (
  role_name TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  version TEXT NOT NULL,
  latency_ms DOUBLE PRECISION NOT NULL,
  last_run_at TEXT NOT NULL,
  details_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
