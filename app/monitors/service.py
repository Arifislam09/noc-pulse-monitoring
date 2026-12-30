import asyncio
import socket
import ssl
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional
from urllib.parse import urlparse

import httpx


COMMON_PORT_NAMES = {
    21: "FTP",
    22: "SSH",
    23: "Telnet",
    25: "SMTP",
    53: "DNS",
    80: "HTTP",
    110: "POP3",
    123: "NTP",
    143: "IMAP",
    161: "SNMP",
    179: "BGP",
    443: "HTTPS",
    445: "SMB",
    587: "Submission",
    993: "IMAPS",
    1433: "MSSQL",
    3306: "MySQL",
    3389: "RDP",
    5432: "PostgreSQL",
    6379: "Redis",
    8080: "HTTP-Alt",
    8291: "Winbox",
    8443: "HTTPS-Alt",
    8728: "MikroTik-API",
}


@dataclass
class HttpCheckResult:
    ok: bool
    status_code: Optional[int]
    response_ms: Optional[float]
    ssl_days_remaining: Optional[int]
    ssl_issuer: Optional[str] = None
    keyword_matched: Optional[bool] = None
    error: Optional[str] = None


async def check_single_tcp_port(
    host: str, port: int, timeout_sec: float = 2.0
) -> dict[str, Any]:
    start = time.perf_counter()
    service = COMMON_PORT_NAMES.get(port, f"TCP/{port}")
    try:
        conn_coro = asyncio.open_connection(host, port)
        reader, writer = await asyncio.wait_for(conn_coro, timeout=timeout_sec)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        return {
            "port": port,
            "service": service,
            "open": True,
            "latency_ms": elapsed_ms,
        }
    except Exception as exc:
        return {
            "port": port,
            "service": service,
            "open": False,
            "latency_ms": None,
            "error": str(exc) or "closed",
        }


async def check_tcp_ports(
    host: str, ports: list[int], timeout_sec: float = 2.0
) -> list[dict[str, Any]]:
    valid_ports = []
    for p in ports:
        try:
            pi = int(p)
            if 1 <= pi <= 65535 and pi not in valid_ports:
                valid_ports.append(pi)
        except (TypeError, ValueError):
            continue
    if not valid_ports:
        return []
    tasks = [check_single_tcp_port(host, p, timeout_sec) for p in valid_ports]
    return list(await asyncio.gather(*tasks))


def _get_ssl_info_sync(
    hostname: str, port: int, timeout_sec: float = 3.0
) -> tuple[Optional[int], Optional[str]]:
    ctx = ssl.create_default_context()
    try:
        with socket.create_connection((hostname, port), timeout=timeout_sec) as sock:
            with ctx.wrap_socket(sock, server_hostname=hostname) as ssock:
                cert = ssock.getpeercert()
                not_after = cert.get("notAfter")
                issuer_parts = dict(x[0] for x in cert.get("issuer", []))
                issuer = issuer_parts.get("organizationName") or issuer_parts.get("commonName")
                if not not_after:
                    return None, issuer
                expires = datetime.strptime(not_after, "%b %d %H:%M:%S %Y %Z").replace(
                    tzinfo=timezone.utc
                )
                delta = expires - datetime.now(timezone.utc)
                return max(0, delta.days), issuer
    except Exception:
        return None, None


async def check_http(
    url: str,
    expected_status: int = 200,
    keyword: str = "",
    timeout_sec: float = 5.0,
) -> HttpCheckResult:
    clean_url = (url or "").strip()
    if not clean_url:
        return HttpCheckResult(ok=True, status_code=None, response_ms=None, ssl_days_remaining=None)

    if not clean_url.startswith(("http://", "https://")):
        clean_url = "https://" + clean_url

    parsed = urlparse(clean_url)
    ssl_days: Optional[int] = None
    ssl_issuer: Optional[str] = None
    if parsed.scheme == "https" and parsed.hostname:
        port = parsed.port or 443
        ssl_days, ssl_issuer = await asyncio.to_thread(
            _get_ssl_info_sync, parsed.hostname, port, 3.0
        )

    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(
            timeout=timeout_sec, follow_redirects=True, verify=False
        ) as client:
            resp = await client.get(clean_url)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        status_ok = resp.status_code == expected_status or (
            expected_status == 200 and 200 <= resp.status_code < 400
        )
        kw = (keyword or "").strip()
        keyword_matched: Optional[bool] = None
        if kw:
            keyword_matched = kw.lower() in resp.text.lower()

        ok = status_ok and (keyword_matched is not False)
        err = None
        if not status_ok:
            err = f"Unexpected HTTP {resp.status_code}"
        elif keyword_matched is False:
            err = f"Keyword '{kw}' not found in response"

        return HttpCheckResult(
            ok=ok,
            status_code=resp.status_code,
            response_ms=elapsed_ms,
            ssl_days_remaining=ssl_days,
            ssl_issuer=ssl_issuer,
            keyword_matched=keyword_matched,
            error=err,
        )
    except Exception as exc:
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        return HttpCheckResult(
            ok=False,
            status_code=None,
            response_ms=elapsed_ms,
            ssl_days_remaining=ssl_days,
            ssl_issuer=ssl_issuer,
            error=str(exc),
        )
