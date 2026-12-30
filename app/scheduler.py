import asyncio
import json
import time
from pathlib import Path
from typing import Any, Optional

from fastapi import WebSocket

from app.alerts import evaluate_device_alerts
from app.config import DB_PATH
from app.database import (
    get_db,
    is_device_in_maintenance,
    prune_old_history,
    row_to_device_dict,
    utc_now_iso,
)
from app.monitors import (
    check_dns_resolution,
    check_http,
    check_tcp_ports,
    ping_host,
    poll_snmp_device,
)


class ConnectionManager:
    def __init__(self) -> None:
        self.active: list[WebSocket] = []

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.active:
            self.active.remove(websocket)

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        payload = json.dumps(message)
        for ws in list(self.active):
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


ws_manager = ConnectionManager()


async def run_device_check(
    device: dict[str, Any], db_path: Path = DB_PATH
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Execute ICMP, TCP, HTTP/SSL, DNS, and SNMP checks for a single device."""
    host = device["host"]
    prev_status = device.get("status", "unknown")

    ping_coro = (
        ping_host(
            host,
            count=device.get("ping_count", 3),
            timeout_ms=device.get("ping_timeout_ms", 1500),
        )
        if device.get("ping_enabled", True)
        else None
    )
    tcp_ports = device.get("tcp_ports") or []
    tcp_coro = check_tcp_ports(host, tcp_ports, timeout_sec=2.0) if tcp_ports else None
    http_url = (device.get("http_url") or "").strip()
    http_coro = (
        check_http(
            http_url,
            expected_status=device.get("http_expected_status", 200),
            keyword=device.get("http_keyword", ""),
        )
        if http_url
        else None
    )
    dns_coro = (
        check_dns_resolution(
            host,
            domain=device.get("dns_domain", ""),
            expected_ip=device.get("dns_expected_ip", ""),
        )
        if device.get("dns_enabled", False) and (device.get("dns_domain") or "").strip()
        else None
    )
    snmp_coro = (
        poll_snmp_device(
            host,
            community=device.get("snmp_community", "public"),
            port=device.get("snmp_port", 161),
            version=device.get("snmp_version", "2c"),
            prev_snapshot=device.get("last_snmp"),
        )
        if device.get("snmp_enabled", False)
        else None
    )

    coros = []
    keys = []
    for k, c in (
        ("ping", ping_coro),
        ("tcp", tcp_coro),
        ("http", http_coro),
        ("dns", dns_coro),
        ("snmp", snmp_coro),
    ):
        if c is not None:
            keys.append(k)
            coros.append(c)

    raw_results = await asyncio.gather(*coros, return_exceptions=True) if coros else []
    res_map = dict(zip(keys, raw_results))

    ping_res = res_map.get("ping")
    tcp_res = res_map.get("tcp") if isinstance(res_map.get("tcp"), list) else []
    http_res = res_map.get("http")
    dns_res = res_map.get("dns") if isinstance(res_map.get("dns"), dict) else None
    snmp_res = res_map.get("snmp") if isinstance(res_map.get("snmp"), dict) else device.get("last_snmp", {})

    hard_fail = False
    reasons: list[str] = []

    latency_ms: Optional[float] = None
    jitter_ms: Optional[float] = None
    loss_pct: Optional[float] = None

    if ping_res is not None and not isinstance(ping_res, Exception):
        latency_ms = ping_res.latency_ms
        jitter_ms = ping_res.jitter_ms
        loss_pct = ping_res.loss_pct
        if not ping_res.reachable:
            hard_fail = True
            reasons.append("ICMP unreachable (100% loss)")
        else:
            if latency_ms is not None and latency_ms > float(device.get("warn_latency_ms", 120)):
                reasons.append(f"High latency {latency_ms}ms")
            if loss_pct > float(device.get("warn_loss_pct", 20)):
                reasons.append(f"Packet loss {loss_pct}%")

    ports_ok = sum(1 for p in tcp_res if p.get("open"))
    ports_total = len(tcp_res)
    closed_ports = [str(p["port"]) for p in tcp_res if not p.get("open")]
    if closed_ports:
        reasons.append(f"TCP port(s) closed: {', '.join(closed_ports)}")
        if not device.get("ping_enabled", True) and ports_ok == 0:
            hard_fail = True

    http_status: Optional[int] = None
    http_ms: Optional[float] = None
    ssl_days: Optional[int] = None
    ssl_issuer: Optional[str] = None
    if http_res is not None and not isinstance(http_res, Exception):
        http_status = http_res.status_code
        http_ms = http_res.response_ms
        ssl_days = http_res.ssl_days_remaining
        ssl_issuer = http_res.ssl_issuer
        if not http_res.ok:
            reasons.append(http_res.error or "HTTP check failed")
            if not device.get("ping_enabled", True) and not tcp_ports:
                hard_fail = True
        if ssl_days is not None and ssl_days <= 14:
            reasons.append(f"SSL expires in {ssl_days}d")

    dns_ms: Optional[float] = None
    dns_ok: Optional[int] = None
    if dns_res is not None:
        dns_ms = dns_res.get("latency_ms")
        dns_ok = 1 if dns_res.get("ok") else 0
        if not dns_res.get("ok"):
            reasons.append(f"DNS check failed: {dns_res.get('error', 'error')}")

    cpu_pct: Optional[float] = None
    mem_pct: Optional[float] = None
    rx_bps: Optional[float] = None
    tx_bps: Optional[float] = None
    if device.get("snmp_enabled", False) and isinstance(snmp_res, dict):
        if not snmp_res.get("ok"):
            if snmp_res.get("error"):
                reasons.append(f"SNMP: {snmp_res['error']}")
        else:
            cpu_pct = snmp_res.get("cpu_pct")
            mem_pct = snmp_res.get("mem_pct")
            rx_bps = snmp_res.get("rx_bps")
            tx_bps = snmp_res.get("tx_bps")
            if cpu_pct is not None and cpu_pct >= float(device.get("warn_cpu_pct", 85)):
                reasons.append(f"High CPU {cpu_pct}%")
            if mem_pct is not None and mem_pct >= float(device.get("warn_mem_pct", 90)):
                reasons.append(f"High Memory {mem_pct}%")

    in_maint = await is_device_in_maintenance(device, db_path)
    parent_down = False
    parent_id = device.get("parent_id")
    if parent_id and hard_fail:
        conn_p = await get_db(db_path)
        try:
            pcur = await conn_p.execute("SELECT status, name FROM devices WHERE id = ?", (parent_id,))
            prow = await pcur.fetchone()
            if prow and prow["status"] == "down":
                parent_down = True
                reasons.append(f"Uplink '{prow['name']}' is DOWN (root-cause suppressed)")
        finally:
            await conn_p.close()

    consec = int(device.get("consecutive_failures", 0))
    down_threshold = max(1, int(device.get("down_threshold", 2)))
    if in_maint:
        new_status = "maintenance"
        consec = 0
    elif hard_fail:
        consec += 1
        new_status = "down" if consec >= down_threshold else "degraded"
    else:
        consec = 0
        new_status = "degraded" if reasons else "up"

    checked_at = utc_now_iso()
    status_change = (
        checked_at if new_status != prev_status else device.get("last_status_change")
    )

    conn = await get_db(db_path)
    try:
        await conn.execute(
            """
            UPDATE devices SET
                status = ?,
                consecutive_failures = ?,
                last_latency_ms = ?,
                last_jitter_ms = ?,
                last_loss_pct = ?,
                last_http_status = ?,
                last_http_ms = ?,
                last_ssl_days = ?,
                last_ssl_issuer = ?,
                last_dns_ms = ?,
                last_dns_ok = ?,
                last_ports_json = ?,
                last_snmp_json = ?,
                last_reasons_json = ?,
                last_checked_at = ?,
                last_status_change = ?
            WHERE id = ?
            """,
            (
                new_status,
                consec,
                latency_ms,
                jitter_ms,
                loss_pct,
                http_status,
                http_ms,
                ssl_days,
                ssl_issuer,
                dns_ms,
                dns_ok,
                json.dumps(tcp_res),
                json.dumps(snmp_res),
                json.dumps(reasons),
                checked_at,
                status_change,
                device["id"],
            ),
        )
        await conn.execute(
            """
            INSERT INTO check_history (
                device_id, checked_at, status, latency_ms, jitter_ms, loss_pct,
                http_status, http_ms, ports_ok, ports_total, cpu_pct, mem_pct, rx_bps, tx_bps
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                device["id"],
                checked_at,
                new_status,
                latency_ms,
                jitter_ms,
                loss_pct,
                http_status,
                http_ms,
                ports_ok,
                ports_total,
                cpu_pct,
                mem_pct,
                rx_bps,
                tx_bps,
            ),
        )
        await conn.commit()

        cur = await conn.execute("SELECT * FROM devices WHERE id = ?", (device["id"],))
        row = await cur.fetchone()
        updated_device = row_to_device_dict(row)
        updated_device["reasons"] = reasons
    finally:
        await conn.close()

    alert_events = await evaluate_device_alerts(
        updated_device,
        prev_status,
        new_status,
        reasons,
        db_path=db_path,
        suppress_alerts=(in_maint or parent_down),
    )
    return updated_device, alert_events


