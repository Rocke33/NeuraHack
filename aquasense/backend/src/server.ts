import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  CORS_ORIGINS,
  FRONTEND_DIST_DIR,
  HOST,
  MODEL_VERSION,
  POLICY_VERSION,
  PORT,
} from './config/env.js';
import { AquaSenseStore } from './database/store.js';
import { getRecentLogs, logEvent } from './middleware/logger.js';
import { parseCsvText } from './modules/ingestion/ingestService.js';
import { MetricsService } from './modules/monitoring/metrics.js';
import { AquaSenseOrchestrator } from './modules/pipeline/orchestrator.js';
import type { CaseStatus } from './types/domain.js';

export function buildApp(options?: { ephemeralDb?: boolean }): {
  app: FastifyInstance;
  store: AquaSenseStore;
  orchestrator: AquaSenseOrchestrator;
  metrics: MetricsService;
} {
  const store = new AquaSenseStore({ ephemeral: options?.ephemeralDb });
  const metrics = new MetricsService();
  const orchestrator = new AquaSenseOrchestrator(store, metrics);

  const app = Fastify({ logger: false });
  app.register(cors, { origin: CORS_ORIGINS.includes('*') ? true : CORS_ORIGINS });

  app.addHook('onRequest', async (req, reply) => {
    (req as unknown as { _startMs: number })._startMs = performance.now();
    const roleHeader = String(req.headers['x-operator-role'] || '');
    if (
      roleHeader === 'Read-only Observer' &&
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      req.method !== 'OPTIONS'
    ) {
      reply.code(403).send({
        error: 'RBAC_FORBIDDEN: Read-only Observer cannot perform write operations.',
      });
    }
  });

  app.addHook('onResponse', async (req, reply) => {
    const start = (req as unknown as { _startMs?: number })._startMs ?? performance.now();
    const dur = performance.now() - start;
    const route = req.routeOptions?.url || req.url.split('?')[0];
    metrics.observe(req.method, route, reply.statusCode, dur);
  });

  // Health, Ready, Prometheus Metrics
  app.get('/health', async () => {
    const dbOk = await store.checkDbConnectivity();
    return {
      status: store.globalIngestStatus !== 'ok' || !dbOk ? 'degraded' : 'ok',
      db_connected: dbOk,
      db_mode: store.dbMode,
      model_version: MODEL_VERSION,
      policy_version: `${POLICY_VERSION}-cfg${store.settings.version}`,
      eval_ts: store.evalTs,
      global_ingest_status: store.globalIngestStatus,
      resilience: store.resilience,
    };
  });

  app.get('/ready', async (_req, reply) => {
    const ready = store.dmas.size > 0;
    if (!ready) reply.code(503);
    return { ready, dmas_loaded: store.dmas.size, metrics_rows: store.metrics.size };
  });

  app.get('/metrics', async (_req, reply) => {
    reply.type('text/plain; version=0.0.4; charset=utf-8');
    return metrics.toPrometheus();
  });

  // SSE Live Operations Stream
  app.get('/api/events/stream', async (req, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    reply.raw.write(`event: connected\ndata: ${JSON.stringify({ ts: new Date().toISOString(), eval_ts: store.evalTs })}\n\n`);
    metrics.addSseClient(reply);
    req.raw.on('close', () => metrics.removeSseClient(reply));
  });

  // Dashboard
  app.get('/api/dashboard/overview', async () => {
    const snap = orchestrator.evaluatePriorities();
    const trends = orchestrator.getDashboardTrends();
    return {
      kpis: snap.summary,
      eval_ts: snap.eval_ts,
      last_sync_at: snap.last_sync_at,
      global_ingest_status: snap.global_ingest_status,
      active_scenarios: snap.active_scenarios,
      degraded_db_readonly: snap.degraded_db_readonly,
      top_risk_dmas: snap.queue.slice(0, 5),
      recent_reports: [...store.reports.values()].slice(-8).reverse(),
      recent_work_orders: [...store.workOrders.values()],
      crews: [...store.crews.values()],
      trends: trends.dailyTrends,
      system_events: store.systemEvents.slice(0, 15),
    };
  });

  app.get('/api/dashboard/kpis', async () => orchestrator.evaluatePriorities().summary);
  app.get('/api/dashboard/trends', async () => orchestrator.getDashboardTrends());

  // DMAs
  app.get('/api/dmas', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      eval_ts: snap.eval_ts,
      dmas: snap.queue.map((q) => ({
        ...q.dma,
        priority_rank: q.priority_rank,
        final_risk_score: q.final_risk_score,
        risk_category: q.risk_category,
        confidence: q.confidence,
        is_degraded: q.is_degraded,
        feed_status: q.roles.hydraulic.feed_status,
        night_flow_kl_h: q.roles.temporal.current_value,
        baseline_night_flow_kl_h: q.roles.temporal.baseline_value,
        apparent_loss_kl_day: q.roles.temporal.apparent_loss_kl_day,
        open_work_orders: q.roles.hydraulic.open_work_orders,
        report_count: q.roles.citizen.raw_reports,
        last_observation_ts: q.roles.temporal.observation_ts,
        data_quality_flags: q.roles.temporal.data_quality_flags,
      })),
    };
  });

  app.get<{ Params: { id: string } }>('/api/dmas/:id', async (req, reply) => {
    const dmaId = req.params.id;
    const dma = store.dmas.get(dmaId);
    if (!dma) {
      reply.code(404);
      return { error: `DMA '${dmaId}' not found` };
    }
    const snap = orchestrator.evaluatePriorities();
    const item = snap.queue.find((q) => q.dma.dma_id === dmaId);
    return {
      dma,
      intelligence: item,
      metrics: store.getMetricsForDma(dmaId),
      pressure_events: [...store.pressureEvents.values()].filter((p) => p.dma_id === dmaId),
      sensor_status: store.sensorStatus.get(dmaId),
      reports: [...store.reports.values()].filter((r) => r.resolved_dma_id === dmaId || r.dma_id_hint === dmaId),
      work_orders: [...store.workOrders.values()].filter((w) => w.dma_id === dmaId),
      critical_sites: store.criticalSites.filter((s) => s.dma_id === dmaId),
      cases: [...store.cases.values()].filter((c) => c.dma_id === dmaId),
    };
  });

  app.get<{ Params: { id: string } }>('/api/dmas/:id/metrics', async (req, reply) => {
    if (!store.dmas.has(req.params.id)) {
      reply.code(404);
      return { error: 'DMA not found' };
    }
    return { dma_id: req.params.id, metrics: store.getMetricsForDma(req.params.id) };
  });

  app.get<{ Params: { id: string } }>('/api/dmas/:id/intelligence', async (req, reply) => {
    const snap = orchestrator.evaluatePriorities();
    const item = snap.queue.find((q) => q.dma.dma_id === req.params.id);
    if (!item) {
      reply.code(404);
      return { error: 'DMA not found' };
    }
    return item;
  });

  // Map / Geography
  app.get('/api/map', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      boundaries: store.boundariesGeoJson,
      critical_sites: store.criticalSites,
      landmarks: store.landmarks,
      reports: [...store.reports.values()],
      dmas: snap.queue.map((q) => ({
        ...q.dma,
        priority_rank: q.priority_rank,
        final_risk_score: q.final_risk_score,
        risk_category: q.risk_category,
        confidence: q.confidence,
        is_degraded: q.is_degraded,
        feed_status: q.roles.hydraulic.feed_status,
        night_flow_kl_h: q.roles.temporal.current_value,
        apparent_loss_kl_day: q.roles.temporal.apparent_loss_kl_day,
        report_count: q.roles.citizen.raw_reports,
        open_work_orders: q.roles.hydraulic.open_work_orders,
        pattern_summary: q.pattern_summary,
        recommended_action: q.recommended_action,
      })),
    };
  });

  // Intelligence & Fusion & Prioritization
  app.get('/api/intelligence/roles', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      eval_ts: snap.eval_ts,
      model_version: snap.model_version,
      roles: snap.queue.map((q) => ({
        dma_id: q.dma.dma_id,
        dma_name: q.dma.name,
        temporal: q.roles.temporal,
        hydraulic: q.roles.hydraulic,
        citizen: q.roles.citizen,
        impact: q.roles.impact,
      })),
    };
  });

  app.get('/api/intelligence/anomalies', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      anomalies: snap.queue.map((q) => q.roles.temporal),
    };
  });

  app.get('/api/intelligence/fusion', async () => orchestrator.evaluatePriorities());
  app.get('/api/intelligence/explanations', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      explanations: snap.queue.map((q) => ({
        priority_rank: q.priority_rank,
        dma_id: q.dma.dma_id,
        risk_category: q.risk_category,
        confidence: q.confidence,
        confidence_label: q.confidence_label,
        review_required: q.review_required,
        pattern_summary: q.pattern_summary,
        recommended_action: q.recommended_action,
        explanation: q.explanation,
      })),
    };
  });

  app.get('/api/intelligence/performance', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      model_version: snap.model_version,
      policy_version: snap.policy_version,
      holdout_validation: orchestrator.runHoldoutValidation(),
      confidence_distribution: snap.queue.map((q) => ({
        dma_id: q.dma.dma_id,
        confidence: q.confidence,
        confidence_label: q.confidence_label,
        risk_category: q.risk_category,
      })),
      resilience: snap.resilience,
    };
  });

  app.post('/api/intelligence/run', async () => {
    store.bumpVersion();
    return orchestrator.evaluatePriorities();
  });

  app.get('/api/priorities', async () => orchestrator.evaluatePriorities());
  app.post('/api/priorities/refresh', async () => {
    store.bumpVersion();
    return orchestrator.evaluatePriorities();
  });

  // Citizen Reports
  app.get('/api/reports', async () => {
    const snap = orchestrator.evaluatePriorities();
    return {
      reports: [...store.reports.values()].sort((a, b) => b.ts.localeCompare(a.ts)),
      clusters: snap.clusters,
      landmarks: store.landmarks,
    };
  });

  app.post<{ Body: { records?: Array<Record<string, unknown>> } }>('/api/reports/ingest', async (req, reply) => {
    try {
      const records = Array.isArray(req.body) ? req.body : req.body?.records ?? [];
      const job = orchestrator.ingest.ingestReportsRows(records, 'api_reports');
      const snap = orchestrator.evaluatePriorities();
      return { job, summary: snap.summary };
    } catch (err) {
      reply.code(503);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // Work Orders
  app.get('/api/work-orders', async () => ({
    work_orders: [...store.workOrders.values()],
  }));

  app.patch<{ Params: { id: string }; Body: { status?: string; notes?: string; resolution_code?: string } }>(
    '/api/work-orders/:id',
    async (req, reply) => {
      try {
        store.assertWritable();
        const wo = store.workOrders.get(req.params.id);
        if (!wo) {
          reply.code(404);
          return { error: 'Work order not found' };
        }
        if (req.body.status) wo.status = req.body.status as typeof wo.status;
        if (req.body.notes !== undefined) wo.notes = req.body.notes;
        if (req.body.resolution_code !== undefined) wo.resolution_code = req.body.resolution_code;
        store.bumpVersion();
        return { work_order: wo };
      } catch (err) {
        reply.code(503);
        return { error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  // Cases
  app.get('/api/cases', async () => ({
    cases: [...store.cases.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
  }));

  app.get<{ Params: { id: string } }>('/api/cases/:id', async (req, reply) => {
    const c = store.cases.get(req.params.id);
    if (!c) {
      reply.code(404);
      return { error: 'Case not found' };
    }
    return { case: c };
  });

  app.post<{
    Body: { dma_id: string; owner?: string; assigned_crew_id?: string | null; next_step?: string; notes?: string; actor?: string };
  }>('/api/cases', async (req, reply) => {
    try {
      const c = orchestrator.createCase(req.body);
      reply.code(201);
      return { case: c };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reply.code(msg.startsWith('DB_UNAVAILABLE') ? 503 : 400);
      return { error: msg };
    }
  });

  const makeTransitionHandler = (forcedStatus?: CaseStatus) => async (
    req: { params: { id: string }; body: Record<string, unknown> },
    reply: { code: (n: number) => void }
  ) => {
    try {
      const body = req.body ?? {};
      const c = orchestrator.transitionCase(req.params.id, {
        status: forcedStatus ?? (body.status as CaseStatus | undefined),
        owner: body.owner as string | undefined,
        assigned_crew_id: body.assigned_crew_id as string | null | undefined,
        next_step: body.next_step as string | undefined,
        resolution_code: body.resolution_code as string | null | undefined,
        notes: body.notes as string | undefined,
        actor: body.actor as string | undefined,
      });
      return { case: c, summary: orchestrator.evaluatePriorities().summary };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      reply.code(msg.startsWith('DB_UNAVAILABLE') ? 503 : msg.includes('not found') ? 404 : 400);
      return { error: msg };
    }
  };

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id', makeTransitionHandler());
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/assign', makeTransitionHandler('ASSIGNED'));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/acknowledge', makeTransitionHandler('ACKNOWLEDGED'));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/investigate', makeTransitionHandler('INVESTIGATING'));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/escalate', makeTransitionHandler('ESCALATED'));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/resolve', makeTransitionHandler('RESOLVED'));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/reopen', makeTransitionHandler('REOPENED'));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/cases/:id/close', makeTransitionHandler('CLOSED'));

  // Crews
  app.get('/api/crews', async () => ({
    eval_ts: store.evalTs,
    crews: [...store.crews.values()],
  }));

  app.get('/api/crews/availability', async () => ({
    eval_ts: store.evalTs,
    available: [...store.crews.values()].filter((c) => c.status === 'available'),
    busy: [...store.crews.values()].filter((c) => c.status === 'busy'),
    off_shift: [...store.crews.values()].filter((c) => c.status === 'off_shift'),
  }));

  app.post<{ Body: { case_id: string; crew_id: string; actor?: string; notes?: string } }>(
    '/api/crews/assign',
    async (req, reply) => {
      try {
        const c = orchestrator.transitionCase(req.body.case_id, {
          status: 'ASSIGNED',
          assigned_crew_id: req.body.crew_id,
          actor: req.body.actor ?? 'coordinator',
          notes: req.body.notes ?? `Assigned ${req.body.crew_id} with operator confirmation`,
        });
        return { case: c };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reply.code(msg.startsWith('DB_UNAVAILABLE') ? 503 : msg.startsWith('DUPLICATE_SCENARIO') ? 409 : 400);
        return { error: msg };
      }
    }
  );

  // Ingestion & Data Explorer
  app.post<{ Body: { datasetType: 'dma_metrics' | 'citizen_reports'; csvText: string; sourceName?: string; dryRun?: boolean } }>(
    '/api/ingest/csv',
    async (req, reply) => {
      try {
        const { datasetType, csvText, sourceName = 'upload.csv', dryRun = false } = req.body;
        const rows = parseCsvText(csvText);
        const job =
          datasetType === 'citizen_reports'
            ? orchestrator.ingest.ingestReportsRows(rows, sourceName, dryRun)
            : orchestrator.ingest.ingestMetricsRows(rows, sourceName, dryRun);
        return { job, preview: rows.slice(0, 15), summary: orchestrator.evaluatePriorities().summary };
      } catch (err) {
        reply.code(err instanceof Error && err.message.startsWith('DB_UNAVAILABLE') ? 503 : 400);
        return { error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  app.post<{ Body: { datasetType?: 'dma_metrics' | 'citizen_reports'; records: Array<Record<string, unknown>>; dryRun?: boolean } }>(
    '/api/ingest/json',
    async (req, reply) => {
      try {
        const datasetType = req.body.datasetType ?? 'dma_metrics';
        const job =
          datasetType === 'citizen_reports'
            ? orchestrator.ingest.ingestReportsRows(req.body.records ?? [], 'api_json', Boolean(req.body.dryRun))
            : orchestrator.ingest.ingestMetricsRows(req.body.records ?? [], 'api_json', Boolean(req.body.dryRun));
        return { job, summary: orchestrator.evaluatePriorities().summary };
      } catch (err) {
        reply.code(err instanceof Error && err.message.startsWith('DB_UNAVAILABLE') ? 503 : 400);
        return { error: err instanceof Error ? err.message : String(err) };
      }
    }
  );

  app.post('/api/ingest/test-invalid', async (_req, reply) => {
    try {
      const job = orchestrator.ingest.runInvalidIngestTest();
      return { job };
    } catch (err) {
      reply.code(503);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  app.get('/api/ingest/history', async () => ({
    jobs: store.ingestionJobs,
  }));

  app.get('/api/data/explorer', async () => ({
    dmas: [...store.dmas.values()],
    metrics: [...store.metrics.values()],
    reports: [...store.reports.values()],
    work_orders: [...store.workOrders.values()],
    pressure_events: [...store.pressureEvents.values()],
    critical_sites: store.criticalSites,
    crews: [...store.crews.values()],
    landmarks: store.landmarks,
  }));

  // Scenarios
  app.get('/api/scenarios', async () => ({
    active_scenarios: store.activeScenarios,
    history: store.scenarioReplays,
  }));

  app.get('/api/scenarios/history', async () => ({
    history: store.scenarioReplays,
  }));

  app.post<{ Params: { id: string }; Body?: { reset_first?: boolean } }>(
    '/api/scenarios/:id/replay',
    async (req, reply) => {
      try {
        const resetFirst = req.body?.reset_first ?? true;
        return orchestrator.replayScenarioWithDiff(req.params.id, resetFirst);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        reply.code(msg.startsWith('DB_UNAVAILABLE') ? 503 : msg.startsWith('DUPLICATE_SCENARIO') ? 409 : 400);
        return { error: msg };
      }
    }
  );

  app.post('/api/scenarios/reset', async (_req, reply) => {
    try {
      store.assertWritable();
      const summary = orchestrator.ingest.loadBaseline(true);
      const priorities = orchestrator.evaluatePriorities();
      return { reset: true, ingest_summary: summary, priorities };
    } catch (err) {
      reply.code(503);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // Resilience & Monitoring & Settings
  app.get('/api/monitoring/overview', async () => ({
    health: {
      db_connected: await store.checkDbConnectivity(),
      db_mode: store.dbMode,
      global_ingest_status: store.globalIngestStatus,
      resilience: store.resilience,
    },
    api_metrics: metrics.summary(),
    logs: getRecentLogs(60),
    system_events: store.systemEvents.slice(0, 50),
    sensor_status: [...store.sensorStatus.values()],
  }));

  app.get('/api/audit', async () => {
    const allAudits = [...store.cases.values()].flatMap((c) =>
      c.audit_history.map((a) => ({ case_id: c.case_id, dma_id: c.dma_id, ...a }))
    );
    allAudits.sort((a, b) => b.ts.localeCompare(a.ts));
    return {
      case_audits: allAudits,
      ingestion_jobs: store.ingestionJobs,
      system_events: store.systemEvents,
      settings_history: store.settingsHistory,
    };
  });

  app.get('/api/resilience', async () => store.resilience);
  app.post<{
    Body: { disabledRoles?: string[]; fusionFallbackMode?: boolean; dbFaultReadonly?: boolean };
  }>('/api/resilience', async (req) => {
    if (Array.isArray(req.body.disabledRoles)) {
      store.resilience.disabledRoles = req.body.disabledRoles;
    }
    if (typeof req.body.fusionFallbackMode === 'boolean') {
      store.resilience.fusionFallbackMode = req.body.fusionFallbackMode;
    }
    if (typeof req.body.dbFaultReadonly === 'boolean') {
      store.resilience.dbFaultReadonly = req.body.dbFaultReadonly;
    }
    store.bumpVersion();
    store.addSystemEvent('WARN', 'RESILIENCE_UPDATED', JSON.stringify(store.resilience));
    const priorities = orchestrator.evaluatePriorities();
    metrics.broadcast('resilience_update', store.resilience);
    return { resilience: store.resilience, priorities };
  });

  app.get('/api/settings', async () => ({
    settings: store.settings,
    history: store.settingsHistory,
  }));

  app.post<{ Body: Record<string, unknown> }>('/api/settings', async (req, reply) => {
    try {
      const updated = orchestrator.updateSettings(req.body as Record<string, never>, 'operator_admin');
      const priorities = orchestrator.evaluatePriorities();
      return { settings: updated, priorities };
    } catch (err) {
      reply.code(503);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  // Serve built React frontend in production if dist exists
  if (fs.existsSync(FRONTEND_DIST_DIR)) {
    app.register(fastifyStatic, {
      root: FRONTEND_DIST_DIR,
      prefix: '/',
      wildcard: false,
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/health') || req.url.startsWith('/metrics')) {
        reply.code(404).send({ error: 'Not found' });
      } else {
        reply.sendFile('index.html');
      }
    });
  }

  return { app, store, orchestrator, metrics };
}

if (process.argv[1] && process.argv[1].endsWith('server.ts') || process.argv[1]?.endsWith('server.js')) {
  const { app } = buildApp();
  app.listen({ port: PORT, host: HOST }).then(() => {
    logEvent('INFO', 'SERVER_STARTED', `AQUASENSE backend listening on http://${HOST}:${PORT}`);
    console.log(`AQUASENSE backend running at http://${HOST}:${PORT}`);
  });
}
