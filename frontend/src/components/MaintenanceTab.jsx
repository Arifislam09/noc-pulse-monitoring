import { useState } from 'react'
import { Trash2, Wrench } from 'lucide-react'
import { api } from '../utils/nocUtils'

export function MaintenanceTab({ windows, devices, onRefresh, notify }) {
  const [title, setTitle] = useState('')
  const [targetType, setTargetType] = useState('all')
  const [targetValue, setTargetValue] = useState('')
  const [duration, setDuration] = useState(60)
  const [reason, setReason] = useState('')

  const groups = [...new Set(devices.map((d) => d.group_name || 'Core'))].sort()

  const handleSubmit = async (e) => {
    e.preventDefault()
    await api('/api/maintenance', {
      method: 'POST',
      body: JSON.stringify({
        title,
        target_type: targetType,
        target_value: targetValue,
        duration_minutes: Number(duration),
        reason,
      }),
    })
    setTitle('')
    setReason('')
    await onRefresh()
    notify('Maintenance window activated', '#7c3aed')
  }

  const handleDelete = async (id) => {
    await api(`/api/maintenance/${id}`, { method: 'DELETE' })
    await onRefresh()
    notify('Maintenance window ended')
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex items-center gap-2 mb-1">
          <Wrench className="w-4 h-4 text-violet-600" />
          <h2 className="text-base font-bold text-slate-900">
            Schedule Maintenance Window
          </h2>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          Silence alert notifications during planned router upgrades, fiber splicing, or server restarts.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block">
            <span className="text-xs font-semibold text-slate-600">Window Title *</span>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Core BGP Firmware Upgrade"
              className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Target Scope</span>
              <select
                value={targetType}
                onChange={(e) => {
                  setTargetType(e.target.value)
                  setTargetValue('')
                }}
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              >
                <option value="all">All Devices</option>
                <option value="group">Specific Group</option>
                <option value="device">Specific Device</option>
              </select>
            </label>

            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Target</span>
              {targetType === 'group' ? (
                <select
                  value={targetValue}
                  onChange={(e) => setTargetValue(e.target.value)}
                  className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
                >
                  <option value="">Select Group...</option>
                  {groups.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              ) : targetType === 'device' ? (
                <select
                  value={targetValue}
                  onChange={(e) => setTargetValue(e.target.value)}
                  className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
                >
                  <option value="">Select Device...</option>
                  {devices.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name} ({d.host})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  disabled
                  value="All Monitored Devices"
                  className="mt-1 w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-500"
                />
              )}
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Duration (minutes)</span>
              <input
                type="number"
                min="5"
                max="10080"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Reason / Ticket</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Fiber maintenance"
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </label>
          </div>

          <button
            type="submit"
            className="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white font-semibold text-sm rounded-lg cursor-pointer"
          >
            Activate Maintenance Window
          </button>
        </form>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <h2 className="text-base font-bold text-slate-900 mb-3">
          Active & Scheduled Windows
        </h2>
        {!windows.length ? (
          <div className="text-sm text-slate-400 py-8 text-center">
            No active maintenance windows.
          </div>
        ) : (
          <div className="space-y-2.5">
            {windows.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-3 p-3 bg-violet-50/40 border border-slate-200 border-l-4 border-l-violet-600 rounded-lg"
              >
                <div>
                  <div className="font-bold text-sm text-slate-900">{m.title}</div>
                  <div className="text-xs text-slate-500">
                    Scope: {m.target_type} {m.target_value || 'all'} • Ends:{' '}
                    {new Date(m.end_at).toLocaleString()}
                  </div>
                  {m.reason && <div className="text-xs text-slate-600 mt-0.5">{m.reason}</div>}
                </div>
                <button
                  onClick={() => handleDelete(m.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> End
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
