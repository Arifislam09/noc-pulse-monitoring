import asyncio
import ipaddress
import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.alerts import dispatch_notifications, record_and_notify
from app.config import DB_PATH, STATIC_DIR, TEMPLATES_DIR
from app.database import get_db, get_settings, init_db, row_to_device_dict, update_settings, utc_now_iso
from app.monitors import check_http, check_tcp_ports, ping_host, poll_snmp_device
from app.scheduler import MonitorScheduler, ws_manager


scheduler = MonitorScheduler(DB_PATH)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db(DB_PATH)
    scheduler.start()
    try:
        yield
    finally:
        await scheduler.stop()


app = FastAPI(title="NOC Pulse - Network Monitoring System", version="1.0.0", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class DevicePayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    host: str = Field(..., min_length=1, max_length=255)
    device_type: str = "server"
    group_name: str = "Core"
    enabled: bool = True
    poll_interval: int = Field(default=10, ge=3, le=3600)
    ping_enabled: bool = True
    ping_count: int = Field(default=3, ge=1, le=10)
    ping_timeout_ms: int = Field(default=1500, ge=250, le=10000)
    tcp_ports: list[int] = Field(default_factory=list)
    http_url: str = ""
    http_expected_status: int = 200
    snmp_enabled: bool = False
    snmp_port: int = Field(default=161, ge=1, le=65535)
    snmp_community: str = "public"
    snmp_version: str = "2c"
    warn_latency_ms: float = 120.0
    warn_loss_pct: float = 20.0
    down_threshold: int = Field(default=2, ge=1, le=10)
    warn_cpu_pct: float = 85.0
    warn_mem_pct: float = 90.0


class BulkImportPayload(BaseModel):
    targets: str
    group_name: str = "Imported"
    device_type: str = "server"
    poll_interval: int = 15
    tcp_ports: list[int] = Field(default_factory=list)
    snmp_enabled: bool = False
    snmp_community: str = "public"


class DiagnosticPayload(BaseModel):
    host: str
    mode: str = "all"  # ping | tcp | http | snmp | all
    ports: list[int] = Field(default_factory=lambda: [22, 53, 80, 443, 8291, 3389])
    http_url: str = ""
    snmp_community: str = "public"
    snmp_port: int = 161
    snmp_version: str = "2c"


@app.get("/", response_class=HTMLResponse)
async def index() -> HTMLResponse:
    html_file = TEMPLATES_DIR / "index.html"
    return HTMLResponse(html_file.read_text(encoding="utf-8"))


@app.get("/api/overview")
async def get_overview() -> dict[str, Any]:
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute("SELECT * FROM devices ORDER BY group_name, name")
        devices = [row_to_device_dict(r) for r in await cur.fetchall()]

        acur = await conn.execute(
            "SELECT * FROM alert_events ORDER BY id DESC LIMIT 60"
        )
        alerts = []
        for r in await acur.fetchall():
            d = dict(r)
            d["acknowledged"] = bool(d["acknowledged"])
            try:
                d["notified_channels"] = json.loads(d.get("notified_channels") or "[]")
            except json.JSONDecodeError:
                d["notified_channels"] = []
            alerts.append(d)
    finally:
        await conn.close()

    total = len(devices)
    up = sum(1 for d in devices if d["status"] == "up")
    degraded = sum(1 for d in devices if d["status"] == "degraded")
    down = sum(1 for d in devices if d["status"] == "down")
    latencies = [d["last_latency_ms"] for d in devices if d.get("last_latency_ms") is not None]
    avg_latency = round(sum(latencies) / len(latencies), 2) if latencies else None
    active_alerts = sum(
        1 for a in alerts if not a["acknowledged"] and a["severity"] in ("critical", "warning") and not a["resolved_at"]
    )
    settings = await get_settings(DB_PATH)

    return {
        "summary": {
            "total": total,
            "up": up,
            "degraded": degraded,
            "down": down,
            "unknown": total - up - degraded - down,
            "avg_latency_ms": avg_latency,
            "active_alerts": active_alerts,
        },
        "devices": devices,
        "alerts": alerts,
        "settings": settings,
    }


@app.get("/api/devices")
async def list_devices() -> list[dict[str, Any]]:
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute("SELECT * FROM devices ORDER BY group_name, name")
        return [row_to_device_dict(r) for r in await cur.fetchall()]
    finally:
        await conn.close()


@app.post("/api/devices", status_code=201)
async def create_device(payload: DevicePayload) -> dict[str, Any]:
    now = utc_now_iso()
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute(
            """
            INSERT INTO devices (
                name, host, device_type, group_name, enabled, poll_interval,
                ping_enabled, ping_count, ping_timeout_ms, tcp_ports, http_url, http_expected_status,
                snmp_enabled, snmp_port, snmp_community, snmp_version,
                warn_latency_ms, warn_loss_pct, down_threshold, warn_cpu_pct, warn_mem_pct,
                status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?)
            """,
            (
                payload.name.strip(),
                payload.host.strip(),
                payload.device_type,
                payload.group_name.strip() or "Core",
                int(payload.enabled),
                payload.poll_interval,
                int(payload.ping_enabled),
                payload.ping_count,
                payload.ping_timeout_ms,
                json.dumps(payload.tcp_ports),
                payload.http_url.strip(),
                payload.http_expected_status,
                int(payload.snmp_enabled),
                payload.snmp_port,
                payload.snmp_community.strip() or "public",
                payload.snmp_version,
                payload.warn_latency_ms,
                payload.warn_loss_pct,
                payload.down_threshold,
                payload.warn_cpu_pct,
                payload.warn_mem_pct,
                now,
            ),
        )
        device_id = cur.lastrowid
        await conn.commit()
        cur = await conn.execute("SELECT * FROM devices WHERE id = ?", (device_id,))
        created = row_to_device_dict(await cur.fetchone())
    finally:
        await conn.close()

    if created["enabled"]:
        asyncio.create_task(scheduler.poll_now(device_id))
    return created


@app.post("/api/devices/bulk", status_code=201)
async def bulk_import_devices(payload: BulkImportPayload) -> dict[str, Any]:
    entries: list[tuple[str, str]] = []
    for raw_line in payload.targets.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if "/" in line and not line.startswith(("http://", "https://")):
            try:
                net = ipaddress.ip_network(line, strict=False)
                hosts = list(net.hosts())[:128]
                for ip in hosts:
                    entries.append((f"Host {ip}", str(ip)))
                continue
            except ValueError:
                pass
        if "," in line:
            name, host = [part.strip() for part in line.split(",", 1)]
            if host:
                entries.append((name or host, host))
        else:
            entries.append((line, line))

    if not entries:
        raise HTTPException(status_code=400, detail="No valid hosts or CIDR ranges provided.")

    now = utc_now_iso()
    created_ids: list[int] = []
    conn = await get_db(DB_PATH)
    try:
        for name, host in entries[:128]:
            cur = await conn.execute(
                """
                INSERT INTO devices (
                    name, host, device_type, group_name, enabled, poll_interval,
                    ping_enabled, tcp_ports, snmp_enabled, snmp_community, status, created_at
                ) VALUES (?, ?, ?, ?, 1, ?, 1, ?, ?, ?, 'unknown', ?)
                """,
                (
                    name,
                    host,
                    payload.device_type,
                    payload.group_name.strip() or "Imported",
                    max(5, payload.poll_interval),
                    json.dumps(payload.tcp_ports),
                    int(payload.snmp_enabled),
                    payload.snmp_community.strip() or "public",
                    now,
                ),
            )
            created_ids.append(cur.lastrowid)
        await conn.commit()
    finally:
        await conn.close()

    for did in created_ids[:16]:
        asyncio.create_task(scheduler.poll_now(did))
    return {"created_count": len(created_ids), "ids": created_ids}


@app.put("/api/devices/{device_id}")
async def update_device(device_id: int, payload: DevicePayload) -> dict[str, Any]:
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute("SELECT id FROM devices WHERE id = ?", (device_id,))
        if not await cur.fetchone():
            raise HTTPException(status_code=404, detail="Device not found")

        await conn.execute(
            """
            UPDATE devices SET
                name = ?, host = ?, device_type = ?, group_name = ?, enabled = ?, poll_interval = ?,
                ping_enabled = ?, ping_count = ?, ping_timeout_ms = ?,
                tcp_ports = ?, http_url = ?, http_expected_status = ?,
                snmp_enabled = ?, snmp_port = ?, snmp_community = ?, snmp_version = ?,
                warn_latency_ms = ?, warn_loss_pct = ?, down_threshold = ?, warn_cpu_pct = ?, warn_mem_pct = ?
            WHERE id = ?
            """,
            (
                payload.name.strip(),
                payload.host.strip(),
                payload.device_type,
                payload.group_name.strip() or "Core",
                int(payload.enabled),
                payload.poll_interval,
                int(payload.ping_enabled),
                payload.ping_count,
                payload.ping_timeout_ms,
                json.dumps(payload.tcp_ports),
                payload.http_url.strip(),
                payload.http_expected_status,
                int(payload.snmp_enabled),
                payload.snmp_port,
                payload.snmp_community.strip() or "public",
                payload.snmp_version,
                payload.warn_latency_ms,
                payload.warn_loss_pct,
                payload.down_threshold,
                payload.warn_cpu_pct,
                payload.warn_mem_pct,
                device_id,
            ),
        )
        await conn.commit()
        cur = await conn.execute("SELECT * FROM devices WHERE id = ?", (device_id,))
        updated = row_to_device_dict(await cur.fetchone())
    finally:
        await conn.close()

    if updated["enabled"]:
        asyncio.create_task(scheduler.poll_now(device_id))
    return updated


@app.delete("/api/devices/{device_id}")
async def delete_device(device_id: int) -> dict[str, Any]:
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute("DELETE FROM devices WHERE id = ?", (device_id,))
        await conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Device not found")
    finally:
        await conn.close()
    await ws_manager.broadcast({"type": "device_deleted", "device_id": device_id})
    return {"deleted": True, "id": device_id}


@app.post("/api/devices/{device_id}/check")
async def trigger_device_check(device_id: int) -> dict[str, Any]:
    updated = await scheduler.poll_now(device_id)
    if not updated:
        raise HTTPException(status_code=404, detail="Device not found")
    return updated


@app.get("/api/devices/{device_id}/history")
async def get_device_history(
    device_id: int,
    hours: int = Query(default=6, ge=1, le=72),
    limit: int = Query(default=180, ge=10, le=1000),
) -> dict[str, Any]:
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute("SELECT * FROM devices WHERE id = ?", (device_id,))
        dev_row = await cur.fetchone()
        if not dev_row:
            raise HTTPException(status_code=404, detail="Device not found")

        hcur = await conn.execute(
            """
            SELECT * FROM check_history
            WHERE device_id = ? AND checked_at >= ?
            ORDER BY id DESC LIMIT ?
            """,
            (device_id, cutoff, limit),
        )
        rows = [dict(r) for r in await hcur.fetchall()]
    finally:
        await conn.close()

    rows.reverse()
    total = len(rows)
    up_count = sum(1 for r in rows if r["status"] in ("up", "degraded"))
    uptime_pct = round((up_count / total) * 100.0, 2) if total > 0 else None

    return {
        "device": row_to_device_dict(dev_row),
        "uptime_pct": uptime_pct,
        "samples": rows,
    }


@app.get("/api/alerts")
async def list_alerts(limit: int = Query(default=100, ge=1, le=500)) -> list[dict[str, Any]]:
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute(
            "SELECT * FROM alert_events ORDER BY id DESC LIMIT ?", (limit,)
        )
        out = []
        for r in await cur.fetchall():
            d = dict(r)
            d["acknowledged"] = bool(d["acknowledged"])
            try:
                d["notified_channels"] = json.loads(d.get("notified_channels") or "[]")
            except json.JSONDecodeError:
                d["notified_channels"] = []
            out.append(d)
        return out
    finally:
        await conn.close()


@app.post("/api/alerts/{alert_id}/ack")
async def acknowledge_alert(alert_id: int) -> dict[str, Any]:
    conn = await get_db(DB_PATH)
    try:
        cur = await conn.execute(
            "UPDATE alert_events SET acknowledged = 1 WHERE id = ?", (alert_id,)
        )
        await conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Alert not found")
    finally:
        await conn.close()
    await ws_manager.broadcast({"type": "alert_ack", "alert_id": alert_id})
    return {"acknowledged": True, "id": alert_id}


@app.post("/api/alerts/ack-all")
async def acknowledge_all_alerts() -> dict[str, Any]:
    conn = await get_db(DB_PATH)
    try:
        await conn.execute("UPDATE alert_events SET acknowledged = 1 WHERE acknowledged = 0")
        await conn.commit()
    finally:
        await conn.close()
    await ws_manager.broadcast({"type": "alert_ack_all"})
    return {"acknowledged_all": True}


@app.get("/api/settings")
async def read_settings() -> dict[str, str]:
    return await get_settings(DB_PATH)


@app.put("/api/settings")
async def save_settings(updates: dict[str, Any]) -> dict[str, str]:
    allowed = {
        "sound_enabled",
        "alert_cooldown_sec",
        "telegram_enabled",
        "telegram_bot_token",
        "telegram_chat_id",
        "discord_enabled",
        "discord_webhook_url",
        "webhook_enabled",
        "webhook_url",
        "email_enabled",
        "smtp_host",
        "smtp_port",
        "smtp_user",
        "smtp_password",
        "smtp_from",
        "smtp_to",
        "smtp_tls",
    }
    filtered = {k: v for k, v in updates.items() if k in allowed}
    return await update_settings(filtered, DB_PATH)


@app.post("/api/settings/test-alert")
async def send_test_alert() -> dict[str, Any]:
    settings = await get_settings(DB_PATH)
    channels = await dispatch_notifications(
        settings,
        "NOC Pulse Test",
        "warning",
        "test",
        "This is a test alert from your NOC Network Monitoring Dashboard.",
    )
    ev = await record_and_notify(
        None,
        "NOC Pulse Test",
        "warning",
        "test",
        f"Test alert triggered (external channels reached: {', '.join(channels) or 'none enabled'})",
        db_path=DB_PATH,
        bypass_cooldown=True,
    )
    if ev:
        await ws_manager.broadcast({"type": "alert_event", "alert": ev})
    return {"ok": True, "channels": channels, "event": ev}


@app.post("/api/tools/diagnose")
async def run_diagnostic(payload: DiagnosticPayload) -> dict[str, Any]:
    host = payload.host.strip()
    if not host:
        raise HTTPException(status_code=400, detail="Host is required")

    result: dict[str, Any] = {"host": host}
    mode = payload.mode.lower()
    tasks: dict[str, Any] = {}

    if mode in ("ping", "all"):
        tasks["ping"] = ping_host(host, count=4, timeout_ms=1500)
    if mode in ("tcp", "all"):
        tasks["tcp"] = check_tcp_ports(host, payload.ports, timeout_sec=1.8)
    if mode in ("http", "all") and payload.http_url.strip():
        tasks["http"] = check_http(payload.http_url.strip())
    if mode in ("snmp", "all"):
        tasks["snmp"] = poll_snmp_device(
            host,
            community=payload.snmp_community,
            port=payload.snmp_port,
            version=payload.snmp_version,
            timeout=2.0,
        )

    keys = list(tasks.keys())
    values = await asyncio.gather(*tasks.values(), return_exceptions=True)
    for k, v in zip(keys, values):
        if isinstance(v, Exception):
            result[k] = {"error": str(v)}
        elif hasattr(v, "__dict__"):
            result[k] = v.__dict__
        else:
            result[k] = v
    return result


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    await ws_manager.connect(websocket)
    try:
        while True:
            # Keep connection open; client can send ping frames
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception:
        ws_manager.disconnect(websocket)
