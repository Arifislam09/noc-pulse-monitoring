import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import aiosqlite

from app.config import DB_PATH, HISTORY_RETENTION_HOURS


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


async def get_db(db_path: Path = DB_PATH) -> aiosqlite.Connection:
    conn = await aiosqlite.connect(str(db_path))
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA journal_mode=WAL;")
    await conn.execute("PRAGMA foreign_keys=ON;")
    return conn


async def _ensure_column(
    conn: aiosqlite.Connection, table: str, column: str, definition: str
) -> None:
    cur = await conn.execute(f"PRAGMA table_info({table})")
    cols = {r["name"] for r in await cur.fetchall()}
    if column not in cols:
        await conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


async def init_db(db_path: Path = DB_PATH) -> None:
    conn = await get_db(db_path)
    try:
        await conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS devices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                host TEXT NOT NULL,
                device_type TEXT NOT NULL DEFAULT 'server',
                group_name TEXT NOT NULL DEFAULT 'Core',
                parent_id INTEGER,
                enabled INTEGER NOT NULL DEFAULT 1,
                poll_interval INTEGER NOT NULL DEFAULT 10,

                -- Check toggles & params
                ping_enabled INTEGER NOT NULL DEFAULT 1,
                ping_count INTEGER NOT NULL DEFAULT 3,
                ping_timeout_ms INTEGER NOT NULL DEFAULT 1500,

                tcp_ports TEXT NOT NULL DEFAULT '[]',
                http_url TEXT NOT NULL DEFAULT '',
                http_expected_status INTEGER NOT NULL DEFAULT 200,
                http_keyword TEXT NOT NULL DEFAULT '',

                dns_enabled INTEGER NOT NULL DEFAULT 0,
                dns_domain TEXT NOT NULL DEFAULT '',
                dns_expected_ip TEXT NOT NULL DEFAULT '',

                snmp_enabled INTEGER NOT NULL DEFAULT 0,
                snmp_port INTEGER NOT NULL DEFAULT 161,
                snmp_community TEXT NOT NULL DEFAULT 'public',
                snmp_version TEXT NOT NULL DEFAULT '2c',

                -- Thresholds
                warn_latency_ms REAL NOT NULL DEFAULT 120.0,
                warn_loss_pct REAL NOT NULL DEFAULT 20.0,
                down_threshold INTEGER NOT NULL DEFAULT 2,
                warn_cpu_pct REAL NOT NULL DEFAULT 85.0,
                warn_mem_pct REAL NOT NULL DEFAULT 90.0,

                -- Maintenance
                maintenance_until TEXT,

                -- Live cached state
                status TEXT NOT NULL DEFAULT 'unknown',
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                last_latency_ms REAL,
                last_jitter_ms REAL,
                last_loss_pct REAL,
                last_http_status INTEGER,
                last_http_ms REAL,
                last_ssl_days INTEGER,
                last_ssl_issuer TEXT,
                last_dns_ms REAL,
                last_dns_ok INTEGER,
                last_ports_json TEXT NOT NULL DEFAULT '[]',
                last_snmp_json TEXT NOT NULL DEFAULT '{}',
                last_reasons_json TEXT NOT NULL DEFAULT '[]',
                last_checked_at TEXT,
                last_status_change TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS check_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id INTEGER NOT NULL,
                checked_at TEXT NOT NULL,
                status TEXT NOT NULL,
                latency_ms REAL,
                jitter_ms REAL,
                loss_pct REAL,
                http_status INTEGER,
                http_ms REAL,
                ports_ok INTEGER,
                ports_total INTEGER,
                cpu_pct REAL,
                mem_pct REAL,
                rx_bps REAL,
                tx_bps REAL,
                FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_history_device_time
                ON check_history(device_id, checked_at DESC);

            CREATE TABLE IF NOT EXISTS alert_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_id INTEGER,
                device_name TEXT NOT NULL,
                severity TEXT NOT NULL,
                category TEXT NOT NULL,
                message TEXT NOT NULL,
                acknowledged INTEGER NOT NULL DEFAULT 0,
                notes TEXT NOT NULL DEFAULT '',
                notified_channels TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                resolved_at TEXT,
                FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_alerts_created
                ON alert_events(created_at DESC);

            CREATE TABLE IF NOT EXISTS maintenance_windows (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                target_type TEXT NOT NULL DEFAULT 'all',
                target_value TEXT NOT NULL DEFAULT '',
                start_at TEXT NOT NULL,
                end_at TEXT NOT NULL,
                reason TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )

        # Safe incremental schema migrations for pre-existing databases
        await _ensure_column(conn, "devices", "parent_id", "INTEGER")
        await _ensure_column(conn, "devices", "http_keyword", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(conn, "devices", "dns_enabled", "INTEGER NOT NULL DEFAULT 0")
        await _ensure_column(conn, "devices", "dns_domain", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(conn, "devices", "dns_expected_ip", "TEXT NOT NULL DEFAULT ''")
        await _ensure_column(conn, "devices", "maintenance_until", "TEXT")
        await _ensure_column(conn, "devices", "last_ssl_issuer", "TEXT")
        await _ensure_column(conn, "devices", "last_dns_ms", "REAL")
        await _ensure_column(conn, "devices", "last_dns_ok", "INTEGER")
        await _ensure_column(conn, "devices", "last_reasons_json", "TEXT NOT NULL DEFAULT '[]'")
        await _ensure_column(conn, "alert_events", "notes", "TEXT NOT NULL DEFAULT ''")

        default_settings = {
            "sound_enabled": "true",
            "desktop_notify": "false",
            "alert_cooldown_sec": "300",
            "telegram_enabled": "false",
            "telegram_bot_token": "",
            "telegram_chat_id": "",
            "discord_enabled": "false",
            "discord_webhook_url": "",
            "webhook_enabled": "false",
            "webhook_url": "",
            "email_enabled": "false",
            "smtp_host": "",
            "smtp_port": "587",
            "smtp_user": "",
            "smtp_password": "",
            "smtp_from": "",
            "smtp_to": "",
            "smtp_tls": "true",
        }
        for k, v in default_settings.items():
            await conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v)
            )

        cursor = await conn.execute("SELECT COUNT(*) AS cnt FROM devices")
        row = await cursor.fetchone()
        if row["cnt"] == 0:
            now = utc_now_iso()
            seeds = [
                (
                    "Local NOC Host",
                    "127.0.0.1",
                    "server",
                    "Local",
                    None,
                    1,
                    10,
                    1,
                    json.dumps([]),
                    "",
                    0,
                    "public",
                ),
                (
                    "Cloudflare Edge DNS",
                    "1.1.1.1",
                    "dns",
                    "WAN / Upstream",
                    None,
                    1,
                    10,
                    1,
                    json.dumps([53, 443]),
                    "https://1.1.1.1",
                    0,
                    "public",
                ),
                (
                    "Google Public DNS",
                    "8.8.8.8",
                    "dns",
                    "WAN / Upstream",
                    None,
                    1,
                    10,
                    1,
                    json.dumps([53, 443]),
                    "",
                    0,
                    "public",
                ),
            ]
            for s in seeds:
                await conn.execute(
                    """
                    INSERT INTO devices (
                        name, host, device_type, group_name, parent_id, enabled, poll_interval,
                        ping_enabled, tcp_ports, http_url, snmp_enabled, snmp_community,
                        status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?)
                    """,
                    (*s, now),
                )
        await conn.commit()
    finally:
        await conn.close()


