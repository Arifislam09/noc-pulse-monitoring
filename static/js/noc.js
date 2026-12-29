const state = {
  devices: [],
  alerts: [],
  settings: {},
  statusFilter: "all",
  groupFilter: "all",
  search: "",
  view: "cards",
  soundEnabled: true,
  selectedDeviceId: null,
  historyHours: 6,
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

function showToast(msg, color = "#38bdf8") {
  const el = document.createElement("div");
  el.className = "toast";
  el.style.borderLeftColor = color;
  el.textContent = msg;
  $("toast-container").appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

// Web Audio API NOC Alarm Chimes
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
      gain.gain.setValueAtTime(0.14, ctx.currentTime + startOffset);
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
    // Ignore autoplay blocks until user interacts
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

function updateSummary() {
  const devs = state.devices;
  const up = devs.filter((d) => d.status === "up").length;
  const deg = devs.filter((d) => d.status === "degraded").length;
  const down = devs.filter((d) => d.status === "down").length;
  const lats = devs.map((d) => d.last_latency_ms).filter((v) => v !== null && v !== undefined);
  const avg = lats.length ? (lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(1) + " ms" : "-- ms";
  const activeAlerts = state.alerts.filter(
    (a) => !a.acknowledged && !a.resolved_at && (a.severity === "critical" || a.severity === "warning")
  ).length;

  $("kpi-total").textContent = devs.length;
  $("kpi-up").textContent = up;
  $("kpi-degraded").textContent = deg;
  $("kpi-down").textContent = down;
  $("kpi-latency").textContent = avg;
  $("kpi-alerts").textContent = activeAlerts;
  $("kpi-down-card").classList.toggle("kpi-alert-pulse", down > 0);
  $("kpi-alerts-card").classList.toggle("kpi-alert-pulse", activeAlerts > 0);

  // Refresh groups dropdown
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
    container.innerHTML = `<div class="kpi-card" style="text-align:center;padding:30px;color:var(--muted);">No devices match this filter.</div>`;
    return;
  }

  if (state.view === "table") {
    container.className = "table-wrap";
    container.innerHTML = `
      <table class="noc-table">
        <thead>
          <tr>
            <th>Status</th><th>Device</th><th>Host / IP</th><th>Group</th>
            <th>Latency</th><th>Loss</th><th>Ports</th><th>SNMP CPU / Traffic</th><th>Checked</th>
          </tr>
        </thead>
        <tbody>
          ${list.map((d) => {
            const ports = d.last_ports || [];
            const okP = ports.filter((p) => p.open).length;
            const snmp = d.last_snmp || {};
            const snmpTxt = snmp.ok
              ? `CPU ${snmp.cpu_pct ?? "--"}% • ↓${formatBps(snmp.rx_bps)}`
              : (d.snmp_enabled ? "SNMP err" : "--");
            return `
              <tr data-id="${d.id}">
                <td><span class="status-badge badge-${d.status}">${d.status}</span></td>
                <td><strong>${escapeHtml(d.name)}</strong></td>
                <td style="font-family:monospace">${escapeHtml(d.host)}</td>
                <td>${escapeHtml(d.group_name)}</td>
                <td>${d.last_latency_ms !== null ? d.last_latency_ms + " ms" : "--"}</td>
                <td>${d.last_loss_pct !== null ? d.last_loss_pct + "%" : "--"}</td>
                <td>${ports.length ? `${okP}/${ports.length} open` : "--"}</td>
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
    const portTags = ports.map((p) =>
      `<span class="tag ${p.open ? "tag-ok" : "tag-bad"}">${escapeHtml(p.service)}:${p.port}</span>`
    ).join("");
    const httpTag = d.http_url
      ? `<span class="tag ${d.last_http_status && d.last_http_status < 400 ? "tag-ok" : "tag-bad"}">HTTP ${d.last_http_status ?? "ERR"}${d.last_ssl_days !== null ? ` • SSL ${d.last_ssl_days}d` : ""}</span>`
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
        <div class="card-metrics">
          <div class="metric-cell"><span>Latency</span><strong>${d.last_latency_ms !== null ? d.last_latency_ms + " ms" : "--"}</strong></div>
          <div class="metric-cell"><span>Packet Loss</span><strong>${d.last_loss_pct !== null ? d.last_loss_pct + "%" : "--"}</strong></div>
          <div class="metric-cell"><span>Checked</span><strong>${timeAgo(d.last_checked_at)}</strong></div>
        </div>
        <div class="card-tags">${portTags}${httpTag}${snmpTag}</div>
      </div>`;
  }).join("");

  container.querySelectorAll(".device-card").forEach((card) =>
    card.addEventListener("click", () => openDetailModal(Number(card.dataset.id)))
  );
}

function renderAlerts() {
  const el = $("alerts-list");
  if (!state.alerts.length) {
    el.innerHTML = `<div class="muted-sm" style="padding:16px;text-align:center;">No alerts recorded yet.</div>`;
    return;
  }
  el.innerHTML = state.alerts.slice(0, 40).map((a) => `
    <div class="alert-item sev-${a.severity} ${a.acknowledged ? "acked" : ""}">
      <div class="alert-head">
        <strong>${a.severity.toUpperCase()} • ${escapeHtml(a.device_name)}</strong>
        <span>${timeAgo(a.created_at)}</span>
      </div>
      <div class="alert-msg">${escapeHtml(a.message)}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;">
        <span class="muted-sm">${(a.notified_channels || []).join(", ") || "dashboard"}</span>
        ${!a.acknowledged ? `<button class="btn btn-xs btn-ghost ack-btn" data-id="${a.id}">ACK</button>` : `<span class="muted-sm">✓ acked</span>`}
      </div>
    </div>
  `).join("");

  el.querySelectorAll(".ack-btn").forEach((btn) =>
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = Number(btn.dataset.id);
      await api(`/api/alerts/${id}/ack`, { method: "POST" });
      const found = state.alerts.find((x) => x.id === id);
      if (found) found.acknowledged = true;
      renderAlerts();
      updateSummary();
    })
  );
}

function renderSvgChart(samples) {
  const container = $("latency-chart");
  const pts = samples.filter((s) => s.latency_ms !== null && s.latency_ms !== undefined);
  if (pts.length < 2) {
    container.innerHTML = `<div class="muted-sm" style="padding:60px;text-align:center;">Collecting samples for chart...</div>`;
    return;
  }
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
      <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#334155" stroke-width="1"/>
      <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#334155" stroke-width="1"/>
      <polygon points="${area}" fill="rgba(56, 189, 248, 0.16)" />
      <polyline points="${coords.join(" ")}" fill="none" stroke="#38bdf8" stroke-width="2.2" />
      <text x="${pad + 4}" y="${pad + 10}" fill="#94a3b8" font-size="11">Max ${maxLat.toFixed(0)} ms</text>
      <text x="${pad + 4}" y="${h - pad - 4}" fill="#94a3b8" font-size="11">0 ms (${pts.length} samples)</text>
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

  $("detail-uptime").textContent = data.uptime_pct !== null ? data.uptime_pct + "%" : "--";
  $("detail-latency").textContent = d.last_latency_ms !== null ? d.last_latency_ms + " ms" : "--";
  $("detail-jitter").textContent = d.last_jitter_ms !== null ? d.last_jitter_ms + " ms" : "--";
  $("detail-loss").textContent = d.last_loss_pct !== null ? d.last_loss_pct + "%" : "--";
  $("detail-http").textContent = d.http_url
    ? `${d.last_http_status ?? "ERR"} (${d.last_http_ms ?? "--"} ms)`
    : "Disabled";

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
  $("device-modal-title").textContent = device ? "Edit Monitored Device" : "Add Monitored Device";
  $("f-id").value = device ? device.id : "";
  $("f-name").value = device ? device.name : "";
  $("f-host").value = device ? device.host : "";
  $("f-type").value = device ? device.device_type : "server";
  $("f-group").value = device ? device.group_name : "Core";
  $("f-interval").value = device ? device.poll_interval : 10;
  $("f-ping-enabled").checked = device ? device.ping_enabled : true;
  $("f-warn-lat").value = device ? device.warn_latency_ms : 120;
  $("f-warn-loss").value = device ? device.warn_loss_pct : 20;
  $("f-down-thresh").value = device ? device.down_threshold : 2;
  $("f-ports").value = device ? (device.tcp_ports || []).join(", ") : "";
  $("f-http-url").value = device ? device.http_url : "";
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
      if (idx >= 0) state.devices[idx] = msg.device;
      else state.devices.push(msg.device);
      updateSummary();
      renderDevices();
      if (state.selectedDeviceId === msg.device.id && !$("detail-modal").classList.contains("hidden")) {
        refreshDetailModal();
      }
    } else if (msg.type === "device_deleted") {
      state.devices = state.devices.filter((d) => d.id !== msg.device_id);
      updateSummary();
      renderDevices();
    } else if (msg.type === "alert_event" && msg.alert) {
      state.alerts.unshift(msg.alert);
      renderAlerts();
      updateSummary();
      playAlarmSound(msg.alert.severity);
      showToast(`${msg.alert.device_name}: ${msg.alert.message}`, msg.alert.severity === "critical" ? "#ef4444" : msg.alert.severity === "recovery" ? "#10b981" : "#f59e0b");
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
  state.settings = data.settings || {};
  state.soundEnabled = state.settings.sound_enabled !== "false";
  $("btn-sound").textContent = state.soundEnabled ? "🔊 Sound: ON" : "🔇 Sound: OFF";
  populateSettingsForm(state.settings);
  updateSummary();
  renderDevices();
  renderAlerts();
  connectWs();
}

// Event bindings
document.querySelectorAll(".modal-close").forEach((btn) =>
  btn.addEventListener("click", () => $(btn.dataset.close).classList.add("hidden"))
);

$("btn-sound").addEventListener("click", async () => {
  state.soundEnabled = !state.soundEnabled;
  $("btn-sound").textContent = state.soundEnabled ? "🔊 Sound: ON" : "🔇 Sound: OFF";
  if (state.soundEnabled) playAlarmSound("recovery");
  await api("/api/settings", { method: "PUT", body: JSON.stringify({ sound_enabled: state.soundEnabled }) });
});

$("btn-wallboard").addEventListener("click", () => {
  document.body.classList.toggle("wallboard");
  if (document.body.classList.contains("wallboard") && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen().catch(() => {});
  } else if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
});

$("btn-add-device").addEventListener("click", () => openDeviceForm(null));
$("btn-bulk").addEventListener("click", () => $("bulk-modal").classList.remove("hidden"));
$("btn-diagnose").addEventListener("click", () => $("diag-modal").classList.remove("hidden"));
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

document.querySelectorAll(".preset-ports").forEach((b) =>
  b.addEventListener("click", () => { $("f-ports").value = b.dataset.ports; })
);

$("device-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = $("f-id").value;
  const payload = {
    name: $("f-name").value,
    host: $("f-host").value,
    device_type: $("f-type").value,
    group_name: $("f-group").value,
    poll_interval: Number($("f-interval").value),
    ping_enabled: $("f-ping-enabled").checked,
    warn_latency_ms: Number($("f-warn-lat").value),
    warn_loss_pct: Number($("f-warn-loss").value),
    down_threshold: Number($("f-down-thresh").value),
    tcp_ports: parsePorts($("f-ports").value),
    http_url: $("f-http-url").value,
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
  if (idx >= 0) state.devices[idx] = saved;
  else state.devices.push(saved);
  $("device-modal").classList.add("hidden");
  updateSummary();
  renderDevices();
  showToast(`Saved ${saved.name}`);
});

$("detail-check-now").addEventListener("click", async () => {
  if (!state.selectedDeviceId) return;
  showToast("Running immediate check...");
  await api(`/api/devices/${state.selectedDeviceId}/check`, { method: "POST" });
  await refreshDetailModal();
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
  showToast("Device deleted", "#ef4444");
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
  showToast(`Imported ${res.created_count} devices`, "#10b981");
});

$("diag-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("diag-output").textContent = "Probing target (ICMP + TCP + HTTP + SNMP)...";
  const res = await api("/api/tools/diagnose", {
    method: "POST",
    body: JSON.stringify({
      host: $("d-host").value,
      mode: "all",
      ports: parsePorts($("d-ports").value),
      http_url: $("d-http").value,
      snmp_community: $("d-snmp").value,
    }),
  });
  $("diag-output").textContent = JSON.stringify(res, null, 2);
});

$("settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    sound_enabled: $("s-sound").checked,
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
  $("btn-sound").textContent = state.soundEnabled ? "🔊 Sound: ON" : "🔇 Sound: OFF";
  $("settings-modal").classList.add("hidden");
  showToast("Alert settings saved", "#10b981");
});

$("btn-test-alert").addEventListener("click", async () => {
  playAlarmSound("critical");
  const res = await api("/api/settings/test-alert", { method: "POST" });
  showToast(`Test alert sent (channels: ${res.channels.join(", ") || "dashboard only"})`);
});

init();
