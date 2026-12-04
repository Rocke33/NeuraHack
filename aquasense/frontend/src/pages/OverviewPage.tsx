import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Briefcase,
  ClipboardList,
  Droplets,
  Flame,
  MessageSquareWarning,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch } from '../services/api';
import {
  ConfidenceBadge,
  ErrorBanner,
  LoadingSkeleton,
  PageHeader,
  RiskBadge,
  StatCard,
} from '../components/ui/Primitives';
import type { CitizenReport, Crew, PriorityQueueItem, PrioritySnapshot, WorkOrder } from '../types/api';

interface OverviewResponse {
  kpis: PrioritySnapshot['summary'];
  eval_ts: string;
  last_sync_at: string;
  top_risk_dmas: PriorityQueueItem[];
  recent_reports: CitizenReport[];
  recent_work_orders: WorkOrder[];
  crews: Crew[];
  trends: Array<{
    date: string;
    inflow_kl: number;
    metered_kl: number;
    apparent_loss_kl: number;
    avg_night_flow: number;
  }>;
  system_events: Array<{ ts: string; level: string; eventType: string; message: string }>;
}

const PIE_COLORS: Record<string, string> = {
  CRITICAL: '#EF4444',
  HIGH: '#F97316',
  VERIFY_FIRST: '#F59E0B',
  MEDIUM: '#EAB308',
  ARTIFACT_REVIEW: '#8B5CF6',
  LOW: '#10B981',
};

