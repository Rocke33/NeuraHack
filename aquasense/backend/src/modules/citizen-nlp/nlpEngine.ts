import type { CitizenNLPRoleOutput, CitizenReport, FusionPolicySettings, LandmarkEntry } from '../../types/domain.js';

const CANONICAL_TERMS: Record<string, string> = {
  pani: 'water',
  paani: 'water',
  জল: 'water',
  পানি: 'water',
  chap: 'pressure',
  chaap: 'pressure',
  চাপ: 'pressure',
  kom: 'low',
  কম: 'low',
  একদম: 'very',
  খুব: 'very',
  nei: 'no_water',
  nai: 'no_water',
  নেই: 'no_water',
  আসে: 'no_water',
  না: 'not',
  trickle: 'low',
  dry: 'no_water',
  leak: 'leak',
  লিক: 'leak',
  beribadh: 'beribadh',
  beribandh: 'beribadh',
  বেড়িবাঁধ: 'beribadh',
  বেড়িবাধ: 'beribadh',
  বেড়িবাঁধ: 'beribadh',
  বেড়িবাধ: 'beribadh',
  mohammadpur: 'mohammadpur',
  মোহাম্মদপুর: 'mohammadpur',
  dhanmondi: 'dhanmondi',
  dhanmandi: 'dhanmondi',
  ধানমন্ডি: 'dhanmondi',
  mirpur: 'mirpur',
  মিরপুর: 'mirpur',
  '২৭': '27',
  '১০': '10',
  '১২': '12',
};

const AMBIGUOUS_BROAD = new Set(['mirpur', 'মিরপুর', 'dhaka', 'ঢাকা']);

export function normalizeReportText(text: string): string {
  const cleaned = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[-_/.,!?;:()[\]{}"']+/g, ' ');
  return cleaned
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => CANONICAL_TERMS[tok] ?? tok)
    .join(' ');
}

export function classifyComplaintCategory(normText: string): string {
  if (normText.includes('no_water') || normText.includes('no water')) return 'No water supply';
  if (normText.includes('leak') || normText.includes('pipe burst') || normText.includes('ফুটো')) return 'Suspected leakage';
  if (normText.includes('damage') || normText.includes('broken')) return 'Pipeline damage';
  if (normText.includes('overflow') || normText.includes('জলাবদ্ধতা')) return 'Water overflow';
  if (normText.includes('dirty') || normText.includes('smell') || normText.includes('ময়লা')) return 'Water quality concern';
  if (normText.includes('pressure') || normText.includes('low')) return 'Low pressure';
  return 'Other';
}

function extractNgrams(normText: string): string[] {
  const words = normText.split(/\s+/).filter(Boolean);
  const grams = [...words];
  const compact = normText.replace(/\s+/g, '_');
  for (const n of [3, 4]) {
    if (compact.length >= n) {
      for (let i = 0; i <= compact.length - n; i++) {
        grams.push(`c${n}:${compact.slice(i, i + n)}`);
      }
    }
  }
  return grams;
}

