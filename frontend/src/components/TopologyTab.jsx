import { useState } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { STATUS_STYLE } from '../utils/nocUtils'

export function TopologyTab({ devices, onSelectDevice }) {
  const [zoom, setZoom] = useState(1)

  if (!devices.length) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500">
        Add devices to view the live network topology map.
      </div>
    )
  }

  const byId = new Map(devices.map((d) => [d.id, d]))
  const roots = devices.filter((d) => !d.parent_id || !byId.has(d.parent_id))
  const children = devices.filter((d) => d.parent_id && byId.has(d.parent_id))

  const width = Math.max(960, Math.max(roots.length, children.length) * 200 + 100)
  const height = children.length ? 450 : 320
  const hubX = width / 2
  const hubY = 58

  const pos = new Map()
  roots.forEach((d, i) => {
    const x = ((i + 1) / (roots.length + 1)) * (width - 100) + 50
    const y = children.length ? 195 : 210
    pos.set(d.id, { x, y, dev: d })
  })
  children.forEach((d, i) => {
    const x = ((i + 1) / (children.length + 1)) * (width - 100) + 50
    pos.set(d.id, { x, y: 355, dev: d })
  })

  const curvePath = (x1, y1, x2, y2) => {
    const my = (y1 + y2) / 2
    return `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Live Network Topology & Dependency Map
          </h2>
          <p className="text-xs text-slate-500">
            Visualizes parent-uplink hierarchy. Downstream alarms are suppressed if an uplink goes DOWN. Click any node to inspect.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Up
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> Degraded
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2.5 h-2.5 rounded-full bg-rose-600 inline-block" /> Down
            </span>
            <span className="inline-flex items-center gap-1.5">
              <i className="w-2.5 h-2.5 rounded-full bg-violet-600 inline-block" /> Maint
            </span>
          </div>

          <div className="inline-flex items-center gap-1 bg-slate-100 rounded-lg p-1">
            <button
              onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.1).toFixed(1)))}
              className="p-1 hover:bg-white rounded cursor-pointer"
              title="Zoom Out"
            >
              <ZoomOut className="w-4 h-4 text-slate-600" />
            </button>
            <span className="text-xs font-semibold px-1.5 text-slate-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(1.5, +(z + 0.1).toFixed(1)))}
              className="p-1 hover:bg-white rounded cursor-pointer"
              title="Zoom In"
            >
              <ZoomIn className="w-4 h-4 text-slate-600" />
            </button>
          </div>
        </div>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-xl overflow-auto min-h-[430px] p-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: `${zoom * 100}%`, height }}
          className="mx-auto"
        >
          {/* Root -> Hub Links */}
          {roots.map((d) => {
            const p = pos.get(d.id)
            const st = STATUS_STYLE[d.status] || STATUS_STYLE.unknown
            return (
              <path
                key={`e-hub-${d.id}`}
                d={curvePath(hubX, hubY + 24, p.x, p.y - 28)}
                fill="none"
                stroke={st.hex}
                strokeWidth="2.2"
                strokeDasharray={d.status === 'down' ? '6 4' : undefined}
              />
            )
          })}

          {/* Child -> Parent Links */}
          {children.map((d) => {
            const p = pos.get(d.id)
            const par = pos.get(d.parent_id)
            if (!par) return null
            const st = STATUS_STYLE[d.status] || STATUS_STYLE.unknown
            return (
              <path
                key={`e-ch-${d.id}`}
                d={curvePath(par.x, par.y + 28, p.x, p.y - 28)}
                fill="none"
                stroke={st.hex}
                strokeWidth="2.2"
                strokeDasharray={d.status === 'down' ? '6 4' : undefined}
              />
            )
          })}

          {/* NOC Core Node */}
          <g>
            <rect
              x={hubX - 88}
              y={hubY - 24}
              width="176"
              height="48"
              rx="12"
              fill="#eff6ff"
              stroke="#2563eb"
              strokeWidth="2"
            />
            <text
              x={hubX}
              y={hubY + 5}
              textAnchor="middle"
              fontSize="13"
              fontWeight="800"
              fill="#1e40af"
            >
              NOC PULSE CORE
            </text>
          </g>

          {/* Device Nodes */}
          {Array.from(pos.values()).map(({ x, y, dev }) => {
            const st = STATUS_STYLE[dev.status] || STATUS_STYLE.unknown
            const lat =
              dev.last_latency_ms !== null
                ? `${dev.last_latency_ms} ms`
                : dev.status.toUpperCase()
            return (
              <g
                key={`node-${dev.id}`}
                onClick={() => onSelectDevice(dev.id)}
                className="cursor-pointer"
              >
                <rect
                  x={x - 82}
                  y={y - 28}
                  width="164"
                  height="56"
                  rx="11"
                  fill={st.softHex}
                  stroke={st.hex}
                  strokeWidth="2"
                />
                <text
                  x={x}
                  y={y - 5}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {dev.name.slice(0, 21)}
                </text>
                <text
                  x={x}
                  y={y + 14}
                  textAnchor="middle"
                  fontSize="11"
                  fill="#475569"
                >
                  {dev.host} • {lat}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
