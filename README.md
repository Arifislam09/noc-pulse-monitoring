# NOC Pulse v2.1 — Modern Network Monitoring System (React + FastAPI)

A clean, **White/Light-Mode** real-time **NOC Network Monitoring Platform** built with **React 18 + Vite + Tailwind CSS + Lucide Icons** on the frontend and **Python (FastAPI) + SQLite + WebSockets** on the backend.

## Modern NOC Features

- **Clean White-Mode NOC UI**: Airy, high-contrast enterprise daylight dashboard with **Cards** & **Matrix Table** views, **Health Ratio Bar**, **Live SVG Sparklines**, and fullscreen **Wallboard Mode**.
- **ICMP Ping Monitoring**: Async latency (`ms`), jitter, packet loss `%`, and anti-flapping consecutive failure threshold.
- **TCP Port, HTTP(S), Keyword & SSL Checks**: Concurrent TCP port checks, HTTP status + **response keyword verification**, and **SSL certificate issuer & expiry countdown**.
- **DNS Resolution Health Check**: Direct UDP/53 query verification (`A` record & expected IP check) and DNS latency monitoring.
- **SNMP v1 / v2c Monitoring**: Pure-Python async SNMP poller for `sysName`, `sysUpTime`, CPU load `%`, Memory `%`, and `IF-MIB` interface operational status & live Rx/Tx bandwidth charts.
- **Live Topology & Dependency Map**: Interactive SVG network map with `Parent Uplink` dependencies and **Root-Cause Alert Suppression** (silences downstream child alarms when an uplink router is down).
- **SLA & Reports**: Per-device Uptime `%`, Avg & P95 Latency, Incident count, MTTR (Mean Time To Recovery), printable NOC view, and **CSV Export**.
- **Maintenance Windows**: Schedule maintenance for All / Group / Device or toggle 1-click 1-hour Maintenance Mode to avoid false alerts during planned upgrades.
- **Diagnostics & Subnet Auto-Discovery**: On-demand Ping, **Traceroute Hop Path Analyzer**, DNS lookup, TCP scan, HTTP/SSL probe, SNMP query, plus **CIDR Subnet Scanner** with 1-click device import.
- **Multi-Channel Alerting**: Web Audio siren/chime alarms, **Browser Desktop Notifications**, incident `ACK` with RCA notes, cooldown deduplication, **Telegram**, **Discord**, **Generic Webhooks**, and **SMTP Email**.

## Quick Start (Windows)

```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8080
```

Or double-click `start_noc.bat` and open `http://127.0.0.1:8080`.

### Frontend Development (React + Vite)

```powershell
cd frontend
npm install
npm run dev    # Dev server on http://127.0.0.1:5173 (proxied to FastAPI :8080)
npm run build  # Builds production bundle into frontend/dist (served by FastAPI)
```

## Running Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