class MonitorScheduler:
    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path
        self._task: Optional[asyncio.Task] = None
        self._running = False
        self._last_polled: dict[int, float] = {}
        self._in_flight: set[int] = set()
        self._child_tasks: set[asyncio.Task] = set()
        self._last_prune: float = 0.0

    def start(self) -> None:
        if not self._running:
            self._running = True
            self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        for t in list(self._child_tasks):
            t.cancel()
        if self._child_tasks:
            await asyncio.gather(*self._child_tasks, return_exceptions=True)
        self._child_tasks.clear()

    def schedule_poll_now(self, device_id: int) -> None:
        t = asyncio.create_task(self.poll_now(device_id))
        self._child_tasks.add(t)
        t.add_done_callback(self._child_tasks.discard)

    async def poll_now(self, device_id: int) -> Optional[dict[str, Any]]:
        conn = await get_db(self.db_path)
        try:
            cur = await conn.execute("SELECT * FROM devices WHERE id = ?", (device_id,))
            row = await cur.fetchone()
            if not row:
                return None
            device = row_to_device_dict(row)
        finally:
            await conn.close()

        self._last_polled[device_id] = time.time()
        updated, alerts = await run_device_check(device, self.db_path)
        await ws_manager.broadcast({"type": "device_update", "device": updated})
        for ev in alerts:
            await ws_manager.broadcast({"type": "alert_event", "alert": ev})
        return updated

    async def _poll_and_broadcast(self, device: dict[str, Any]) -> None:
        dev_id = device["id"]
        try:
            updated, alerts = await run_device_check(device, self.db_path)
            await ws_manager.broadcast({"type": "device_update", "device": updated})
            for ev in alerts:
                await ws_manager.broadcast({"type": "alert_event", "alert": ev})
        finally:
            self._in_flight.discard(dev_id)

    async def _loop(self) -> None:
        await asyncio.sleep(1.0)
        while self._running:
            try:
                now = time.time()
                if now - self._last_prune > 3600:
                    self._last_prune = now
                    await prune_old_history(self.db_path)

                conn = await get_db(self.db_path)
                try:
                    cur = await conn.execute("SELECT * FROM devices WHERE enabled = 1")
                    rows = await cur.fetchall()
                    devices = [row_to_device_dict(r) for r in rows]
                finally:
                    await conn.close()

                for dev in devices:
                    did = dev["id"]
                    interval = max(3, int(dev.get("poll_interval", 10)))
                    last = self._last_polled.get(did, 0.0)
                    if did not in self._in_flight and (now - last) >= interval:
                        self._last_polled[did] = now
                        self._in_flight.add(did)
                        t = asyncio.create_task(self._poll_and_broadcast(dev))
                        self._child_tasks.add(t)
                        t.add_done_callback(self._child_tasks.discard)
            except asyncio.CancelledError:
                break
            except Exception:
                pass
            await asyncio.sleep(1.0)
