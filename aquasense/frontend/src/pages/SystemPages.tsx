import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { LoadingSkeleton, PageHeader } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { PrioritySnapshot } from '../types/api';

export function MonitoringPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const qc = useQueryClient();
  const { pushToast } = useAppStore();

  const { data, isLoading } = useQuery({
    queryKey: ['monitoring-overview'],
    queryFn: () =>
      apiFetch<{
        health: { db_connected: boolean; db_mode: string; global_ingest_status: string; resilience: PrioritySnapshot['resilience'] };
        api_metrics: {
          uptimeSeconds: number;
          totalRequests: number;
          errorCount: number;
          sseClients: number;
          routeStats: Record<string, { count: number; avgMs: number; p50Ms: number; p95Ms: number; p99Ms: number }>;
        };
        logs: Array<{ ts: string; level: string; eventType: string; message: string }>;
        system_events: Array<{ ts: string; level: string; eventType: string; message: string }>;
      }>('/api/monitoring/overview'),
    refetchInterval: 5000,
  });

  const resMut = useMutation({
    mutationFn: (payload: Partial<PrioritySnapshot['resilience']>) =>
      apiFetch('/api/resilience', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Resilience State Updated', tone: 'warning' });
    },
  });

  if (isLoading || !data || !snapshot) return <LoadingSkeleton rows={5} />;

  const res = snapshot.resilience;
  const toggleRole = (role: string) => {
    const next = res.disabledRoles.includes(role)
      ? res.disabledRoles.filter((r) => r !== role)
      : [...res.disabledRoles, role];
    resMut.mutate({ disabledRoles: next });
  };

  const latencyChart = Object.entries(data.api_metrics.routeStats).map(([route, st]) => ({
    route: route.replace('/api/', ''),
    p50: st.p50Ms,
    p95: st.p95Ms,
    p99: st.p99Ms,
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Monitoring, Observability & Resilience Controls"
        subtitle={`DB Mode: ${data.health.db_mode.toUpperCase()} • Uptime: ${data.api_metrics.uptimeSeconds}s • SSE Clients: ${data.api_metrics.sseClients}`}
      />

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">Database Connectivity</div><div className={`text-lg font-bold mt-1 ${data.health.db_connected ? 'text-emerald-400' : 'text-red-400'}`}>{data.health.db_connected ? 'CONNECTED' : 'OUTAGE (RO SNAPSHOT)'}</div></div>
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">Total HTTP Requests</div><div className="text-lg font-bold mt-1">{data.api_metrics.totalRequests}</div></div>
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">5xx Error Count</div><div className="text-lg font-bold mt-1 text-emerald-400">{data.api_metrics.errorCount}</div></div>
        <div className="aqua-card rounded-xl p-4"><div className="text-slate-400">Fusion Engine Mode</div><div className="text-lg font-bold mt-1 text-cyan-400">{res.fusionFallbackMode ? 'FALLBACK RANKER' : 'FULL WEIGHTED'}</div></div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="aqua-card rounded-xl p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-bold">Fault-Injection &amp; Degraded Mode Simulator</h3>
          <p className="text-slate-400">Test graceful degradation across missing intelligence roles, fallback ranking, and database outage.</p>
          <label className="flex items-center gap-2.5 cursor-pointer aqua-elevated p-2.5 rounded-lg">
            <input type="checkbox" checked={res.fusionFallbackMode} onChange={(e) => resMut.mutate({ fusionFallbackMode: e.target.checked })} />
            <span>Fusion Engine Unavailable (Activate Deterministic Fallback Ranker + Manual Review)</span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer aqua-elevated p-2.5 rounded-lg">
            <input type="checkbox" checked={res.dbFaultReadonly} onChange={(e) => resMut.mutate({ dbFaultReadonly: e.target.checked })} />
            <span>Database Outage (Serve Timestamped Cached Snapshot, Block Writes)</span>
          </label>
          {['temporal_nrw', 'hydraulic_stress', 'citizen_nlp', 'operational_impact'].map((r) => (
            <label key={r} className="flex items-center gap-2.5 cursor-pointer aqua-elevated p-2.5 rounded-lg">
              <input type="checkbox" checked={res.disabledRoles.includes(r)} onChange={() => toggleRole(r)} />
              <span>Simulate Role Unavailable: <b className="font-mono">{r}</b></span>
            </label>
          ))}
        </div>

        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-3">API Route Latency (ms)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={latencyChart.slice(0, 8)}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="route" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Bar dataKey="p50" name="p50 (ms)" fill="#3B82F6" />
                <Bar dataKey="p95" name="p95 (ms)" fill="#F59E0B" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="aqua-card rounded-xl p-4 space-y-2 text-xs">
        <h3 className="text-sm font-bold">Structured Application Logs (PII-Redacted)</h3>
        <div className="max-h-56 overflow-y-auto font-mono text-[11px] space-y-1 aqua-elevated rounded-lg p-3">
          {data.logs.map((l, i) => (
            <div key={i}>[{l.ts}] <b>{l.level}</b> {l.eventType} — {l.message}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ApiHealthPage() {
  const { data: health } = useQuery({ queryKey: ['api-health'], queryFn: () => apiFetch<Record<string, unknown>>('/health') });
  const { data: ready } = useQuery({ queryKey: ['api-ready'], queryFn: () => apiFetch<Record<string, unknown>>('/ready') });
  const [promText, setPromText] = useState('');

  useEffect(() => {
    fetch('/metrics').then((r) => r.text()).then(setPromText).catch(() => {});
  }, []);

  return (
    <div className="space-y-4">
      <PageHeader title="API Health & Prometheus Metrics" subtitle="Live /health, /ready, and /metrics endpoint inspection" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="aqua-card rounded-xl p-4 space-y-2">
          <div className="font-bold text-sm text-emerald-400">GET /health</div>
          <pre className="aqua-elevated rounded-lg p-3 overflow-x-auto">{JSON.stringify(health, null, 2)}</pre>
        </div>
        <div className="aqua-card rounded-xl p-4 space-y-2">
          <div className="font-bold text-sm text-cyan-400">GET /ready</div>
          <pre className="aqua-elevated rounded-lg p-3 overflow-x-auto">{JSON.stringify(ready, null, 2)}</pre>
        </div>
      </div>
      <div className="aqua-card rounded-xl p-4 text-xs space-y-2">
        <div className="font-bold text-sm text-blue-400">GET /metrics (Prometheus Exposition)</div>
        <pre className="aqua-elevated rounded-lg p-3 overflow-x-auto max-h-72">{promText}</pre>
      </div>
    </div>
  );
}

export function AuditLogsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () =>
      apiFetch<{
        case_audits: Array<{ case_id: string; dma_id: string; ts: string; actor: string; action: string; prev_value: string | null; new_value: string; notes: string }>;
        settings_history: Array<{ version: number; updatedAt: string; updatedBy: string }>;
        system_events: Array<{ ts: string; level: string; eventType: string; message: string }>;
      }>('/api/audit'),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Audit Logs & Governance Trail" subtitle="Immutable case transitions, work-order merges, and fusion policy revisions" />
      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-3">Timestamp</th>
              <th className="p-3">Case / DMA</th>
              <th className="p-3">Actor</th>
              <th className="p-3">Action</th>
              <th className="p-3">Transition</th>
              <th className="p-3">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {data.case_audits.map((a, i) => (
              <tr key={i}>
                <td className="p-3 font-mono text-[11px]">{a.ts}</td>
                <td className="p-3 font-bold">{a.case_id} ({a.dma_id})</td>
                <td className="p-3">{a.actor}</td>
                <td className="p-3 text-cyan-400 font-semibold">{a.action}</td>
                <td className="p-3 font-mono">{a.prev_value ?? 'init'} → {a.new_value}</td>
                <td className="p-3 text-slate-400">{a.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const { pushToast, theme, toggleTheme } = useAppStore();

  const { data, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: () =>
      apiFetch<{
        settings: {
          weights: { temporal: number; hydraulic: number; citizen: number; impact: number };
          thresholds: { nightFlowDeviationPct: number; cusumAlert: number; duplicateSimilarity: number; staleLagMinutes: number; criticalScore: number; highScore: number; mediumScore: number; lowConfidenceReview: number };
          slaDefaults: { criticalHours: number; highHours: number; mediumHours: number };
          version: number;
        };
        history: Array<{ version: number; updatedAt: string; updatedBy: string }>;
      }>('/api/settings'),
  });

  const [form, setForm] = useState<Record<string, number>>({});

  const saveMut = useMutation({
    mutationFn: () => {
      if (!data) throw new Error('Not loaded');
      const s = data.settings;
      return apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          weights: {
            temporal: form.temporal ?? s.weights.temporal,
            hydraulic: form.hydraulic ?? s.weights.hydraulic,
            citizen: form.citizen ?? s.weights.citizen,
            impact: form.impact ?? s.weights.impact,
          },
          thresholds: {
            ...s.thresholds,
            nightFlowDeviationPct: form.nightFlowDeviationPct ?? s.thresholds.nightFlowDeviationPct,
            staleLagMinutes: form.staleLagMinutes ?? s.thresholds.staleLagMinutes,
            duplicateSimilarity: form.duplicateSimilarity ?? s.thresholds.duplicateSimilarity,
            lowConfidenceReview: form.lowConfidenceReview ?? s.thresholds.lowConfidenceReview,
          },
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Policy Settings Saved', description: 'Fusion policy version incremented & audited.', tone: 'success' });
    },
    onError: (err) => pushToast({ title: 'Save Failed', description: (err as Error).message, tone: 'error' }),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={4} />;
  const s = data.settings;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Platform Settings & Versioned Fusion Policy"
        subtitle={`Current Policy Config v${s.version} — changes immediately recalibrate prioritization and are audited`}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="aqua-card rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold">Fusion Weights (Initial Configurable Policy)</h3>
          <div className="grid grid-cols-2 gap-3">
            {(['temporal', 'hydraulic', 'citizen', 'impact'] as const).map((k) => (
              <label key={k} className="space-y-1">
                <span className="capitalize text-slate-400">{k} Weight</span>
                <input
                  type="number"
                  step="0.05"
                  min="0"
                  max="1"
                  value={form[k] ?? s.weights[k]}
                  onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })}
                  className="w-full aqua-elevated rounded-lg px-3 py-1.5 font-mono"
                />
              </label>
            ))}
          </div>

          <h3 className="text-sm font-bold pt-2">Detection &amp; Confidence Thresholds</h3>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-slate-400">Night-Flow Uplift %</span>
              <input type="number" value={form.nightFlowDeviationPct ?? s.thresholds.nightFlowDeviationPct} onChange={(e) => setForm({ ...form, nightFlowDeviationPct: Number(e.target.value) })} className="w-full aqua-elevated rounded-lg px-3 py-1.5 font-mono" />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Stale Lag Threshold (min)</span>
              <input type="number" value={form.staleLagMinutes ?? s.thresholds.staleLagMinutes} onChange={(e) => setForm({ ...form, staleLagMinutes: Number(e.target.value) })} className="w-full aqua-elevated rounded-lg px-3 py-1.5 font-mono" />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">TF-IDF Duplicate Similarity</span>
              <input type="number" step="0.02" value={form.duplicateSimilarity ?? s.thresholds.duplicateSimilarity} onChange={(e) => setForm({ ...form, duplicateSimilarity: Number(e.target.value) })} className="w-full aqua-elevated rounded-lg px-3 py-1.5 font-mono" />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Low Confidence Review Gate</span>
              <input type="number" step="0.05" value={form.lowConfidenceReview ?? s.thresholds.lowConfidenceReview} onChange={(e) => setForm({ ...form, lowConfidenceReview: Number(e.target.value) })} className="w-full aqua-elevated rounded-lg px-3 py-1.5 font-mono" />
            </label>
          </div>
          <button onClick={() => saveMut.mutate()} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold">
            Save &amp; Version Policy
          </button>
        </div>

        <div className="aqua-card rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold">Interface Preferences</h3>
          <div className="flex items-center justify-between aqua-elevated rounded-lg p-3">
            <span>Active Theme: <b className="uppercase">{theme}</b></span>
            <button onClick={toggleTheme} className="px-3 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-300 font-semibold">
              Switch to {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
          <h3 className="text-sm font-bold pt-2">Policy Revision History</h3>
          {data.history.length === 0 ? (
            <p className="text-slate-400">Using initial baseline policy v1.</p>
          ) : (
            data.history.map((h) => (
              <div key={h.version} className="aqua-elevated rounded-lg p-2">
                <b>v{h.version}</b> by {h.updatedBy} at {h.updatedAt}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
