const state = {
  priorities: null,
  mapData: null,
  crews: [],
  selectedDmaId: "DMA-GUL-014",
  lang: "en",
  dmaDetail: null,
};

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function showBanner(msg) {
  const el = document.getElementById("alert-banner");
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
}

function switchTab(tabName) {
  document.querySelectorAll(".tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  if (tabName === "map") renderMap();
  if (tabName === "timeseries") loadDmaDetail(state.selectedDmaId);
  if (tabName === "resilience") refreshObservability();
}

function setLang(lang) {
  state.lang = lang;
  document.getElementById("btn-lang-en").classList.toggle("active", lang === "en");
  document.getElementById("btn-lang-bn").classList.toggle("active", lang === "bn");
  renderInspector();
}

async function refreshAll() {
  try {
    const [prio, mapData, crewsData] = await Promise.all([
      api("/api/v1/priorities"),
      api("/api/v1/map"),
      api("/api/v1/crews"),
    ]);
    state.priorities = prio;
    state.mapData = mapData;
    state.crews = crewsData.crews || [];

    if (prio.queue.length && !prio.queue.find((q) => q.dma.dma_id === state.selectedDmaId)) {
      state.selectedDmaId = prio.queue[0].dma.dma_id;
    }

    renderHeaderAndKpis();
    renderQueue();
    renderInspector();
    renderMap();
    syncResilienceCheckboxes();
    await loadDmaDetail(state.selectedDmaId);
    await refreshObservability();
  } catch (err) {
    showBanner(`Error refreshing platform state: ${err.message}`);
  }
}

function renderHeaderAndKpis() {
  const p = state.priorities;
  if (!p) return;

  const badgeIng = document.getElementById("badge-ingest");
  const isDeg = p.global_ingest_status !== "ok" || p.degraded_db_readonly || p.resilience.model_service_down;
  badgeIng.textContent = `INGEST: ${p.global_ingest_status.toUpperCase()}${p.degraded_db_readonly ? " (DB RO)" : ""}`;
  badgeIng.className = `pill ${isDeg ? "pill-warn" : "pill-ok"}`;

  document.getElementById("badge-eval-ts").textContent = `EVAL: ${p.eval_ts}`;
  document.getElementById("badge-version").textContent = `${p.model_version} | ${p.policy_version}`;

  const banners = [];
  if (p.degraded_db_readonly) banners.push("DB FAULT MODE: Serving cached read-only snapshot.");
  if (p.resilience.model_service_down) banners.push("FALLBACK RANKER ACTIVE: ML scoring disabled; manual review required.");
  if (p.resilience.disabled_roles.length) banners.push(`DEGRADED INTELLIGENCE: Disabled role(s) = ${p.resilience.disabled_roles.join(", ")}`);
  if (p.active_scenarios.length) banners.push(`Active Scenario Replay: ${p.active_scenarios.join(" + ")}`);
  showBanner(banners.join(" | "));

  document.getElementById("kpi-high").textContent = p.summary.critical_or_high;
  document.getElementById("kpi-conflicts").textContent = p.summary.conflicts_detected;
  document.getElementById("kpi-degraded").textContent = p.summary.degraded_dmas;
  document.getElementById("kpi-crews").textContent = `${p.summary.available_crews}/${state.crews.length}`;
  const openCases = p.queue.filter((it) => it.linked_case && it.linked_case.status !== "closed").length;
  document.getElementById("kpi-cases").textContent = openCases;
}

function renderQueue() {
  const tbody = document.getElementById("queue-tbody");
  tbody.innerHTML = "";
  for (const item of state.priorities.queue) {
    const tr = document.createElement("tr");
    if (item.dma.dma_id === state.selectedDmaId) tr.classList.add("selected");
    tr.onclick = () => selectDma(item.dma.dma_id);

    const rc = item.fusion.role_contributions;
    const crewText = item.crew_plan.recommended_crew_id
      ? `${item.crew_plan.recommended_crew_id}`
      : item.crew_plan.dispatch_recommended
      ? "Needed"
      : "Hold";
    const caseHtml = item.linked_case
      ? `<div><strong>${item.linked_case.owner}</strong></div><div class="muted">${item.linked_case.status}</div>`
      : `<span class="muted">No case</span>`;

    tr.innerHTML = `
      <td><strong>#${item.rank}</strong></td>
      <td>
        <div><strong>${item.dma.dma_id}</strong></div>
        <div class="muted">${item.dma.name}</div>
      </td>
      <td>
        <span class="tier tier-${item.fusion.priority_tier}">${item.fusion.priority_tier}</span>
        <div style="margin-top:3px;font-weight:700">${item.fusion.priority_score}</div>
      </td>
      <td>
        <div>${item.explanation.pattern_label_en}</div>
        ${item.fusion.is_degraded ? '<span class="pill pill-warn" style="margin-top:3px;display:inline-block">DEGRADED FEED</span>' : ""}
      </td>
      <td>
        <div class="sig-bars">
          <span class="sig-chip" title="Temporal/NRW">T:${rc.temporal_nrw.toFixed(2)}</span>
          <span class="sig-chip" title="Hydraulic/Stress">H:${rc.hydraulic_stress.toFixed(2)}</span>
          <span class="sig-chip" title="Citizen NLP">C:${rc.citizen_nlp.toFixed(2)}</span>
        </div>
      </td>
      <td>
        <strong>${Math.round(item.fusion.confidence * 100)}%</strong> (${item.fusion.confidence_band})
        ${item.fusion.review_required ? '<div style="color:#fde047;font-size:11px">review_required</div>' : ""}
      </td>
      <td>${crewText}</td>
      <td>${caseHtml}</td>
    `;
    tbody.appendChild(tr);
  }
}

async function selectDma(dmaId) {
  state.selectedDmaId = dmaId;
  renderQueue();
  renderInspector();
  await loadDmaDetail(dmaId);
}

function renderInspector() {
  const item = state.priorities?.queue.find((q) => q.dma.dma_id === state.selectedDmaId);
  if (!item) return;

  document.getElementById("inspector-empty").classList.add("hidden");
  document.getElementById("inspector-body").classList.remove("hidden");

  document.getElementById("ins-title").textContent = item.explanation.headline_en;
  document.getElementById("ins-subtitle").textContent =
    `Zone ${item.dma.zone_code} • Pop ${item.dma.population_est.toLocaleString()} • ${item.dma.pipe_km_est} km pipe`;

  const badges = document.getElementById("ins-badges");
  badges.innerHTML = `
    <span class="tier tier-${item.fusion.priority_tier}">${item.fusion.priority_tier} (${item.fusion.priority_score})</span>
    <span class="pill ${item.fusion.confidence_band === "high" ? "pill-ok" : item.fusion.confidence_band === "medium" ? "pill-warn" : "pill-crit"}">
      Confidence: ${item.fusion.confidence_band.toUpperCase()} (${Math.round(item.fusion.confidence * 100)}%)
    </span>
    ${item.fusion.review_required ? '<span class="pill pill-warn">HUMAN REVIEW REQUIRED</span>' : ""}
    ${item.fusion.rank_frozen_at ? `<span class="pill pill-warn">Last Live: ${item.fusion.rank_frozen_at}</span>` : ""}
  `;

  const ex = item.explanation;
  document.getElementById("ins-card-content").innerHTML = `
    <div><strong>Pattern:</strong> ${ex.pattern_label_en}</div>
    <div><strong>Evidence:</strong> ${ex.evidence_summary_en}</div>
    <div><strong>Impact:</strong> ${ex.impact_summary_en}</div>
    <div><strong>Next safe step:</strong> ${ex.next_step_en}</div>
    <div><strong>Crew constraint:</strong> ${ex.crew_note_en}</div>
    <div><strong>Caveat:</strong> ${ex.caveat_en}</div>
    <div><strong>Human decision:</strong> ${ex.human_decision_needed_en}</div>
    <div class="muted" style="margin-top:6px;font-size:11px">${ex.safe_language_notice}</div>
  `;

  const bnBox = document.getElementById("ins-bn-box");
  if (state.lang === "bn") {
    bnBox.textContent = ex.alert_bn;
    bnBox.classList.remove("hidden");
  } else {
    bnBox.classList.add("hidden");
  }

  const confEl = document.getElementById("ins-conflicts");
  confEl.innerHTML = item.fusion.conflicts.length
    ? item.fusion.conflicts.map((c) => `<div class="conflict-box">Conflict: ${c}</div>`).join("")
    : `<div class="muted">No inter-role signal conflicts detected.</div>`;

  const altEl = document.getElementById("ins-alternatives");
  altEl.innerHTML = ex.alternatives_considered
    .map((a) => `<li><strong>${a.hypothesis}:</strong> ${a.status}</li>`)
    .join("");

  renderCaseBox(item);
}

function renderCaseBox(item) {
  const box = document.getElementById("case-box");
  const c = item.linked_case;
  const crewOpts = [
    `<option value="">-- Unassigned --</option>`,
    ...state.crews.map(
      (cr) =>
        `<option value="${cr.crew_id}" ${c && c.assigned_crew_id === cr.crew_id ? "selected" : ""}>${cr.crew_id} (${cr.status})</option>`
    ),
  ].join("");

  if (!c) {
    box.innerHTML = `
      <p class="muted">No active case exists for ${item.dma.dma_id}.</p>
      <div class="case-form">
        <label>Owner <input id="new-case-owner" value="crew_lead_night" /></label>
        <label>Crew <select id="new-case-crew">${crewOpts}</select></label>
        <label class="full">Next Step <input id="new-case-step" value="${item.explanation.next_step_en}" /></label>
        <div class="full"><button class="btn btn-primary" onclick="createCase('${item.dma.dma_id}')">Open &amp; Assign Case</button></div>
      </div>
    `;
    return;
  }

  const statuses = ["open", "assigned", "acknowledged", "in_progress", "escalated", "resolved", "closed"];
  const statusOpts = statuses
    .map((s) => `<option value="${s}" ${c.status === s ? "selected" : ""}>${s}</option>`)
    .join("");

  const auditHtml = [...c.audit_history]
    .reverse()
    .map(
      (a) => `
      <div class="audit-item">
        <div><strong>${a.action}</strong> (${a.from_status || "new"} → ${a.to_status}) by <em>${a.actor}</em></div>
        <div class="muted">${a.ts} — ${a.notes || ""}</div>
      </div>`
    )
    .join("");

  box.innerHTML = `
    <div><strong>${c.case_id}</strong> ${c.wo_id ? `(Linked ${c.wo_id})` : ""} • Status: <span class="pill pill-ok">${c.status}</span></div>
    <div class="case-form">
      <label>Status <select id="upd-status">${statusOpts}</select></label>
      <label>Owner <input id="upd-owner" value="${c.owner}" /></label>
      <label>Assigned Crew <select id="upd-crew">${crewOpts}</select></label>
      <label>Resolution Code <input id="upd-res" value="${c.resolution_code || ""}" placeholder="e.g. leak_repaired" /></label>
      <label class="full">Next Step <input id="upd-step" value="${c.next_step || ""}" /></label>
      <label class="full">Audit Note <input id="upd-notes" placeholder="Reason for transition / verification note" /></label>
      <div class="full">
        <button class="btn btn-primary" onclick="transitionCase('${c.case_id}')">Update Case &amp; Log Audit</button>
      </div>
    </div>
    <div class="audit-list">${auditHtml}</div>
  `;
}

async function createCase(dmaId) {
  try {
    await api("/api/v1/cases", {
      method: "POST",
      body: JSON.stringify({
        dma_id: dmaId,
        owner: document.getElementById("new-case-owner").value,
        assigned_crew_id: document.getElementById("new-case-crew").value || null,
        next_step: document.getElementById("new-case-step").value,
      }),
    });
    await refreshAll();
  } catch (err) {
    showBanner(`Case create failed: ${err.message}`);
  }
}

async function transitionCase(caseId) {
  try {
    await api(`/api/v1/cases/${caseId}/transition`, {
      method: "POST",
      body: JSON.stringify({
        status: document.getElementById("upd-status").value,
        owner: document.getElementById("upd-owner").value,
        assigned_crew_id: document.getElementById("upd-crew").value || null,
        resolution_code: document.getElementById("upd-res").value || null,
        next_step: document.getElementById("upd-step").value,
        notes: document.getElementById("upd-notes").value || "Operator case update",
      }),
    });
    await refreshAll();
  } catch (err) {
    showBanner(`Case update failed: ${err.message}`);
  }
}

async function replayScenario(id) {
  try {
    await api(`/api/v1/scenarios/${encodeURIComponent(id)}/replay`, {
      method: "POST",
      body: JSON.stringify({ reset_first: true }),
    });
    await refreshAll();
  } catch (err) {
    showBanner(`Scenario replay failed: ${err.message}`);
  }
}

async function replayReset() {
  try {
    await api("/api/v1/scenarios/reset", { method: "POST", body: "{}" });
    await refreshAll();
  } catch (err) {
    showBanner(`Reset failed: ${err.message}`);
  }
}

async function testInvalidIngest() {
  try {
    const res = await api("/api/v1/ingest/test-invalid", { method: "POST", body: "{}" });
    showBanner(`Invalid Ingest Check: ${res.rejected} row(s) rejected and logged from ${res.file} (${res.accepted} accepted).`);
    switchTab("resilience");
    await refreshObservability();
  } catch (err) {
    showBanner(`Invalid ingest test error: ${err.message}`);
  }
}

function syncResilienceCheckboxes() {
  const r = state.priorities?.resilience;
  if (!r) return;
  document.getElementById("chk-model-down").checked = r.model_service_down;
  document.getElementById("chk-db-down").checked = r.db_fault_readonly;
  document.getElementById("chk-role-temporal").checked = r.disabled_roles.includes("temporal_nrw");
  document.getElementById("chk-role-hydraulic").checked = r.disabled_roles.includes("hydraulic_stress");
  document.getElementById("chk-role-citizen").checked = r.disabled_roles.includes("citizen_nlp");
}

async function updateResilience() {
  const disabled = [];
  if (document.getElementById("chk-role-temporal").checked) disabled.push("temporal_nrw");
  if (document.getElementById("chk-role-hydraulic").checked) disabled.push("hydraulic_stress");
  if (document.getElementById("chk-role-citizen").checked) disabled.push("citizen_nlp");

  try {
    await api("/api/v1/resilience", {
      method: "POST",
      body: JSON.stringify({
        model_service_down: document.getElementById("chk-model-down").checked,
        db_fault_readonly: document.getElementById("chk-db-down").checked,
        disabled_roles: disabled,
      }),
    });
    await refreshAll();
  } catch (err) {
    showBanner(`Resilience toggle failed: ${err.message}`);
  }
}

function renderMap() {
  const container = document.getElementById("map-container");
  if (!state.mapData) return;
  const { dmas, boundaries, critical_sites, reports } = state.mapData;

  const lats = dmas.map((d) => d.lat);
  const lons = dmas.map((d) => d.lon);
  const minLat = Math.min(...lats) - 0.015;
  const maxLat = Math.max(...lats) + 0.015;
  const minLon = Math.min(...lons) - 0.015;
  const maxLon = Math.max(...lons) + 0.015;
  const W = 720;
  const H = 430;
  const projX = (lon) => ((lon - minLon) / (maxLon - minLon)) * (W - 80) + 40;
  const projY = (lat) => H - (((lat - minLat) / (maxLat - minLat)) * (H - 60) + 30);

  const tierColor = (tier) => {
    if (tier === "CRITICAL") return "#ef4444";
    if (tier === "HIGH") return "#f97316";
    if (tier === "VERIFY_FIRST" || tier === "MEDIUM") return "#eab308";
    if (tier === "ARTIFACT_REVIEW") return "#818cf8";
    return "#22c55e";
  };

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="430">`;
  svg += `<rect width="${W}" height="${H}" fill="#0a101a" rx="6"/>`;

  // GeoJSON boundary polygons
  for (const feat of boundaries.features || []) {
    const coords = feat.geometry?.coordinates?.[0] || [];
    const pts = coords.map(([lon, lat]) => `${projX(lon).toFixed(1)},${projY(lat).toFixed(1)}`).join(" ");
    svg += `<polygon points="${pts}" fill="rgba(56,189,248,0.12)" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="4 3"/>`;
  }

  // Citizen reports with lat/lon
  for (const rpt of reports) {
    if (rpt.lat != null && rpt.lon != null) {
      svg += `<circle cx="${projX(rpt.lon).toFixed(1)}" cy="${projY(rpt.lat).toFixed(1)}" r="3.5" fill="#facc15" opacity="0.75"><title>${rpt.report_id}: ${rpt.text}</title></circle>`;
    }
  }

  // Critical sites
  for (const site of critical_sites) {
    const x = projX(site.lon);
    const y = projY(site.lat);
    svg += `<rect x="${(x - 4).toFixed(1)}" y="${(y - 4).toFixed(1)}" width="8" height="8" fill="#e2e8f0" stroke="#0f172a" stroke-width="1"><title>${site.site_type.toUpperCase()}: ${site.name}</title></rect>`;
  }

  // DMA nodes
  for (const d of dmas) {
    const x = projX(d.lon);
    const y = projY(d.lat);
    const col = tierColor(d.priority_tier);
    const sel = d.dma_id === state.selectedDmaId;
    svg += `<g style="cursor:pointer" onclick="selectDma('${d.dma_id}')">`;
    if (d.is_degraded) {
      svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="20" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="4 3"/>`;
    }
    svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${sel ? 14 : 11}" fill="${col}" fill-opacity="0.82" stroke="${sel ? "#ffffff" : "#0b111b"}" stroke-width="${sel ? 2.5 : 1.5}"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" fill="#06101c" font-size="10" font-weight="700">#${d.rank}</text>`;
    svg += `<text x="${x.toFixed(1)}" y="${(y - 16).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-size="10" font-weight="600">${d.dma_id} (${d.priority_score})</text>`;
    svg += `</g>`;
  }

  svg += `</svg>`;
  container.innerHTML = svg;
}