export function OverviewPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const navigate = useNavigate();
  const [daysFilter, setDaysFilter] = useState<number>(28);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard-overview', snapshot?.snapshot_id],
    queryFn: () => apiFetch<OverviewResponse>('/api/dashboard/overview'),
  });

  const filteredTrends = useMemo(() => {
    const arr = data?.trends ?? [];
    return arr.slice(-daysFilter);
  }, [data?.trends, daysFilter]);

  if (isLoading || !data || !snapshot) return <LoadingSkeleton rows={6} />;
  if (error) return <ErrorBanner message={(error as Error).message} onRetry={() => refetch()} />;

  const k = data.kpis;
  const nrwSpark = filteredTrends.slice(-10).map((t) => t.apparent_loss_kl);
  const nfSpark = filteredTrends.slice(-10).map((t) => t.avg_night_flow);

  const riskDistMap: Record<string, number> = {};
  snapshot.queue.forEach((q) => {
    riskDistMap[q.risk_category] = (riskDistMap[q.risk_category] ?? 0) + 1;
  });
  const riskDistData = Object.entries(riskDistMap).map(([name, value]) => ({ name, value }));

  const langCounts: Record<string, number> = {};
  const catCounts: Record<string, number> = {};
  data.recent_reports.forEach((r) => {
    langCounts[r.language] = (langCounts[r.language] ?? 0) + 1;
    catCounts[r.detected_category] = (catCounts[r.detected_category] ?? 0) + 1;
  });
  const complaintChartData = Object.entries(catCounts).map(([category, count]) => ({ category, count }));

  const dmaComparison = snapshot.queue.map((q) => ({
    dma: q.dma.dma_id.replace('DMA-', ''),
    apparentLoss: Math.max(0, q.roles.temporal.apparent_loss_kl_day),
    nightFlowPct: q.roles.temporal.deviation_percent,
    riskScore: q.final_risk_score,
  }));

  const closedWo = data.recent_work_orders.filter((w) => w.status === 'closed').length;
  const openWo = data.recent_work_orders.filter((w) => w.status !== 'closed').length;
  const opsData = [
    { metric: 'Available Crews', value: k.available_crews },
    { metric: 'Total Crews', value: k.total_crews },
    { metric: 'Open WOs', value: openWo },
    { metric: 'Closed WOs', value: closedWo },
    { metric: 'Unique Clusters', value: k.unique_complaint_clusters },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive Water Intelligence Overview"
        subtitle="Real-time network NRW loss posture, multi-signal risk fusion, and operational readiness"
        actions={
          <div className="flex items-center gap-2">
            {[7, 14, 28].map((d) => (
              <button
                key={d}
                onClick={() => setDaysFilter(d)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  daysFilter === d
                    ? 'bg-blue-600/20 border-blue-500 text-blue-400'
                    : 'aqua-card text-slate-400 hover:text-white'
                }`}
              >
                Last {d}d
              </button>
            ))}
            <button
              onClick={() => navigate('/command-center')}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
            >
              Open Command Center
            </button>
          </div>
        }
      />

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Total DMAs Monitored"
          value={k.total_dmas}
          subtext={`${k.degraded_dmas} degraded sensor feed(s)`}
          tooltip="District Metering Areas actively evaluated by all 4 intelligence engines"
          icon={<Droplets className="w-4 h-4" />}
          tone="cyan"
          sparkline={nfSpark}
        />
        <StatCard
          title="Active Suspected Leak Cases"
          value={k.active_suspected_leak_cases}
          subtext="Corroborated by CUSUM & apparent loss"
          tooltip="DMAs exhibiting sustained night-flow uplift and widening apparent loss"
          icon={<Flame className="w-4 h-4" />}
          tone="amber"
          sparkline={nrwSpark}
        />
        <StatCard
          title="Critical Priority Cases"
          value={k.critical_priority_cases}
          subtext={`${k.high_priority_cases} High • ${k.verify_first_cases} Verify-First`}
          tooltip="DMAs scoring above the critical threshold requiring priority operator review"
          icon={<AlertTriangle className="w-4 h-4" />}
          tone="red"
        />
        <StatCard
          title="Estimated Apparent Loss (NRW)"
          value={`${k.estimated_nrw_kl_day} kL/d`}
          subtext="Sum of non-negative DMA inflow minus metered"
          tooltip="Computed daily apparent loss across monitored DMAs excluding billing artifacts"
          icon={<Activity className="w-4 h-4" />}
          tone="violet"
          sparkline={nrwSpark}
        />
        <StatCard
          title="Total Citizen Complaints"
          value={k.total_citizen_complaints}
          subtext={`${k.unique_complaint_clusters} deduplicated cluster(s)`}
          tooltip="Multilingual (BN/EN/Banglish) citizen reports after TF-IDF clustering"
          icon={<MessageSquareWarning className="w-4 h-4" />}
          tone="amber"
        />
        <StatCard
          title="Open Work Orders"
          value={k.open_work_orders}
          subtext={`${closedWo} closed in active log`}
          tooltip="Unclosed utility maintenance and leak verification work orders"
          icon={<ClipboardList className="w-4 h-4" />}
          tone="blue"
        />
        <StatCard
          title="Available Field Crews"
          value={`${k.available_crews} / ${k.total_crews}`}
          subtext="Shift-aware capacity for human dispatch"
          tooltip="Crews currently on-shift and available for assignment"
          icon={<Users className="w-4 h-4" />}
          tone="emerald"
        />
        <StatCard
          title="Network Health Score"
          value={`${k.network_health_score}%`}
          subtext={`${k.conflicts_detected} active signal conflict(s)`}
          tooltip="Composite index derived from mean DMA risk and telemetry freshness"
          icon={<ShieldCheck className="w-4 h-4" />}
          tone="emerald"
        />
      </div>

      {/* 6 Main Dashboard Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* A. NRW Trend Analysis */}
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">A. Daily Apparent Loss (NRW) Trend</h3>
          <p className="text-[11px] text-slate-400 mb-3">Network-wide daily inflow minus metered consumption (kL/day)</p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={filteredTrends}>
                <defs>
                  <linearGradient id="nrwGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#06B6D4" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Area type="monotone" dataKey="apparent_loss_kl" name="Apparent Loss (kL)" stroke="#06B6D4" fill="url(#nrwGrad)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* E. Water Flow Analytics */}
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">B. Inflow vs Metered Consumption &amp; Night Flow</h3>
          <p className="text-[11px] text-slate-400 mb-3">Co-moving demand vs diverging physical loss gap</p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={filteredTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="inflow_kl" name="Total Inflow (kL)" stroke="#3B82F6" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="metered_kl" name="Metered (kL)" stroke="#10B981" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* C. DMA Risk Distribution */}
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">C. DMA Risk Distribution</h3>
          <p className="text-[11px] text-slate-400 mb-3">Fused priority categories across all {k.total_dmas} DMAs</p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={riskDistData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={3}>
                  {riskDistData.map((entry) => (
                    <Cell key={entry.name} fill={PIE_COLORS[entry.name] ?? '#64748B'} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* D. DMA Comparison */}
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">D. DMA Apparent Loss &amp; Fused Risk Comparison</h3>
          <p className="text-[11px] text-slate-400 mb-3">Latest apparent loss (kL/day) vs composite risk score</p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dmaComparison}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="dma" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="apparentLoss" name="Apparent Loss (kL/d)" fill="#F97316" radius={[4, 4, 0, 0]} />
                <Bar dataKey="riskScore" name="Risk Score" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* E. Citizen Complaint Analytics */}
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">E. Citizen Complaint Categories</h3>
          <p className="text-[11px] text-slate-400 mb-3">
            Languages: {Object.entries(langCounts).map(([l, c]) => `${l.toUpperCase()}:${c}`).join(' • ')}
          </p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={complaintChartData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis type="number" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis dataKey="category" type="category" width={120} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Bar dataKey="count" name="Reports" fill="#8B5CF6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* F. Operational Performance */}
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-1">F. Operational Readiness &amp; Backlog</h3>
          <p className="text-[11px] text-slate-400 mb-3">Crew shift capacity, open vs closed work orders, and clusters</p>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={opsData}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="metric" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Bar dataKey="value" name="Count" fill="#14B8A6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Highest Risk DMAs + Evidence-Bound Insights + Recent Complaints */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="aqua-card rounded-xl p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold">Highest-Risk DMAs &amp; Evidence-Bound Insights</h3>
            <button onClick={() => navigate('/cases')} className="text-xs text-blue-400 hover:underline flex items-center gap-1">
              <Briefcase className="w-3.5 h-3.5" /> View Cases
            </button>
          </div>
          <div className="space-y-2.5">
            {data.top_risk_dmas.map((item) => (
              <div
                key={item.dma.dma_id}
                onClick={() => navigate(`/dmas/${item.dma.dma_id}`)}
                className="aqua-elevated rounded-xl p-3 cursor-pointer hover:border-blue-500/40 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-cyan-400">#{item.priority_rank}</span>
                    <span className="text-xs font-bold">{item.dma.dma_id}</span>
                    <span className="text-xs text-slate-400 truncate">{item.dma.name}</span>
                  </div>
                  <div className="text-[11px] text-slate-300 mt-1">{item.pattern_summary}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{item.roles.temporal.evidence[0]}</div>
                </div>
                <div className="flex items-center gap-2">
                  <RiskBadge category={item.risk_category} />
                  <ConfidenceBadge confidence={item.confidence} label={item.confidence_label} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="aqua-card rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold">Latest Citizen Reports (UTF-8)</h3>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {data.recent_reports.map((r) => (
              <div key={r.report_id} className="aqua-elevated rounded-lg p-2.5 text-xs">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold text-cyan-400">{r.report_id} • {r.channel}</span>
                  <span>{r.resolved_dma_id ?? 'Ambiguous'}</span>
                </div>
                <div className="mt-1 font-medium">{r.text}</div>
                <div className="text-[10px] text-slate-400 mt-1">
                  Category: {r.detected_category} • Lang: {r.language}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
