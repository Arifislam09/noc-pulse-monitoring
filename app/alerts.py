import asyncio
import json
import smtplib
import time
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Optional

import httpx

from app.config import DB_PATH
from app.database import get_db, get_settings, utc_now_iso


_cooldowns: dict[tuple[int, str], float] = {}


def reset_cooldowns() -> None:
    _cooldowns.clear()


async def send_telegram(token: str, chat_id: str, text: str) -> bool:
    if not token or not chat_id:
        return False
    url = f"https://api.telegram.org/bot{token.strip()}/sendMessage"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                url,
                json={"chat_id": chat_id.strip(), "text": text, "parse_mode": "HTML"},
            )
            return resp.status_code == 200
    except Exception:
        return False


async def send_discord(webhook_url: str, title: str, message: str, severity: str) -> bool:
    if not webhook_url:
        return False
    color_map = {"critical": 0xDC2626, "warning": 0xD97706, "recovery": 0x059669}
    payload = {
        "embeds": [
            {
                "title": title,
                "description": message,
                "color": color_map.get(severity, 0x2563EB),
            }
        ]
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(webhook_url.strip(), json=payload)
            return 200 <= resp.status_code < 300
    except Exception:
        return False


async def send_generic_webhook(webhook_url: str, payload: dict[str, Any]) -> bool:
    if not webhook_url:
        return False
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(webhook_url.strip(), json=payload)
            return 200 <= resp.status_code < 300
    except Exception:
        return False


def _send_email_sync(settings: dict[str, str], subject: str, body: str) -> bool:
    host = settings.get("smtp_host", "").strip()
    port = int(settings.get("smtp_port", "587") or 587)
    user = settings.get("smtp_user", "").strip()
    password = settings.get("smtp_password", "")
    sender = settings.get("smtp_from", "").strip() or user
    to_addr = settings.get("smtp_to", "").strip()
    use_tls = settings.get("smtp_tls", "true").lower() == "true"

    if not host or not to_addr or not sender:
        return False

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = to_addr
    msg.set_content(body)

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=10) as server:
                if user and password:
                    server.login(user, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=10) as server:
                if use_tls:
                    server.starttls()
                if user and password:
                    server.login(user, password)
                server.send_message(msg)
        return True
    except Exception:
        return False


async def dispatch_notifications(
    settings: dict[str, str],
    device_name: str,
    severity: str,
    category: str,
    message: str,
) -> list[str]:
    sent_channels: list[str] = []
    title = f"[NOC {severity.upper()}] {device_name} ({category})"
    tasks = []
    channel_names = []

    if settings.get("telegram_enabled") == "true":
        tg_text = f"<b>{title}</b>\n{message}"
        tasks.append(
            send_telegram(
                settings.get("telegram_bot_token", ""),
                settings.get("telegram_chat_id", ""),
                tg_text,
            )
        )
        channel_names.append("telegram")

    if settings.get("discord_enabled") == "true":
        tasks.append(
            send_discord(
                settings.get("discord_webhook_url", ""),
                title,
                message,
                severity,
            )
        )
        channel_names.append("discord")

    if settings.get("webhook_enabled") == "true":
        tasks.append(
            send_generic_webhook(
                settings.get("webhook_url", ""),
                {
                    "title": title,
                    "device_name": device_name,
                    "severity": severity,
                    "category": category,
                    "message": message,
                    "timestamp": utc_now_iso(),
                },
            )
        )
        channel_names.append("webhook")

    if settings.get("email_enabled") == "true":
        tasks.append(asyncio.to_thread(_send_email_sync, settings, title, message))
        channel_names.append("email")

    if tasks:
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for ch, ok in zip(channel_names, results):
            if ok is True:
                sent_channels.append(ch)
    return sent_channels


async def record_and_notify(
    device_id: Optional[int],
    device_name: str,
    severity: str,
    category: str,
    message: str,
    db_path: Path = DB_PATH,
    bypass_cooldown: bool = False,
    suppress_external: bool = False,
) -> Optional[dict[str, Any]]:
    settings = await get_settings(db_path)
    cooldown_sec = int(settings.get("alert_cooldown_sec", "300") or 300)
    now = time.time()
    key = (device_id or 0, f"{category}:{severity}")

    if not bypass_cooldown and severity != "recovery":
        last_sent = _cooldowns.get(key)
        if last_sent and (now - last_sent) < cooldown_sec:
            return None

    _cooldowns[key] = now
    notified = (
        []
        if suppress_external
        else await dispatch_notifications(settings, device_name, severity, category, message)
    )
    created_at = utc_now_iso()

    conn = await get_db(db_path)
    try:
        if severity == "recovery" and device_id is not None:
            await conn.execute(
                "UPDATE alert_events SET resolved_at = ? WHERE device_id = ? AND resolved_at IS NULL",
                (created_at, device_id),
            )
        cur = await conn.execute(
            """
            INSERT INTO alert_events (
                device_id, device_name, severity, category, message,
                acknowledged, notes, notified_channels, created_at, resolved_at
            ) VALUES (?, ?, ?, ?, ?, 0, '', ?, ?, ?)
            """,
            (
                device_id,
                device_name,
                severity,
                category,
                message,
                json.dumps(notified),
                created_at,
                created_at if severity == "recovery" else None,
            ),
        )
        alert_id = cur.lastrowid
        await conn.commit()
        return {
            "id": alert_id,
            "device_id": device_id,
            "device_name": device_name,
            "severity": severity,
            "category": category,
            "message": message,
            "acknowledged": False,
            "notes": "",
            "notified_channels": notified,
            "created_at": created_at,
            "resolved_at": created_at if severity == "recovery" else None,
        }
    finally:
        await conn.close()


async def evaluate_device_alerts(
    device: dict[str, Any],
    prev_status: str,
    new_status: str,
    reasons: list[str],
    db_path: Path = DB_PATH,
    suppress_alerts: bool = False,
) -> list[dict[str, Any]]:
    if suppress_alerts or new_status == "maintenance":
        return []

    events: list[dict[str, Any]] = []
    dev_id = device["id"]
    name = device["name"]
    host = device["host"]

    if new_status == "down" and prev_status != "down":
        ev = await record_and_notify(
            dev_id,
            name,
            "critical",
            "availability",
            f"Device {name} ({host}) is DOWN. Reasons: {', '.join(reasons) or 'Unreachable'}",
            db_path=db_path,
            bypass_cooldown=True,
        )
        if ev:
            events.append(ev)
    elif new_status == "degraded":
        ev = await record_and_notify(
            dev_id,
            name,
            "warning",
            "threshold",
            f"Device {name} ({host}) DEGRADED: {', '.join(reasons)}",
            db_path=db_path,
            bypass_cooldown=(prev_status == "up"),
        )
        if ev:
            events.append(ev)
    elif new_status == "up" and prev_status in ("down", "degraded"):
        ev = await record_and_notify(
            dev_id,
            name,
            "recovery",
            "availability",
            f"Device {name} ({host}) RECOVERED and is now UP.",
            db_path=db_path,
            bypass_cooldown=True,
        )
        if ev:
            events.append(ev)

    return events
