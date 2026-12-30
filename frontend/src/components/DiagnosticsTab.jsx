import { useState } from 'react'
import { Plus, Radar, Terminal } from 'lucide-react'
import { api, parsePorts } from '../utils/nocUtils'

export function DiagnosticsTab({ onDeviceAdded, notify }) {
  const [host, setHost] = useState('')
  const [mode, setMode] = useState('all')
  const [ports, setPorts] = useState('22,53,80,443,8291,3389')
  const [dnsDomain, setDnsDomain] = useState('google.com')
  const [snmpComm, setSnmpComm] = useState('public')
  const [httpUrl, setHttpUrl] = useState('')
  const [diagResult, setDiagResult] = useState(null)
  const [diagRunning, setDiagRunning] = useState(false)

  const [cidr, setCidr] = useState('')
  const [scanResult, setScanResult] = useState(null)
  const [scanning, setScanning] = useState(false)
  const [addedHosts, setAddedHosts] = useState(new Set())

  const runDiag = async (e) => {
    e.preventDefault()
    setDiagRunning(true)
    setDiagResult(null)
    try {
      const res = await api('/api/tools/diagnose', {
        method: 'POST',
        body: JSON.stringify({
          host,
          mode,
          ports: parsePorts(ports),
          dns_domain: dnsDomain,
          http_url: httpUrl,
          snmp_community: snmpComm,
        }),
      })
      setDiagResult(res)
    } finally {
      setDiagRunning(false)
    }
  }

  const runScan = async (e) => {
    e.preventDefault()
    setScanning(true)
    setScanResult(null)
    try {
      const res = await api('/api/tools/discover', {
        method: 'POST',
        body: JSON.stringify({ cidr }),
      })
      setScanResult(res)
    } finally {
      setScanning(false)
    }
  }

  const handleAddDiscovered = async (h) => {
    const created = await api('/api/devices', {
      method: 'POST',
      body: JSON.stringify({
        name: `Host ${h.host}`,
        host: h.host,
        device_type: h.suggested_type,
        group_name: 'Discovered',
        tcp_ports: h.open_ports || [],
      }),
    })
    setAddedHosts((prev) => new Set([...prev, h.host]))
    onDeviceAdded(created)
    notify(`Added ${h.host} to monitoring`, '#059669')
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* Live Diagnostic Toolbox */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-blue-600" />
          <h2 className="text-base font-bold text-slate-900">
            Live Network Diagnostic Toolbox
          </h2>
        </div>
        <p className="text-xs text-slate-500">
          Instant ICMP Ping, Traceroute hops, DNS lookup, TCP port scan, HTTP/SSL, or SNMP probe.
        </p>

        <form onSubmit={runDiag} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Target IP / Hostname *</span>
              <input
                type="text"
                required
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="8.8.8.8 or 192.168.1.1"
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">Probe Mode</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
              >
                <option value="all">Full Suite (Ping + TCP + DNS + SNMP)</option>
                <option value="traceroute">Traceroute (Hop Path Latency)</option>
                <option value="ping">ICMP Ping Only</option>
                <option value="tcp">TCP Port Scan</option>
                <option value="http">HTTP & SSL Check</option>
                <option value="dns">DNS Query Check</option>
                <option value="snmp">SNMP v2c Probe</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">TCP Ports</span>
              <input
                type="text"
                value={ports}
                onChange={(e) => setPorts(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">DNS Domain</span>
              <input
                type="text"
                value={dnsDomain}
                onChange={(e) => setDnsDomain(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-600">SNMP Comm</span>
              <input
                type="text"
                value={snmpComm}
                onChange={(e) => setSnmpComm(e.target.value)}
                className="mt-1 w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs font-semibold text-slate-600">HTTP URL (optional)</span>
            <input
              type="text"
              value={httpUrl}
              onChange={(e) => setHttpUrl(e.target.value)}
              placeholder="https://1.1.1.1"
              className="mt-1 w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm"
            />
          </label>

          <button
            type="submit"
            disabled={diagRunning}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm rounded-lg cursor-pointer"
          >
            {diagRunning ? 'Probing target...' : 'Run Diagnostic'}
          </button>
        </form>

        <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono text-slate-800 max-h-80 overflow-auto whitespace-pre-wrap">
          {diagRunning
            ? 'Running live probes...'
            : diagResult
            ? JSON.stringify(diagResult, null, 2)
            : 'Enter a target host and run a live diagnostic...'}
        </pre>
      </div>

      {/* Subnet Auto-Discovery */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <Radar className="w-4 h-4 text-emerald-600" />
          <h2 className="text-base font-bold text-slate-900">
            Subnet Auto-Discovery Scanner
          </h2>
        </div>
        <p className="text-xs text-slate-500">
          Scan a local CIDR subnet (up to 64 hosts) and add live devices in one click.
        </p>

        <form onSubmit={runScan} className="flex gap-2 items-end">
          <label className="flex-1 block">
            <span className="text-xs font-semibold text-slate-600">CIDR Subnet *</span>
            <input
              type="text"
              required
              value={cidr}
              onChange={(e) => setCidr(e.target.value)}
              placeholder="192.168.1.0/28"
              className="mt-1 w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm font-mono"
            />
          </label>
          <button
            type="submit"
            disabled={scanning}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm rounded-lg cursor-pointer"
          >
            {scanning ? 'Scanning...' : 'Scan Subnet'}
          </button>
        </form>

        {scanResult && !scanResult.ok && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs font-semibold">
            {scanResult.error}
          </div>
        )}

        {scanResult?.ok && (
          <div className="space-y-2">
            <div className="text-xs text-slate-500 font-semibold">
              Found {scanResult.alive_count} live host(s) out of {scanResult.scanned} scanned:
            </div>
            {scanResult.hosts.length > 0 && (
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold">
                      <th className="py-2 px-2.5">Host</th>
                      <th className="py-2 px-2.5">RTT</th>
                      <th className="py-2 px-2.5">Open Ports</th>
                      <th className="py-2 px-2.5">Type</th>
                      <th className="py-2 px-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scanResult.hosts.map((h) => (
                      <tr key={h.host} className="border-b border-slate-100">
                        <td className="py-2 px-2.5 font-mono">{h.host}</td>
                        <td className="py-2 px-2.5">
                          {h.latency_ms !== null ? `${h.latency_ms} ms` : '--'}
                        </td>
                        <td className="py-2 px-2.5">{(h.open_ports || []).join(', ') || '--'}</td>
                        <td className="py-2 px-2.5">{h.suggested_type}</td>
                        <td className="py-2 px-2.5">
                          {addedHosts.has(h.host) ? (
                            <span className="text-emerald-600 font-bold">✓ Added</span>
                          ) : (
                            <button
                              onClick={() => handleAddDiscovered(h)}
                              className="inline-flex items-center gap-1 px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-semibold cursor-pointer"
                            >
                              <Plus className="w-3 h-3" /> Monitor
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
