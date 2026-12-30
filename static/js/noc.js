const state = {
  devices: [],
  alerts: [],
  maintenanceWindows: [],
  settings: {},
  activeTab: "overview",
  statusFilter: "all",
  groupFilter: "all",
  search: "",
  view: "cards",
  soundEnabled: true,
  desktopNotify: false,
  selectedDeviceId: null,
  historyHours: 6,
  slaHours: 24,
  ws: null,
  audioCtx: null,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatBps(bps) {
  if (bps === null || bps === undefined) return "--";
  if (bps >= 1_000_000_000) return (bps / 1_000_000_000).toFixed(2) + " Gbps";
  if (bps >= 1_000_000) return (bps / 1_000_000).toFixed(2) + " Mbps";
  if (bps >= 1_000) return (bps / 1_000).toFixed(1) + " Kbps";
  return Math.round(bps) + " bps";
}

function timeAgo(iso) {
  if (!iso) return "never";
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${Math.floor(sec / 3600)}h ago`;
}

function showToast(msg, color = "#2563eb") {
  const el = document.createElement("div");
  el.className = "toast";
  el.style.borderLeftColor = color;
  el.textContent = msg;
  $("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function playAlarmSound(severity = "warning") {
  if (!state.soundEnabled) return;
  try {
    if (!state.audioCtx) {
      state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const ctx = state.audioCtx;
    if (ctx.state === "suspended") ctx.resume();

    const tone = (freq, startOffset, duration, type = "sine") => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      gain.gain.setValueAtTime(0.12, ctx.currentTime + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + duration);
    };

    if (severity === "critical") {
      tone(880, 0, 0.18, "sawtooth");
      tone(660, 0.2, 0.18, "sawtooth");
      tone(880, 0.42, 0.22, "sawtooth");
    } else if (severity === "recovery") {
      tone(523, 0, 0.12);
      tone(659, 0.13, 0.18);
    } else {
      tone(740, 0, 0.16, "triangle");
      tone(740, 0.22, 0.16, "triangle");
    }
  } catch {
    // Ignore autoplay restrictions
  }
}

function sendDesktopNotification(alert) {
  if (!state.desktopNotify || !("Notification" in window)) return;
  if (Notification.permission === "granted") {
    new Notification(`NOC ${alert.severity.toUpperCase()}: ${alert.device_name}`, {
      body: alert.message,
    });
  }
}

async function api(url, options = {}) {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.detail || `HTTP ${resp.status}`);
  }
  return resp.json();
}

function renderMiniSparkline(points, status) {
  const vals = (points || []).filter((v) => v !== null && v !== undefined);
  if (vals.length < 2) {
    return `<svg viewBox="0 0 180 26" width="100%" height="26"><line x1="4" y1="13" x2="176" y2="13" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="1.2"/></svg>`;
  }
  const color = status === "down" ? "#dc2626" : status === "degraded" ? "#d97706" : status === "maintenance" ? "#7c3aed" : "#059669";
  const max = Math.max(5, ...vals);
  const min = Math.min(...vals);
  const span = Math.max(1, max - min);
  const coords = vals.map((v, i) => {
    const x = 4 + (i / (vals.length - 1)) * 172;
    const y = 22 - ((v - min) / span) * 17;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return `<svg viewBox="0 0 180 26" width="100%" height="26" preserveAspectRatio="none"><polyline points="${coords.join(" ")}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function updateSummary() {
  const devs = state.devices;
  const total = devs.length;
  const up = devs.filter((d) => d.status === "up").length;
  const deg = devs.filter((d) => d.status === "degraded").length;
  const down = devs.filter((d) => d.status === "down").length;
  const lats = devs.map((d) => d.last_latency_ms).filter((v) => v !== null && v !== undefined);
  const avg = lats.length ? (lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(1) + " ms" : "-- ms";
  const activeAlerts = state.alerts.filter(
    (a) => !a.acknowledged && !a.resolved_at && (a.severity === "critical" || a.severity === "warning")
  ).length;

  $("kpi-total").textContent = total;
  $("kpi-up").textContent = up;
  $("kpi-degraded").textContent = deg;
  $("kpi-down").textContent = down;
  $("kpi-latency").textContent = avg;
  $("kpi-alerts").textContent = activeAlerts;
  $("kpi-down-card").classList.toggle("kpi-alert-pulse", down > 0);
  $("kpi-alerts-card").classList.toggle("kpi-alert-pulse", activeAlerts > 0);

  const denom = Math.max(total, 1);
  $("hb-up").style.width = `${(up / denom) * 100}%`;
  $("hb-warn").style.width = `${(deg / denom) * 100}%`;
  $("hb-down").style.width = `${(down / denom) * 100}%`;

  const groups = [...new Set(devs.map((d) => d.group_name || "Core"))].sort();
  const sel = $("group-filter");
  const cur = sel.value;
  sel.innerHTML = `<option value="all">All Groups</option>` +
    groups.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join("");
  sel.value = groups.includes(cur) ? cur : "all";
}

function filteredDevices() {
  const q = state.search.trim().toLowerCase();
  return state.devices.filter((d) => {
    if (state.statusFilter !== "all" && d.status !== state.statusFilter) return false;
    if (state.groupFilter !== "all" && d.group_name !== state.groupFilter) return false;
    if (q) {
      const hay = `${d.name} ${d.host} ${d.group_name} ${d.device_type}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderDevices() {
  const container = $("devices-container");
  const list = filteredDevices();

  if (!list.length) {
    container.className = "";
    container.innerHTML = `<div class="kpi-card" style="text-align:center;padding:34px;color:var(--muted);">No devices match your current filter.</div>`;
    return;
  }

  if (state.view === "table") {
    container.className = "table-wrap";
    container.innerHTML = `
      <table class="noc-table">
        <thead>
          <tr>
            <th>Status</th><th>Device</th><th>Host / IP</th><th>Group</th>
            <th>Latency</th><th>Loss</th><th>Ports</th><th>HTTP / DNS</th><th>SNMP</th><th>Checked</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((d) => {
            const ports = d.last_ports || [];
            const okP = ports.filter((p) => p.open).length;
            const snmp = d.last_snmp || {};
            const snmpTxt = snmp.ok ? `CPU ${snmp.cpu_pct ?? "--"}% • ↓${formatBps(snmp.rx_bps)}` : (d.snmp_enabled ? "SNMP err" : "--");
            const webTxt = d.http_url ? `HTTP ${d.last_http_status ?? "ERR"}` : (d.dns_enabled ? `DNS ${d.last_dns_ms ?? "--"}ms` : "--");
            return `
              <tr data-id="${d.id}">
                <td><span class="status-badge badge-${d.status}">${d.status}</span></td>
                <td><strong>${escapeHtml(d.name)}</strong></td>
                <td style="font-family:monospace">${escapeHtml(d.host)}</td>
                <td>${escapeHtml(d.group_name)}</td>
                <td>${d.last_latency_ms !== null ? d.last_latency_ms + " ms" : "--"}</td>
                <td>${d.last_loss_pct !== null ? d.last_loss_pct + "%" : "--"}</td>
                <td>${ports.length ? `${okP}/${ports.length} open` : "--"}</td>
                <td>${webTxt}</td>
                <td>${snmpTxt}</td>
                <td>${timeAgo(d.last_checked_at)}</td>
              </tr>`;
          }).join("")}
        </tbody>
      </table>`;
    container.querySelectorAll("tr[data-id]").forEach((row) =>
      row.addEventListener("click", () => openDetailModal(Number(row.dataset.id)))
    );
    return;
  }

  container.className = "devices-grid";
  container.innerHTML = list.map((d) => {
    const ports = d.last_ports || [];
    const snmp = d.last_snmp || {};
    const reasons = d.reasons || [];
    const portTags = ports.map((p) =>
      `<span class="tag ${p.open ? "tag-ok" : "tag-bad"}">${escapeHtml(p.service)}:${p.port}</span>`
    ).join("");
    const httpTag = d.http_url
      ? `<span class="tag ${d.last_http_status && d.last_http_status < 400 ? "tag-ok" : "tag-bad"}">HTTP ${d.last_http_status ?? "ERR"}${d.last_ssl_days !== null ? ` • SSL ${d.last_ssl_days}d` : ""}</span>`
      : "";
    const dnsTag = d.dns_enabled
      ? `<span class="tag ${d.last_dns_ok ? "tag-ok" : "tag-bad"}">DNS ${d.last_dns_ms !== null ? d.last_dns_ms + "ms" : "ERR"}</span>`
      : "";
    const snmpTag = d.snmp_enabled
      ? (snmp.ok
          ? `<span class="tag tag-ok">CPU ${snmp.cpu_pct ?? "--"}% • RAM ${snmp.mem_pct ?? "--"}% • ↓${formatBps(snmp.rx_bps)}</span>`
          : `<span class="tag tag-bad">SNMP Unreachable</span>`)
      : "";

    return `
      <div class="device-card status-${d.status}" data-id="${d.id}">
        <div class="card-top">
          <div>
            <div class="card-title">${escapeHtml(d.name)}</div>
            <div class="card-host">${escapeHtml(d.host)} • ${escapeHtml(d.group_name)}</div>
          </div>
          <span class="status-badge badge-${d.status}">${d.status}</span>
        </div>
        <div class="sparkline-wrap">${renderMiniSparkline(d.sparkline, d.status)}</div>
        <div class="card-metrics">
          <div class="metric-cell"><span>Latency</span><strong>${d.last_latency_ms !== null ? d.last_latency_ms + " ms" : "--"}</strong></div>
          <div class="metric-cell"><span>Loss</span><strong>${d.last_loss_pct !== null ? d.last_loss_pct + "%" : "--"}</strong></div>
          <div class="metric-cell"><span>Checked</span><strong>${timeAgo(d.last_checked_at)}</strong></div>
        </div>
        ${reasons.length ? `<div class="card-reasons" title="${escapeHtml(reasons.join("; "))}">⚠ ${escapeHtml(reasons.join(" • "))}</div>` : ""}
        <div class="card-tags">${portTags}${httpTag}${dnsTag}${snmpTag}</div>
      </div>`;
  }).join("");

  container.querySelectorAll(".device-card").forEach((card) =>
    card.addEventListener("click", () => openDetailModal(Number(card.dataset.id)))
  );
}

function renderAlerts() {
  const el = $("alerts-list");
  if (!state.alerts.length) {
    el.innerHTML = `<div class="muted-sm" style="padding:18px;text-align:center;">No incidents recorded yet.</div>`;
    return;
  }
  el.innerHTML = state.alerts.slice(0, 40).map((a) => `
    <div class="alert-item sev-${a.severity} ${a.acknowledged ? "acked" : ""}">
      <div class="alert-head">
        <strong>${a.severity.toUpperCase()} • ${escapeHtml(a.device_name)}</strong>
        <span>${timeAgo(a.created_at)}</span>
      </div>
      <div class="alert-msg">${escapeHtml(a.message)}</div>
      ${a.notes ? `<div class="muted-sm" style="margin-top:4px;">📝 ${escapeHtml(a.notes)}</div>` : ""}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
        <span class="muted-sm">${(a.notified_channels || []).join(", ") || "dashboard"}</span>
        ${!a.acknowledged ? `<button class="btn btn-xs btn-soft ack-btn" data-id="${a.id}">ACK</button>` : `<span class="muted-sm">✓ acknowledged</span>`}
      </div>
    </div>
  `).join("");

  el.querySelectorAll(".ack-btn").forEach((btn) =>
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.id);
      const notes = prompt("Optional RCA / Acknowledge note:", "") ?? "";
      await api(`/api/alerts/${id}/ack`, { method: "POST", body: JSON.stringify({ notes }) });
      const found = state.alerts.find((x) => x.id === id);
      if (found) {
        found.acknowledged = true;
        found.notes = notes;
      }
      renderAlerts();
      updateSummary();
    })
  );
}

function renderTopology() {
  const container = $("topology-canvas");
  const devs = state.devices;
  if (!devs.length) {
    container.innerHTML = `<div class="muted-sm" style="padding:40px;text-align:center;">Add devices to view topology map.</div>`;
    return;
  }

  // Group into Root/Parents (tier 1) vs Children (tier 2), or group lanes
  const byId = new Map(devs.map((d) => [d.id, d]));
  const roots = devs.filter((d) => !d.parent_id || !byId.has(d.parent_id));
  const children = devs.filter((d) => d.parent_id && byId.has(d.parent_id));

  const w = Math.max(940, Math.max(roots.length, children.length) * 190 + 100);
  const h = children.length ? 430 : 310;
  const hubX = w / 2, hubY = 58;

  const pos = new Map();
  roots.forEach((d, i) => {
    const x = ((i + 1) / (roots.length + 1)) * (w - 80) + 40;
    const y = children.length ? 185 : 205;
    pos.set(d.id, { x, y, dev: d });
  });
  children.forEach((d, i) => {
    const x = ((i + 1) / (children.length + 1)) * (w - 80) + 40;
    pos.set(d.id, { x, y: 340, dev: d });
  });

  const colorOf = (s) => s === "down" ? "#dc2626" : s === "degraded" ? "#d97706" : s === "maintenance" ? "#7c3aed" : "#059669";
  const fillOf = (s) => s === "down" ? "#fef2f2" : s === "degraded" ? "#fffbeb" : s === "maintenance" ? "#f5f3ff" : "#ecfdf5";

  let edgesSvg = "";
  roots.forEach((d) => {
    const p = pos.get(d.id);
    edgesSvg += `<line x1="${hubX}" y1="${hubY + 22}" x2="${p.x}" y2="${p.y - 26}" stroke="${colorOf(d.status)}" stroke-width="2.2" stroke-dasharray="${d.status === "down" ? "6 4" : "none"}" />`;
  });
  children.forEach((d) => {
    const p = pos.get(d.id);
    const par = pos.get(d.parent_id);
    if (par) {
      edgesSvg += `<line x1="${par.x}" y1="${par.y + 26}" x2="${p.x}" y2="${p.y - 26}" stroke="${colorOf(d.status)}" stroke-width="2.2" stroke-dasharray="${d.status === "down" ? "6 4" : "none"}" />`;
    }
  });

  let nodesSvg = `
    <g>
      <rect x="${hubX - 80}" y="${hubY - 22}" width="160" height="44" rx="10" fill="#eff6ff" stroke="#2563eb" stroke-width="2" />
      <text x="${hubX}" y="${hubY + 5}" text-anchor="middle" font-size="13" font-weight="800" fill="#1e40af">NOC PULSE CORE</text>
    </g>`;

  pos.forEach(({ x, y, dev }) => {
    const col = colorOf(dev.status);
    const bg = fillOf(dev.status);
    const latTxt = dev.last_latency_ms !== null ? `${dev.last_latency_ms} ms` : dev.status.toUpperCase();
    nodesSvg += `
      <g class="topo-node" data-id="${dev.id}" style="cursor:pointer;">
        <rect x="${x - 76}" y="${y - 26}" width="152" height="52" rx="10" fill="${bg}" stroke="${col}" stroke-width="2" />
        <text x="${x}" y="${y - 4}" text-anchor="middle" font-size="12" font-weight="700" fill="#0f172a">${escapeHtml(dev.name.slice(0, 20))}</text>
        <text x="${x}" y="${y + 14}" text-anchor="middle" font-size="11" fill="#475569">${escapeHtml(dev.host)} • ${latTxt}</text>
      </g>`;
  });

  container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${edgesSvg}${nodesSvg}</svg>`;
  container.querySelectorAll(".topo-node").forEach((n) =>
    n.addEventListener("click", () => openDetailModal(Number(n.dataset.id)))
  );
}

async function loadSlaReport() {
  const data = await api(`/api/reports/sla?hours=${state.slaHours}`);
  $("sla-fleet-uptime").textContent = data.fleet_uptime_pct !== null ? data.fleet_uptime_pct + "%" : "--";
  $("sla-total-incidents").textContent = data.total_incidents;
  $("sla-window-label").textContent = `${data.window_hours} Hours`;
  const tbody = $("sla-table").querySelector("tbody");
  tbody.innerHTML = data.devices.map((r) => `
    <tr data-id="${r.id}">
      <td><strong>${escapeHtml(r.name)}</strong></td>
      <td style="font-family:monospace">${escapeHtml(r.host)}</td>
      <td>${escapeHtml(r.group_name)}</td>
      <td><span class="status-badge badge-${r.status}">${r.status}</span></td>
      <td><strong>${r.uptime_pct !== null ? r.uptime_pct + "%" : "--"}</strong></td>
      <td>${r.avg_latency_ms !== null ? r.avg_latency_ms + " ms" : "--"}</td>
      <td>${r.p95_latency_ms !== null ? r.p95_latency_ms + " ms" : "--"}</td>
      <td>${r.avg_loss_pct !== null ? r.avg_loss_pct + "%" : "--"}</td>
      <td>${r.incidents}</td>
      <td>${r.mttr_min !== null ? r.mttr_min + " min" : "--"}</td>
    </tr>
  `).join("");
  tbody.querySelectorAll("tr[data-id]").forEach((tr) =>
    tr.addEventListener("click", () => openDetailModal(Number(tr.dataset.id)))
  );
}

function renderMaintenanceList() {
  const el = $("maint-list");
  if (!state.maintenanceWindows.length) {
    el.innerHTML = `<div class="muted-sm">No scheduled maintenance windows.</div>`;
    return;
  }
  el.innerHTML = state.maintenanceWindows.map((m) => `
    <div class="maint-item">
      <div>
        <strong>${escapeHtml(m.title)}</strong>
        <div class="muted-sm">Scope: ${escapeHtml(m.target_type)} ${escapeHtml(m.target_value || "all")} • Ends: ${new Date(m.end_at).toLocaleString()}</div>
        ${m.reason ? `<div class="muted-sm">${escapeHtml(m.reason)}</div>` : ""}
      </div>
      <button class="btn btn-xs btn-danger del-maint" data-id="${m.id}">End</button>
    </div>
  `).join("");

  el.querySelectorAll(".del-maint").forEach((b) =>
    b.addEventListener("click", async () => {
      await api(`/api/maintenance/${b.dataset.id}`, { method: "DELETE" });
      state.maintenanceWindows = await api("/api/maintenance");
      renderMaintenanceList();
      showToast("Maintenance window removed");
    })
  );
}

function renderSvgChart(samples) {
  const container = $("latency-chart");
  const pts = samples.filter((s) => s.latency_ms !== null && s.latency_ms !== undefined);
  if (pts.length < 2) {
    container.innerHTML = `<div class="muted-sm" style="padding:60px;text-align:center;">Collecting latency samples for chart...</div>`;
  } else {
    const w = 860, h = 170, pad = 28;
    const maxLat = Math.max(10, ...pts.map((p) => p.latency_ms)) * 1.15;
    const coords = pts.map((p, i) => {
      const x = pad + (i / (pts.length - 1)) * (w - pad * 2);
      const y = h - pad - (p.latency_ms / maxLat) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const area = `${pad},${h - pad} ${coords.join(" ")} ${w - pad},${h - pad}`;
    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="none">
        <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#cbd5e1" stroke-width="1"/>
        <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#cbd5e1" stroke-width="1"/>
        <polygon points="${area}" fill="rgba(37, 99, 235, 0.14)" />
        <polyline points="${coords.join(" ")}" fill="none" stroke="#2563eb" stroke-width="2.2" />
        <text x="${pad + 6}" y="${pad + 10}" fill="#64748b" font-size="11">Latency Peak ${maxLat.toFixed(0)} ms</text>
        <text x="${pad + 6}" y="${h - pad - 4}" fill="#64748b" font-size="11">0 ms (${pts.length} samples)</text>
      </svg>`;
  }

  // Bandwidth chart if SNMP traffic exists
  const bwBox = $("bandwidth-chart");
  const bwPts = samples.filter((s) => s.rx_bps !== null || s.tx_bps !== null);
  if (bwPts.length < 2) {
    bwBox.classList.add("hidden");
    return;
  }
  bwBox.classList.remove("hidden");
  const w = 860, h = 150, pad = 28;
  const maxBps = Math.max(1000, ...bwPts.map((p) => Math.max(p.rx_bps || 0, p.tx_bps || 0))) * 1.15;
  const rxCoords = bwPts.map((p, i) => {
    const x = pad + (i / (bwPts.length - 1)) * (w - pad * 2);
    const y = h - pad - ((p.rx_bps || 0) / maxBps) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const txCoords = bwPts.map((p, i) => {
    const x = pad + (i / (bwPts.length - 1)) * (w - pad * 2);
    const y = h - pad - ((p.tx_bps || 0) / maxBps) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  bwBox.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="none">
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#cbd5e1" stroke-width="1"/>
      <polyline points="${rxCoords.join(" ")}" fill="none" stroke="#059669" stroke-width="2" />
      <polyline points="${txCoords.join(" ")}" fill="none" stroke="#7c3aed" stroke-width="2" />
      <text x="${pad + 6}" y="${pad + 8}" fill="#059669" font-size="11">Rx Peak ${formatBps(maxBps)} (Green) / Tx (Purple)</text>
    </svg>`;
}

async function openDetailModal(deviceId) {
  state.selectedDeviceId = deviceId;
  $("detail-modal").classList.remove("hidden");
  await refreshDetailModal();
}

async function refreshDetailModal() {
  if (!state.selectedDeviceId) return;
  const data = await api(`/api/devices/${state.selectedDeviceId}/history?hours=${state.historyHours}`);
  const d = data.device;
  $("detail-name").textContent = d.name;
  $("detail-group").textContent = d.group_name;
  $("detail-sub").textContent = `${d.host} • ${d.device_type} • every ${d.poll_interval}s`;
  const st = $("detail-status");
  st.textContent = d.status.toUpperCase();
  st.className = `status-badge badge-${d.status}`;
  $("detail-maint-btn").textContent = d.status === "maintenance" ? "✓ End Maint" : "🛠 Maint 1h";

  const banner = $("detail-reasons-banner");
  if ((d.reasons || []).length) {
    banner.textContent = "Active Issues: " + d.reasons.join(" • ");
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }

  $("detail-uptime").textContent = data.uptime_pct !== null ? data.uptime_pct + "%" : "--";
  $("detail-latency").textContent = d.last_latency_ms !== null ? d.last_latency_ms + " ms" : "--";
  $("detail-jitter").textContent = d.last_jitter_ms !== null ? d.last_jitter_ms + " ms" : "--";
  $("detail-loss").textContent = d.last_loss_pct !== null ? d.last_loss_pct + "%" : "--";
  const httpInfo = d.http_url
    ? `HTTP ${d.last_http_status ?? "ERR"}${d.last_ssl_days !== null ? ` • SSL ${d.last_ssl_days}d` : ""}`
    : (d.dns_enabled ? `DNS ${d.last_dns_ms ?? "--"}ms` : "Disabled");
  $("detail-http").textContent = httpInfo;

  renderSvgChart(data.samples);

  const portsEl = $("detail-ports");
  const ports = d.last_ports || [];
  portsEl.innerHTML = ports.length
    ? ports.map((p) => `<span class="tag ${p.open ? "tag-ok" : "tag-bad"}">${escapeHtml(p.service)} (${p.port}) ${p.open ? p.latency_ms + "ms" : "CLOSED"}</span>`).join("")
    : `<span class="muted-sm">No TCP ports configured</span>`;

  const snmp = d.last_snmp || {};
  const snmpSys = $("detail-snmp-sys");
  const ifacesPanel = $("detail-snmp-ifaces-panel");
  if (!d.snmp_enabled) {
    snmpSys.innerHTML = `<span class="muted-sm">SNMP disabled for this device</span>`;
    ifacesPanel.classList.add("hidden");
  } else if (!snmp.ok) {
    snmpSys.innerHTML = `<span class="tag tag-bad">${escapeHtml(snmp.error || "SNMP poll failed")}</span>`;
    ifacesPanel.classList.add("hidden");
  } else {
    snmpSys.innerHTML = `
      <div><span class="muted-sm">sysName:</span> <strong>${escapeHtml(snmp.sys_name || "--")}</strong></div>
      <div><span class="muted-sm">Uptime:</span> <strong>${escapeHtml(snmp.uptime || "--")}</strong></div>
      <div><span class="muted-sm">CPU Load:</span> <strong>${snmp.cpu_pct ?? "--"}%</strong></div>
      <div><span class="muted-sm">Memory Used:</span> <strong>${snmp.mem_pct ?? "--"}%</strong></div>
      <div><span class="muted-sm">Total Rx:</span> <strong>${formatBps(snmp.rx_bps)}</strong></div>
      <div><span class="muted-sm">Total Tx:</span> <strong>${formatBps(snmp.tx_bps)}</strong></div>`;
    ifacesPanel.classList.remove("hidden");
    const tbody = $("detail-ifaces-table").querySelector("tbody");
    tbody.innerHTML = (snmp.interfaces || []).map((ifc) => `
      <tr>
        <td>${escapeHtml(ifc.name)}</td>
        <td><span class="status-badge ${ifc.oper_status === "up" ? "badge-up" : "badge-down"}">${ifc.oper_status}</span></td>
        <td>${ifc.speed_mbps ? ifc.speed_mbps + " Mbps" : "--"}</td>
        <td>${formatBps(ifc.rx_bps)}</td>
        <td>${formatBps(ifc.tx_bps)}</td>
      </tr>`).join("") || `<tr><td colspan="5" class="muted-sm">No interfaces reported</td></tr>`;
  }
}

function openDeviceForm(device = null) {
  const parentSel = $("f-parent");
  parentSel.innerHTML = `<option value="">None (Root)</option>` +
    state.devices
      .filter((x) => !device || x.id !== device.id)
      .map((x) => `<option value="${x.id}">${escapeHtml(x.name)} (${escapeHtml(x.host)})</option>`)
      .join("");

  $("device-modal-title").textContent = device ? "Edit Monitored Device" : "Add Monitored Device";
  $("f-id").value = device ? device.id : "";
  $("f-name").value = device ? device.name : "";
  $("f-host").value = device ? device.host : "";
  $("f-type").value = device ? device.device_type : "server";
  $("f-group").value = device ? device.group_name : "Core";
  $("f-parent").value = device && device.parent_id ? String(device.parent_id) : "";
  $("f-interval").value = device ? device.poll_interval : 10;
  $("f-ping-enabled").checked = device ? device.ping_enabled : true;
  $("f-warn-lat").value = device ? device.warn_latency_ms : 120;
  $("f-warn-loss").value = device ? device.warn_loss_pct : 20;
  $("f-down-thresh").value = device ? device.down_threshold : 2;
  $("f-ports").value = device ? (device.tcp_ports || []).join(", ") : "";
  $("f-http-url").value = device ? device.http_url : "";
  $("f-http-kw").value = device ? (device.http_keyword || "") : "";
  $("f-dns-enabled").checked = device ? Boolean(device.dns_enabled) : false;
  $("f-dns-domain").value = device ? (device.dns_domain || "") : "";
  $("f-dns-ip").value = device ? (device.dns_expected_ip || "") : "";
  $("f-snmp-enabled").checked = device ? device.snmp_enabled : false;
  $("f-snmp-comm").value = device ? device.snmp_community : "public";
  $("f-snmp-port").value = device ? device.snmp_port : 161;
  $("f-snmp-ver").value = device ? device.snmp_version : "2c";
  $("f-warn-cpu").value = device ? device.warn_cpu_pct : 85;
  $("f-warn-mem").value = device ? device.warn_mem_pct : 90;
  $("f-enabled").checked = device ? device.enabled : true;
  $("device-modal").classList.remove("hidden");
}

function parsePorts(str) {
  return str.split(",").map((x) => parseInt(x.trim(), 10)).filter((n) => !Number.isNaN(n) && n >= 1 && n <= 65535);
}

function populateSettingsForm(s) {
  $("s-sound").checked = s.sound_enabled !== "false";
  $("s-desktop").checked = s.desktop_notify === "true";
  $("s-cooldown").value = s.alert_cooldown_sec || 300;
  $("s-tg-en").checked = s.telegram_enabled === "true";
  $("s-tg-tok").value = s.telegram_bot_token || "";
  $("s-tg-chat").value = s.telegram_chat_id || "";
  $("s-dc-en").checked = s.discord_enabled === "true";
  $("s-dc-url").value = s.discord_webhook_url || "";
  $("s-wh-en").checked = s.webhook_enabled === "true";
  $("s-wh-url").value = s.webhook_url || "";
  $("s-em-en").checked = s.email_enabled === "true";
  $("s-smtp-host").value = s.smtp_host || "";
  $("s-smtp-port").value = s.smtp_port || 587;
  $("s-smtp-user").value = s.smtp_user || "";
  $("s-smtp-pass").value = s.smtp_password || "";
  $("s-smtp-from").value = s.smtp_from || "";
  $("s-smtp-to").value = s.smtp_to || "";
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".tab-view").forEach((v) => v.classList.add("hidden"));
  $(`tab-${tabName}`).classList.remove("hidden");
  if (tabName === "topology") renderTopology();
  if (tabName === "sla") loadSlaReport();
  if (tabName === "maintenance") renderMaintenanceList();
}

function connectWs() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  state.ws = ws;

  ws.onopen = () => {
    $("ws-dot").classList.add("live");
    $("ws-status").textContent = "Live stream connected";
  };

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === "device_update" && msg.device) {
      const idx = state.devices.findIndex((d) => d.id === msg.device.id);
      if (idx >= 0) {
        const spark = [...(state.devices[idx].sparkline || []), msg.device.last_latency_ms].slice(-18);
        msg.device.sparkline = spark;
        state.devices[idx] = msg.device;
      } else {
        msg.device.sparkline = [msg.device.last_latency_ms];
        state.devices.push(msg.device);
      }
      updateSummary();
      renderDevices();
      if (state.activeTab === "topology") renderTopology();
      if (state.selectedDeviceId === msg.device.id && !$("detail-modal").classList.contains("hidden")) {
        refreshDetailModal();
      }
    } else if (msg.type === "device_deleted") {
      state.devices = state.devices.filter((d) => d.id !== msg.device_id);
      updateSummary();
      renderDevices();
      if (state.activeTab === "topology") renderTopology();
    } else if (msg.type === "alert_event" && msg.alert) {
      state.alerts.unshift(msg.alert);
      renderAlerts();
      updateSummary();
      playAlarmSound(msg.alert.severity);
      sendDesktopNotification(msg.alert);
      const col = msg.alert.severity === "critical" ? "#dc2626" : msg.alert.severity === "recovery" ? "#059669" : "#d97706";
      showToast(`${msg.alert.device_name}: ${msg.alert.message}`, col);
    }
  };

  ws.onclose = () => {
    $("ws-dot").classList.remove("live");
    $("ws-status").textContent = "Reconnecting...";
    setTimeout(connectWs, 2500);
  };
}

async function init() {
  const data = await api("/api/overview");
  state.devices = data.devices || [];
  state.alerts = data.alerts || [];
  state.maintenanceWindows = data.maintenance_windows || [];
  state.settings = data.settings || {};
  state.soundEnabled = state.settings.sound_enabled !== "false";
  state.desktopNotify = state.settings.desktop_notify === "true";
  $("btn-sound").textContent = state.soundEnabled ? "🔊 Sound ON" : "🔇 Sound OFF";
  populateSettingsForm(state.settings);
  updateSummary();
  renderDevices();
  renderAlerts();
  connectWs();
}

// Navigation & Modal Listeners
$("main-nav").querySelectorAll(".nav-tab").forEach((b) =>
  b.addEventListener("click", () => switchTab(b.dataset.tab))
);

document.querySelectorAll(".modal-close").forEach((btn) =>
  btn.addEventListener("click", () => $(btn.dataset.close).classList.add("hidden"))
);

$("btn-sound").addEventListener("click", async () => {
  state.soundEnabled = !state.soundEnabled;
  $("btn-sound").textContent = state.soundEnabled ? "🔊 Sound ON" : "🔇 Sound OFF";
  if (state.soundEnabled) playAlarmSound("recovery");
  await api("/api/settings", { method: "PUT", body: JSON.stringify({ sound_enabled: state.soundEnabled }) });
});

$("btn-wallboard").addEventListener("click", () => {
  switchTab("overview");
  document.body.classList.toggle("wallboard");
  if (document.body.classList.contains("wallboard") && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
});

$("btn-add-device").addEventListener("click", () => openDeviceForm(null));
$("btn-bulk").addEventListener("click", () => $("bulk-modal").classList.remove("hidden"));
$("btn-settings").addEventListener("click", async () => {
  populateSettingsForm(await api("/api/settings"));
  $("settings-modal").classList.remove("hidden");
});

$("search-input").addEventListener("input", (e) => { state.search = e.target.value; renderDevices(); });
$("group-filter").addEventListener("change", (e) => { state.groupFilter = e.target.value; renderDevices(); });

$("status-filter").querySelectorAll(".pill").forEach((p) =>
  p.addEventListener("click", () => {
    $("status-filter").querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
    p.classList.add("active");
    state.statusFilter = p.dataset.status;
    renderDevices();
  })
);

$("view-switch").querySelectorAll(".pill").forEach((p) =>
  p.addEventListener("click", () => {
    $("view-switch").querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
    p.classList.add("active");
    state.view = p.dataset.view;
    renderDevices();
  })
);

$("history-hours").querySelectorAll(".pill").forEach((p) =>
  p.addEventListener("click", () => {
    $("history-hours").querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
    p.classList.add("active");
    state.historyHours = Number(p.dataset.hours);
    refreshDetailModal();
  })
);

$("sla-hours").querySelectorAll(".pill").forEach((p) =>
  p.addEventListener("click", () => {
    $("sla-hours").querySelectorAll(".pill").forEach((x) => x.classList.remove("active"));
    p.classList.add("active");
    state.slaHours = Number(p.dataset.hours);
    loadSlaReport();
  })
);

$("btn-export-csv").addEventListener("click", () => {
  window.location.href = `/api/reports/export.csv?hours=${state.slaHours}`;
});
$("btn-print-report").addEventListener("click", () => window.print());

document.querySelectorAll(".preset-ports").forEach((b) =>
  b.addEventListener("click", () => { $("f-ports").value = b.dataset.ports; })
);

$("device-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = $("f-id").value;
  const parentVal = $("f-parent").value;
  const payload = {
    name: $("f-name").value,
    host: $("f-host").value,
    device_type: $("f-type").value,
    group_name: $("f-group").value,
    parent_id: parentVal ? Number(parentVal) : null,
    poll_interval: Number($("f-interval").value),
    ping_enabled: $("f-ping-enabled").checked,
    warn_latency_ms: Number($("f-warn-lat").value),
    warn_loss_pct: Number($("f-warn-loss").value),
    down_threshold: Number($("f-down-thresh").value),
    tcp_ports: parsePorts($("f-ports").value),
    http_url: $("f-http-url").value,
    http_keyword: $("f-http-kw").value,
    dns_enabled: $("f-dns-enabled").checked,
    dns_domain: $("f-dns-domain").value,
    dns_expected_ip: $("f-dns-ip").value,
    snmp_enabled: $("f-snmp-enabled").checked,
    snmp_community: $("f-snmp-comm").value,
    snmp_port: Number($("f-snmp-port").value),
    snmp_version: $("f-snmp-ver").value,
    warn_cpu_pct: Number($("f-warn-cpu").value),
    warn_mem_pct: Number($("f-warn-mem").value),
    enabled: $("f-enabled").checked,
  };
  const saved = id
    ? await api(`/api/devices/${id}`, { method: "PUT", body: JSON.stringify(payload) })
    : await api("/api/devices", { method: "POST", body: JSON.stringify(payload) });

  const idx = state.devices.findIndex((d) => d.id === saved.id);
  if (idx >= 0) state.devices[idx] = { ...state.devices[idx], ...saved };
  else state.devices.push(saved);
  $("device-modal").classList.add("hidden");
  updateSummary();
  renderDevices();
  showToast(`Saved ${saved.name}`, "#059669");
});

$("detail-check-now").addEventListener("click", async () => {
  if (!state.selectedDeviceId) return;
  showToast("Running immediate check...");
  await api(`/api/devices/${state.selectedDeviceId}/check`, { method: "POST" });
  await refreshDetailModal();
});

$("detail-maint-btn").addEventListener("click", async () => {
  if (!state.selectedDeviceId) return;
  const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
  const mins = dev && dev.status === "maintenance" ? 0 : 60;
  await api(`/api/devices/${state.selectedDeviceId}/maintenance`, {
    method: "POST",
    body: JSON.stringify({ minutes: mins }),
  });
  await refreshDetailModal();
  showToast(mins ? "Device placed in 1h maintenance" : "Maintenance ended", "#7c3aed");
});

$("detail-edit").addEventListener("click", () => {
  const dev = state.devices.find((d) => d.id === state.selectedDeviceId);
  if (dev) {
    $("detail-modal").classList.add("hidden");
    openDeviceForm(dev);
  }
});

$("detail-delete").addEventListener("click", async () => {
  if (!state.selectedDeviceId) return;
  await api(`/api/devices/${state.selectedDeviceId}`, { method: "DELETE" });
  state.devices = state.devices.filter((d) => d.id !== state.selectedDeviceId);
  $("detail-modal").classList.add("hidden");
  updateSummary();
  renderDevices();
  showToast("Device deleted", "#dc2626");
});

$("btn-ack-all").addEventListener("click", async () => {
  await api("/api/alerts/ack-all", { method: "POST" });
  state.alerts.forEach((a) => (a.acknowledged = true));
  renderAlerts();
  updateSummary();
});

$("bulk-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await api("/api/devices/bulk", {
    method: "POST",
    body: JSON.stringify({
      targets: $("b-targets").value,
      group_name: $("b-group").value,
      device_type: $("b-type").value,
      tcp_ports: parsePorts($("b-ports").value),
    }),
  });
  $("bulk-modal").classList.add("hidden");
  const ov = await api("/api/overview");
  state.devices = ov.devices;
  updateSummary();
  renderDevices();
  showToast(`Imported ${res.created_count} devices`, "#059669");
});

