import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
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
import { ConfidenceBadge, LoadingSkeleton, PageHeader, RiskBadge } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import type { PrioritySnapshot } from '../types/api';

export function LeakDetectionPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const navigate = useNavigate();
  if (!snapshot) return <LoadingSkeleton rows={5} />;

  const candidates = snapshot.queue.filter(
    (q) => q.roles.temporal.is_physical_leak || q.roles.temporal.is_billing_artifact || q.roles.citizen.cluster_detected
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Leak Detection & Pattern Discrimination"
        subtitle="Separating physical night-flow uplifts from billing-batch artifacts, heat demand surges, and uncorroborated report floods"
      />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {candidates.map((q) => (
          <div
            key={q.dma.dma_id}
            onClick={() => navigate(`/dmas/${q.dma.dma_id}`)}
            className="aqua-card rounded-xl p-4 cursor-pointer hover:border-blue-500/40 space-y-2"
          >
            <div className="flex items-center justify-between">
              <div className="font-bold text-sm">{q.dma.dma_id} — {q.dma.name}</div>
              <RiskBadge category={q.risk_category} />
            </div>
            <div className="text-xs text-cyan-400 font-semibold">{q.pattern_summary}</div>
            <div className="grid grid-cols-3 gap-2 text-xs aqua-elevated rounded-lg p-2.5">
              <div>
                <div className="text-[10px] text-slate-400">Night Flow Δ</div>
                <div className="font-bold">{q.roles.temporal.deviation_percent >= 0 ? '+' : ''}{q.roles.temporal.deviation_percent}%</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Apparent Loss</div>
                <div className="font-bold">{q.roles.temporal.apparent_loss_kl_day} kL/d</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">CUSUM NF</div>
                <div className="font-bold">{q.roles.temporal.cusum_night_flow}</div>
              </div>
            </div>
            <div className="flex justify-between items-center pt-1">
              <ConfidenceBadge confidence={q.confidence} label={q.confidence_label} />
              <span className="text-[11px] text-slate-400">{q.recommended_action}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RiskAnalyticsPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const [minScore, setMinScore] = useState(0);
  if (!snapshot) return <LoadingSkeleton rows={5} />;

  const filtered = snapshot.queue.filter((q) => q.final_risk_score >= minScore);
  const chartData = filtered.map((q) => ({
    dma: q.dma.dma_id.replace('DMA-', ''),
    temporal: q.role_contributions.temporal.contribution,
    hydraulic: q.role_contributions.hydraulic.contribution,
    citizen: q.role_contributions.citizen.contribution,
    impact: q.role_contributions.impact.contribution,
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Network Risk Analytics"
        subtitle="Stacked intelligence role contributions and DMA risk stratification"
        actions={
          <label className="text-xs flex items-center gap-2 aqua-card px-3 py-1.5 rounded-lg">
            <span>Min Score: {minScore}</span>
            <input type="range" min={0} max={70} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} />
          </label>
        }
      />

      <div className="aqua-card rounded-xl p-4">
        <h3 className="text-sm font-bold mb-3">Stacked Role Contribution to Final Risk Score</h3>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
              <XAxis dataKey="dma" tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
              <Legend />
              <Bar dataKey="temporal" stackId="a" name="Temporal NRW" fill="#3B82F6" />
              <Bar dataKey="hydraulic" stackId="a" name="Hydraulic Stress" fill="#06B6D4" />
              <Bar dataKey="citizen" stackId="a" name="Citizen NLP" fill="#8B5CF6" />
              <Bar dataKey="impact" stackId="a" name="Operational Impact" fill="#F59E0B" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

export function NrwAnalyticsPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const { data } = useQuery({
    queryKey: ['trends-nrw', snapshot?.snapshot_id],
    queryFn: () =>
      apiFetch<{
        dailyTrends: Array<{
          date: string;
          inflow_kl: number;
          metered_kl: number;
          apparent_loss_kl: number;
          avg_night_flow: number;
        }>;
      }>('/api/dashboard/trends'),
  });

  if (!data || !snapshot) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="NRW & Water Balance Analytics"
        subtitle="28-day extended baseline vs operational inflow, consumption, and night-flow telemetry"
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-3">System Inflow vs Metered Consumption</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.dailyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Legend />
                <Line type="monotone" dataKey="inflow_kl" name="Inflow (kL)" stroke="#3B82F6" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="metered_kl" name="Metered (kL)" stroke="#10B981" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="aqua-card rounded-xl p-4">
          <h3 className="text-sm font-bold mb-3">Average Network Night Flow (kL/h)</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.dailyTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
                <Line type="monotone" dataKey="avg_night_flow" name="Avg Night Flow (kL/h)" stroke="#06B6D4" strokeWidth={2.5} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
