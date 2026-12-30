import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  Bell,
  GitFork,
  Monitor,
  Plus,
  Search,
  Upload,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react'
import { OverviewTab } from './components/OverviewTab'
import { TopologyTab } from './components/TopologyTab'
import { SlaReportsTab } from './components/SlaReportsTab'
import { MaintenanceTab } from './components/MaintenanceTab'
import { DiagnosticsTab } from './components/DiagnosticsTab'
import { DeviceDetailModal } from './components/DeviceDetailModal'
import { BulkImportModal, DeviceFormModal, SettingsModal } from './components/Modals'
import { api, playAlarmSound } from './utils/nocUtils'

export default function App() {
  const [devices, setDevices] = useState([])
  const [alerts, setAlerts] = useState([])
  const [maintenanceWindows, setMaintenanceWindows] = useState([])
  const [settings, setSettings] = useState({})
  const [activeTab, setActiveTab] = useState('overview')
  const [wsLive, setWsLive] = useState(false)
  const [wallboard, setWallboard] = useState(false)

  const [selectedDeviceId, setSelectedDeviceId] = useState(null)
  const [detailRefresh, setDetailRefresh] = useState(0)
  const [editingDevice, setEditingDevice] = useState(undefined) // undefined = closed, null = new, obj = edit
  const [showBulk, setShowBulk] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [toasts, setToasts] = useState([])

  const soundRef = useRef(true)
  const desktopRef = useRef(false)
  soundRef.current = settings.sound_enabled !== 'false'
  desktopRef.current = settings.desktop_notify === 'true'

  const notify = useCallback((message, color = '#2563eb') => {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, message, color }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 4200)
  }, [])

  const loadOverview = useCallback(async () => {
    const data = await api('/api/overview')
    setDevices(data.devices || [])
    setAlerts(data.alerts || [])
    setMaintenanceWindows(data.maintenance_windows || [])
    setSettings(data.settings || {})
  }, [])

  useEffect(() => {
    loadOverview()
  }, [loadOverview])

  useEffect(() => {
    let ws
    let retryTimer
    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = new WebSocket(`${proto}//${window.location.host}/ws`)
      ws.onopen = () => setWsLive(true)
      ws.onclose = () => {
        setWsLive(false)
        retryTimer = setTimeout(connect, 2500)
      }
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data)
        if (msg.type === 'device_update' && msg.device) {
          setDevices((prev) => {
            const idx = prev.findIndex((d) => d.id === msg.device.id)
            if (idx >= 0) {
              const spark = [...(prev[idx].sparkline || []), msg.device.last_latency_ms].slice(-18)
              const next = [...prev]
              next[idx] = { ...msg.device, sparkline: spark }
              return next
            }
            return [...prev, { ...msg.device, sparkline: [msg.device.last_latency_ms] }]
          })
          setDetailRefresh((n) => n + 1)
        } else if (msg.type === 'device_deleted') {
          setDevices((prev) => prev.filter((d) => d.id !== msg.device_id))
        } else if (msg.type === 'alert_event' && msg.alert) {
          setAlerts((prev) => [msg.alert, ...prev])
          playAlarmSound(msg.alert.severity, soundRef.current)
          if (
            desktopRef.current &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            new Notification(`NOC ${msg.alert.severity.toUpperCase()}: ${msg.alert.device_name}`, {
              body: msg.alert.message,
            })
          }
          const col =
            msg.alert.severity === 'critical'
              ? '#dc2626'
              : msg.alert.severity === 'recovery'
              ? '#059669'
              : '#d97706'
          notify(`${msg.alert.device_name}: ${msg.alert.message}`, col)
        }
      }
    }
    connect()
    return () => {
      clearTimeout(retryTimer)
      if (ws) ws.close()
    }
  }, [notify])

  const handleToggleSound = async () => {
    const nextVal = !soundRef.current
    if (nextVal) playAlarmSound('recovery', true)
    const updated = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ sound_enabled: nextVal }),
    })
    setSettings(updated)
  }

  const handleWallboard = () => {
    setActiveTab('overview')
    setWallboard((w) => {
      const next = !w
      if (next && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {})
      } else if (!next && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {})
      }
      return next
    })
  }

  const handleCheckNow = async (id) => {
    await api(`/api/devices/${id}/check`, { method: 'POST' })
    setDetailRefresh((n) => n + 1)
  }

  const handleToggleMaint = async (dev) => {
    const mins = dev.status === 'maintenance' ? 0 : 60
    await api(`/api/devices/${dev.id}/maintenance`, {
      method: 'POST',
      body: JSON.stringify({ minutes: mins }),
    })
    setDetailRefresh((n) => n + 1)
    notify(mins ? 'Device placed in 1h maintenance' : 'Maintenance ended', '#7c3aed')
  }

  const handleDeleteDevice = async (id) => {
    await api(`/api/devices/${id}`, { method: 'DELETE' })
    setDevices((prev) => prev.filter((d) => d.id !== id))
    setSelectedDeviceId(null)
    notify('Device deleted', '#dc2626')
  }

  const handleAckAlert = async (id, notes) => {
    await api(`/api/alerts/${id}/ack`, { method: 'POST', body: JSON.stringify({ notes }) })
    setAlerts((prev) =>
      prev.map((a) => (a.id === id ? { ...a, acknowledged: true, notes } : a))
    )
  }

  const handleAckAll = async () => {
    await api('/api/alerts/ack-all', { method: 'POST' })
    setAlerts((prev) => prev.map((a) => ({ ...a, acknowledged: true })))
  }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'topology', label: 'Topology Map', icon: GitFork },
    { id: 'sla', label: 'SLA & Reports', icon: BarChart3 },
    { id: 'maintenance', label: 'Maintenance', icon: Wrench },
    { id: 'diagnostics', label: 'Diagnostics & Scan', icon: Search },
  ]

  return (
    <div className="min-h-screen flex flex-col">
      {/* Topbar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-5 py-2.5 shadow-2xs no-print">
        <div className="max-w-[1720px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white font-extrabold text-sm flex items-center justify-center shadow-sm">
                NP
              </div>
              <div>
                <div className="font-extrabold text-sm tracking-wide text-slate-900 flex items-center gap-1.5">
                  NOC PULSE
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-600">
                    React v2.1
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      wsLive
                        ? 'bg-emerald-500 ring-3 ring-emerald-500/20 animate-pulse'
                        : 'bg-amber-500'
                    }`}
                  />
                  {wsLive ? 'Live stream connected' : 'Reconnecting...'}
                </div>
              </div>
            </div>

            {!wallboard && (
              <nav className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
                {tabs.map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    onClick={() => setActiveTab(id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      activeTab === id
                        ? 'bg-white text-blue-600 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                ))}
              </nav>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleToggleSound}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
            >
              {soundRef.current ? (
                <>
                  <Volume2 className="w-3.5 h-3.5 text-emerald-600" /> Sound ON
                </>
              ) : (
                <>
                  <VolumeX className="w-3.5 h-3.5 text-slate-400" /> Sound OFF
                </>
              )}
            </button>

            <button
              onClick={handleWallboard}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-lg text-xs font-semibold cursor-pointer ${
                wallboard
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" /> Wallboard
            </button>

            <button
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" /> Alerts
            </button>

            <button
              onClick={() => setShowBulk(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Bulk
            </button>

            <button
              onClick={() => setEditingDevice(null)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add Device
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1720px] w-full mx-auto px-5 py-5">
        {activeTab === 'overview' && (
          <OverviewTab
            devices={devices}
            alerts={alerts}
            wallboard={wallboard}
            onSelectDevice={setSelectedDeviceId}
            onCheckNow={handleCheckNow}
            onAckAlert={handleAckAlert}
            onAckAll={handleAckAll}
          />
        )}
        {activeTab === 'topology' && (
          <TopologyTab devices={devices} onSelectDevice={setSelectedDeviceId} />
        )}
        {activeTab === 'sla' && (
          <SlaReportsTab onSelectDevice={setSelectedDeviceId} />
        )}
        {activeTab === 'maintenance' && (
          <MaintenanceTab
            windows={maintenanceWindows}
            devices={devices}
            onRefresh={loadOverview}
            notify={notify}
          />
        )}
        {activeTab === 'diagnostics' && (
          <DiagnosticsTab
            onDeviceAdded={(dev) => setDevices((prev) => [...prev, dev])}
            notify={notify}
          />
        )}
      </main>

      {/* Modals */}
      <DeviceDetailModal
        deviceId={selectedDeviceId}
        refreshToken={detailRefresh}
        onClose={() => setSelectedDeviceId(null)}
        onEdit={(d) => {
          setSelectedDeviceId(null)
          setEditingDevice(d)
        }}
        onDelete={handleDeleteDevice}
        onCheckNow={handleCheckNow}
        onToggleMaint={handleToggleMaint}
      />

      {editingDevice !== undefined && (
        <DeviceFormModal
          device={editingDevice}
          devices={devices}
          onClose={() => setEditingDevice(undefined)}
          onSaved={(saved) => {
            setDevices((prev) => {
              const idx = prev.findIndex((d) => d.id === saved.id)
              if (idx >= 0) {
                const next = [...prev]
                next[idx] = { ...next[idx], ...saved }
                return next
              }
              return [...prev, saved]
            })
            setEditingDevice(undefined)
            notify(`Saved ${saved.name}`, '#059669')
          }}
        />
      )}

      {showBulk && (
        <BulkImportModal
          onClose={() => setShowBulk(false)}
          onImported={async (count) => {
            setShowBulk(false)
            await loadOverview()
            notify(`Imported ${count} devices`, '#059669')
          }}
        />
      )}

      {showSettings && (
        <SettingsModal
          initialSettings={settings}
          onClose={() => setShowSettings(false)}
          onSaved={(saved) => {
            setSettings(saved)
            setShowSettings(false)
            notify('Alert settings saved', '#059669')
          }}
          onTestAlert={async () => {
            playAlarmSound('critical', true)
            const res = await api('/api/settings/test-alert', { method: 'POST' })
            notify(
              `Test alert sent (${res.channels.join(', ') || 'dashboard only'})`,
              '#2563eb'
            )
          }}
        />
      )}

      {/* Toasts */}
      <div className="fixed bottom-4 right-4 z-60 flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            style={{ borderLeftColor: t.color }}
            className="bg-white border border-slate-200 border-l-4 px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold text-slate-800 min-w-60"
          >
            {t.message}
          </div>
        ))}
      </div>
    </div>
  )
}