$("maint-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  await api("/api/maintenance", {
    method: "POST",
    body: JSON.stringify({
      title: $("m-title").value,
      target_type: $("m-type").value,
      target_value: $("m-val").value,
      duration_minutes: Number($("m-dur").value),
      reason: $("m-reason").value,
    }),
  });
  state.maintenanceWindows = await api("/api/maintenance");
  renderMaintenanceList();
  $("maint-form").reset();
  showToast("Maintenance window activated", "#7c3aed");
});

$("diag-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("diag-output").textContent = "Probing target... please wait...";
  const res = await api("/api/tools/diagnose", {
    method: "POST",
    body: JSON.stringify({
      host: $("d-host").value,
      mode: $("d-mode").value,
      ports: parsePorts($("d-ports").value),
      dns_domain: $("d-dns").value,
      http_url: $("d-http").value,
      snmp_community: $("d-snmp").value,
    }),
  });
  $("diag-output").textContent = JSON.stringify(res, null, 2);
});

$("discover-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const out = $("disc-results");
  out.innerHTML = `<div class="muted-sm">Scanning subnet (ICMP + common ports)...</div>`;
  const res = await api("/api/tools/discover", {
    method: "POST",
    body: JSON.stringify({ cidr: $("disc-cidr").value }),
  });
  if (!res.ok) {
    out.innerHTML = `<div class="tag tag-bad">${escapeHtml(res.error)}</div>`;
    return;
  }
  if (!res.hosts.length) {
    out.innerHTML = `<div class="muted-sm">Scanned ${res.scanned} IPs — no live hosts responded.</div>`;
    return;
  }
  out.innerHTML = `
    <div class="muted-sm" style="margin-bottom:8px;">Found ${res.alive_count} live host(s) out of ${res.scanned} scanned:</div>
    <div class="table-wrap">
      <table class="noc-table">
        <thead><tr><th>Host</th><th>Latency</th><th>Open Ports</th><th>Type</th><th>Action</th></tr></thead>
        <tbody>
          ${res.hosts.map((h, i) => `
            <tr>
              <td style="font-family:monospace">${escapeHtml(h.host)}</td>
              <td>${h.latency_ms !== null ? h.latency_ms + " ms" : "--"}</td>
              <td>${(h.open_ports || []).join(", ") || "--"}</td>
              <td>${escapeHtml(h.suggested_type)}</td>
              <td><button class="btn btn-xs btn-primary add-disc-btn" data-idx="${i}">+ Monitor</button></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
  out.querySelectorAll(".add-disc-btn").forEach((b) =>
    b.addEventListener("click", async () => {
      const h = res.hosts[Number(b.dataset.idx)];
      const created = await api("/api/devices", {
        method: "POST",
        body: JSON.stringify({
          name: `Host ${h.host}`,
          host: h.host,
          device_type: h.suggested_type,
          group_name: "Discovered",
          tcp_ports: h.open_ports || [],
        }),
      });
      state.devices.push(created);
      updateSummary();
      renderDevices();
      b.textContent = "✓ Added";
      b.disabled = true;
      showToast(`Added ${h.host} to monitoring`, "#059669");
    })
  );
});

