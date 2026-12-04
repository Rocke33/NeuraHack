import { useMemo, useState } from 'react';
import { CircleMarker, MapContainer, Polygon, Popup, TileLayer, Tooltip } from 'react-leaflet';
import type { CitizenReport } from '../../types/api';

interface MapDma {
  dma_id: string;
  name: string;
  zone_code: string;
  centroid_lat: number;
  centroid_lon: number;
  priority_rank: number;
  final_risk_score: number;
  risk_category: string;
  confidence: number;
  is_degraded: boolean;
  feed_status: string;
  night_flow_kl_h: number;
  apparent_loss_kl_day: number;
  report_count: number;
  open_work_orders: number;
  pattern_summary: string;
  recommended_action: string;
}

interface MapPayload {
  boundaries: {
    type: string;
    features: Array<{
      properties: { dma_id: string; name: string };
      geometry: { coordinates: number[][][] };
    }>;
  };
  critical_sites: Array<{
    site_id: string;
    name: string;
    site_type: string;
    dma_id: string;
    lat: number;
    lon: number;
  }>;
  landmarks: Array<{
    landmark_id: string;
    landmark: string;
    dma_id: string;
    lat: number;
    lon: number;
  }>;
  reports: CitizenReport[];
  dmas: MapDma[];
}

function colorForCategory(cat: string): string {
  switch (cat) {
    case 'CRITICAL':
      return '#EF4444';
    case 'HIGH':
      return '#F97316';
    case 'VERIFY_FIRST':
    case 'MEDIUM':
      return '#F59E0B';
    case 'ARTIFACT_REVIEW':
      return '#8B5CF6';
    default:
      return '#10B981';
  }
}

