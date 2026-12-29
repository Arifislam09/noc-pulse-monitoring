import asyncio
import platform
import re
from dataclasses import dataclass
from typing import Optional


_HOST_RE = re.compile(r"^[a-zA-Z0-9.\-:]+$")
_RTT_WIN_RE = re.compile(r"time[=<]\s*(\d+(?:\.\d+)?)\s*ms", re.IGNORECASE)
_RTT_POSIX_RE = re.compile(r"time[=<]\s*(\d+(?:\.\d+)?)\s*ms", re.IGNORECASE)
_LOSS_RE = re.compile(r"(\d+(?:\.\d+)?)%\s*(?:packet\s*)?loss", re.IGNORECASE)


@dataclass
class PingResult:
    reachable: bool
    latency_ms: Optional[float]
    min_ms: Optional[float]
    max_ms: Optional[float]
    jitter_ms: Optional[float]
    loss_pct: float
    sent: int
    received: int
    rtts: list[float]
    error: Optional[str] = None


def parse_ping_output(output: str, sent: int) -> PingResult:
    """Parse Windows or POSIX ping stdout into latency, jitter, and packet loss."""
    is_win = platform.system().lower().startswith("win")
    regex = _RTT_WIN_RE if is_win else _RTT_POSIX_RE
    rtts: list[float] = []
    for line in output.splitlines():
        m = regex.search(line)
        if m:
            try:
                val = float(m.group(1))
                # Windows reports <1ms as "time<1ms" -> treat as 0.5ms
                if "time<" in line.lower() and val == 1.0:
                    val = 0.5
                rtts.append(val)
            except ValueError:
                pass

    received = len(rtts)
    loss_match = _LOSS_RE.search(output)
    if loss_match:
        loss_pct = float(loss_match.group(1))
    else:
        loss_pct = round(((sent - received) / max(sent, 1)) * 100.0, 1)

    if received == 0:
        return PingResult(
            reachable=False,
            latency_ms=None,
            min_ms=None,
            max_ms=None,
            jitter_ms=None,
            loss_pct=100.0 if sent > 0 else loss_pct,
            sent=sent,
            received=0,
            rtts=[],
        )

    avg_ms = round(sum(rtts) / received, 2)
    min_ms = round(min(rtts), 2)
    max_ms = round(max(rtts), 2)
    if received >= 2:
        diffs = [abs(rtts[i] - rtts[i - 1]) for i in range(1, received)]
        jitter_ms = round(sum(diffs) / len(diffs), 2)
    else:
        jitter_ms = 0.0

    return PingResult(
        reachable=True,
        latency_ms=avg_ms,
        min_ms=min_ms,
        max_ms=max_ms,
        jitter_ms=jitter_ms,
        loss_pct=round(loss_pct, 1),
        sent=sent,
        received=received,
        rtts=rtts,
    )


async def ping_host(
    host: str, count: int = 3, timeout_ms: int = 1500
) -> PingResult:
    """Run an asynchronous ICMP ping check against a host or IP."""
    clean_host = (host or "").strip()
    if not clean_host or not _HOST_RE.match(clean_host):
        return PingResult(
            reachable=False,
            latency_ms=None,
            min_ms=None,
            max_ms=None,
            jitter_ms=None,
            loss_pct=100.0,
            sent=count,
            received=0,
            rtts=[],
            error="Invalid host format",
        )

    count = max(1, min(int(count), 10))
    timeout_ms = max(250, min(int(timeout_ms), 10000))
    is_win = platform.system().lower().startswith("win")

    if is_win:
        cmd = ["ping", "-n", str(count), "-w", str(timeout_ms), clean_host]
    else:
        timeout_sec = max(1, round(timeout_ms / 1000))
        cmd = ["ping", "-c", str(count), "-W", str(timeout_sec), clean_host]

    total_timeout = (count * (timeout_ms / 1000.0)) + 4.0
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=total_timeout)
        text = (stdout or b"").decode("utf-8", errors="replace") + "\n" + (
            stderr or b""
        ).decode("utf-8", errors="replace")
        return parse_ping_output(text, count)
    except asyncio.TimeoutError:
        return PingResult(
            reachable=False,
            latency_ms=None,
            min_ms=None,
            max_ms=None,
            jitter_ms=None,
            loss_pct=100.0,
            sent=count,
            received=0,
            rtts=[],
            error="Ping process timed out",
        )
    except Exception as exc:
        return PingResult(
            reachable=False,
            latency_ms=None,
            min_ms=None,
            max_ms=None,
            jitter_ms=None,
            loss_pct=100.0,
            sent=count,
            received=0,
            rtts=[],
            error=str(exc),
        )
