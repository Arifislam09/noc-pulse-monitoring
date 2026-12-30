import { useState } from 'react'
import { Bell, X } from 'lucide-react'
import { api, parsePorts } from '../utils/nocUtils'

export function DeviceFormModal({ device, devices, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: device?.name || '',
    host: device?.host || '',
    device_type: device?.device_type || 'server',
    group_name: device?.group_name || 'Core',
    parent_id: device?.parent_id ? String(device.parent_id) : '',
    poll_interval: device?.poll_interval ?? 10,
    ping_enabled: device ? device.ping_enabled : true,
    warn_latency_ms: device?.warn_latency_ms ?? 120,
    warn_loss_pct: device?.warn_loss_pct ?? 20,
    down_threshold: device?.down_threshold ?? 2,
    portsStr: (device?.tcp_ports || []).join(', '),
    http_url: device?.http_url || '',
    http_keyword: device?.http_keyword || '',
    dns_enabled: Boolean(device?.dns_enabled),
    dns_domain: device?.dns_domain || '',
    dns_expected_ip: device?.dns_expected_ip || '',
    snmp_enabled: Boolean(device?.snmp_enabled),
    snmp_community: device?.snmp_community || 'public',
    snmp_port: device?.snmp_port ?? 161,
    snmp_version: device?.snmp_version || '2c',
    warn_cpu_pct: device?.warn_cpu_pct ?? 85,
    warn_mem_pct: device?.warn_mem_pct ?? 90,
    enabled: device ? device.enabled : true,
  })

  const set = (k, v) => setForm((prev) => ({ ...prev, [k]: v }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    const payload = {
      name: form.name,
      host: form.host,
      device_type: form.device_type,
      group_name: form.group_name,
      parent_id: form.parent_id ? Number(form.parent_id) : null,
      poll_interval: Number(form.poll_interval),
      ping_enabled: form.ping_enabled,
      warn_latency_ms: Number(form.warn_latency_ms),
      warn_loss_pct: Number(form.warn_loss_pct),
      down_threshold: Number(form.down_threshold),
      tcp_ports: parsePorts(form.portsStr),
      http_url: form.http_url,
      http_keyword: form.http_keyword,
      dns_enabled: form.dns_enabled,
      dns_domain: form.dns_domain,
      dns_expected_ip: form.dns_expected_ip,
      snmp_enabled: form.snmp_enabled,
      snmp_community: form.snmp_community,
      snmp_port: Number(form.snmp_port),
      snmp_version: form.snmp_version,
      warn_cpu_pct: Number(form.warn_cpu_pct),
      warn_mem_pct: Number(form.warn_mem_pct),
      enabled: form.enabled,
    }
    const saved = device?.id
      ? await api(`/api/devices/${device.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await api('/api/devices', { method: 'POST', body: JSON.stringify(payload) })
    onSaved(saved)
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">
            {device?.id ? 'Edit Monitored Device' : 'Add Monitored Device'}
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 bg-white border border-slate-300 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="font-semibold text-slate-600">Device Name *</span>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                placeholder="Core MikroTik CCR"
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">IP Address / Hostname *</span>
              <input
                type="text"
                required
                value={form.host}
                onChange={(e) => set('host', e.target.value)}
                placeholder="192.168.88.1"
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block">
              <span className="font-semibold text-slate-600">Device Type</span>
              <select
                value={form.device_type}
                onChange={(e) => set('device_type', e.target.value)}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              >
                <option value="router">Router</option>
                <option value="switch">Switch</option>
                <option value="server">Server</option>
                <option value="firewall">Firewall</option>
                <option value="dns">DNS / Upstream</option>
                <option value="web">Web / App</option>
                <option value="ap">Access Point</option>
              </select>
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Group / Site</span>
              <input
                type="text"
                value={form.group_name}
                onChange={(e) => set('group_name', e.target.value)}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Parent Uplink</span>
              <select
                value={form.parent_id}
                onChange={(e) => set('parent_id', e.target.value)}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              >
                <option value="">None (Root)</option>
                {devices
                  .filter((x) => !device?.id || x.id !== device.id)
                  .map((x) => (
                    <option key={x.id} value={String(x.id)}>
                      {x.name} ({x.host})
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Interval (sec)</span>
              <input
                type="number"
                min="3"
                max="3600"
                value={form.poll_interval}
                onChange={(e) => set('poll_interval', e.target.value)}
                className="mt-1 w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            ICMP Ping & Anti-Flapping
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={form.ping_enabled}
                onChange={(e) => set('ping_enabled', e.target.checked)}
              />
              Enable ICMP Ping
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Warn Latency (ms)</span>
              <input
                type="number"
                value={form.warn_latency_ms}
                onChange={(e) => set('warn_latency_ms', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Warn Loss (%)</span>
              <input
                type="number"
                value={form.warn_loss_pct}
                onChange={(e) => set('warn_loss_pct', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Down Threshold</span>
              <input
                type="number"
                min="1"
                max="10"
                value={form.down_threshold}
                onChange={(e) => set('down_threshold', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            TCP Ports & HTTP(S) / Keyword Check
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <span className="font-semibold text-slate-600">TCP Ports</span>
              <input
                type="text"
                value={form.portsStr}
                onChange={(e) => set('portsStr', e.target.value)}
                placeholder="22, 80, 443, 8291"
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {[
                  ['MikroTik', '22,8291,8728'],
                  ['Web', '22,80,443'],
                  ['DNS', '53,443'],
                  ['Win', '3389,445'],
                ].map(([lbl, ps]) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => set('portsStr', ps)}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-semibold cursor-pointer"
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <label className="block">
              <span className="font-semibold text-slate-600">HTTP / HTTPS URL</span>
              <input
                type="text"
                value={form.http_url}
                onChange={(e) => set('http_url', e.target.value)}
                placeholder="https://example.com/health"
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Expected Keyword</span>
              <input
                type="text"
                value={form.http_keyword}
                onChange={(e) => set('http_keyword', e.target.value)}
                placeholder="status:ok"
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            DNS Resolution Check
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={form.dns_enabled}
                onChange={(e) => set('dns_enabled', e.target.checked)}
              />
              Enable DNS Query
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Domain to Resolve</span>
              <input
                type="text"
                value={form.dns_domain}
                onChange={(e) => set('dns_domain', e.target.value)}
                placeholder="google.com"
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Expected IP (optional)</span>
              <input
                type="text"
                value={form.dns_expected_ip}
                onChange={(e) => set('dns_expected_ip', e.target.value)}
                placeholder="Any A record if blank"
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-mono"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            SNMP Monitoring (v1 / v2c)
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={form.snmp_enabled}
                onChange={(e) => set('snmp_enabled', e.target.checked)}
              />
              Enable SNMP
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Community</span>
              <input
                type="text"
                value={form.snmp_community}
                onChange={(e) => set('snmp_community', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">SNMP Port</span>
              <input
                type="number"
                value={form.snmp_port}
                onChange={(e) => set('snmp_port', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Version</span>
              <select
                value={form.snmp_version}
                onChange={(e) => set('snmp_version', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="2c">v2c (64-bit)</option>
                <option value="1">v1</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3 items-center">
            <label className="block">
              <span className="font-semibold text-slate-600">Warn CPU (%)</span>
              <input
                type="number"
                value={form.warn_cpu_pct}
                onChange={(e) => set('warn_cpu_pct', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Warn RAM (%)</span>
              <input
                type="number"
                value={form.warn_mem_pct}
                onChange={(e) => set('warn_mem_pct', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => set('enabled', e.target.checked)}
              />
              Monitoring Active
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-300 rounded-lg font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold cursor-pointer"
            >
              Save Device
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function BulkImportModal({ onClose, onImported }) {
  const [targets, setTargets] = useState('')
  const [groupName, setGroupName] = useState('Imported')
  const [deviceType, setDeviceType] = useState('server')
  const [portsStr, setPortsStr] = useState('')

  const handleSubmit = async (e) => {
    e.preventDefault()
    const res = await api('/api/devices/bulk', {
      method: 'POST',
      body: JSON.stringify({
        targets,
        group_name: groupName,
        device_type: deviceType,
        tcp_ports: parsePorts(portsStr),
      }),
    })
    onImported(res.created_count)
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">Bulk / Subnet Import</h2>
          <button
            onClick={onClose}
            className="p-1.5 bg-white border border-slate-300 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs">
          <label className="block">
            <span className="font-semibold text-slate-600">
              Hosts, Name+IP pairs, or CIDR Subnet (one per line)
            </span>
            <textarea
              rows={6}
              required
              value={targets}
              onChange={(e) => setTargets(e.target.value)}
              placeholder={'Core Router,192.168.1.1\nSwitch-01,192.168.1.2\n192.168.10.0/29'}
              className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono"
            />
          </label>
          <div className="grid grid-cols-3 gap-2.5">
            <label className="block">
              <span className="font-semibold text-slate-600">Group</span>
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Type</span>
              <select
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              >
                <option value="server">Server</option>
                <option value="router">Router</option>
                <option value="switch">Switch</option>
                <option value="ap">Access Point</option>
              </select>
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">TCP Ports</span>
              <input
                type="text"
                value={portsStr}
                onChange={(e) => setPortsStr(e.target.value)}
                placeholder="22,80,443"
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white border border-slate-300 rounded-lg font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold cursor-pointer"
            >
              Import Targets
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function SettingsModal({ initialSettings, onClose, onSaved, onTestAlert }) {
  const [s, setS] = useState({
    sound_enabled: initialSettings.sound_enabled !== 'false',
    desktop_notify: initialSettings.desktop_notify === 'true',
    alert_cooldown_sec: initialSettings.alert_cooldown_sec || '300',
    telegram_enabled: initialSettings.telegram_enabled === 'true',
    telegram_bot_token: initialSettings.telegram_bot_token || '',
    telegram_chat_id: initialSettings.telegram_chat_id || '',
    discord_enabled: initialSettings.discord_enabled === 'true',
    discord_webhook_url: initialSettings.discord_webhook_url || '',
    webhook_enabled: initialSettings.webhook_enabled === 'true',
    webhook_url: initialSettings.webhook_url || '',
    email_enabled: initialSettings.email_enabled === 'true',
    smtp_host: initialSettings.smtp_host || '',
    smtp_port: initialSettings.smtp_port || '587',
    smtp_user: initialSettings.smtp_user || '',
    smtp_password: initialSettings.smtp_password || '',
    smtp_from: initialSettings.smtp_from || '',
    smtp_to: initialSettings.smtp_to || '',
  })

  const set = (k, v) => setS((prev) => ({ ...prev, [k]: v }))

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (s.desktop_notify && 'Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {})
    }
    const saved = await api('/api/settings', { method: 'PUT', body: JSON.stringify(s) })
    onSaved(saved)
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">
            Alert & Notification Settings
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 bg-white border border-slate-300 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-3 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={s.sound_enabled}
                onChange={(e) => set('sound_enabled', e.target.checked)}
              />
              Audio Alarm
            </label>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={s.desktop_notify}
                onChange={(e) => set('desktop_notify', e.target.checked)}
              />
              Desktop Notifications
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Cooldown (sec)</span>
              <input
                type="number"
                value={s.alert_cooldown_sec}
                onChange={(e) => set('alert_cooldown_sec', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            Telegram Bot Alerts
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={s.telegram_enabled}
                onChange={(e) => set('telegram_enabled', e.target.checked)}
              />
              Enable Telegram
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Bot Token</span>
              <input
                type="password"
                value={s.telegram_bot_token}
                onChange={(e) => set('telegram_bot_token', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Chat ID</span>
              <input
                type="text"
                value={s.telegram_chat_id}
                onChange={(e) => set('telegram_chat_id', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            Discord & Custom Webhook
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={s.discord_enabled}
                onChange={(e) => set('discord_enabled', e.target.checked)}
              />
              Enable Discord Webhook
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Discord Webhook URL</span>
              <input
                type="text"
                value={s.discord_webhook_url}
                onChange={(e) => set('discord_webhook_url', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={s.webhook_enabled}
                onChange={(e) => set('webhook_enabled', e.target.checked)}
              />
              Enable Generic JSON Webhook
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Webhook URL</span>
              <input
                type="text"
                value={s.webhook_url}
                onChange={(e) => set('webhook_url', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 border-b border-slate-200 pb-1">
            SMTP Email Alerts
          </div>
          <div className="grid grid-cols-3 gap-3 items-center">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 pt-3">
              <input
                type="checkbox"
                checked={s.email_enabled}
                onChange={(e) => set('email_enabled', e.target.checked)}
              />
              Enable Email
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">SMTP Host</span>
              <input
                type="text"
                value={s.smtp_host}
                onChange={(e) => set('smtp_host', e.target.value)}
                placeholder="smtp.gmail.com"
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">SMTP Port</span>
              <input
                type="number"
                value={s.smtp_port}
                onChange={(e) => set('smtp_port', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <label className="block">
              <span className="font-semibold text-slate-600">Username</span>
              <input
                type="text"
                value={s.smtp_user}
                onChange={(e) => set('smtp_user', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">Password</span>
              <input
                type="password"
                value={s.smtp_password}
                onChange={(e) => set('smtp_password', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">From</span>
              <input
                type="text"
                value={s.smtp_from}
                onChange={(e) => set('smtp_from', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="font-semibold text-slate-600">To</span>
              <input
                type="text"
                value={s.smtp_to}
                onChange={(e) => set('smtp_to', e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onTestAlert}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg font-semibold cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" /> Send Test Alert
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold cursor-pointer"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