export function DmaLeafletMap({
  data,
  selectedDmaId,
  onSelectDma,
  height = '440px',
  riskFilter = 'ALL',
}: {
  data: MapPayload;
  selectedDmaId: string;
  onSelectDma: (dmaId: string) => void;
  height?: string;
  riskFilter?: string;
}) {
  const [showPolygons, setShowPolygons] = useState(true);
  const [showSites, setShowSites] = useState(true);
  const [showReports, setShowReports] = useState(true);
  const [showLandmarks, setShowLandmarks] = useState(false);

  const dmaLookup = useMemo(() => {
    const m = new Map<string, MapDma>();
    data.dmas.forEach((d) => m.set(d.dma_id, d));
    return m;
  }, [data.dmas]);

  const filteredDmas = useMemo(
    () => (riskFilter === 'ALL' ? data.dmas : data.dmas.filter((d) => d.risk_category === riskFilter)),
    [data.dmas, riskFilter]
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showPolygons} onChange={(e) => setShowPolygons(e.target.checked)} />
            <span>DMA Boundaries ({data.boundaries.features?.length ?? 0})</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showSites} onChange={(e) => setShowSites(e.target.checked)} />
            <span>Critical Sites ({data.critical_sites.length})</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showReports} onChange={(e) => setShowReports(e.target.checked)} />
            <span>Citizen Reports</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={showLandmarks} onChange={(e) => setShowLandmarks(e.target.checked)} />
            <span>Gazetteer Landmarks</span>
          </label>
        </div>
        <div className="flex items-center gap-2.5 text-[10px]">
          <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />Critical</span>
          <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-orange-500 inline-block" />High</span>
          <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />Verify/Med</span>
          <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-violet-500 inline-block" />Artifact</span>
          <span className="inline-flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />Low</span>
        </div>
      </div>

      <div className="rounded-xl overflow-hidden border border-blue-500/25" style={{ height }}>
        <MapContainer center={[23.775, 90.39]} zoom={12} style={{ height: '100%', width: '100%' }}>
          <TileLayer
            attribution="&copy; OpenStreetMap"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {showPolygons &&
            data.boundaries.features?.map((feat) => {
              const dmaId = feat.properties.dma_id;
              const info = dmaLookup.get(dmaId);
              const color = colorForCategory(info?.risk_category ?? 'LOW');
              const positions = (feat.geometry.coordinates[0] ?? []).map(
                ([lon, lat]) => [lat, lon] as [number, number]
              );
              return (
                <Polygon
                  key={dmaId}
                  positions={positions}
                  pathOptions={{
                    color,
                    fillColor: color,
                    fillOpacity: dmaId === selectedDmaId ? 0.35 : 0.18,
                    weight: dmaId === selectedDmaId ? 3 : 2,
                    dashArray: info?.is_degraded ? '6 4' : undefined,
                  }}
                  eventHandlers={{ click: () => onSelectDma(dmaId) }}
                >
                  <Tooltip sticky>
                    {dmaId} — {feat.properties.name} ({info?.risk_category ?? 'N/A'})
                  </Tooltip>
                </Polygon>
              );
            })}

          {filteredDmas.map((d) => {
            const color = colorForCategory(d.risk_category);
            const selected = d.dma_id === selectedDmaId;
            return (
              <CircleMarker
                key={d.dma_id}
                center={[d.centroid_lat, d.centroid_lon]}
                radius={selected ? 13 : 10}
                pathOptions={{
                  color: selected ? '#ffffff' : d.is_degraded ? '#22D3EE' : '#0f172a',
                  weight: selected ? 3 : 2,
                  fillColor: color,
                  fillOpacity: 0.9,
                }}
                eventHandlers={{ click: () => onSelectDma(d.dma_id) }}
              >
                <Popup>
                  <div className="text-xs text-slate-900 space-y-1">
                    <div className="font-bold">#{d.priority_rank} {d.dma_id} — {d.name}</div>
                    <div>Risk: <b>{d.risk_category}</b> ({d.final_risk_score}) | Conf: {Math.round(d.confidence * 100)}%</div>
                    <div>Night Flow: {d.night_flow_kl_h} kL/h | Loss: {d.apparent_loss_kl_day} kL/day</div>
                    <div>Feed: {d.feed_status.toUpperCase()} | Reports: {d.report_count} | Open WOs: {d.open_work_orders}</div>
                    <div className="italic">{d.recommended_action}</div>
                  </div>
                </Popup>
                <Tooltip direction="top" offset={[0, -8]}>
                  #{d.priority_rank} {d.dma_id} ({d.final_risk_score})
                </Tooltip>
              </CircleMarker>
            );
          })}

          {showSites &&
            data.critical_sites.map((s) => (
              <CircleMarker
                key={s.site_id}
                center={[s.lat, s.lon]}
                radius={6}
                pathOptions={{ color: '#0f172a', weight: 1.5, fillColor: '#38BDF8', fillOpacity: 0.95 }}
              >
                <Tooltip>{s.site_type.toUpperCase()}: {s.name} ({s.dma_id})</Tooltip>
              </CircleMarker>
            ))}

          {showReports &&
            data.reports
              .filter((r) => r.lat !== null && r.lon !== null)
              .map((r) => (
                <CircleMarker
                  key={r.report_id}
                  center={[r.lat!, r.lon!]}
                  radius={4}
                  pathOptions={{ color: '#F59E0B', weight: 1, fillColor: '#FDE047', fillOpacity: 0.9 }}
                >
                  <Tooltip>{r.report_id} ({r.channel}): {r.text}</Tooltip>
                </CircleMarker>
              ))}

          {showLandmarks &&
            data.landmarks.map((lm) => (
              <CircleMarker
                key={lm.landmark_id}
                center={[lm.lat, lm.lon]}
                radius={5}
                pathOptions={{ color: '#A78BFA', weight: 1, fillColor: '#8B5CF6', fillOpacity: 0.85 }}
              >
                <Tooltip>Landmark: {lm.landmark} → {lm.dma_id}</Tooltip>
              </CircleMarker>
            ))}
        </MapContainer>
      </div>
    </div>
  );
}
