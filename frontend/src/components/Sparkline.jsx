import { STATUS_STYLE } from '../utils/nocUtils'

export function Sparkline({ points = [], status = 'up' }) {
  const vals = (points || []).filter((v) => v !== null && v !== undefined)
  const color = (STATUS_STYLE[status] || STATUS_STYLE.unknown).hex

  if (vals.length < 2) {
    return (
      <svg viewBox="0 0 180 28" className="w-full h-7">
        <line
          x1="4"
          y1="14"
          x2="176"
          y2="14"
          stroke="#cbd5e1"
          strokeDasharray="3 3"
          strokeWidth="1.2"
        />
      </svg>
    )
  }

  const max = Math.max(5, ...vals)
  const min = Math.min(...vals)
  const span = Math.max(1, max - min)

  const coords = vals.map((v, i) => {
    const x = 4 + (i / (vals.length - 1)) * 172
    const y = 24 - ((v - min) / span) * 18
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const area = `4,26 ${coords.join(' ')} 176,26`

  return (
    <svg viewBox="0 0 180 28" className="w-full h-7" preserveAspectRatio="none">
      <polygon points={area} fill={color} fillOpacity="0.1" />
      <polyline
        points={coords.join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
