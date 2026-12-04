import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DmaLeafletMap } from '../components/map/DmaLeafletMap';
import { ConfidenceBadge, ConfirmDialog, LoadingSkeleton, PageHeader, RiskBadge } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { CitizenReport, Crew, OperatorCase, PrioritySnapshot, WorkOrder } from '../types/api';

export function CitizenReportsPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const [search, setSearch] = useState('');
  const [langFilter, setLangFilter] = useState('ALL');
  const [catFilter, setCatFilter] = useState('ALL');
  const [selectedReport, setSelectedReport] = useState<CitizenReport | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['citizen-reports', snapshot?.snapshot_id],
    queryFn: () =>
      apiFetch<{
        reports: CitizenReport[];
        clusters: PrioritySnapshot['clusters'];
      }>('/api/reports'),
  });

  const filtered = useMemo(() => {
    return (data?.reports ?? []).filter((r) => {
      if (langFilter !== 'ALL' && r.language !== langFilter) return false;
      if (catFilter !== 'ALL' && r.detected_category !== catFilter) return false;
      if (search && !`${r.report_id} ${r.text} ${r.landmark ?? ''} ${r.resolved_dma_id ?? ''}`.toLowerCase().includes(search.toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [data?.reports, langFilter, catFilter, search]);

  if (isLoading || !data) return <LoadingSkeleton rows={5} />;
  const categories = [...new Set(data.reports.map((r) => r.detected_category))];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Citizen Reports & Multilingual NLP Intelligence"
        subtitle="Bangla, English, and Banglish complaint normalization, TF-IDF deduplication, and gazetteer resolution"
        actions={
          <div className="flex flex-wrap gap-2">
            <select value={langFilter} onChange={(e) => setLangFilter(e.target.value)} className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs">
              <option value="ALL">All Languages</option>
              <option value="bn">Bangla (bn)</option>
              <option value="en">English (en)</option>
              <option value="mixed">Banglish / Mixed</option>
            </select>
            <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs">
              <option value="ALL">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search text or landmark..."
              className="aqua-elevated rounded-lg px-2.5 py-1.5 text-xs w-48"
            />
          </div>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="aqua-card rounded-xl p-3 text-xs">
          <div className="text-slate-400">Total Reports</div>
          <div className="text-xl font-bold mt-1">{data.reports.length}</div>
        </div>
        <div className="aqua-card rounded-xl p-3 text-xs">
          <div className="text-slate-400">Deduplicated Clusters</div>
          <div className="text-xl font-bold mt-1 text-cyan-400">{data.clusters.length}</div>
        </div>
        <div className="aqua-card rounded-xl p-3 text-xs">
          <div className="text-slate-400">Duplicate / Related Rate</div>
          <div className="text-xl font-bold mt-1 text-amber-400">
            {data.reports.length > 0
              ? Math.round(((data.reports.length - data.clusters.length) / data.reports.length) * 100)
              : 0}
            %
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 aqua-card rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
              <tr>
                <th className="p-2.5">Report ID</th>
                <th className="p-2.5">Original Complaint (UTF-8)</th>
                <th className="p-2.5">Lang</th>
                <th className="p-2.5">Category</th>
                <th className="p-2.5">DMA / Landmark</th>
                <th className="p-2.5">Cluster / Dup</th>
                <th className="p-2.5">NLP Conf</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.map((r) => (
                <tr key={r.report_id} onClick={() => setSelectedReport(r)} className="hover:bg-blue-500/10 cursor-pointer">
                  <td className="p-2.5 font-mono font-bold text-cyan-400">{r.report_id}</td>
                  <td className="p-2.5 max-w-xs truncate">{r.text}</td>
                  <td className="p-2.5 uppercase">{r.language}</td>
                  <td className="p-2.5">{r.detected_category}</td>
                  <td className="p-2.5">{r.resolved_dma_id ?? 'Ambiguous'} ({r.landmark ?? '--'})</td>
                  <td className="p-2.5 text-[11px]">{r.duplicate_of ? `dup:${r.duplicate_of}` : r.cluster_id ?? 'unique'}</td>
                  <td className="p-2.5 font-mono">{Math.round(r.nlp_confidence * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="aqua-card rounded-xl p-4 space-y-3 text-xs">
          <h3 className="text-sm font-bold">Complaint Inspector &amp; Clusters</h3>
          {selectedReport ? (
            <div className="aqua-elevated rounded-lg p-3 space-y-1.5">
              <div className="font-bold text-cyan-400">{selectedReport.report_id} • {selectedReport.channel}</div>
              <div><b>Original:</b> {selectedReport.text}</div>
              <div><b>Normalized:</b> {selectedReport.normalized_text}</div>
              <div><b>Resolution:</b> {selectedReport.resolved_dma_id ?? 'Flagged'} via {selectedReport.resolution_method}</div>
              <div><b>Cluster:</b> {selectedReport.cluster_id ?? 'N/A'}</div>
              <div><b>Timestamp:</b> {selectedReport.ts}</div>
            </div>
          ) : (
            <p className="text-slate-400">Select any report row to inspect normalization and TF-IDF cluster linkage.</p>
          )}

          <div className="space-y-1.5 pt-2">
            <div className="font-bold text-slate-300">Active Time-Window Clusters</div>
            {data.clusters.map((cl) => (
              <div key={cl.cluster_id} className="aqua-elevated rounded-lg p-2 flex justify-between">
                <div>
                  <b>{cl.cluster_id}</b> ({cl.dma_id}) — {cl.category}
                  <div className="text-[10px] text-slate-400">{cl.channels.join(', ')}</div>
                </div>
                <span className="font-bold text-cyan-400">{cl.report_count} rpts</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function GeographicIntelligencePage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const { selectedDmaId, setSelectedDmaId } = useAppStore();
  const [riskFilter, setRiskFilter] = useState('ALL');
  const { data: mapData, isLoading } = useQuery({
    queryKey: ['geo-map', snapshot?.snapshot_id],
    queryFn: () => apiFetch<Parameters<typeof DmaLeafletMap>[0]['data']>('/api/map'),
  });

  if (isLoading || !mapData || !snapshot) return <LoadingSkeleton rows={5} />;
  const selected = snapshot.queue.find((q) => q.dma.dma_id === selectedDmaId) ?? snapshot.queue[0];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Geographic Intelligence (React Leaflet)"
        subtitle="Supplied DMA polygons, critical infrastructure, citizen reports, and telemetry health overlay"
        actions={
          <select value={riskFilter} onChange={(e) => setRiskFilter(e.target.value)} className="aqua-elevated rounded-lg px-3 py-1.5 text-xs">
            <option value="ALL">All Risk Categories</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="HIGH">HIGH</option>
            <option value="VERIFY_FIRST">VERIFY_FIRST</option>
            <option value="ARTIFACT_REVIEW">ARTIFACT_REVIEW</option>
            <option value="LOW">LOW</option>
          </select>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 aqua-card rounded-xl p-3">
          <DmaLeafletMap
            data={mapData}
            selectedDmaId={selected?.dma.dma_id ?? selectedDmaId}
            onSelectDma={setSelectedDmaId}
            height="560px"
            riskFilter={riskFilter}
          />
        </div>

        <div className="aqua-card rounded-xl p-4 space-y-3 text-xs">
          <h3 className="text-sm font-bold">Selected Area Intelligence</h3>
          {selected && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm">{selected.dma.dma_id}</span>
                <RiskBadge category={selected.risk_category} />
              </div>
              <div className="text-slate-400">{selected.dma.name} • Zone {selected.dma.zone_code}</div>
              <ConfidenceBadge confidence={selected.confidence} label={selected.confidence_label} />
              <div className="aqua-elevated rounded-lg p-3 space-y-1">
                <div>Night Flow: <b>{selected.roles.temporal.current_value} kL/h</b> ({selected.roles.temporal.deviation_percent >= 0 ? '+' : ''}{selected.roles.temporal.deviation_percent}%)</div>
                <div>Apparent Loss: <b>{selected.roles.temporal.apparent_loss_kl_day} kL/day</b></div>
                <div>Feed Status: <b>{selected.roles.hydraulic.feed_status.toUpperCase()}</b></div>
                <div>Complaints: <b>{selected.roles.citizen.raw_reports}</b> ({selected.roles.citizen.unique_reports} unique)</div>
                <div>Open Work Orders: <b>{selected.roles.hydraulic.open_work_orders}</b></div>
              </div>
              <div className="aqua-elevated rounded-lg p-3 space-y-1">
                <div className="font-bold text-cyan-400">Findings</div>
                {selected.explanation.supporting_intelligence.map((s, i) => (
                  <div key={i}>• {s}</div>
                ))}
              </div>
              <div className="text-[11px] text-slate-400">
                Note: Polygon boundaries are shown for the 2 DMAs supplied in dma_boundaries.geojson; the remaining 6 DMAs are plotted at their master centroids without fabricated polygons.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function CrewManagementPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const qc = useQueryClient();
  const { pushToast } = useAppStore();
  const [caseId, setCaseId] = useState('');
  const [crewId, setCrewId] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const { data: crewsData, isLoading } = useQuery({
    queryKey: ['crews-full'],
    queryFn: () => apiFetch<{ eval_ts: string; crews: Crew[] }>('/api/crews'),
  });
  const { data: casesData } = useQuery({
    queryKey: ['cases-for-crew'],
    queryFn: () => apiFetch<{ cases: OperatorCase[] }>('/api/cases'),
  });

  const assignMut = useMutation({
    mutationFn: () => apiFetch('/api/crews/assign', { method: 'POST', body: JSON.stringify({ case_id: caseId, crew_id: crewId }) }),
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Crew Assigned', description: `Human-confirmed assignment of ${crewId} to ${caseId}`, tone: 'success' });
    },
    onError: (err) => pushToast({ title: 'Assignment Failed', description: (err as Error).message, tone: 'error' }),
  });

  if (isLoading || !crewsData) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Crew Management & Shift Constraints"
        subtitle={`Shift capacity evaluated at ${crewsData.eval_ts} — human confirmation required for all assignments`}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {crewsData.crews.map((c) => {
          const assignedCount = (casesData?.cases ?? []).filter((cs) => cs.assigned_crew_id === c.crew_id && cs.status !== 'CLOSED').length;
          return (
            <div key={c.crew_id} className="aqua-card rounded-xl p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-sm">{c.crew_id}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    c.status === 'available'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : c.status === 'busy'
                      ? 'bg-amber-500/15 text-amber-400'
                      : 'bg-slate-600/30 text-slate-400'
                  }`}
                >
                  {c.status}
                </span>
              </div>
              <div className="font-semibold">{c.crew_name}</div>
              <div className="text-slate-400">Skill: {c.crew_type} • Shift: {c.shift} • Zone: {c.base_zone_code ?? 'Any'}</div>
              <div className="text-[11px] text-slate-400">
                Capacity: {assignedCount} / {c.max_jobs_per_shift} active job(s)
              </div>
            </div>
          );
        })}
      </div>

      <div className="aqua-card rounded-xl p-4 space-y-3 text-xs">
        <h3 className="text-sm font-bold">Human-Confirmed Crew Assignment</h3>
        <div className="flex flex-wrap gap-3 items-center">
          <select value={caseId} onChange={(e) => setCaseId(e.target.value)} className="aqua-elevated rounded-lg px-3 py-2">
            <option value="">Select Case...</option>
            {(casesData?.cases ?? []).map((cs) => (
              <option key={cs.case_id} value={cs.case_id}>{cs.case_id} ({cs.dma_id} • {cs.status})</option>
            ))}
          </select>
          <select value={crewId} onChange={(e) => setCrewId(e.target.value)} className="aqua-elevated rounded-lg px-3 py-2">
            <option value="">Select Crew...</option>
            {crewsData.crews.map((c) => (
              <option key={c.crew_id} value={c.crew_id}>{c.crew_id} — {c.crew_name} ({c.status})</option>
            ))}
          </select>
          <button
            disabled={!caseId || !crewId || assignMut.isPending}
            onClick={() => setConfirmOpen(true)}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-semibold"
          >
            Confirm Assignment
          </button>
        </div>
        {snapshot && (
          <div className="text-[11px] text-slate-400">
            Active recommendation: Rank #1 {snapshot.queue[0]?.dma.dma_id} → {snapshot.queue[0]?.crew_plan.constraint_note}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Human-Approved Crew Assignment"
        message={`Assign ${crewId} to case ${caseId}? AQUASENSE never auto-dispatches crews; this records your explicit operator confirmation in the audit log.`}
        confirmLabel="Authorize Assignment"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          assignMut.mutate();
        }}
      />
    </div>
  );
}

export function WorkOrdersPage() {
  const qc = useQueryClient();
  const { pushToast } = useAppStore();
  const { data, isLoading } = useQuery({
    queryKey: ['work-orders'],
    queryFn: () => apiFetch<{ work_orders: WorkOrder[] }>('/api/work-orders'),
  });

  const updMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiFetch(`/api/work-orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => {
      qc.invalidateQueries();
      pushToast({ title: 'Work Order Updated', tone: 'success' });
    },
    onError: (err) => pushToast({ title: 'Update Failed', description: (err as Error).message, tone: 'error' }),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <PageHeader title="Work Orders" subtitle="Utility maintenance orders synced with operator cases and Scenario E updates" />
      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-3">WO ID</th>
              <th className="p-3">DMA</th>
              <th className="p-3">Type</th>
              <th className="p-3">Status</th>
              <th className="p-3">Assignee</th>
              <th className="p-3">SLA Remaining</th>
              <th className="p-3">Notes / Resolution</th>
              <th className="p-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {data.work_orders.map((w) => (
              <tr key={w.wo_id}>
                <td className="p-3 font-mono font-bold text-cyan-400">{w.wo_id}</td>
                <td className="p-3 font-semibold">{w.dma_id}</td>
                <td className="p-3">{w.type}</td>
                <td className="p-3 uppercase font-semibold">{w.status}</td>
                <td className="p-3">{w.assignee_role ?? 'unassigned'}</td>
                <td className="p-3 font-mono">{w.sla_hours_remaining ?? '--'}h</td>
                <td className="p-3 text-[11px] text-slate-400">{w.resolution_code ? `${w.resolution_code}: ${w.notes ?? ''}` : w.notes ?? '--'}</td>
                <td className="p-3">
                  <select
                    value={w.status}
                    onChange={(e) => updMut.mutate({ id: w.wo_id, status: e.target.value })}
                    className="aqua-elevated rounded px-2 py-1 text-[11px]"
                  >
                    <option value="open">open</option>
                    <option value="assigned">assigned</option>
                    <option value="in_progress">in_progress</option>
                    <option value="escalated">escalated</option>
                    <option value="closed">closed</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
