import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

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
                enabled INTEGER NOT NULL DEFAULT 1,
                poll_interval INTEGER NOT NULL DEFAULT 10,

                -- Check toggles & params
                ping_enabled INTEGER NOT NULL DEFAULT 1,
                ping_count INTEGER NOT NULL DEFAULT 3,
                ping_timeout_ms INTEGER NOT NULL DEFAULT 1500,

                tcp_ports TEXT NOT NULL DEFAULT '[]',
                http_url TEXT NOT NULL DEFAULT '',
                http_expected_status INTEGER NOT NULL DEFAULT 200,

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

                -- Live cached state
                status TEXT NOT NULL DEFAULT 'unknown',
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                last_latency_ms REAL,
                last_jitter_ms REAL,
                last_loss_pct REAL,
                last_http_status INTEGER,
                last_http_ms REAL,
                last_ssl_days INTEGER,
                last_ports_json TEXT NOT NULL DEFAULT '[]',
                last_snmp_json TEXT NOT NULL DEFAULT '{}',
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
                notified_channels TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                resolved_at TEXT,
                FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_alerts_created
                ON alert_events(created_at DESC);

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )

        default_settings = {
            "sound_enabled": "true",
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

        # Seed sensible initial targets only if devices table is empty
        cursor = await conn.execute("SELECT COUNT(*) AS cnt FROM devices")
        row = await cursor.fetchone()
        if row["cnt"] == 0:
            now = utc_now_iso()
            seeds = [
                (
                    "Local Loopback",
                    "127.0.0.1",
                    "server",
                    "Local",
                    1,
                    10,
                    1,
                    json.dumps([]),
                    "",
                    0,
                    "public",
                ),
                (
                    "Cloudflare DNS",
                    "1.1.1.1",
                    "dns",
                    "WAN / Upstream",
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
                        name, host, device_type, group_name, enabled, poll_interval,
                        ping_enabled, tcp_ports, http_url, snmp_enabled, snmp_community,
                        status, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?)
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


def row_to_device_dict(row: aiosqlite.Row) -> dict[str, Any]:
    d = dict(row)
    for json_field, default in (
        ("tcp_ports", []),
        ("last_ports_json", []),
        ("last_snmp_json", {}),
    ):
        raw = d.get(json_field)
        try:
            parsed = json.loads(raw) if raw else default
        except json.JSONDecodeError:
            parsed = default
        if json_field == "last_ports_json":
            d["last_ports"] = parsed
            d.pop("last_ports_json", None)
        elif json_field == "last_snmp_json":
            d["last_snmp"] = parsed
            d.pop("last_snmp_json", None)
        else:
            d[json_field] = parsed
    for bfield in ("enabled", "ping_enabled", "snmp_enabled"):
        d[bfield] = bool(d.get(bfield, 0))
    return d
