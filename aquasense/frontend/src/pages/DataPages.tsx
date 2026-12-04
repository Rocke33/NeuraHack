import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Play, RotateCcw, ShieldAlert, Upload } from 'lucide-react';
import { ConfirmDialog, LoadingSkeleton, PageHeader } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { PrioritySnapshot } from '../types/api';

interface IngestionJob {
  job_id: string;
  source_name: string;
  dataset_type: string;
  total_rows: number;
  accepted_rows: number;
  rejected_rows: number;
  status: string;
  created_at: string;
  errors: Array<{ row_number: number; reason: string; raw_preview: string }>;
}

export function DataSourcesPage() {
  const { data } = useQuery({
    queryKey: ['data-explorer-sources'],
    queryFn: () =>
      apiFetch<{
        dmas: unknown[];
        metrics: unknown[];
        reports: unknown[];
        work_orders: unknown[];
        pressure_events: unknown[];
        critical_sites: unknown[];
        crews: unknown[];
        landmarks: unknown[];
      }>('/api/data/explorer'),
  });

  const sources = [
    { name: 'dma_master.csv', count: data?.dmas.length ?? 0, desc: '8 synthetic DMAs with centroids, population, and pipe km' },
    { name: 'dma_metrics.csv + 28d Baseline', count: data?.metrics.length ?? 0, desc: '17 original observations + 215 clearly labeled synthetic baseline rows' },
    { name: 'citizen_reports.csv', count: data?.reports.length ?? 0, desc: 'Multilingual (BN/EN/Banglish) citizen reports across 4 channels' },
    { name: 'work_orders.csv', count: data?.work_orders.length ?? 0, desc: 'Open/assigned utility maintenance & audit work orders' },
    { name: 'pressure_events.csv', count: data?.pressure_events.length ?? 0, desc: 'SCADA pressure drop alerts and sensor feed statuses' },
    { name: 'critical_sites.csv', count: data?.critical_sites.length ?? 0, desc: 'Clinics, hospitals, and schools for impact weighting' },
    { name: 'crews.csv', count: data?.crews.length ?? 0, desc: 'Shift windows, skills, and job limits per shift' },
    { name: 'landmark_gazetteer.csv', count: data?.landmarks.length ?? 0, desc: 'Bangla/English/Banglish alias lookup for DMA resolution' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Connected Data Sources" subtitle="All Data_Pack baseline entities, schemas, and extended temporal history" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sources.map((s) => (
          <div key={s.name} className="aqua-card rounded-xl p-4 text-xs flex justify-between items-start">
            <div>
              <div className="font-bold text-sm text-cyan-400">{s.name}</div>
              <div className="text-slate-400 mt-1">{s.desc}</div>
            </div>
            <span className="px-2.5 py-1 rounded-lg aqua-elevated font-mono font-bold">{s.count} rows</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DataIngestionPage() {
  const qc = useQueryClient();
  const { pushToast } = useAppStore();
  const [datasetType, setDatasetType] = useState<'dma_metrics' | 'citizen_reports'>('dma_metrics');
  const [csvText, setCsvText] = useState(
    'dma_id,ts,metered_consumption_kl,night_flow_kl_h,inflow_kl,data_quality_flags,ground_truth_tag\nDMA-UTT-011,2025-12-02T00:00:00Z,399.0,11.3,406.0,ok,'
  );
  const [previewResult, setPreviewResult] = useState<{ job: IngestionJob } | null>(null);

  const { data: hist } = useQuery({
    queryKey: ['ingest-history'],
    queryFn: () => apiFetch<{ jobs: IngestionJob[] }>('/api/ingest/history'),
  });

  const ingestMut = useMutation({
    mutationFn: (dryRun: boolean) =>
      apiFetch<{ job: IngestionJob }>('/api/ingest/csv', {
        method: 'POST',
        body: JSON.stringify({ datasetType, csvText, sourceName: 'operator_upload.csv', dryRun }),
      }),
    onSuccess: (res, dryRun) => {
      setPreviewResult(res);
      if (!dryRun) {
        qc.invalidateQueries();
        pushToast({
          title: `Ingested ${res.job.accepted_rows} row(s)`,
          description: `${res.job.rejected_rows} row(s) rejected`,
          tone: res.job.rejected_rows > 0 ? 'warning' : 'success',
        });
      }
    },
    onError: (err) => pushToast({ title: 'Ingest Error', description: (err as Error).message, tone: 'error' }),
  });

  const invalidMut = useMutation({
    mutationFn: () => apiFetch<{ job: IngestionJob }>('/api/ingest/test-invalid', { method: 'POST', body: '{}' }),
    onSuccess: (res) => {
      qc.invalidateQueries();
      setPreviewResult(res);
      pushToast({
        title: 'invalid_ingest.csv Tested',
        description: `${res.job.rejected_rows} malformed rows rejected & logged`,
        tone: 'warning',
      });
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Data Ingestion & Schema Validation"
        subtitle="Zod schema enforcement, quirk normalization, dry-run preview, and quarantine error reporting"
        actions={
          <button
            onClick={() => invalidMut.mutate()}
            className="px-3.5 py-1.5 rounded-lg bg-amber-600/20 border border-amber-500/40 text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <ShieldAlert className="w-3.5 h-3.5" /> Test samples/invalid_ingest.csv
          </button>
        }
      />

      <div className="aqua-card rounded-xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <select value={datasetType} onChange={(e) => setDatasetType(e.target.value as typeof datasetType)} className="aqua-elevated rounded-lg px-3 py-1.5">
            <option value="dma_metrics">dma_metrics CSV</option>
            <option value="citizen_reports">citizen_reports CSV</option>
          </select>
          <input
            type="file"
            accept=".csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) f.text().then(setCsvText);
            }}
            className="text-xs"
          />
        </div>
        <textarea
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          rows={5}
          className="w-full aqua-elevated rounded-lg p-3 font-mono text-[11px] outline-none"
        />
        <div className="flex gap-2">
          <button onClick={() => ingestMut.mutate(true)} className="px-3.5 py-1.5 rounded-lg aqua-elevated font-semibold">
            Preview &amp; Validate (Dry Run)
          </button>
          <button onClick={() => ingestMut.mutate(false)} className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold inline-flex items-center gap-1">
            <Upload className="w-3.5 h-3.5" /> Commit Import
          </button>
        </div>

        {previewResult && (
          <div className="aqua-elevated rounded-lg p-3 space-y-2">
            <div className="font-bold">
              Validation Result: {previewResult.job.accepted_rows} accepted / {previewResult.job.rejected_rows} rejected
            </div>
            {previewResult.job.errors.map((e, i) => (
              <div key={i} className="text-red-300 font-mono text-[11px]">
                Row {e.row_number}: {e.reason}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="aqua-card rounded-xl p-4 space-y-2 text-xs">
        <h3 className="text-sm font-bold">Import Job History</h3>
        {(hist?.jobs ?? []).slice(0, 10).map((j) => (
          <div key={j.job_id} className="aqua-elevated rounded-lg p-2.5 flex justify-between">
            <div>
              <b>{j.source_name}</b> ({j.dataset_type}) — {j.accepted_rows} accepted, {j.rejected_rows} rejected
              {j.errors.length > 0 && <div className="text-red-300 text-[11px] mt-0.5">Sample error: {j.errors[0].reason}</div>}
            </div>
            <span className="text-[11px] text-slate-400">{j.created_at}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DataQualityPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const { data } = useQuery({
    queryKey: ['data-quality'],
    queryFn: () => apiFetch<{ metrics: Array<{ source: string; data_quality_flags: string[] }> }>('/api/data/explorer'),
  });

  if (!data || !snapshot) return <LoadingSkeleton rows={4} />;
  const origCount = data.metrics.filter((m) => m.source === 'original').length;
  const synthCount = data.metrics.filter((m) => m.source === 'synthetic_baseline').length;
  const overlayCount = data.metrics.filter((m) => m.source === 'scenario_overlay').length;

  return (
    <div className="space-y-4">
      <PageHeader title="Data Quality & Provenance" subtitle="Separation of original Data_Pack observations vs labeled 28-day synthetic baseline" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">Original Data_Pack Metrics</div><div className="text-2xl font-bold mt-1 text-blue-400">{origCount}</div></div>
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">Synthetic Baseline Rows</div><div className="text-2xl font-bold mt-1 text-slate-300">{synthCount}</div></div>
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">Scenario Overlay Rows</div><div className="text-2xl font-bold mt-1 text-cyan-400">{overlayCount}</div></div>
      </div>

      <div className="aqua-card rounded-xl p-4">
        <h3 className="text-sm font-bold mb-2">Per-DMA Telemetry Quality Flags</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
          {snapshot.queue.map((q) => (
            <div key={q.dma.dma_id} className="aqua-elevated rounded-lg p-3 flex justify-between">
              <div>
                <b>{q.dma.dma_id}</b> — {q.roles.temporal.data_quality}
                <div className="text-[11px] text-slate-400">Obs TS: {q.roles.temporal.observation_ts}</div>
              </div>
              <span className="font-mono text-cyan-400">{q.roles.temporal.data_quality_flags.join('|')}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const SCENARIOS = [
  { id: 'A', title: 'Scenario A — Billing Spike', desc: 'Ingests dma_metrics_overlay.csv for DMA-JTR-002 (billing_batch). Verifies negative apparent loss is classified as an accounting artifact, not a physical leak.' },
  { id: 'B', title: 'Scenario B — Report Flood', desc: 'Ingests 10 citizen reports in Dhanmondi 27 while DMA-DHN-003 night flow stays flat (12.4 kL/h). Verifies TF-IDF deduplication and verification-first recommendation.' },
  { id: 'C', title: 'Scenario C — Stale Pressure Feed', desc: 'Applies pressure_feed_status.json: DMA-GUL-014 stale (14:32Z), DMA-MDP-007 offline (10:05Z), DMA-DHN-003 live. Preserves readings & lowers confidence.' },
  { id: 'B+C', title: 'Scenario B + C — Combined Tie-Breaker', desc: 'Replays Scenario B and Scenario C simultaneously on the same baseline to test report conflict + stale pressure together.' },
  { id: 'D', title: 'Scenario D — Combined Stress', desc: 'Ingests heat demand surge + active leak in DMA-MDP-007 and decomposes physical apparent loss from daytime demand surge.' },
  { id: 'E', title: 'Scenario E — Case Closure & Recovery', desc: 'Merges work_order_update.json (WO-8831 closed, owner preserved, audit appended) and normalizes DMA-GUL-014 metrics.' },
];

export function ScenarioReplayPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const qc = useQueryClient();
  const { pushToast } = useAppStore();
  const [confirmReset, setConfirmReset] = useState(false);

  const { data: hist } = useQuery({
    queryKey: ['scenario-history'],
    queryFn: () => apiFetch<{ history: Array<{ replay_id: string; scenario_id: string; created_at: string; before_summary: Record<string, unknown>; after_summary: Record<string, unknown>; events: string[] }> }>('/api/scenarios/history'),
  });

  const replayMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/scenarios/${encodeURIComponent(id)}/replay`, { method: 'POST', body: JSON.stringify({ reset_first: true }) }),
    onSuccess: (_res, id) => {
      qc.invalidateQueries();
      pushToast({ title: `Scenario ${id} Replayed`, description: 'Queue, fusion, and telemetry updated.', tone: 'success' });
    },
    onError: (err) => pushToast({ title: 'Replay Failed', description: (err as Error).message, tone: 'error' }),
  });

  const resetMut = useMutation({
    mutationFn: () => apiFetch('/api/scenarios/reset', { method: 'POST', body: '{}' }),
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Baseline Restored', description: 'Reset to documented 28d Data_Pack baseline.', tone: 'info' });
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scenario Replay Center (Scenarios A–E & B+C)"
        subtitle={`Active scenario(s): ${snapshot?.active_scenarios.join(' + ') || 'Baseline (28d)'}`}
        actions={
          <button onClick={() => setConfirmReset(true)} className="px-3.5 py-1.5 rounded-lg aqua-card text-xs font-semibold inline-flex items-center gap-1.5 hover:border-blue-500/40">
            <RotateCcw className="w-3.5 h-3.5" /> Reset to Baseline
          </button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {SCENARIOS.map((sc) => (
          <div key={sc.id} className="aqua-card rounded-xl p-4 flex flex-col justify-between gap-3 text-xs">
            <div>
              <div className="font-bold text-sm text-cyan-400">{sc.title}</div>
              <p className="text-slate-400 mt-1.5 leading-relaxed">{sc.desc}</p>
            </div>
            <button
              onClick={() => replayMut.mutate(sc.id)}
              disabled={replayMut.isPending}
              className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" /> Replay {sc.id}
            </button>
          </div>
        ))}
      </div>

      <div className="aqua-card rounded-xl p-4 space-y-2.5 text-xs">
        <h3 className="text-sm font-bold">Replay History &amp; Before/After Comparison</h3>
        {(hist?.history ?? []).length === 0 ? (
          <p className="text-slate-400">No scenario replays executed in this session yet.</p>
        ) : (
          hist!.history.map((h) => (
            <div key={h.replay_id} className="aqua-elevated rounded-lg p-3 space-y-1">
              <div className="flex justify-between font-bold">
                <span className="text-cyan-400">Scenario {h.scenario_id}</span>
                <span className="text-slate-400">{h.created_at}</span>
              </div>
              <div className="text-slate-300">{h.events.join(' | ')}</div>
              <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400 pt-1">
                <div>Before: Top {String(h.before_summary.top_dma)} ({String(h.before_summary.top_score)}) • Degraded {String(h.before_summary.degraded)} • Conflicts {String(h.before_summary.conflicts)}</div>
                <div>After: Top {String(h.after_summary.top_dma)} ({String(h.after_summary.top_score)}) • Degraded {String(h.after_summary.degraded)} • Conflicts {String(h.after_summary.conflicts)}</div>
              </div>
            </div>
          ))
        )}
      </div>
      <ConfirmDialog
        open={confirmReset}
        title="Confirm Baseline Reset"
        message="Reset all operational overlays, scenario replays, and transient cases back to the documented 28-day Data_Pack baseline?"
        confirmLabel="Reset Baseline"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          setConfirmReset(false);
          resetMut.mutate();
        }}
      />
    </div>
  );
}

export function DataExplorerPage() {
  const [table, setTable] = useState<'metrics' | 'reports' | 'work_orders' | 'dmas'>('metrics');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const { data, isLoading } = useQuery({
    queryKey: ['data-explorer'],
    queryFn: () => apiFetch<Record<string, Array<Record<string, unknown>>>>('/api/data/explorer'),
  });

  const allFiltered = useMemo(() => {
    const arr = data?.[table] ?? [];
    return search
      ? arr.filter((r) => JSON.stringify(r).toLowerCase().includes(search.toLowerCase()))
      : arr;
  }, [data, table, search]);

  const totalPages = Math.max(1, Math.ceil(allFiltered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const rows = allFiltered.slice((safePage - 1) * pageSize, safePage * pageSize);

  if (isLoading || !data) return <LoadingSkeleton rows={5} />;
  const cols = rows.length > 0 ? Object.keys(rows[0]) : [];

  const exportCsv = () => {
    if (allFiltered.length === 0) return;
    const csv = [cols.join(','), ...allFiltered.map((r) => cols.map((c) => JSON.stringify(r[c] ?? '')).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aquasense_${table}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Data Explorer"
        subtitle="Inspect raw DMA metrics, synthetic baseline tags, citizen reports, and work orders"
        actions={
          <div className="flex flex-wrap gap-2">
            <select
              value={table}
              onChange={(e) => {
                setTable(e.target.value as typeof table);
                setPage(1);
              }}
              className="aqua-elevated rounded-lg px-3 py-1.5 text-xs"
            >
              <option value="metrics">dma_metrics ({data.metrics?.length ?? 0})</option>
              <option value="reports">citizen_reports ({data.reports?.length ?? 0})</option>
              <option value="work_orders">work_orders ({data.work_orders?.length ?? 0})</option>
              <option value="dmas">dma_master ({data.dmas?.length ?? 0})</option>
            </select>
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search rows..."
              className="aqua-elevated rounded-lg px-3 py-1.5 text-xs"
            />
            <button onClick={exportCsv} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </div>
        }
      />
      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead className="aqua-elevated uppercase text-slate-400">
            <tr>{cols.map((c) => <th key={c} className="p-2">{c}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {rows.map((r, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c} className="p-2 font-mono max-w-[200px] truncate">
                    {Array.isArray(r[c]) ? (r[c] as string[]).join('|') : String(r[c] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, allFiltered.length)} of {allFiltered.length} rows</span>
        <div className="flex gap-2">
          <button disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="px-3 py-1 rounded-lg aqua-card disabled:opacity-40">Previous</button>
          <span className="px-2 py-1">Page {safePage} / {totalPages}</span>
          <button disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)} className="px-3 py-1 rounded-lg aqua-card disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