async def get_settings(db_path: Path = DB_PATH) -> dict[str, str]:
    conn = await get_db(db_path)
    try:
        cur = await conn.execute("SELECT key, value FROM settings")
        rows = await cur.fetchall()
        return {r["key"]: r["value"] for r in rows}
    finally:
        await conn.close()


async def update_settings(updates: dict[str, Any], db_path: Path = DB_PATH) -> dict[str, str]:
    conn = await get_db(db_path)
    try:
        for k, v in updates.items():
            val = "true" if v is True else ("false" if v is False else str(v))
            await conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, val),
            )
        await conn.commit()
    finally:
        await conn.close()
    return await get_settings(db_path)


async def prune_old_history(
    db_path: Path = DB_PATH, retention_hours: int = HISTORY_RETENTION_HOURS
) -> None:
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=retention_hours)).isoformat()
    conn = await get_db(db_path)
    try:
        await conn.execute("DELETE FROM check_history WHERE checked_at < ?", (cutoff,))
        await conn.commit()
    finally:
        await conn.close()


async def is_device_in_maintenance(
    device: dict[str, Any], db_path: Path = DB_PATH
) -> bool:
    now_dt = datetime.now(timezone.utc)
    m_until = device.get("maintenance_until")
    if m_until:
        try:
            if datetime.fromisoformat(m_until) > now_dt:
                return True
        except ValueError:
            pass

    now_iso = now_dt.isoformat()
    conn = await get_db(db_path)
    try:
        cur = await conn.execute(
            "SELECT target_type, target_value FROM maintenance_windows WHERE start_at <= ? AND end_at >= ?",
            (now_iso, now_iso),
        )
        rows = await cur.fetchall()
        for r in rows:
            ttype = r["target_type"]
            tval = (r["target_value"] or "").strip()
            if ttype == "all":
                return True
            if ttype == "group" and tval.lower() == (device.get("group_name") or "").lower():
                return True
            if ttype == "device" and tval == str(device.get("id")):
                return True
        return False
    finally:
        await conn.close()


def row_to_device_dict(row: aiosqlite.Row) -> dict[str, Any]:
    d = dict(row)
    for json_field, target_key, default in (
        ("tcp_ports", "tcp_ports", []),
        ("last_ports_json", "last_ports", []),
        ("last_snmp_json", "last_snmp", {}),
        ("last_reasons_json", "reasons", []),
    ):
        raw = d.get(json_field)
        try:
            parsed = json.loads(raw) if raw else default
        except json.JSONDecodeError:
            parsed = default
        if target_key != json_field:
            d.pop(json_field, None)
        d[target_key] = parsed

    for bfield in ("enabled", "ping_enabled", "snmp_enabled", "dns_enabled"):
        d[bfield] = bool(d.get(bfield, 0))
    if d.get("last_dns_ok") is not None:
        d["last_dns_ok"] = bool(d["last_dns_ok"])
    return d
