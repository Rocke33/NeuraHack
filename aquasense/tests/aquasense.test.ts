import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../backend/src/server.js';
import { resolveReportLocation } from '../backend/src/modules/citizen-nlp/nlpEngine.js';
import { redactPII } from '../backend/src/middleware/logger.js';

test('1-4. Baseline CSV ingestion, schema validation, and invalid_ingest.csv rejection', () => {
  const { store, orchestrator } = buildApp({ ephemeralDb: true });
  assert.equal(store.dmas.size, 8);
  assert.equal(store.metrics.size, 232); // 17 original + 215 synthetic_baseline
  assert.equal(store.workOrders.get('WO-9100')?.assignee_role, null);

  const orig = [...store.metrics.values()].filter((m) => m.source === 'original').length;
  const synth = [...store.metrics.values()].filter((m) => m.source === 'synthetic_baseline').length;
  assert.equal(orig, 17);
  assert.equal(synth, 215);

  const invalidJob = orchestrator.ingest.runInvalidIngestTest();
  assert.equal(invalidJob.accepted_rows, 0);
  assert.equal(invalidJob.rejected_rows, 6);
  assert.ok(invalidJob.errors.some((e) => e.reason.includes('timestamp') || e.reason.includes('Invalid ISO-8601')));
  assert.ok(invalidJob.errors.some((e) => e.reason.includes('DMA-XXX-999')));
  store.close();
});

test('5-6. Bangla/Banglish NLP normalization, duplicate detection, and ambiguous landmark flagging', () => {
  const { store, orchestrator } = buildApp({ ephemeralDb: true });
  orchestrator.ingest.replayScenario('B', true);
  const snap = orchestrator.evaluatePriorities();
  const dhn = snap.queue.find((q) => q.dma.dma_id === 'DMA-DHN-003')!;

  assert.ok(dhn.roles.citizen.raw_reports >= 10);
  assert.ok(dhn.roles.citizen.duplicate_reports >= 4);
  assert.ok(dhn.roles.citizen.unique_reports < dhn.roles.citizen.raw_reports);

  const amb = resolveReportLocation(
    { report_id: 'R-AMB', dma_id_hint: null, landmark: 'Mirpur', text: 'Mirpur e pani kom' },
    store.landmarks
  );
  assert.equal(amb.dmaId, null);
  assert.equal(amb.ambiguous, true);
  store.close();
});

test('7-11. Billing artifact discrimination, anomaly roles, signal fusion, and Scenario B/C', () => {
  const { store, orchestrator } = buildApp({ ephemeralDb: true });

  // Scenario A: billing spike
  orchestrator.ingest.replayScenario('A', true);
  let snap = orchestrator.evaluatePriorities();
  const jtr = snap.queue.find((q) => q.dma.dma_id === 'DMA-JTR-002')!;
  assert.equal(jtr.roles.temporal.is_billing_artifact, true);
  assert.equal(jtr.risk_category, 'ARTIFACT_REVIEW');

  // Scenario B: report flood vs flat metrics
  orchestrator.ingest.replayScenario('B', true);
  snap = orchestrator.evaluatePriorities();
  const dhn = snap.queue.find((q) => q.dma.dma_id === 'DMA-DHN-003')!;
  assert.equal(dhn.risk_category, 'VERIFY_FIRST');
  assert.ok(dhn.confidence < 0.5);
  assert.ok(dhn.hydraulic_confidence <= 0.35);
  assert.equal(dhn.review_required, true);

  // Scenario C: stale & offline pressure feed
  orchestrator.ingest.replayScenario('C', true);
  snap = orchestrator.evaluatePriorities();
  const gul = snap.queue.find((q) => q.dma.dma_id === 'DMA-GUL-014')!;
  const mdp = snap.queue.find((q) => q.dma.dma_id === 'DMA-MDP-007')!;
  assert.equal(gul.is_degraded, true);
  assert.equal(mdp.is_degraded, true);
  assert.equal(gul.roles.temporal.observation_ts, '2025-12-01T00:00:00Z');
  assert.equal(gul.roles.temporal.overlay_ts, '2025-12-01T18:00:00Z');
  assert.ok(gul.confidence <= 0.55);
  assert.ok(mdp.confidence <= 0.5);

  // Duplicate overlay protection when resetFirst=false
  assert.throws(() => orchestrator.ingest.replayScenario('C', false), /DUPLICATE_SCENARIO/);

  // Scenario D: combined stress (leak + heat demand surge)
  orchestrator.ingest.replayScenario('D', true);
  snap = orchestrator.evaluatePriorities();
  const mdpD = snap.queue.find((q) => q.dma.dma_id === 'DMA-MDP-007')!;
  assert.equal(mdpD.roles.temporal.is_physical_leak, true);
  assert.equal(mdpD.roles.temporal.is_heat_surge, true);
  assert.ok(mdpD.roles.temporal.estimated_physical_loss_kl_day > 100);
  assert.ok(mdpD.roles.temporal.estimated_demand_surge_kl_day > 40);

  // Single-role outage graceful degradation
  store.resilience.disabledRoles = ['citizen_nlp'];
  store.bumpVersion();
  snap = orchestrator.evaluatePriorities();
  assert.ok(snap.queue[0].missing_signals.includes('citizen_nlp'));
  assert.equal(snap.queue[0].review_required, true);

  store.close();
});

