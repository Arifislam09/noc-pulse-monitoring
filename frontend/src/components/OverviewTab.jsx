import { useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  LayoutGrid,
  RefreshCw,
  Search,
  Table2,
  XCircle,
} from 'lucide-react'
import { DeviceIcon } from './DeviceIcon'
import { Sparkline } from './Sparkline'
import { STATUS_STYLE, formatBps, timeAgo } from '../utils/nocUtils'

export function OverviewTab({
  devices,
  alerts,
  wallboard,
  onSelectDevice,
  onCheckNow,
  onAckAlert,
  onAckAll,
}) {
  const [search, setSearch] = useState('')
  const [groupFilter, setGroupFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [view, setView] = useState('cards')
  const [checkingId, setCheckingId] = useState(null)

  const summary = useMemo(() => {
    const total = devices.length
    const up = devices.filter((d) => d.status === 'up').length
    const degraded = devices.filter((d) => d.status === 'degraded').length
    const down = devices.filter((d) => d.status === 'down').length
    const maint = devices.filter((d) => d.status === 'maintenance').length
    const lats = devices
      .map((d) => d.last_latency_ms)
      .filter((v) => v !== null && v !== undefined)
    const avgLat = lats.length
      ? `${(lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(1)} ms`
      : '-- ms'
    const activeAlerts = alerts.filter(
      (a) =>
        !a.acknowledged &&
        !a.resolved_at &&
        (a.severity === 'critical' || a.severity === 'warning')
    ).length
    return { total, up, degraded, down, maint, avgLat, activeAlerts }
  }, [devices, alerts])

  const groups = useMemo(
    () => [...new Set(devices.map((d) => d.group_name || 'Core'))].sort(),
    [devices]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return devices.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false
      if (groupFilter !== 'all' && d.group_name !== groupFilter) return false
      if (q) {
        const hay = `${d.name} ${d.host} ${d.group_name} ${d.device_type}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [devices, search, groupFilter, statusFilter])

  const denom = Math.max(summary.total, 1)

  const handleQuickCheck = async (e, id) => {
    e.stopPropagation()
    setCheckingId(id)
    try {
      await onCheckNow(id)
    } finally {
      setCheckingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Total Monitored
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {summary.total}
          </div>
          <div className="flex h-1.5 rounded-full overflow-hidden bg-slate-100 mt-2.5">
            <div
              className="bg-emerald-500 transition-all"
              style={{ width: `${(summary.up / denom) * 100}%` }}
            />
            <div
              className="bg-amber-500 transition-all"
              style={{ width: `${(summary.degraded / denom) * 100}%` }}
            />
            <div
              className="bg-rose-600 transition-all"
              style={{ width: `${(summary.down / denom) * 100}%` }}
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Online (Up)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-600 mt-1 tabular-nums">
            {summary.up}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Healthy targets</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Degraded</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold text-amber-600 mt-1 tabular-nums">
            {summary.degraded}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">High latency / warn</div>
        </div>

        <div
          className={`bg-white border rounded-xl p-4 shadow-xs transition ${
            summary.down > 0
              ? 'border-rose-400 ring-2 ring-rose-500/15 bg-rose-50/20'
              : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Critical (Down)</span>
            <XCircle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold text-rose-600 mt-1 tabular-nums">
            {summary.down}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Unreachable</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <span>Avg Latency</span>
            <Activity className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {summary.avgLat}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Fleet ICMP RTT</div>
        </div>

        <div
          className={`bg-white border rounded-xl p-4 shadow-xs transition ${
            summary.activeAlerts > 0
              ? 'border-amber-400 ring-2 ring-amber-500/15'
              : 'border-slate-200'
          }`}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Active Alerts
          </div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1 tabular-nums">
            {summary.activeAlerts}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Unacknowledged</div>
        </div>
      </div>

      {/* Filter Toolbar */}
      {!wallboard && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search host, IP, group..."
                className="pl-9 pr-3 py-1.5 w-60 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
            </div>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Groups</option>
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>

            <div className="inline-flex bg-white border border-slate-200 rounded-lg p-1 shadow-xs">
              {[
                ['all', 'All'],
                ['up', 'Up'],
                ['degraded', 'Degraded'],
                ['down', 'Down'],
                ['maintenance', 'Maint'],
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    statusFilter === key
                      ? 'bg-blue-50 text-blue-600'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex bg-white border border-slate-200 rounded-lg p-1 shadow-xs">
            <button
              onClick={() => setView('cards')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                view === 'cards' ? 'bg-blue-50 text-blue-600' : 'text-slate-500'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Cards
            </button>
            <button
              onClick={() => setView('table')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                view === 'table' ? 'bg-blue-50 text-blue-600' : 'text-slate-500'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" /> Matrix
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div
        className={`grid gap-4 items-start ${
          wallboard ? 'grid-cols-1' : 'grid-cols-1 xl:grid-cols-[1fr_350px]'
        }`}
      >
        {/* Devices Area */}
        <div>
          {!filtered.length ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500">
              No monitored devices match this filter.
            </div>
          ) : view === 'table' ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto shadow-xs">
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 font-bold">
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Device</th>
                    <th className="py-2.5 px-3">Host / IP</th>
                    <th className="py-2.5 px-3">Group</th>
                    <th className="py-2.5 px-3">Latency</th>
                    <th className="py-2.5 px-3">Loss</th>
                    <th className="py-2.5 px-3">Ports</th>
                    <th className="py-2.5 px-3">HTTP / DNS</th>
                    <th className="py-2.5 px-3">SNMP</th>
                    <th className="py-2.5 px-3">Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((d) => {
                    const st = STATUS_STYLE[d.status] || STATUS_STYLE.unknown
                    const ports = d.last_ports || []
                    const okP = ports.filter((p) => p.open).length
                    const snmp = d.last_snmp || {}
                    return (
                      <tr
                        key={d.id}
                        onClick={() => onSelectDevice(d.id)}
                        className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer transition"
                      >
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${st.badge}`}
                          >
                            {st.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900">
                          <span className="inline-flex items-center gap-1.5">
                            <DeviceIcon
                              type={d.device_type}
                              className="w-3.5 h-3.5 text-slate-400"
                            />
                            {d.name}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600">
                          {d.host}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{d.group_name}</td>
                        <td className="py-2.5 px-3 tabular-nums">
                          {d.last_latency_ms !== null ? `${d.last_latency_ms} ms` : '--'}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums">
                          {d.last_loss_pct !== null ? `${d.last_loss_pct}%` : '--'}
                        </td>
                        <td className="py-2.5 px-3">
                          {ports.length ? `${okP}/${ports.length} open` : '--'}
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          {d.http_url
                            ? `HTTP ${d.last_http_status ?? 'ERR'}`
                            : d.dns_enabled
                            ? `DNS ${d.last_dns_ms ?? '--'}ms`
                            : '--'}
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          {d.snmp_enabled
                            ? snmp.ok
                              ? `CPU ${snmp.cpu_pct ?? '--'}% • ↓${formatBps(snmp.rx_bps)}`
                              : 'SNMP err'
                            : '--'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-500">
                          {timeAgo(d.last_checked_at)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3.5">
              {filtered.map((d) => {
                const st = STATUS_STYLE[d.status] || STATUS_STYLE.unknown
                const ports = d.last_ports || []
                const snmp = d.last_snmp || {}
                const reasons = d.reasons || []

                return (
                  <div
                    key={d.id}
                    onClick={() => onSelectDevice(d.id)}
                    className={`group rounded-xl border border-slate-200 border-t-4 ${st.borderTop} ${st.cardBg} p-4 shadow-xs hover:shadow-md hover:-translate-y-0.5 transition cursor-pointer`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="p-2 rounded-lg bg-slate-100 text-slate-600 shrink-0">
                          <DeviceIcon type={d.device_type} className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-[15px] text-slate-900 truncate">
                            {d.name}
                          </div>
                          <div className="font-mono text-xs text-slate-500 truncate">
                            {d.host} • {d.group_name}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={(e) => handleQuickCheck(e, d.id)}
                          title="Check Now"
                          className="opacity-0 group-hover:opacity-100 p-1 rounded-md hover:bg-slate-100 text-slate-500 transition cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              checkingId === d.id ? 'animate-spin text-blue-600' : ''
                            }`}
                          />
                        </button>
                        <span
                          className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${st.badge}`}
                        >
                          {st.label}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 bg-slate-50 border border-slate-200/80 rounded-lg px-1.5 py-1">
                      <Sparkline points={d.sparkline} status={d.status} />
                    </div>

                    <div className="grid grid-cols-3 gap-2 mt-3 pt-2.5 border-t border-slate-100">
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          Latency
                        </span>
                        <strong className="text-sm text-slate-900 tabular-nums">
                          {d.last_latency_ms !== null ? `${d.last_latency_ms} ms` : '--'}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          Loss
                        </span>
                        <strong className="text-sm text-slate-900 tabular-nums">
                          {d.last_loss_pct !== null ? `${d.last_loss_pct}%` : '--'}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          Checked
                        </span>
                        <strong className="text-xs font-semibold text-slate-700">
                          {timeAgo(d.last_checked_at)}
                        </strong>
                      </div>
                    </div>

                    {reasons.length > 0 && (
                      <div
                        className={`mt-2 text-xs font-semibold truncate ${
                          d.status === 'down' ? 'text-rose-600' : 'text-amber-600'
                        }`}
                        title={reasons.join('; ')}
                      >
                        ⚠ {reasons.join(' • ')}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5 mt-2.5">
                      {ports.map((p) => (
                        <span
                          key={p.port}
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                            p.open
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {p.service}:{p.port}
                        </span>
                      ))}
                      {d.http_url && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                            d.last_http_status && d.last_http_status < 400
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          HTTP {d.last_http_status ?? 'ERR'}
                          {d.last_ssl_days !== null ? ` • SSL ${d.last_ssl_days}d` : ''}
                        </span>
                      )}
                      {d.dns_enabled && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                            d.last_dns_ok
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          DNS {d.last_dns_ms !== null ? `${d.last_dns_ms}ms` : 'ERR'}
                        </span>
                      )}
                      {d.snmp_enabled && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                            snmp.ok
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {snmp.ok
                            ? `CPU ${snmp.cpu_pct ?? '--'}% • RAM ${snmp.mem_pct ?? '--'}% • ↓${formatBps(
                                snmp.rx_bps
                              )}`
                            : 'SNMP Unreachable'}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Live Incident Feed Sidebar */}
        {!wallboard && (
          <aside className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs xl:max-h-[calc(100vh-190px)] flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Live Incident Feed</h3>
                <p className="text-xs text-slate-500">Real-time alerts & recoveries</p>
              </div>
              <button
                onClick={onAckAll}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" /> ACK All
              </button>
            </div>

            <div className="overflow-y-auto space-y-2.5 pr-0.5">
              {!alerts.length ? (
                <div className="text-xs text-slate-400 text-center py-8">
                  No incidents recorded yet.
                </div>
              ) : (
                alerts.slice(0, 40).map((a) => {
                  const sevStyle =
                    a.severity === 'critical'
                      ? 'border-l-rose-600 bg-rose-50/40'
                      : a.severity === 'recovery'
                      ? 'border-l-emerald-600 bg-emerald-50/40'
                      : 'border-l-amber-500 bg-amber-50/40'
                  return (
                    <div
                      key={a.id}
                      className={`border border-slate-200 border-l-4 ${sevStyle} rounded-lg p-2.5 transition ${
                        a.acknowledged ? 'opacity-55' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                        <strong className="text-slate-800">
                          {a.severity.toUpperCase()} • {a.device_name}
                        </strong>
                        <span>{timeAgo(a.created_at)}</span>
                      </div>
                      <div className="text-xs text-slate-700 leading-relaxed">
                        {a.message}
                      </div>
                      {a.notes && (
                        <div className="text-[11px] text-slate-500 mt-1">
                          📝 {a.notes}
                        </div>
                      )}
                      <div className="flex items-center justify-between mt-2">
                        <span className="text-[11px] text-slate-400">
                          {(a.notified_channels || []).join(', ') || 'dashboard'}
                        </span>
                        {!a.acknowledged ? (
                          <button
                            onClick={() => {
                              const notes = prompt('Optional RCA / Acknowledge note:', '')
                              if (notes !== null) onAckAlert(a.id, notes)
                            }}
                            className="px-2 py-0.5 text-[11px] font-semibold bg-white border border-slate-200 hover:bg-slate-100 rounded-md text-slate-700 cursor-pointer"
                          >
                            ACK
                          </button>
                        ) : (
                          <span className="text-[11px] text-emerald-600 font-semibold">
                            ✓ acknowledged
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