async function loadDmaDetail(dmaId) {
  if (!dmaId) return;
  try {
    state.dmaDetail = await api(`/api/v1/dmas/${dmaId}`);
    renderTimeSeries();
  } catch (_) {}
}

function renderTimeSeries() {
  const detail = state.dmaDetail;
  if (!detail) return;
  const series = detail.metrics_series || [];
  document.getElementById("ts-header").textContent =
    `${detail.dma.dma_id} (${detail.dma.name}) — ${series.length} observations (synthetic_baseline vs original + overlays)`;

  const container = document.getElementById("ts-chart");
  if (!series.length) {
    container.innerHTML = "<div class='muted'>No time series rows.</div>";
    return;
  }

  const W = 720, H = 300, pad = 42;
  const nfs = series.map((r) => r.night_flow_kl_h);
  const losses = series.map((r) => (r.inflow_kl != null ? r.inflow_kl - r.metered_consumption_kl : 0));
  const maxNf = Math.max(...nfs) * 1.15 || 30;
  const minLoss = Math.min(0, ...losses) - 10;
  const maxLoss = Math.max(20, ...losses) + 15;

  const xAt = (i) => pad + (i / Math.max(1, series.length - 1)) * (W - pad * 2);
  const yNf = (v) => H - pad - (v / maxNf) * (H - pad * 2);
  const yLoss = (v) => H - pad - ((v - minLoss) / Math.max(1, maxLoss - minLoss)) * (H - pad * 2);

  const nfPath = series.map((r, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yNf(r.night_flow_kl_h).toFixed(1)}`).join(" ");
  const lossPath = losses.map((v, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yLoss(v).toFixed(1)}`).join(" ");

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="300">`;
  svg += `<line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${H - pad}" stroke="#334155" />`;
  svg += `<path d="${nfPath}" fill="none" stroke="#38bdf8" stroke-width="2.2"/>`;
  svg += `<path d="${lossPath}" fill="none" stroke="#f97316" stroke-width="1.8" stroke-dasharray="5 3"/>`;

  series.forEach((r, i) => {
    const col = r.source === "synthetic_baseline" ? "#64748b" : r.data_quality_flags.includes("billing_batch") ? "#818cf8" : r.data_quality_flags.includes("stale") ? "#eab308" : "#38bdf8";
    svg += `<circle cx="${xAt(i).toFixed(1)}" cy="${yNf(r.night_flow_kl_h).toFixed(1)}" r="3.5" fill="${col}"><title>${r.ts} | NF=${r.night_flow_kl_h} kL/h | Loss=${losses[i].toFixed(1)} kL | flags=${r.data_quality_flags.join("|")} | src=${r.source}</title></circle>`;
  });

  svg += `<text x="${pad}" y="18" fill="#38bdf8" font-size="11">Night Flow (kL/h) — Max ${maxNf.toFixed(1)}</text>`;
  svg += `<text x="260" y="18" fill="#f97316" font-size="11">Apparent Loss (kL/day) — Range [${minLoss.toFixed(0)}, ${maxLoss.toFixed(0)}]</text>`;
  svg += `</svg>`;
  container.innerHTML = svg;
}

