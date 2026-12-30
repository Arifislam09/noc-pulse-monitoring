import { useEffect, useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { STATUS_STYLE, api } from '../utils/nocUtils'

export function SlaReportsTab({ onSelectDevice }) {
  const [hours, setHours] = useState(24)
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    api(`/api/reports/sla?hours=${hours}`)
      .then((data) => {
        if (active) setReport(data)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [hours])

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            SLA Uptime, Latency Percentiles & MTTR
          </h2>
          <p className="text-xs text-slate-500">
            Fleet reliability metrics, incident counts, and downloadable NOC reports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="inline-flex bg-slate-100 rounded-lg p-1">
            {[1, 6, 24, 72].map((h) => (
              <button
                key={h}
                onClick={() => setHours(h)}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  hours === h
                    ? 'bg-white text-blue-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {h}h
              </button>
            ))}
          </div>

          <a
            href={`/api/reports/export.csv?hours=${hours}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </a>

          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" /> Print Report
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          <span className="text-xs font-semibold text-slate-500">Fleet SLA Uptime</span>
          <div className="text-2xl font-extrabold text-emerald-600 mt-0.5 tabular-nums">
            {report?.fleet_uptime_pct !== null && report?.fleet_uptime_pct !== undefined
              ? `${report.fleet_uptime_pct}%`
              : '--'}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          <span className="text-xs font-semibold text-slate-500">Total Incidents</span>
          <div className="text-2xl font-extrabold text-slate-900 mt-0.5 tabular-nums">
            {report?.total_incidents ?? 0}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          <span className="text-xs font-semibold text-slate-500">Report Window</span>
          <div className="text-2xl font-extrabold text-blue-600 mt-0.5">
            {hours} Hours
          </div>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 font-bold">
              <th className="py-2.5 px-3">Device</th>
              <th className="py-2.5 px-3">Host</th>
              <th className="py-2.5 px-3">Group</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3">Uptime %</th>
              <th className="py-2.5 px-3">Avg RTT</th>
              <th className="py-2.5 px-3">P95 RTT</th>
              <th className="py-2.5 px-3">Avg Loss</th>
              <th className="py-2.5 px-3">Incidents</th>
              <th className="py-2.5 px-3">MTTR</th>
            </tr>
          </thead>
          <tbody>
            {loading && !report ? (
              <tr>
                <td colSpan="10" className="py-8 text-center text-slate-400">
                  Calculating SLA report...
                </td>
              </tr>
            ) : (
              (report?.devices || []).map((r) => {
                const st = STATUS_STYLE[r.status] || STATUS_STYLE.unknown
                const barColor =
                  r.uptime_pct >= 99.5
                    ? 'bg-emerald-500'
                    : r.uptime_pct >= 95
                    ? 'bg-amber-500'
                    : 'bg-rose-500'
                return (
                  <tr
                    key={r.id}
                    onClick={() => onSelectDevice(r.id)}
                    className="border-b border-slate-100 hover:bg-slate-50 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-semibold text-slate-900">{r.name}</td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{r.host}</td>
                    <td className="py-2.5 px-3 text-slate-600">{r.group_name}</td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${st.badge}`}
                      >
                        {st.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <span className="font-bold tabular-nums w-14">
                          {r.uptime_pct !== null ? `${r.uptime_pct}%` : '--'}
                        </span>
                        {r.uptime_pct !== null && (
                          <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${barColor}`}
                              style={{ width: `${r.uptime_pct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {r.avg_latency_ms !== null ? `${r.avg_latency_ms} ms` : '--'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {r.p95_latency_ms !== null ? `${r.p95_latency_ms} ms` : '--'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {r.avg_loss_pct !== null ? `${r.avg_loss_pct}%` : '--'}
                    </td>
                    <td className="py-2.5 px-3 tabular-nums">{r.incidents}</td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {r.mttr_min !== null ? `${r.mttr_min} min` : '--'}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