test('12-17. Scenario E closure, case lifecycle, crew assignment, fallback ranker, and PII redaction', () => {
  const { store, orchestrator } = buildApp({ ephemeralDb: true });

  orchestrator.ingest.replayScenario('E', true);
  const snap = orchestrator.evaluatePriorities();
  assert.equal(store.workOrders.get('WO-8831')?.status, 'closed');
  assert.equal(store.workOrders.get('WO-8831')?.assignee_role, 'crew_lead_night');
  const gul = snap.queue.find((q) => q.dma.dma_id === 'DMA-GUL-014')!;
  assert.equal(gul.linked_case?.status, 'CLOSED');

  // Fallback mode
  store.resilience.fusionFallbackMode = true;
  store.bumpVersion();
  const fbSnap = orchestrator.evaluatePriorities();
  assert.ok(fbSnap.queue[0].review_required);
  assert.ok(fbSnap.queue[0].confidence <= 0.54);

  const redacted = redactPII('Contact +8801711223344 email test@wasa.org token=abc123');
  assert.ok(String(redacted).includes('[REDACTED_PHONE]'));
  assert.ok(String(redacted).includes('[REDACTED_EMAIL]'));
  store.close();
});

test('18-20. Full E2E HTTP pipeline: health, ingest -> roles -> fusion -> prioritize -> case -> crew -> DB outage', async () => {
  const { app, store } = buildApp({ ephemeralDb: true });
  await app.ready();

  try {
    // Health & ready & metrics
    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
    const healthJson = healthRes.json() as { status: string };
    assert.equal(healthJson.status, 'ok');

    const readyRes = await app.inject({ method: 'GET', url: '/ready' });
    assert.equal(readyRes.statusCode, 200);

    const metricsRes = await app.inject({ method: 'GET', url: '/metrics' });
    assert.equal(metricsRes.statusCode, 200);
    assert.ok(metricsRes.body.includes('aquasense_http_requests_total'));

    // Ingest new metric point
    const ingRes = await app.inject({
      method: 'POST',
      url: '/api/ingest/json',
      payload: {
        datasetType: 'dma_metrics',
        records: [
          {
            dma_id: 'DMA-BRD-005',
            ts: '2025-12-02T00:00:00Z',
            metered_consumption_kl: 378.0,
            night_flow_kl_h: 14.2,
            inflow_kl: 465.0,
            data_quality_flags: 'ok',
          },
        ],
      },
    });
    assert.equal(ingRes.statusCode, 200);

    // Check priorities updated
    const prioRes = await app.inject({ method: 'GET', url: '/api/priorities' });
    assert.equal(prioRes.statusCode, 200);
    const prioJson = prioRes.json() as {
      queue: Array<{ dma: { dma_id: string }; roles: { temporal: { is_physical_leak: boolean } } }>;
    };
    const brd = prioJson.queue.find((q) => q.dma.dma_id === 'DMA-BRD-005')!;
    assert.equal(brd.roles.temporal.is_physical_leak, true);

    // Create case -> assign crew -> transition -> audit history
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/cases',
      payload: { dma_id: 'DMA-BRD-005', owner: 'coordinator_night', notes: 'Investigate holdout spike' },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json() as { case: { case_id: string } };

    const assignRes = await app.inject({
      method: 'POST',
      url: '/api/crews/assign',
      payload: { case_id: created.case.case_id, crew_id: 'CREW-N1', actor: 'coordinator_night' },
    });
    assert.equal(assignRes.statusCode, 200);
    const assigned = assignRes.json() as { case: { assigned_crew_id: string; audit_history: unknown[] } };
    assert.equal(assigned.case.assigned_crew_id, 'CREW-N1');
    assert.ok(assigned.case.audit_history.length >= 2);

    // RBAC Read-only Observer cannot mutate
    const rbacRes = await app.inject({
      method: 'POST',
      url: '/api/cases',
      headers: { 'x-operator-role': 'Read-only Observer' },
      payload: { dma_id: 'DMA-BRD-005' },
    });
    assert.equal(rbacRes.statusCode, 403);

    // Duplicate scenario guard via HTTP -> 409
    await app.inject({ method: 'POST', url: '/api/scenarios/C/replay', payload: { reset_first: true } });
    const dupRes = await app.inject({ method: 'POST', url: '/api/scenarios/C/replay', payload: { reset_first: false } });
    assert.equal(dupRes.statusCode, 409);

    // DB outage simulation -> GET /api/priorities serves cached snapshot, POST returns 503
    await app.inject({
      method: 'POST',
      url: '/api/resilience',
      payload: { dbFaultReadonly: true },
    });

    const cachedPrioRes = await app.inject({ method: 'GET', url: '/api/priorities' });
    assert.equal(cachedPrioRes.statusCode, 200);
    const cachedPrio = cachedPrioRes.json() as { degraded_db_readonly: boolean };
    assert.equal(cachedPrio.degraded_db_readonly, true);

    const failWriteRes = await app.inject({
      method: 'POST',
      url: '/api/cases',
      payload: { dma_id: 'DMA-BRD-005' },
    });
    assert.equal(failWriteRes.statusCode, 503);
  } finally {
    await app.close();
    store.close();
  }
});