async function refreshObservability() {
  try {
    const [m, audit] = await Promise.all([api("/api/v1/metrics"), api("/api/v1/audit")]);
    const obsEl = document.getElementById("obs-metrics");
    const routesHtml = Object.entries(m.latency_by_route || {})
      .map(([k, v]) => `<div><code>${k}</code>: n=${v.count}, p50=${v.p50_ms}ms, p95=${v.p95_ms}ms, p99=${v.p99_ms}ms</div>`)
      .join("");
    obsEl.innerHTML = `
      <div><strong>Uptime:</strong> ${m.uptime_seconds}s | <strong>Total HTTP:</strong> ${m.http_requests_total} | <strong>5xx Errors:</strong> ${m.http_errors_total}</div>
      <div><strong>Fusion Runs:</strong> ${m.fusion_runs_total} | <strong>Conflicts Flagged:</strong> ${m.fusion_conflicts_total} | <strong>Fallback Active:</strong> ${m.fallback_ranker_active}</div>
      <div style="margin-top:6px"><strong>Route Latencies:</strong>${routesHtml || " --"}</div>
    `;

    const rejs = audit.ingest_rejections || [];
    document.getElementById("rej-count").textContent = rejs.length;
    document.getElementById("rej-log").innerHTML = rejs.length
      ? rejs.map((r) => `<div>[${r.ts}] <strong>${r.source_name}#${r.row_number}</strong>: ${r.reason}</div>`).join("")
      : `<div class="muted">No rejected rows logged yet. Click "Run invalid_ingest.csv" above to test strict rejection.</div>`;

    const evs = audit.audit_events || [];
    document.getElementById("audit-log-box").innerHTML = evs.length
      ? evs.slice(0, 25).map((e) => `<div>[${e.ts}] <strong>${e.entity_type}:${e.entity_id}</strong> ${e.action} (${e.actor})</div>`).join("")
      : `<div class="muted">No audit transitions recorded yet.</div>`;
  } catch (_) {}
}

window.addEventListener("DOMContentLoaded", refreshAll);