$("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if ($("s-desktop").checked && "Notification" in window && Notification.permission === "default") {
    await Notification.requestPermission().catch(() => {});
  }
  const payload = {
    sound_enabled: $("s-sound").checked,
    desktop_notify: $("s-desktop").checked,
    alert_cooldown_sec: $("s-cooldown").value,
    telegram_enabled: $("s-tg-en").checked,
    telegram_bot_token: $("s-tg-tok").value,
    telegram_chat_id: $("s-tg-chat").value,
    discord_enabled: $("s-dc-en").checked,
    discord_webhook_url: $("s-dc-url").value,
    webhook_enabled: $("s-wh-en").checked,
    webhook_url: $("s-wh-url").value,
    email_enabled: $("s-em-en").checked,
    smtp_host: $("s-smtp-host").value,
    smtp_port: $("s-smtp-port").value,
    smtp_user: $("s-smtp-user").value,
    smtp_password: $("s-smtp-pass").value,
    smtp_from: $("s-smtp-from").value,
    smtp_to: $("s-smtp-to").value,
  };
  await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
  state.soundEnabled = $("s-sound").checked;
  state.desktopNotify = $("s-desktop").checked;
  $("btn-sound").textContent = state.soundEnabled ? "🔊 Sound ON" : "🔇 Sound OFF";
  $("settings-modal").classList.add("hidden");
  showToast("Alert settings saved", "#059669");
});

$("btn-test-alert").addEventListener("click", async () => {
  playAlarmSound("critical");
  const res = await api("/api/settings/test-alert", { method: "POST" });
  showToast(`Test alert sent (channels: ${res.channels.join(", ") || "dashboard only"})`);
});

init();
