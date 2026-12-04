import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Plus } from 'lucide-react';
import { LoadingSkeleton, PageHeader, RiskBadge, ConfirmDialog } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { Crew, OperatorCase, PrioritySnapshot } from '../types/api';

const CASE_STATUSES = [
  'NEW',
  'ACKNOWLEDGED',
  'ASSIGNED',
  'INVESTIGATING',
  'ESCALATED',
  'ON_HOLD',
  'RESOLVED',
  'REOPENED',
  'CLOSED',
] as const;

export function CaseManagementPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast, userRole } = useAppStore();
  const [dmaId, setDmaId] = useState('DMA-GUL-014');
  const [owner, setOwner] = useState('crew_lead_night');
  const [notes, setNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['cases-list'],
    queryFn: () => apiFetch<{ cases: OperatorCase[] }>('/api/cases'),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch<{ case: OperatorCase }>('/api/cases', {
        method: 'POST',
        body: JSON.stringify({ dma_id: dmaId, owner, notes: notes || undefined, actor: userRole }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries();
      pushToast({ title: 'Case Created', description: res.case.case_id, tone: 'success' });
      navigate(`/cases/${res.case.case_id}`);
    },
    onError: (err) => pushToast({ title: 'Create Failed', description: (err as Error).message, tone: 'error' }),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Case Management & Investigation Ownership"
        subtitle="Track ownership, SLA deadlines, field verification steps, and immutable audit trails"
      />

      <div className="aqua-card rounded-xl p-4 space-y-2 text-xs">
        <div className="font-bold">Open New Investigation Case</div>
        <div className="flex flex-wrap gap-2 items-center">
          <select value={dmaId} onChange={(e) => setDmaId(e.target.value)} className="aqua-elevated rounded-lg px-2.5 py-1.5">
            {(snapshot?.queue ?? []).map((q) => (
              <option key={q.dma.dma_id} value={q.dma.dma_id}>{q.dma.dma_id} — {q.dma.name}</option>
            ))}
          </select>
          <input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Owner" className="aqua-elevated rounded-lg px-2.5 py-1.5" />
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Initial operator note..." className="aqua-elevated rounded-lg px-2.5 py-1.5 flex-1 min-w-[200px]" />
          <button
            onClick={() => createMut.mutate()}
            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Create Case
          </button>
        </div>
      </div>

      <div className="aqua-card rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="aqua-elevated text-[11px] uppercase text-slate-400">
            <tr>
              <th className="p-3">Case ID</th>
              <th className="p-3">DMA</th>
              <th className="p-3">Priority</th>
              <th className="p-3">Status</th>
              <th className="p-3">Owner</th>
              <th className="p-3">Crew</th>
              <th className="p-3">Next Step</th>
              <th className="p-3">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {data.cases.map((c) => (
              <tr
                key={c.case_id}
                onClick={() => navigate(`/cases/${c.case_id}`)}
                className="hover:bg-blue-500/10 cursor-pointer"
              >
                <td className="p-3 font-mono font-bold text-cyan-400">{c.case_id}</td>
                <td className="p-3 font-semibold">{c.dma_id}</td>
                <td className="p-3"><RiskBadge category={c.priority_tier} /></td>
                <td className="p-3 font-bold">{c.status}</td>
                <td className="p-3">{c.owner}</td>
                <td className="p-3">{c.assigned_crew_id ?? '--'}</td>
                <td className="p-3 max-w-xs truncate">{c.next_step}</td>
                <td className="p-3 text-[11px] text-slate-400">{c.updated_at}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CaseDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pushToast, userRole } = useAppStore();

  const { data, isLoading } = useQuery({
    queryKey: ['case-detail', id],
    queryFn: () => apiFetch<{ case: OperatorCase }>(`/api/cases/${id}`),
  });
  const { data: crewsData } = useQuery({
    queryKey: ['crews-case'],
    queryFn: () => apiFetch<{ crews: Crew[] }>('/api/crews'),
  });

  const [status, setStatus] = useState<string>('');
  const [owner, setOwner] = useState<string>('');
  const [crewId, setCrewId] = useState<string>('');
  const [nextStep, setNextStep] = useState<string>('');
  const [resCode, setResCode] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [pendingConfirm, setPendingConfirm] = useState<string | null>(null);

  const transMut = useMutation({
    mutationFn: (overrideStatus?: string) =>
      apiFetch(`/api/cases/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: overrideStatus || status || data?.case.status,
          owner: owner || data?.case.owner,
          assigned_crew_id: crewId !== '' ? crewId || null : data?.case.assigned_crew_id,
          next_step: nextStep || data?.case.next_step,
          resolution_code: resCode !== '' ? resCode || null : data?.case.resolution_code,
          notes: notes || `Updated by ${userRole}`,
          actor: userRole,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries();
      setNotes('');
      pushToast({ title: 'Case Updated', description: 'Audit record appended.', tone: 'success' });
    },
    onError: (err) => pushToast({ title: 'Transition Blocked', description: (err as Error).message, tone: 'error' }),
  });

  if (isLoading || !data) return <LoadingSkeleton rows={5} />;
  const c = data.case;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${c.case_id} — ${c.title}`}
        subtitle={`DMA: ${c.dma_id} • Linked WO: ${c.wo_id ?? 'None'} • Status: ${c.status} • Owner: ${c.owner}`}
        actions={
          <button onClick={() => navigate('/cases')} className="px-3 py-1.5 rounded-lg aqua-card text-xs font-semibold inline-flex items-center gap-1">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Cases
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="aqua-card rounded-xl p-4 space-y-3 text-xs">
          <div className="font-bold text-sm">Lifecycle Transition &amp; Assignment</div>
          <div className="flex flex-wrap gap-1.5">
            {['ACKNOWLEDGED', 'ASSIGNED', 'INVESTIGATING', 'ESCALATED', 'RESOLVED', 'CLOSED'].map((st) => (
              <button
                key={st}
                onClick={() => {
                  if (st === 'ESCALATED' || st === 'RESOLVED' || st === 'CLOSED') {
                    setPendingConfirm(st);
                  } else {
                    transMut.mutate(st);
                  }
                }}
                className="px-2.5 py-1 rounded-lg aqua-elevated hover:border-blue-500 text-[11px] font-semibold"
              >
                → {st}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-2">
            <label className="space-y-1">
              <span className="text-slate-400">Status</span>
              <select value={status || c.status} onChange={(e) => setStatus(e.target.value)} className="w-full aqua-elevated rounded-lg px-2.5 py-1.5">
                {CASE_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Owner</span>
              <input value={owner || c.owner} onChange={(e) => setOwner(e.target.value)} className="w-full aqua-elevated rounded-lg px-2.5 py-1.5" />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Assigned Crew</span>
              <select value={crewId !== '' ? crewId : c.assigned_crew_id ?? ''} onChange={(e) => setCrewId(e.target.value)} className="w-full aqua-elevated rounded-lg px-2.5 py-1.5">
                <option value="">Unassigned</option>
                {(crewsData?.crews ?? []).map((cr) => (
                  <option key={cr.crew_id} value={cr.crew_id}>{cr.crew_id} ({cr.status})</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Resolution Code</span>
              <input value={resCode !== '' ? resCode : c.resolution_code ?? ''} onChange={(e) => setResCode(e.target.value)} placeholder="e.g. leak_repaired" className="w-full aqua-elevated rounded-lg px-2.5 py-1.5" />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="text-slate-400">Next Step</span>
              <input value={nextStep || c.next_step} onChange={(e) => setNextStep(e.target.value)} className="w-full aqua-elevated rounded-lg px-2.5 py-1.5" />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="text-slate-400">Audit Note</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Document verification outcome or decision..." className="w-full aqua-elevated rounded-lg px-2.5 py-1.5" />
            </label>
          </div>
          <button
            onClick={() => transMut.mutate(undefined)}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold"
          >
            Save Transition &amp; Append Audit
          </button>
        </div>

        <div className="aqua-card rounded-xl p-4 space-y-3 text-xs">
          <div className="font-bold text-sm">Immutable Audit History ({c.audit_history.length})</div>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {[...c.audit_history].reverse().map((a, i) => (
              <div key={i} className="aqua-elevated rounded-lg p-2.5">
                <div className="flex justify-between font-bold">
                  <span className="text-cyan-400">{a.action}</span>
                  <span className="text-slate-400">{a.ts}</span>
                </div>
                <div className="mt-0.5">Actor: <b>{a.actor}</b> • {a.prev_value ?? 'init'} → <b>{a.new_value}</b></div>
                <div className="text-slate-400 mt-0.5">{a.notes}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={pendingConfirm !== null}
        title={`Confirm Case Transition → ${pendingConfirm}`}
        message={`Are you sure you want to transition ${c.case_id} (${c.dma_id}) to ${pendingConfirm} and record this in the immutable audit log?`}
        confirmLabel={`Confirm ${pendingConfirm}`}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const st = pendingConfirm!;
          setPendingConfirm(null);
          transMut.mutate(st);
        }}
      />
    </div>
  );
}
