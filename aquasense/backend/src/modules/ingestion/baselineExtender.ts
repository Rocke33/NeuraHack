import type { DMAMetric } from '../../types/domain.js';

const DMA_BASELINES: Record<string, { metered: number; night_flow: number; inflow: number }> = {
  'DMA-GUL-014': { metered: 700.0, night_flow: 18.2, inflow: 735.0 },
  'DMA-DHN-003': { metered: 380.5, night_flow: 12.4, inflow: 390.5 },
  'DMA-MDP-007': { metered: 510.0, night_flow: 15.0, inflow: 520.0 },
  'DMA-JTR-002': { metered: 445.0, night_flow: 14.1, inflow: 460.0 },
  'DMA-UTT-011': { metered: 398.0, night_flow: 11.2, inflow: 405.0 },
  'DMA-BRD-005': { metered: 378.0, night_flow: 8.5, inflow: 400.0 },
  'DMA-MOT-012': { metered: 238.0, night_flow: 7.1, inflow: 250.0 },
  'DMA-MDP-019': { metered: 590.0, night_flow: 16.2, inflow: 600.0 },
};

// Deterministic Mulberry32 PRNG + Box-Muller Gaussian for repeatable 28-day baselines
function createRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = (mean = 0, std = 1) => {
    const u1 = Math.max(1e-7, next());
    const u2 = next();
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    return mean + std * z;
  };
  return { next, gauss };
}

/**
 * Generates synthetic 28-day baseline history (2025-11-03 through the day prior
 * to each DMA's earliest original metric row) while keeping every original row
 * completely unchanged. All generated rows are explicitly tagged source='synthetic_baseline'.
 */
export function generateExtendedHistory(originalRows: DMAMetric[], seed = 20260412): DMAMetric[] {
  const rng = createRng(seed);
  const earliestByDma = new Map<string, number>();

  for (const r of originalRows) {
    const ms = Date.parse(r.ts);
    const prev = earliestByDma.get(r.dma_id);
    if (prev === undefined || ms < prev) {
      earliestByDma.set(r.dma_id, ms);
    }
  }

  const startMs = Date.parse('2025-11-03T00:00:00Z');
  const dayMs = 86400 * 1000;
  const synthetic: DMAMetric[] = [];

  for (const [dmaId, base] of Object.entries(DMA_BASELINES)) {
    const cutoff = earliestByDma.get(dmaId) ?? Date.parse('2025-12-01T00:00:00Z');
    let cur = startMs;
    let dayIdx = 0;

    while (cur < cutoff) {
      const d = new Date(cur);
      const weekday = d.getUTCDay(); // 5=Fri, 6=Sat Dhaka weekend
      const weekendMult = weekday === 5 || weekday === 6 ? 1.015 : 0.995;
      const seasonal = 1.0 + 0.008 * Math.sin((2.0 * Math.PI * dayIdx) / 7.0);
      const demandMult = weekendMult * seasonal;

      const demandNoise = rng.gauss(0, 0.009);
      const metered = Math.round(base.metered * demandMult * (1.0 + demandNoise) * 10) / 10;
      const baseLoss = base.inflow - base.metered;
      const lossNoise = rng.gauss(0, Math.max(0.8, baseLoss * 0.04));
      const inflow = Math.round((metered + Math.max(2.0, baseLoss + lossNoise)) * 10) / 10;

      const nfNoise = rng.gauss(0, Math.max(0.12, base.night_flow * 0.015));
      const rawNf = Math.min(inflow / 24.0 - 0.5, Math.max(1.0, base.night_flow + nfNoise));
      const night_flow = Math.round(rawNf * 10) / 10;

      // Documented historical controlled anomaly/artifact example in synthetic history (Nov 15 billing batch in MOT)
      let flags: DMAMetric['data_quality_flags'] = ['ok'];
      let finalMetered = metered;
      let gtTag: string | null = null;
      if (dmaId === 'DMA-MOT-012' && dayIdx === 12) {
        finalMetered = Math.round(metered * 1.32 * 10) / 10;
        flags = ['billing_batch'];
        gtTag = 'synthetic_billing_batch_example';
      }

      synthetic.push({
        dma_id: dmaId,
        ts: d.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        metered_consumption_kl: finalMetered,
        night_flow_kl_h: night_flow,
        inflow_kl: inflow,
        data_quality_flags: flags,
        ground_truth_tag: gtTag,
        source: 'synthetic_baseline',
        overlay_ts: null,
      });

      cur += dayMs;
      dayIdx += 1;
    }
  }

  return [...synthetic, ...originalRows].sort((a, b) =>
    a.dma_id === b.dma_id ? a.ts.localeCompare(b.ts) : a.dma_id.localeCompare(b.dma_id)
  );
}
