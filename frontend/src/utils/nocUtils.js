export function formatBps(bps) {
  if (bps === null || bps === undefined) return '--'
  if (bps >= 1_000_000_000) return `${(bps / 1_000_000_000).toFixed(2)} Gbps`
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`
  if (bps >= 1_000) return `${(bps / 1_000).toFixed(1)} Kbps`
  return `${Math.round(bps)} bps`
}

export function timeAgo(iso) {
  if (!iso) return 'never'
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (sec < 60) return `${sec}s ago`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  return `${Math.floor(sec / 3600)}h ago`
}

export function parsePorts(str) {
  return String(str || '')
    .split(',')
    .map((x) => parseInt(x.trim(), 10))
    .filter((n) => !Number.isNaN(n) && n >= 1 && n <= 65535)
}

export async function api(url, options = {}) {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}))
    throw new Error(err.detail || `HTTP ${resp.status}`)
  }
  return resp.json()
}

export const STATUS_STYLE = {
  up: {
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    borderTop: 'border-t-emerald-500',
    cardBg: 'bg-white',
    dot: 'bg-emerald-500',
    hex: '#059669',
    softHex: '#ecfdf5',
    label: 'UP',
  },
  degraded: {
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
    borderTop: 'border-t-amber-500',
    cardBg: 'bg-amber-50/20',
    dot: 'bg-amber-500',
    hex: '#d97706',
    softHex: '#fffbeb',
    label: 'DEGRADED',
  },
  down: {
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    borderTop: 'border-t-rose-600',
    cardBg: 'bg-rose-50/30',
    dot: 'bg-rose-600',
    hex: '#dc2626',
    softHex: '#fef2f2',
    label: 'DOWN',
  },
  maintenance: {
    badge: 'bg-violet-50 text-violet-700 border-violet-200',
    borderTop: 'border-t-violet-600',
    cardBg: 'bg-violet-50/25',
    dot: 'bg-violet-600',
    hex: '#7c3aed',
    softHex: '#f5f3ff',
    label: 'MAINT',
  },
  unknown: {
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
    borderTop: 'border-t-slate-400',
    cardBg: 'bg-white',
    dot: 'bg-slate-400',
    hex: '#64748b',
    softHex: '#f8fafc',
    label: 'UNKNOWN',
  },
}

let sharedAudioCtx = null

export function playAlarmSound(severity = 'warning', enabled = true) {
  if (!enabled) return
  try {
    if (!sharedAudioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      sharedAudioCtx = new AudioCtx()
    }
    const ctx = sharedAudioCtx
    if (ctx.state === 'suspended') ctx.resume()

    const tone = (freq, startOffset, duration, type = 'sine') => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset)
      gain.gain.setValueAtTime(0.11, ctx.currentTime + startOffset)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + startOffset)
      osc.stop(ctx.currentTime + startOffset + duration)
    }

    if (severity === 'critical') {
      tone(880, 0, 0.18, 'sawtooth')
      tone(660, 0.2, 0.18, 'sawtooth')
      tone(880, 0.42, 0.22, 'sawtooth')
    } else if (severity === 'recovery') {
      tone(523, 0, 0.12)
      tone(659, 0.13, 0.18)
    } else {
      tone(740, 0, 0.16, 'triangle')
      tone(740, 0.22, 0.16, 'triangle')
    }
  } catch {
    // Ignore browser autoplay restrictions
  }
}
