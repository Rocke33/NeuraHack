import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowLeft } from 'lucide-react';
import { ConfidenceBadge, LoadingSkeleton, PageHeader, RiskBadge } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import type { CitizenReport, DMAMetric, OperatorCase, PriorityQueueItem, PrioritySnapshot, WorkOrder } from '../types/api';

export function DmaDirectoryPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  if (!snapshot) return <LoadingSkeleton rows={5} />;

  const rows = snapshot.queue.filter((q) =>
    `${q.dma.dma_id} ${q.dma.name} ${q.dma.zone_code}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="DMA Intelligence Directory"
        subtitle="District Metering Area flow balances, baseline deviations, sensor health, and active cases"
        actions={
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search DMA ID, name, or zone..."
            className="aqua-elevated rounded-lg px-3 py-1.5 text-xs outline-none w-60"
          />
        }
      />

      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-3">Rank</th>
              <th className="p-3">DMA</th>
              <th className="p-3">Risk &amp; Score</th>
              <th className="p-3">Night Flow vs Base</th>
              <th className="p-3">Apparent Loss</th>
              <th className="p-3">Feed Status</th>
              <th className="p-3">Reports / WOs</th>
              <th className="p-3">Flags</th>
              <th className="p-3">Last Obs</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {rows.map((q) => (
              <tr
                key={q.dma.dma_id}
                onClick={() => navigate(`/dmas/${q.dma.dma_id}`)}
                className="hover:bg-blue-500/10 cursor-pointer"
              >
                <td className="p-3 font-bold text-cyan-400">#{q.priority_rank}</td>
                <td className="p-3">
                  <div className="font-bold">{q.dma.dma_id}</div>
                  <div className="text-[11px] text-slate-400">{q.dma.name} ({q.dma.zone_code})</div>
                </td>
                <td className="p-3 space-y-1">
                  <RiskBadge category={q.risk_category} />
                  <div className="font-bold">{q.final_risk_score}</div>
                </td>
                <td className="p-3 font-mono">
                  {q.roles.temporal.current_value} / {q.roles.temporal.baseline_value} kL/h
                  <div className="text-[11px] text-slate-400">
                    ({q.roles.temporal.deviation_percent >= 0 ? '+' : ''}
                    {q.roles.temporal.deviation_percent}%)
                  </div>
                </td>
                <td className="p-3 font-mono">{q.roles.temporal.apparent_loss_kl_day} kL/d</td>
                <td className="p-3">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      q.roles.hydraulic.feed_status === 'live'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {q.roles.hydraulic.feed_status}
                  </span>
                </td>
                <td className="p-3">
                  {q.roles.citizen.raw_reports} rpt / {q.roles.hydraulic.open_work_orders} wo
                </td>
                <td className="p-3 font-mono text-[11px]">{q.roles.temporal.data_quality_flags.join('|')}</td>
                <td className="p-3 text-[11px] text-slate-400">{q.roles.temporal.observation_ts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const DMA_TABS = [
  'Overview',
  'Flow Analytics',
  'Pressure Analytics',
  'NRW History',
  'Citizen Reports',
  'Work Orders',
  'Intelligence Findings',
  'Case History',
  'Data Quality',
] as const;

export function DmaDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [tab, setTab] = useState<(typeof DMA_TABS)[number]>('Overview');

  const { data, isLoading } = useQuery({
    queryKey: ['dma-detail', id],
    queryFn: () =>
      apiFetch<{
        dma: PriorityQueueItem['dma'];
        intelligence: PriorityQueueItem;
        metrics: DMAMetric[];
        pressure_events: Array<{
          event_id: string;
          ts_start: string;
          ts_end: string | null;
          severity: string;
          pressure_kpa: number;
          sensor_id: string;
          feed_status: string;
        }>;
        sensor_status: { sensor_id: string; feed_status: string; last_live_at: string; overlay_ts: string | null };
        reports: CitizenReport[];
        work_orders: WorkOrder[];
        critical_sites: Array<{ site_id: string; name: string; site_type: string; lat: number; lon: number }>;
        cases: OperatorCase[];
      }>(`/api/dmas/${id}`),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={6} />;

  const { dma, intelligence, metrics, pressure_events, sensor_status, reports, work_orders, critical_sites, cases } =
    data;

  const chartSeries = metrics.map((m) => ({
    date: m.ts.slice(5, 16).replace('T', ' '),
    inflow: m.inflow_kl ?? m.metered_consumption_kl,
    metered: m.metered_consumption_kl,
    nightFlow: m.night_flow_kl_h,
    baselineNf: intelligence.roles.temporal.baseline_value,
    apparentLoss: (m.inflow_kl ?? m.metered_consumption_kl) - m.metered_consumption_kl,
    source: m.source,
    flags: m.data_quality_flags.join('|'),
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${dma.dma_id} — ${dma.name}`}
        subtitle={`Zone ${dma.zone_code} • Pop ${dma.population_est.toLocaleString()} • ${dma.pipe_km_est} km • Sensor ${sensor_status?.sensor_id} (${sensor_status?.feed_status})`}
        actions={
          <button
            onClick={() => navigate('/dmas')}
            className="px-3 py-1.5 rounded-lg aqua-card text-xs font-semibold inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Directory
          </button>
        }
      />

      <div className="flex flex-wrap gap-1.5 border-b border-blue-500/20 pb-2">
        {DMA_TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
              tab === t ? 'bg-blue-600 text-white' : 'aqua-card text-slate-400 hover:text-white'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'Overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="aqua-card rounded-xl p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold">Current Risk Assessment</span>
              <RiskBadge category={intelligence.risk_category} />
            </div>
            <div className="text-2xl font-extrabold">{intelligence.final_risk_score} / 100</div>
            <ConfidenceBadge confidence={intelligence.confidence} label={intelligence.confidence_label} />
            <p className="text-slate-300 pt-1">{intelligence.pattern_summary}</p>
            <p className="text-emerald-400 font-medium">{intelligence.recommended_action}</p>
          </div>
          <div className="aqua-card rounded-xl p-4 space-y-2 text-xs">
            <div className="font-bold text-cyan-400">Nearby Critical Infrastructure</div>
            {critical_sites.length === 0 ? (
              <p className="text-slate-400">No critical sites recorded within DMA.</p>
            ) : (
              critical_sites.map((s) => (
                <div key={s.site_id} className="aqua-elevated rounded-lg p-2">
                  <b>{s.name}</b> ({s.site_type})
                </div>
              ))
            )}
          </div>
          <div className="aqua-card rounded-xl p-4 space-y-2 text-xs">
            <div className="font-bold text-blue-400">Data Freshness &amp; Telemetry</div>
            <div>Sensor: <b>{sensor_status?.sensor_id}</b> ({sensor_status?.feed_status})</div>
            <div>Last Live: <b>{sensor_status?.last_live_at}</b></div>
            <div>Observation TS: <b>{intelligence.roles.temporal.observation_ts}</b></div>
            <div>Flags: <b>{intelligence.roles.temporal.data_quality_flags.join('|')}</b></div>
          </div>
        </div>
      )}

      {tab === 'Flow Analytics' && (
        <div className="aqua-card rounded-xl p-4 space-y-4">
          <h3 className="text-sm font-bold">Inflow vs Metered Consumption &amp; Night Flow Baseline</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Legend />
                <Line type="monotone" dataKey="inflow" name="Inflow (kL)" stroke="#3B82F6" strokeWidth={2} />
                <Line type="monotone" dataKey="metered" name="Metered (kL)" stroke="#10B981" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Legend />
                <Line type="monotone" dataKey="nightFlow" name="Night Flow (kL/h)" stroke="#06B6D4" strokeWidth={2.5} />
                <Line type="monotone" dataKey="baselineNf" name="28d Baseline Median" stroke="#94A3B8" strokeDasharray="4 4" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {tab === 'Pressure Analytics' && (
        <div className="aqua-card rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold">Pressure Events &amp; Sensor Feed History</h3>
          {pressure_events.length === 0 ? (
            <p className="text-xs text-slate-400">No pressure anomaly events logged for this DMA.</p>
          ) : (
            <div className="space-y-2">
              {pressure_events.map((pe) => (
                <div key={pe.event_id} className="aqua-elevated rounded-lg p-3 text-xs flex justify-between">
                  <div>
                    <b>{pe.event_id}</b> ({pe.sensor_id}) — <b>{pe.pressure_kpa} kPa</b>
                    <div className="text-[11px] text-slate-400">Start: {pe.ts_start} • End: {pe.ts_end ?? 'Active'}</div>
                  </div>
                  <RiskBadge category={pe.severity.toUpperCase()} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'NRW History' && (
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-3">Historical Apparent Loss (Inflow − Metered Consumption)</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Area type="monotone" dataKey="apparentLoss" name="Apparent Loss (kL/day)" stroke="#F97316" fill="#F97316" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {tab === 'Citizen Reports' && (
        <div className="aqua-card rounded-xl p-4 space-y-2">
          <h3 className="text-sm font-bold">Mapped Citizen Reports ({reports.length})</h3>
          {reports.map((r) => (
            <div key={r.report_id} className="aqua-elevated rounded-lg p-3 text-xs">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span><b>{r.report_id}</b> • {r.channel} • {r.language}</span>
                <span>Cluster: {r.cluster_id ?? 'single'}</span>
              </div>
              <div className="mt-1 font-medium">{r.text}</div>
              <div className="text-[11px] text-slate-400 mt-1">Normalized: {r.normalized_text} • Category: {r.detected_category}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'Work Orders' && (
        <div className="aqua-card rounded-xl p-4 space-y-2">
          <h3 className="text-sm font-bold">Work Orders ({work_orders.length})</h3>
          {work_orders.map((w) => (
            <div key={w.wo_id} className="aqua-elevated rounded-lg p-3 text-xs flex justify-between">
              <div>
                <b>{w.wo_id}</b> — {w.type} ({w.status})
                <div className="text-[11px] text-slate-400">Opened: {w.opened_at} • Assignee: {w.assignee_role ?? 'unassigned'}</div>
              </div>
              <span className="text-xs font-mono">SLA: {w.sla_hours_remaining ?? 'n/a'}h</span>
            </div>
          ))}
        </div>
      )}

      {tab === 'Intelligence Findings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Object.entries(intelligence.roles).map(([k, roleObj]) => (
            <div key={k} className="aqua-card rounded-xl p-4 text-xs space-y-2">
              <div className="font-bold uppercase text-cyan-400">{k} Role Output</div>
              <ul className="list-disc pl-4 space-y-1 text-slate-300">
                {roleObj.evidence.map((ev: string, i: number) => (
                  <li key={i}>{ev}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {tab === 'Case History' && (
        <div className="aqua-card rounded-xl p-4 space-y-2">
          <h3 className="text-sm font-bold">Cases &amp; Audit History ({cases.length})</h3>
          {cases.map((c) => (
            <div
              key={c.case_id}
              onClick={() => navigate(`/cases/${c.case_id}`)}
              className="aqua-elevated rounded-lg p-3 text-xs cursor-pointer hover:border-blue-500/40"
            >
              <div className="flex justify-between font-bold">
                <span>{c.case_id} — {c.title}</span>
                <span>{c.status}</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Owner: {c.owner} • Updated: {c.updated_at}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'Data Quality' && (
        <div className="aqua-card rounded-xl p-4 overflow-x-auto">
          <h3 className="text-sm font-bold mb-2">Source Provenance &amp; Quality Flags (Original vs Synthetic Baseline)</h3>
          <table className="w-full text-left text-xs">
            <thead className="aqua-elevated text-[10px] uppercase text-slate-400">
              <tr>
                <th className="p-2">Timestamp</th>
                <th className="p-2">Source</th>
                <th className="p-2">Flags</th>
                <th className="p-2">Night Flow</th>
                <th className="p-2">Inflow</th>
                <th className="p-2">Metered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {[...metrics].reverse().slice(0, 20).map((m) => (
                <tr key={m.ts}>
                  <td className="p-2 font-mono text-[11px]">{m.ts}</td>
                  <td className="p-2">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${m.source === 'original' ? 'bg-blue-500/20 text-blue-300' : 'bg-slate-700 text-slate-300'}`}>
                      {m.source}
                    </span>
                  </td>
                  <td className="p-2 font-mono">{m.data_quality_flags.join('|')}</td>
                  <td className="p-2 font-mono">{m.night_flow_kl_h}</td>
                  <td className="p-2 font-mono">{m.inflow_kl ?? '--'}</td>
                  <td className="p-2 font-mono">{m.metered_consumption_kl}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