function buildTfIdf(docs: string[]): Array<Map<string, number>> {
  const n = docs.length;
  if (n === 0) return [];
  const tokenized = docs.map(extractNgrams);
  const df = new Map<string, number>();
  for (const toks of tokenized) {
    for (const tok of new Set(toks)) {
      df.set(tok, (df.get(tok) ?? 0) + 1);
    }
  }
  return tokenized.map((toks) => {
    const tf = new Map<string, number>();
    for (const tok of toks) tf.set(tok, (tf.get(tok) ?? 0) + 1);
    const vec = new Map<string, number>();
    let normSq = 0;
    const total = Math.max(1, toks.length);
    for (const [tok, cnt] of tf.entries()) {
      const idf = Math.log((1 + n) / (1 + (df.get(tok) ?? 0))) + 1;
      const w = (cnt / total) * idf;
      vec.set(tok, w);
      normSq += w * w;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (const [tok, w] of vec.entries()) vec.set(tok, w / norm);
    return vec;
  });
}

function cosineSim(a: Map<string, number>, b: Map<string, number>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let sum = 0;
  for (const [k, v] of small.entries()) {
    sum += v * (large.get(k) ?? 0);
  }
  return sum;
}

export function resolveReportLocation(
  report: Pick<CitizenReport, 'report_id' | 'dma_id_hint' | 'landmark' | 'text'>,
  landmarks: LandmarkEntry[]
): { dmaId: string | null; method: string; confidence: number; ambiguous: boolean } {
  if (report.dma_id_hint) {
    return { dmaId: report.dma_id_hint, method: 'dma_id_hint', confidence: 0.95, ambiguous: false };
  }
  const haystack = `${report.landmark ?? ''} ${report.text}`.normalize('NFC').toLowerCase();
  const matched = new Set<string>();
  const names: string[] = [];

  for (const lm of landmarks) {
    const aliases = lm.aliases
      .split('|')
      .map((a) => a.trim().normalize('NFC').toLowerCase())
      .filter(Boolean);
    if (aliases.some((alias) => haystack.includes(alias))) {
      matched.add(lm.dma_id);
      names.push(lm.landmark);
    }
  }

  if (matched.size === 1) {
    return { dmaId: [...matched][0], method: `gazetteer:${names[0]}`, confidence: 0.82, ambiguous: false };
  }
  const tokens = haystack.split(/\s+/);
  if (matched.size > 1 || tokens.some((t) => AMBIGUOUS_BROAD.has(t))) {
    return { dmaId: null, method: 'ambiguous_flagged', confidence: 0.25, ambiguous: true };
  }
  return { dmaId: null, method: 'unresolved_flagged', confidence: 0.2, ambiguous: true };
}

export interface NLPBatchSummary {
  byDma: Map<string, CitizenNLPRoleOutput>;
  enrichedReports: CitizenReport[];
  clusters: Array<{
    cluster_id: string;
    dma_id: string | null;
    representative_id: string;
    category: string;
    report_count: number;
    first_ts: string;
    last_ts: string;
    channels: string[];
  }>;
}

export function evaluateCitizenNLP(
  evalTs: string,
  reports: CitizenReport[],
  landmarks: LandmarkEntry[],
  dmaIds: string[],
  settings: FusionPolicySettings,
  disabled: boolean
): NLPBatchSummary {
  const byDma = new Map<string, CitizenNLPRoleOutput>();
  if (disabled) {
    for (const dmaId of dmaIds) {
      byDma.set(dmaId, {
        role: 'citizen_nlp',
        dma_id: dmaId,
        status: 'unavailable',
        score: 0,
        unique_reports: 0,
        duplicate_reports: 0,
        raw_reports: 0,
        recent_6h_reports: 0,
        complaint_categories: {},
        language_distribution: {},
        channel_distribution: {},
        cluster_detected: false,
        severity: 'low',
        ambiguous_flagged_count: 0,
        evidence: ['Citizen NLP engine unavailable (degraded mode)'],
        confidence: 0,
      });
    }
    return { byDma, enrichedReports: reports, clusters: [] };
  }

  const evalMs = Date.parse(evalTs);
  const enriched: CitizenReport[] = reports.map((r) => {
    const norm = normalizeReportText(r.text);
    const cat = classifyComplaintCategory(norm);
    const loc = resolveReportLocation(r, landmarks);
    return {
      ...r,
      normalized_text: norm,
      detected_category: cat,
      resolved_dma_id: loc.dmaId,
      resolution_method: loc.method,
      nlp_confidence: loc.confidence,
    };
  });

  const ambiguousCount = enriched.filter((r) => r.resolution_method.endsWith('flagged')).length;
  const allClusters: NLPBatchSummary['clusters'] = [];

  for (const dmaId of dmaIds) {
    const dmaReports = enriched
      .filter((r) => r.resolved_dma_id === dmaId)
      .sort((a, b) => a.ts.localeCompare(b.ts));

    if (dmaReports.length === 0) {
      byDma.set(dmaId, {
        role: 'citizen_nlp',
        dma_id: dmaId,
        status: 'ok',
        score: 0,
        unique_reports: 0,
        duplicate_reports: 0,
        raw_reports: 0,
        recent_6h_reports: 0,
        complaint_categories: {},
        language_distribution: {},
        channel_distribution: {},
        cluster_detected: false,
        severity: 'low',
        ambiguous_flagged_count: ambiguousCount,
        evidence: ['No citizen reports mapped to DMA'],
        confidence: 0.75,
      });
      continue;
    }

    const recent6h = dmaReports.filter((r) => {
      const diff = evalMs - Date.parse(r.ts);
      return diff >= -3600000 && diff <= 6 * 3600 * 1000;
    });

    const vecs = buildTfIdf(dmaReports.map((r) => r.normalized_text));
    const clusters: number[][] = [];
    const idToIdx = new Map<string, number>();
    const assigned = new Map<number, number>();
    dmaReports.forEach((r, idx) => idToIdx.set(r.report_id, idx));

    for (let i = 0; i < dmaReports.length; i++) {
      const r = dmaReports[i];
      if (r.duplicate_of && idToIdx.has(r.duplicate_of)) {
        const rootIdx = idToIdx.get(r.duplicate_of)!;
        const cid = assigned.get(rootIdx);
        if (cid !== undefined) {
          clusters[cid].push(i);
          assigned.set(i, cid);
          continue;
        }
      }

      let placed = false;
      for (let c = 0; c < clusters.length; c++) {
        const repIdx = clusters[c][0];
        const diffH = Math.abs(Date.parse(r.ts) - Date.parse(dmaReports[repIdx].ts)) / 3600000;
        const sim = cosineSim(vecs[i], vecs[repIdx]);
        const threshold = r.channel === 'social' ? Math.max(0.24, settings.thresholds.duplicateSimilarity - 0.12) : settings.thresholds.duplicateSimilarity;
        if (diffH <= 3.0 && sim >= threshold) {
          clusters[c].push(i);
          assigned.set(i, c);
          placed = true;
          break;
        }
      }
      if (!placed) {
        assigned.set(i, clusters.length);
        clusters.push([i]);
      }
    }

    clusters.forEach((members, idx) => {
      const clusterId = `CLU-${dmaId.slice(-3)}-${idx + 1}`;
      const rep = dmaReports[members[0]];
      const chs = [...new Set(members.map((m) => dmaReports[m].channel))];
      members.forEach((m) => {
        dmaReports[m].cluster_id = clusterId;
      });
      allClusters.push({
        cluster_id: clusterId,
        dma_id: dmaId,
        representative_id: rep.report_id,
        category: rep.detected_category,
        report_count: members.length,
        first_ts: dmaReports[members[0]].ts,
        last_ts: dmaReports[members[members.length - 1]].ts,
        channels: chs,
      });
    });

    const uniqueReports = clusters.length;
    const duplicateReports = dmaReports.length - uniqueReports;
    const categories: Record<string, number> = {};
    const langs: Record<string, number> = {};
    const channels: Record<string, number> = {};

    for (const r of dmaReports) {
      categories[r.detected_category] = (categories[r.detected_category] ?? 0) + 1;
      langs[r.language] = (langs[r.language] ?? 0) + 1;
      channels[r.channel] = (channels[r.channel] ?? 0) + 1;
    }

    const nonSocial = Object.keys(channels).filter((ch) => ch !== 'social').length;
    const diversityMult = Math.min(1.25, 0.70 + 0.25 * nonSocial);
    const effectiveClusters = clusters.reduce((acc, m) => acc + 1 + 0.25 * Math.log1p(m.length - 1), 0);
    const recencyBoost = Math.min(1, recent6h.length / 5) * 0.25;
    const score = Math.min(1, ((effectiveClusters * diversityMult) / 4.5) * 0.75 + recencyBoost);

    const severity: CitizenNLPRoleOutput['severity'] = score >= 0.65 ? 'high' : score >= 0.35 ? 'medium' : 'low';
    const evidence = [
      `${dmaReports.length} total report(s) deduplicated via TF-IDF + time clustering into ${uniqueReports} unique cluster(s) (${duplicateReports} duplicate/related)`,
      `Channels: ${Object.entries(channels).map(([k, v]) => `${k}=${v}`).join(', ')}; Languages: ${Object.entries(langs).map(([k, v]) => `${k}=${v}`).join(', ')}`,
    ];
    if (recent6h.length > 0) evidence.push(`${recent6h.length} report(s) arrived within the last 6 hours`);

    byDma.set(dmaId, {
      role: 'citizen_nlp',
      dma_id: dmaId,
      status: 'ok',
      score: Math.round(score * 10000) / 10000,
      unique_reports: uniqueReports,
      duplicate_reports: duplicateReports,
      raw_reports: dmaReports.length,
      recent_6h_reports: recent6h.length,
      complaint_categories: categories,
      language_distribution: langs,
      channel_distribution: channels,
      cluster_detected: uniqueReports >= 2 || duplicateReports >= 2,
      severity,
      ambiguous_flagged_count: ambiguousCount,
      evidence,
      confidence: Math.round(Math.min(0.92, 0.65 + 0.1 * nonSocial) * 100) / 100,
    });
  }

  return { byDma, enrichedReports: enriched, clusters: allClusters };
}
