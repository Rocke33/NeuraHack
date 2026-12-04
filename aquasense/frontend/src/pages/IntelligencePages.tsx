import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { RefreshCw } from 'lucide-react';
import { ConfidenceBadge, LoadingSkeleton, PageHeader, RiskBadge } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { PrioritySnapshot } from '../types/api';

export function IntelligenceHubPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const qc = useQueryClient();
  const { pushToast } = useAppStore();
  const runMut = useMutation({
    mutationFn: () => apiFetch('/api/intelligence/run', { method: 'POST', body: '{}' }),
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Intelligence Pipeline Re-evaluated', tone: 'success' });
    },
  });

  if (!snapshot) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="AI Intelligence Hub (4 Independent CPU Roles)"
        subtitle={`Model ${snapshot.model_version} • Policy ${snapshot.policy_version}`}
        actions={
          <button
            onClick={() => runMut.mutate()}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Run Intelligence Pass
          </button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { name: 'Role 1: Temporal NRW Anomaly', desc: '28d robust baseline (median/MAD), 7d MA, CUSUM drift, OLS residual, billing artifact vs heat surge discrimination.', key: 'temporal_nrw' },
          { name: 'Role 2: Hydraulic Stress', desc: 'Pressure kPa anomalies, open work-order aging & SLA urgency, feed freshness & staleness degradation.', key: 'hydraulic_stress' },
          { name: 'Role 3: Citizen Report NLP', desc: 'EN / Bangla / Banglish normalization, TF-IDF + 3h clustering, gazetteer lookup, rumor discount.', key: 'citizen_nlp' },
          { name: 'Role 4: Operational Impact', desc: 'Haversine proximity to clinics/schools/hospitals, served population, pipe km, and shift crew limits.', key: 'operational_impact' },
        ].map((r) => {
          const disabled = snapshot.resilience.disabledRoles.includes(r.key);
          return (
            <div key={r.key} className="aqua-card rounded-xl p-4 space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <span className="font-bold text-cyan-400">{r.name}</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${disabled ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/15 text-emerald-400'}`}>
                  {disabled ? 'UNAVAILABLE' : 'ACTIVE'}
                </span>
              </div>
              <p className="text-slate-400 leading-relaxed">{r.desc}</p>
            </div>
          );
        })}
      </div>

      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-3">DMA</th>
              <th className="p-3">Role 1: Temporal</th>
              <th className="p-3">Role 2: Hydraulic</th>
              <th className="p-3">Role 3: Citizen NLP</th>
              <th className="p-3">Role 4: Impact</th>
              <th className="p-3">Fused Rank</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {snapshot.queue.map((q) => (
              <tr key={q.dma.dma_id}>
                <td className="p-3 font-bold">{q.dma.dma_id}</td>
                <td className="p-3 font-mono">{(q.roles.temporal.score * 100).toFixed(1)}% ({q.roles.temporal.pattern_type})</td>
                <td className="p-3 font-mono">{(q.roles.hydraulic.stress_score * 100).toFixed(1)}% ({q.roles.hydraulic.feed_status})</td>
                <td className="p-3 font-mono">{(q.roles.citizen.score * 100).toFixed(1)}% ({q.roles.citizen.unique_reports}/{q.roles.citizen.raw_reports})</td>
                <td className="p-3 font-mono">{(q.roles.impact.impact_score * 100).toFixed(1)}%</td>
                <td className="p-3"><RiskBadge category={q.risk_category} /> #{q.priority_rank}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SignalFusionPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  if (!snapshot) return <LoadingSkeleton rows={5} />;

  const chartData = snapshot.queue.map((q) => ({
    dma: q.dma.dma_id.replace('DMA-', ''),
    Temporal: q.role_contributions.temporal.contribution,
    Hydraulic: q.role_contributions.hydraulic.contribution,
    Citizen: q.role_contributions.citizen.contribution,
    Impact: q.role_contributions.impact.contribution,
    Confidence: Math.round(q.confidence * 100),
  }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Signal Fusion Policy Engine"
        subtitle="Weighted multi-role synthesis, conflict resolution, billing-artifact suppression, and stale-feed confidence capping"
      />

      <div className="aqua-card rounded-xl p-4">
        <h3 className="text-sm font-bold mb-3">Role Contributions vs Confidence (%) by DMA</h3>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
              <XAxis dataKey="dma" tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
              <Legend />
              <Bar dataKey="Temporal" stackId="s" fill="#3B82F6" />
              <Bar dataKey="Hydraulic" stackId="s" fill="#06B6D4" />
              <Bar dataKey="Citizen" stackId="s" fill="#8B5CF6" />
              <Bar dataKey="Impact" stackId="s" fill="#F59E0B" />
              <Bar dataKey="Confidence" fill="#10B981" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {snapshot.queue.map((q) => (
          <div key={q.dma.dma_id} className="aqua-card rounded-xl p-4 space-y-2 text-xs">
            <div className="flex justify-between items-center">
              <span className="font-bold text-sm">#{q.priority_rank} {q.dma.dma_id}</span>
              <div className="flex gap-1.5">
                <RiskBadge category={q.risk_category} />
                <ConfidenceBadge confidence={q.confidence} label={q.confidence_label} />
              </div>
            </div>
            <div className="font-semibold text-cyan-400">{q.pattern_summary}</div>
            {q.conflicting_signals.length > 0 && (
              <div className="p-2 rounded bg-amber-500/10 border border-amber-500/35 text-amber-200">
                <b>Conflict Detected:</b> {q.conflicting_signals.join(' ')}
              </div>
            )}
            {q.caveats.length > 0 && (
              <div className="text-[11px] text-slate-400">Caveats: {q.caveats.join(' | ')}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function AnomalyDetectionPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  if (!snapshot) return <LoadingSkeleton rows={4} />;
  return (
    <div className="space-y-4">
      <PageHeader title="Temporal & Hydraulic Anomaly Detection" subtitle="CUSUM change points, MAD z-scores, and billing/heat discrimination" />
      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-3">DMA</th>
              <th className="p-3">Pattern</th>
              <th className="p-3">Night Flow Δ%</th>
              <th className="p-3">Z-Score</th>
              <th className="p-3">CUSUM NF</th>
              <th className="p-3">Apparent Loss</th>
              <th className="p-3">Artifact?</th>
              <th className="p-3">Heat Surge?</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {snapshot.queue.map((q) => (
              <tr key={q.dma.dma_id}>
                <td className="p-3 font-bold">{q.dma.dma_id}</td>
                <td className="p-3">{q.roles.temporal.pattern_type}</td>
                <td className="p-3 font-mono">{q.roles.temporal.deviation_percent >= 0 ? '+' : ''}{q.roles.temporal.deviation_percent}%</td>
                <td className="p-3 font-mono">{q.roles.temporal.z_score_night_flow}</td>
                <td className="p-3 font-mono">{q.roles.temporal.cusum_night_flow}</td>
                <td className="p-3 font-mono">{q.roles.temporal.apparent_loss_kl_day} kL/d</td>
                <td className="p-3">{q.roles.temporal.is_billing_artifact ? 'YES (Suppressed)' : 'No'}</td>
                <td className="p-3">{q.roles.temporal.is_heat_surge ? 'YES' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function DecisionExplanationsPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const { lang, setLang } = useAppStore();
  if (!snapshot) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Explainable Decision Cards"
        subtitle="Evidence-bound operational recommendations distinguishing observed telemetry from inferred conclusions"
        actions={
          <div className="flex gap-1">
            <button onClick={() => setLang('en')} className={`px-3 py-1 rounded-lg text-xs font-bold ${lang === 'en' ? 'bg-blue-600 text-white' : 'aqua-card'}`}>English</button>
            <button onClick={() => setLang('bn')} className={`px-3 py-1 rounded-lg text-xs font-bold ${lang === 'bn' ? 'bg-blue-600 text-white' : 'aqua-card'}`}>বাংলা</button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {snapshot.queue.map((q) => (
          <div key={q.dma.dma_id} className="aqua-card rounded-xl p-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <div className="font-extrabold text-sm">PRIORITY #{q.priority_rank} • {q.explanation.headline}</div>
              <RiskBadge category={q.risk_category} />
            </div>
            <div className="font-semibold text-cyan-400">Pattern: {q.pattern_summary}</div>
            {lang === 'bn' && (
              <div className="p-2.5 rounded-lg bg-cyan-500/10 border border-cyan-500/35 leading-relaxed">{q.explanation.bengali_summary}</div>
            )}
            <div>
              <div className="font-bold text-slate-300">Observed Evidence:</div>
              <ul className="list-disc pl-4 text-slate-400 space-y-0.5 mt-0.5">
                {q.explanation.observed_evidence.slice(0, 4).map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
            <div>
              <div className="font-bold text-slate-300">Supporting Intelligence:</div>
              <ul className="list-disc pl-4 text-slate-400 space-y-0.5 mt-0.5">
                {q.explanation.supporting_intelligence.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </div>
            <div className="pt-1 border-t border-slate-800/60 flex justify-between items-center">
              <span className="text-emerald-400 font-semibold">Next: {q.recommended_action}</span>
              <ConfidenceBadge confidence={q.confidence} label={q.confidence_label} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ModelPerformancePage() {
  const { data, isLoading } = useQuery({
    queryKey: ['model-perf'],
    queryFn: () =>
      apiFetch<{
        model_version: string;
        policy_version: string;
        holdout_validation: Array<{
          dma_id: string;
          ts: string;
          night_flow_kl_h: number;
          ground_truth_tag: string;
          predicted_leak: boolean;
          score: number;
          pattern_type: string;
          passed: boolean;
        }>;
        confidence_distribution: Array<{ dma_id: string; confidence: number; confidence_label: string; risk_category: string }>;
      }>('/api/intelligence/performance'),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Model & Holdout Validation Performance"
        subtitle={`${data.model_version} • ${data.policy_version} — evaluated on samples/holdout_injection.csv`}
      />

      <div className="aqua-card rounded-xl p-4">
        <h3 className="text-sm font-bold mb-3">Holdout Validation Results (samples/holdout_injection.csv)</h3>
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-2.5">DMA</th>
              <th className="p-2.5">TS</th>
              <th className="p-2.5">Night Flow</th>
              <th className="p-2.5">Ground Truth</th>
              <th className="p-2.5">Predicted Leak</th>
              <th className="p-2.5">Score</th>
              <th className="p-2.5">Pattern</th>
              <th className="p-2.5">Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {data.holdout_validation.map((h) => (
              <tr key={h.dma_id}>
                <td className="p-2.5 font-bold">{h.dma_id}</td>
                <td className="p-2.5 font-mono">{h.ts}</td>
                <td className="p-2.5 font-mono">{h.night_flow_kl_h} kL/h</td>
                <td className="p-2.5 font-mono">{h.ground_truth_tag}</td>
                <td className="p-2.5">{h.predicted_leak ? 'true' : 'false'}</td>
                <td className="p-2.5 font-mono">{h.score}</td>
                <td className="p-2.5">{h.pattern_type}</td>
                <td className="p-2.5 font-bold text-emerald-400">{h.passed ? 'PASS' : 'FAIL'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="aqua-card rounded-xl p-4">
        <h3 className="text-sm font-bold mb-3">Current Confidence Distribution Across DMAs</h3>
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.confidence_distribution.map((c) => ({ dma: c.dma_id.replace('DMA-', ''), confidence: Math.round(c.confidence * 100) }))}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
              <XAxis dataKey="dma" tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#94a3b8' }} />
              <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', fontSize: 12 }} />
              <Bar dataKey="confidence" name="Confidence %" fill="#10B981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
