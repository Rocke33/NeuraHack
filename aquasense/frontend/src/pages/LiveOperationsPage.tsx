import { useQuery } from '@tanstack/react-query';
import { Radio, RefreshCw } from 'lucide-react';
import { PageHeader, RiskBadge } from '../components/ui/Primitives';
import { apiFetch } from '../services/api';
import { useAppStore } from '../store/useAppStore';
import type { PrioritySnapshot } from '../types/api';

export function LiveOperationsPage({ snapshot }: { snapshot?: PrioritySnapshot }) {
  const { liveEvents } = useAppStore();
  const { data: mon, refetch } = useQuery({
    queryKey: ['monitoring-live'],
    queryFn: () =>
      apiFetch<{
        system_events: Array<{ ts: string; level: string; eventType: string; message: string }>;
        sensor_status: Array<{ dma_id: string; sensor_id: string; feed_status: string; last_live_at: string }>;
      }>('/api/monitoring/overview'),
    refetchInterval: 8000,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Live Operations & Activity Feed"
        subtitle="Real-time Server-Sent Events (SSE) stream, sensor degradation notices, and operational snapshots"
        actions={
          <button
            onClick={() => refetch()}
            className="px-3 py-1.5 rounded-lg aqua-card text-xs font-semibold inline-flex items-center gap-1.5 hover:border-blue-500/40"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh Snapshot
          </button>
        }
      />

      <div className="aqua-card rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs">
          <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
          <span>
            {snapshot?.global_ingest_status === 'ok'
              ? 'SSE live stream active. External SCADA batch snapshot anchored at '
              : 'Degraded ingest mode active. Displaying latest verified stored snapshot anchored at '}
            <b>{snapshot?.eval_ts ?? '--'}</b>.
          </span>
        </div>
        <span className="text-[11px] text-slate-400">No simulated external telemetry is fabricated.</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="aqua-card rounded-xl p-4 lg:col-span-2 space-y-2.5">
          <h3 className="text-sm font-bold">Operational &amp; SSE Event Stream</h3>
          <div className="space-y-2 max-h-[520px] overflow-y-auto">
            {liveEvents.map((ev, i) => (
              <div key={`sse-${i}`} className="rounded-lg p-2.5 bg-cyan-500/10 border border-cyan-500/30 text-xs">
                <div className="flex justify-between text-[11px]">
                  <span className="font-bold text-cyan-400">SSE • {ev.type}</span>
                  <span className="text-slate-400">{ev.ts}</span>
                </div>
                <div className="mt-0.5">{ev.summary}</div>
              </div>
            ))}
            {(mon?.system_events ?? []).map((ev, i) => (
              <div key={`sys-${i}`} className="aqua-elevated rounded-lg p-2.5 text-xs">
                <div className="flex justify-between text-[11px]">
                  <span className="font-bold text-blue-400">{ev.eventType}</span>
                  <span className="text-slate-400">{ev.ts}</span>
                </div>
                <div className="mt-0.5 text-slate-300">{ev.message}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="aqua-card rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold">Sensor Feed Freshness</h3>
          <div className="space-y-2">
            {(mon?.sensor_status ?? []).map((s) => (
              <div key={s.dma_id} className="aqua-elevated rounded-lg p-2.5 text-xs flex items-center justify-between">
                <div>
                  <div className="font-bold">{s.dma_id}</div>
                  <div className="text-[11px] text-slate-400">{s.sensor_id} • {s.last_live_at}</div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    s.feed_status === 'live'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : s.feed_status === 'stale'
                      ? 'bg-amber-500/15 text-amber-400'
                      : 'bg-red-500/15 text-red-400'
                  }`}
                >
                  {s.feed_status}
                </span>
              </div>
            ))}
          </div>

          <h3 className="text-sm font-bold pt-2">Current Priority Snapshot</h3>
          <div className="space-y-1.5">
            {(snapshot?.queue ?? []).slice(0, 4).map((q) => (
              <div key={q.dma.dma_id} className="aqua-elevated rounded-lg p-2 text-xs flex items-center justify-between">
                <span>#{q.priority_rank} {q.dma.dma_id}</span>
                <RiskBadge category={q.risk_category} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
