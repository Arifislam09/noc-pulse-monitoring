# NOC Pulse — Network Monitoring System

A lightweight, real-time **NOC Network Monitoring Software** built with **Python (FastAPI)**, **SQLite**, **WebSockets**, and a dark wallboard web UI with zero external frontend dependencies.

## Features

- **ICMP Ping Monitoring**: Async latency (`ms`), jitter, packet loss `%`, and anti-flapping consecutive failure threshold.
- **TCP Port & HTTP(S) Checks**: Concurrent TCP port checks (SSH, DNS, HTTP, HTTPS, Winbox, RDP, custom ports) plus HTTP status code, response latency, and SSL certificate expiry tracking.
- **SNMP v1 / v2c Monitoring**: Pure-Python async SNMP poller for `sysName`, `sysUpTime`, CPU load `%`, Memory `%`, and `IF-MIB` interface operational status & live Rx/Tx bandwidth (`bps`/`Mbps`/`Gbps`).
- **Real-time Dark NOC Dashboard**: Live WebSocket updates, Grid Cards & NOC Matrix views, Fullscreen Wallboard Mode, SVG historical latency charts (`1h`/`6h`/`24h`/`72h`), Bulk/CIDR subnet import, and an on-demand Network Diagnostic Toolbox.
- **Alerts & Notifications**: Browser Web Audio siren/chime alarms, incident acknowledgement (`ACK` / `ACK All`), cooldown deduplication, and support for **Telegram**, **Discord**, **Generic Webhooks**, and **SMTP Email**.

## Quick Start (Windows)

```powershell
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
.\.venv\Scripts\uvicorn.exe app.main:app --host 0.0.0.0 --port 8080
```

Or simply double-click `start_noc.bat` and open `http://127.0.0.1:8080`.

## Running Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -v
```
