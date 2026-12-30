import { useEffect, useState } from 'react'
import { Edit3, RefreshCw, Trash2, Wrench, X } from 'lucide-react'
import { STATUS_STYLE, api, formatBps } from '../utils/nocUtils'

function AreaChart({ samples, mode = 'latency' }) {
  if (mode === 'latency') {
    const pts = samples.filter((s) => s.latency_ms !== null && s.latency_ms !== undefined)
    if (pts.length < 2) {
      return (
        <div className="h-44 flex items-center justify-center text-xs text-slate-400">
          Collecting latency samples...
        </div>
      )
    }
    const w = 860
    const h = 165
    const pad = 28
    const maxLat = Math.max(10, ...pts.map((p) => p.latency_ms)) * 1.15
    const coords = pts.map((p, i) => {
      const x = pad + (i / (pts.length - 1)) * (w - pad * 2)
      const y = h - pad - (p.latency_ms / maxLat) * (h - pad * 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    const area = `${pad},${h - pad} ${coords.join(' ')} ${w - pad},${h - pad}`
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-44" preserveAspectRatio="none">
        <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#cbd5e1" strokeWidth="1" />
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#cbd5e1" strokeWidth="1" />
        <polygon points={area} fill="rgba(37, 99, 235, 0.14)" />
        <polyline points={coords.join(' ')} fill="none" stroke="#2563eb" strokeWidth="2.2" />
        <text x={pad + 6} y={pad + 10} fill="#64748b" fontSize="11">
          Peak {maxLat.toFixed(0)} ms
        </text>
        <text x={pad + 6} y={h - pad - 4} fill="#64748b" fontSize="11">
          0 ms ({pts.length} samples)
        </text>
      </svg>
    )
  }

  const bwPts = samples.filter((s) => s.rx_bps !== null || s.tx_bps !== null)
  if (bwPts.length < 2) return null
  const w = 860
  const h = 145
  const pad = 28
  const maxBps =
    Math.max(1000, ...bwPts.map((p) => Math.max(p.rx_bps || 0, p.tx_bps || 0))) * 1.15
  const rxCoords = bwPts.map((p, i) => {
    const x = pad + (i / (bwPts.length - 1)) * (w - pad * 2)
    const y = h - pad - ((p.rx_bps || 0) / maxBps) * (h - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const txCoords = bwPts.map((p, i) => {
    const x = pad + (i / (bwPts.length - 1)) * (w - pad * 2)
    const y = h - pad - ((p.tx_bps || 0) / maxBps) * (h - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-36 mt-2 border-t border-slate-200 pt-2"
      preserveAspectRatio="none"
    >
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#cbd5e1" strokeWidth="1" />
      <polyline points={rxCoords.join(' ')} fill="none" stroke="#059669" strokeWidth="2" />
      <polyline points={txCoords.join(' ')} fill="none" stroke="#7c3aed" strokeWidth="2" />
      <text x={pad + 6} y={pad + 8} fill="#059669" fontSize="11">
        Rx Peak {formatBps(maxBps)} (Green) / Tx (Purple)
      </text>
    </svg>
  )
}

export function DeviceDetailModal({
  deviceId,
  refreshToken,
  onClose,
  onEdit,
  onDelete,
  onCheckNow,
  onToggleMaint,
}) {
  const [hours, setHours] = useState(6)
  const [data, setData] = useState(null)

  useEffect(() => {
    if (!deviceId) return
    let active = true
    api(`/api/devices/${deviceId}/history?hours=${hours}`).then((res) => {
      if (active) setData(res)
    })
    return () => {
      active = false
    }
  }, [deviceId, hours, refreshToken])

  if (!deviceId || !data) return null

  const d = data.device
  const st = STATUS_STYLE[d.status] || STATUS_STYLE.unknown
  const ports = d.last_ports || []
  const snmp = d.last_snmp || {}
  const reasons = d.reasons || []

  const httpInfo = d.http_url
    ? `HTTP ${d.last_http_status ?? 'ERR'}${
        d.last_ssl_days !== null ? ` • SSL ${d.last_ssl_days}d` : ''
      }`
    : d.dns_enabled
    ? `DNS ${d.last_dns_ms ?? '--'}ms`
    : 'Disabled'

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2.5">
              <span
                className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full border ${st.badge}`}
              >
                {st.label}
              </span>
              <h2 className="text-lg font-bold text-slate-900">{d.name}</h2>
              <span className="text-xs font-semibold px-2 py-0.5 bg-slate-200/70 text-slate-600 rounded-md">
                {d.group_name}
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {d.host} • {d.device_type} • poll every {d.poll_interval}s
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onCheckNow(d.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Check Now
            </button>
            <button
              onClick={() => onToggleMaint(d)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5 text-violet-600" />{' '}
              {d.status === 'maintenance' ? 'End Maint' : 'Maint 1h'}
            </button>
            <button
              onClick={() => onEdit(d)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" /> Edit
            </button>
            <button
              onClick={() => onDelete(d.id)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-semibold cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
            <button
              onClick={onClose}
              className="p-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {reasons.length > 0 && (
            <div className="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg text-xs font-semibold">
              Active Issues: {reasons.join(' • ')}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="block text-[11px] text-slate-500 font-semibold">Uptime</span>
              <strong className="text-base text-slate-900">
                {data.uptime_pct !== null ? `${data.uptime_pct}%` : '--'}
              </strong>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="block text-[11px] text-slate-500 font-semibold">Latency</span>
              <strong className="text-base text-slate-900">
                {d.last_latency_ms !== null ? `${d.last_latency_ms} ms` : '--'}
              </strong>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="block text-[11px] text-slate-500 font-semibold">Jitter</span>
              <strong className="text-base text-slate-900">
                {d.last_jitter_ms !== null ? `${d.last_jitter_ms} ms` : '--'}
              </strong>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="block text-[11px] text-slate-500 font-semibold">Packet Loss</span>
              <strong className="text-base text-slate-900">
                {d.last_loss_pct !== null ? `${d.last_loss_pct}%` : '--'}
              </strong>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
              <span className="block text-[11px] text-slate-500 font-semibold">
                HTTP / SSL / DNS
              </span>
              <strong className="text-sm text-slate-900">{httpInfo}</strong>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-bold text-slate-800">
                Latency & Bandwidth History
              </span>
              <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5">
                {[1, 6, 24, 72].map((h) => (
                  <button
                    key={h}
                    onClick={() => setHours(h)}
                    className={`px-2 py-0.5 rounded-md text-xs font-semibold cursor-pointer ${
                      hours === h ? 'bg-blue-50 text-blue-600' : 'text-slate-500'
                    }`}
                  >
                    {h}h
                  </button>
                ))}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-2">
              <AreaChart samples={data.samples} mode="latency" />
              <AreaChart samples={data.samples} mode="bandwidth" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <h4 className="text-xs font-bold uppercase text-blue-600 mb-2.5">
                TCP Port Checks
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {ports.length ? (
                  ports.map((p) => (
                    <span
                      key={p.port}
                      className={`text-xs font-semibold px-2 py-1 rounded-md border ${
                        p.open
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {p.service} ({p.port}) {p.open ? `${p.latency_ms}ms` : 'CLOSED'}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-400">No TCP ports configured</span>
                )}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <h4 className="text-xs font-bold uppercase text-blue-600 mb-2.5">
                SNMP System Telemetry
              </h4>
              {!d.snmp_enabled ? (
                <span className="text-xs text-slate-400">SNMP disabled for this device</span>
              ) : !snmp.ok ? (
                <span className="text-xs font-semibold px-2 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-md">
                  {snmp.error || 'SNMP poll failed'}
                </span>
              ) : (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-slate-500">sysName:</span>{' '}
                    <strong>{snmp.sys_name || '--'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Uptime:</span>{' '}
                    <strong>{snmp.uptime || '--'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">CPU Load:</span>{' '}
                    <strong>{snmp.cpu_pct ?? '--'}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Memory Used:</span>{' '}
                    <strong>{snmp.mem_pct ?? '--'}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Total Rx:</span>{' '}
                    <strong>{formatBps(snmp.rx_bps)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Total Tx:</span>{' '}
                    <strong>{formatBps(snmp.tx_bps)}</strong>
                  </div>
                </div>
              )}
            </div>
          </div>

          {d.snmp_enabled && snmp.ok && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
              <h4 className="text-xs font-bold uppercase text-blue-600 mb-2.5">
                SNMP Network Interfaces
              </h4>
              <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold">
                      <th className="py-2 px-2.5">Interface</th>
                      <th className="py-2 px-2.5">Status</th>
                      <th className="py-2 px-2.5">Speed</th>
                      <th className="py-2 px-2.5">Rx Traffic</th>
                      <th className="py-2 px-2.5">Tx Traffic</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(snmp.interfaces || []).map((ifc) => (
                      <tr key={ifc.index} className="border-b border-slate-100">
                        <td className="py-2 px-2.5 font-semibold">{ifc.name}</td>
                        <td className="py-2 px-2.5">
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                              ifc.oper_status === 'up'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}
                          >
                            {ifc.oper_status}
                          </span>
                        </td>
                        <td className="py-2 px-2.5">
                          {ifc.speed_mbps ? `${ifc.speed_mbps} Mbps` : '--'}
                        </td>
                        <td className="py-2 px-2.5">{formatBps(ifc.rx_bps)}</td>
                        <td className="py-2 px-2.5">{formatBps(ifc.tx_bps)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
