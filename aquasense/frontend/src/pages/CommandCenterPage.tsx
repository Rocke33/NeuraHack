import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, CheckCircle2, ShieldAlert } from 'lucide-react';
import { DmaLeafletMap } from '../components/map/DmaLeafletMap';
import {
  ConfidenceBadge,
  LoadingSkeleton,
  PageHeader,
  RiskBadge,
} from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { Crew, PrioritySnapshot } from '../types/api';

type SortKey = 'priority' | 'confidence' | 'nrw' | 'sla';

export function CommandCenterPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { selectedDmaId, setSelectedDmaId, lang, setLang, pushToast } = useAppStore();

  const [sortBy, setSortBy] = useState<SortKey>('priority');
  const [riskFilter, setRiskFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [crewPick, setCrewPick] = useState('');

  const { data: mapData } = useQuery({
    queryKey: ['map-data', snapshot?.snapshot_id],
    queryFn: () => apiFetch<Parameters<typeof DmaLeafletMap>[0]['data']>('/api/map'),
  });

  const { data: crewsData } = useQuery({
    queryKey: ['crews'],
    queryFn: () => apiFetch<{ crews: Crew[] }>('/api/crews'),
  });

  const openCaseMut = useMutation({
    mutationFn: (payload: { dma_id: string; assigned_crew_id?: string | null; next_step?: string }) =>
      apiFetch('/api/cases', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Case Created', description: `Opened investigation case for ${selectedDmaId}`, tone: 'success' });
    },
    onError: (err) => pushToast({ title: 'Case Error', description: (err as Error).message, tone: 'error' }),
  });

  const queue = useMemo(() => {
    const items = [...(snapshot?.queue ?? [])].filter((q) => {
      if (riskFilter !== 'ALL' && q.risk_category !== riskFilter) return false;
      if (
        search &&
        !`${q.dma.dma_id} ${q.dma.name} ${q.pattern_summary}`.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });

    items.sort((a, b) => {
      if (sortBy === 'confidence') return b.confidence - a.confidence;
      if (sortBy === 'nrw') return b.roles.temporal.apparent_loss_kl_day - a.roles.temporal.apparent_loss_kl_day;
      if (sortBy === 'sla') {
        return (a.roles.hydraulic.min_sla_hours ?? 999) - (b.roles.hydraulic.min_sla_hours ?? 999);
      }
      return a.priority_rank - b.priority_rank;
    });
    return items;
  }, [snapshot?.queue, riskFilter, search, sortBy]);

  if (!snapshot) return <LoadingSkeleton rows={6} />;

  const selected = snapshot.queue.find((q) => q.dma.dma_id === selectedDmaId) ?? snapshot.queue[0];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Coordinator Command Center"
        subtitle="Multi-signal prioritization queue, geospatial intelligence, and human-confirmed crew allocation"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs outline-none"
            >
              <option value="ALL">All Risk Categories</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="VERIFY_FIRST">VERIFY_FIRST</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="ARTIFACT_REVIEW">ARTIFACT_REVIEW</option>
              <option value="LOW">LOW</option>
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs outline-none"
            >
              <option value="priority">Sort: Highest Priority</option>
              <option value="confidence">Sort: Highest Confidence</option>
              <option value="nrw">Sort: Highest Est. Loss</option>
              <option value="sla">Sort: Tightest SLA</option>
            </select>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter DMA or pattern..."
              className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs outline-none w-44"
            />
          </div>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: Priority Queue */}
        <div className="xl:col-span-4 aqua-card rounded-xl p-3 space-y-2.5 max-h-[720px] overflow-y-auto">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Priority Queue ({queue.length})
            </span>
            <span className="text-[11px] text-cyan-400">
              {snapshot.summary.available_crews} crew(s) available
            </span>
          </div>

          {queue.map((item) => {
            const active = item.dma.dma_id === selected?.dma.dma_id;
            return (
              <div
                key={item.dma.dma_id}
                onClick={() => setSelectedDmaId(item.dma.dma_id)}
                className={`rounded-xl p-3 cursor-pointer border transition-all ${
                  active
                    ? 'bg-blue-600/15 border-blue-500 shadow-lg shadow-blue-500/10'
                    : 'aqua-elevated hover:border-blue-500/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-extrabold text-cyan-400">#{item.priority_rank}</span>
                      <span className="text-xs font-bold">{item.dma.dma_id}</span>
                      {item.is_degraded && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                          DEGRADED
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">{item.dma.name} • Zone {item.dma.zone_code}</div>
                  </div>
                  <div className="text-right">
                    <RiskBadge category={item.risk_category} />
                    <div className="text-sm font-extrabold mt-1">{item.final_risk_score}</div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-200 mt-1.5 font-medium">{item.pattern_summary}</div>

                <div className="flex flex-wrap items-center justify-between gap-1.5 mt-2 text-[10px] text-slate-400">
                  <ConfidenceBadge confidence={item.confidence} label={item.confidence_label} />
                  <span>Reports: {item.roles.citizen.raw_reports} ({item.roles.citizen.unique_reports} uniq)</span>
                  <span>WOs: {item.roles.hydraulic.open_work_orders}</span>
                  <span>Feed: {item.roles.hydraulic.feed_status}</span>
                </div>

                <div className="mt-2 pt-2 border-t border-slate-700/40 flex items-center justify-between text-[10px]">
                  <span className="text-slate-400">
                    Crew: <b className="text-slate-200">{item.crew_plan.recommended_crew_id ?? 'Hold / Review'}</b>
                  </span>
                  <span className="text-cyan-400 font-semibold">
                    {item.linked_case ? `${item.linked_case.case_id} (${item.linked_case.status})` : 'No case'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Center: Interactive Map & Alerts */}
        <div className="xl:col-span-4 space-y-4">
          <div className="aqua-card rounded-xl p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
              Geospatial Network Intelligence
            </h3>
            {mapData ? (
              <DmaLeafletMap
                data={mapData}
                selectedDmaId={selected?.dma.dma_id ?? selectedDmaId}
                onSelectDma={setSelectedDmaId}
                height="420px"
                riskFilter={riskFilter}
              />
            ) : (
              <LoadingSkeleton rows={4} />
            )}
          </div>

          <div className="aqua-card rounded-xl p-3 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Active Control-Room Alerts
            </h3>
            {snapshot.queue
              .filter((q) => q.conflicting_signals.length > 0 || q.is_degraded || q.risk_category === 'CRITICAL')
              .slice(0, 4)
              .map((q) => (
                <div
                  key={q.dma.dma_id}
                  onClick={() => setSelectedDmaId(q.dma.dma_id)}
                  className="aqua-elevated rounded-lg p-2.5 text-[11px] cursor-pointer hover:border-amber-500/40"
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span className="flex items-center gap-1.5 text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5" /> {q.dma.dma_id}
                    </span>
                    <span className="text-slate-400">Conf {Math.round(q.confidence * 100)}%</span>
                  </div>
                  <div className="text-slate-300 mt-1">
                    {q.conflicting_signals[0] ?? q.caveats[0] ?? q.pattern_summary}
                  </div>
                </div>
              ))}
          </div>
        </div>

        {/* Right: Selected DMA Investigation Panel */}
        <div className="xl:col-span-4 aqua-card rounded-xl p-4 space-y-3 max-h-[720px] overflow-y-auto">
          {selected && (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-extrabold">
                    PRIORITY #{selected.priority_rank} — {selected.dma.dma_id}
                  </div>
                  <div className="text-xs text-slate-400">
                    {selected.dma.name} • Pop {selected.dma.population_est.toLocaleString()} • {selected.dma.pipe_km_est} km
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setLang('en')}
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      lang === 'en' ? 'bg-blue-600 text-white' : 'aqua-elevated text-slate-400'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    onClick={() => setLang('bn')}
                    className={`px-2 py-1 rounded text-[11px] font-bold ${
                      lang === 'bn' ? 'bg-blue-600 text-white' : 'aqua-elevated text-slate-400'
                    }`}
                  >
                    বাংলা
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <RiskBadge category={selected.risk_category} />
                <ConfidenceBadge confidence={selected.confidence} label={selected.confidence_label} />
                {selected.review_required && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                    <ShieldAlert className="w-3 h-3" /> Review Required
                  </span>
                )}
              </div>

              {lang === 'bn' && (
                <div className="rounded-xl p-3 bg-cyan-500/10 border border-cyan-500/35 text-xs leading-relaxed">
                  {selected.explanation.bengali_summary}
                </div>
              )}

              <div className="aqua-elevated rounded-xl p-3 space-y-1.5 text-xs">
                <div className="font-bold text-cyan-400">Pattern &amp; Recommended Next Step</div>
                <div className="font-semibold">{selected.pattern_summary}</div>
                <div className="text-emerald-400 font-medium">{selected.recommended_action}</div>
                <div className="text-[11px] text-slate-400">{selected.explanation.human_decision}</div>
              </div>

              <div className="aqua-elevated rounded-xl p-3 space-y-1.5 text-xs">
                <div className="font-bold text-blue-400">Role Breakdown &amp; Fusion Weights</div>
                {Object.entries(selected.role_contributions).map(([role, rc]) => (
                  <div key={role} className="space-y-0.5">
                    <div className="flex justify-between text-[11px]">
                      <span className="capitalize">{role} ({rc.weight}%)</span>
                      <span className="font-mono">{rc.score} ({rc.status})</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div className="h-full bg-gradient-to-r from-blue-500 to-cyan-400" style={{ width: `${Math.min(100, rc.score)}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="aqua-elevated rounded-xl p-3 space-y-1.5 text-xs">
                <div className="font-bold text-slate-200">Observed Evidence</div>
                <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-300">
                  {selected.explanation.observed_evidence.slice(0, 6).map((ev, i) => (
                    <li key={i}>{ev}</li>
                  ))}
                </ul>
              </div>

              {(selected.conflicting_signals.length > 0 || selected.caveats.length > 0) && (
                <div className="rounded-xl p-3 bg-amber-500/10 border border-amber-500/35 text-[11px] text-amber-200 space-y-1">
                  <div className="font-bold">Caveats &amp; Conflicts</div>
                  {[...selected.conflicting_signals, ...selected.caveats].map((c, i) => (
                    <div key={i}>• {c}</div>
                  ))}
                </div>
              )}

              <div className="aqua-elevated rounded-xl p-3 space-y-2 text-xs">
                <div className="font-bold flex items-center justify-between">
                  <span>Human-Confirmed Case &amp; Crew Action</span>
                  <button
                    onClick={() => navigate(`/dmas/${selected.dma.dma_id}`)}
                    className="text-[11px] text-blue-400 hover:underline inline-flex items-center gap-0.5"
                  >
                    Full DMA Profile <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="text-[11px] text-slate-400">{selected.crew_plan.constraint_note}</div>
                {selected.linked_case ? (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px]">
                      Case <b>{selected.linked_case.case_id}</b> ({selected.linked_case.status}) • Owner:{' '}
                      <b>{selected.linked_case.owner}</b>
                    </span>
                    <button
                      onClick={() => navigate(`/cases/${selected.linked_case!.case_id}`)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold"
                    >
                      Manage Case
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 pt-1">
                    <select
                      value={crewPick}
                      onChange={(e) => setCrewPick(e.target.value)}
                      className="aqua-card rounded-lg px-2 py-1.5 text-[11px] flex-1 outline-none"
                    >
                      <option value="">Assign later / Unassigned</option>
                      {(crewsData?.crews ?? []).map((c) => (
                        <option key={c.crew_id} value={c.crew_id}>
                          {c.crew_id} ({c.status})
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() =>
                        openCaseMut.mutate({
                          dma_id: selected.dma.dma_id,
                          assigned_crew_id: crewPick || null,
                          next_step: selected.recommended_action,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Open Case
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
