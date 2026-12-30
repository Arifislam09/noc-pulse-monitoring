import asyncio
import ipaddress
import platform
import random
import re
import socket
import struct
import time
from typing import Any, Optional

from app.monitors.icmp import ping_host
from app.monitors.service import check_tcp_ports


_TRACERT_HOP_RE = re.compile(r"^\s*(\d+)\s+(.+)$")


def _build_dns_query(domain: str, qtype: int = 1) -> tuple[int, bytes]:
    tx_id = random.randint(1000, 65000)
    header = struct.pack(">HHHHHH", tx_id, 0x0100, 1, 0, 0, 0)
    qname = b"".join(
        bytes([len(label)]) + label.encode("ascii")
        for label in domain.strip(".").split(".")
        if label
    ) + b"\x00"
    question = qname + struct.pack(">HH", qtype, 1)
    return tx_id, header + question


def _skip_dns_name(packet: bytes, offset: int) -> int:
    while offset < len(packet):
        length = packet[offset]
        if length == 0:
            return offset + 1
        if (length & 0xC0) == 0xC0:
            return offset + 2
        offset += 1 + length
    return offset


def parse_dns_response(packet: bytes, expected_tx_id: int) -> list[str]:
    if len(packet) < 12:
        return []
    tx_id, flags, qdcount, ancount, _, _ = struct.unpack(">HHHHHH", packet[:12])
    if tx_id != expected_tx_id or (flags & 0x000F) != 0:
        return []
    offset = 12
    for _ in range(qdcount):
        offset = _skip_dns_name(packet, offset) + 4
    ips: list[str] = []
    for _ in range(ancount):
        if offset >= len(packet):
            break
        offset = _skip_dns_name(packet, offset)
        if offset + 10 > len(packet):
            break
        rtype, _rclass, _ttl, rdlength = struct.unpack(">HHIH", packet[offset : offset + 10])
        offset += 10
        rdata = packet[offset : offset + rdlength]
        offset += rdlength
        if rtype == 1 and len(rdata) == 4:
            ips.append(socket.inet_ntop(socket.AF_INET, rdata))
        elif rtype == 28 and len(rdata) == 16:
            ips.append(socket.inet_ntop(socket.AF_INET6, rdata))
    return ips


class _DnsUdpProtocol(asyncio.DatagramProtocol):
    def __init__(self, future: asyncio.Future):
        self.future = future

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        if not self.future.done():
            self.future.set_result(data)

    def error_received(self, exc: Exception) -> None:
        if not self.future.done():
            self.future.set_exception(exc)


async def check_dns_resolution(
    server_host: str,
    domain: str,
    expected_ip: str = "",
    timeout_sec: float = 2.5,
) -> dict[str, Any]:
    """Query an authoritative or recursive DNS server directly over UDP/53."""
    clean_domain = (domain or "").strip()
    if not clean_domain:
        return {"ok": True, "domain": "", "ips": [], "latency_ms": None}

    start = time.perf_counter()
    # If server_host is a domain name itself, resolve it; otherwise query it directly on port 53
    try:
        ipaddress.ip_address(server_host)
        nameserver_ip = server_host
    except ValueError:
        try:
            nameserver_ip = await asyncio.to_thread(socket.gethostbyname, server_host)
        except Exception as exc:
            return {"ok": False, "domain": clean_domain, "ips": [], "latency_ms": None, "error": str(exc)}

    tx_id, payload = _build_dns_query(clean_domain, qtype=1)
    loop = asyncio.get_running_loop()
    future: asyncio.Future = loop.create_future()
    transport, _ = await loop.create_datagram_endpoint(
        lambda: _DnsUdpProtocol(future),
        remote_addr=(nameserver_ip, 53),
    )
    try:
        transport.sendto(payload)
        raw = await asyncio.wait_for(future, timeout=timeout_sec)
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        ips = parse_dns_response(raw, tx_id)
        exp = (expected_ip or "").strip()
        if not ips:
            return {
                "ok": False,
                "domain": clean_domain,
                "nameserver": nameserver_ip,
                "ips": [],
                "latency_ms": elapsed_ms,
                "error": "No A records returned",
            }
        if exp and exp not in ips:
            return {
                "ok": False,
                "domain": clean_domain,
                "nameserver": nameserver_ip,
                "ips": ips,
                "latency_ms": elapsed_ms,
                "error": f"Expected {exp}, got {', '.join(ips)}",
            }
        return {
            "ok": True,
            "domain": clean_domain,
            "nameserver": nameserver_ip,
            "ips": ips,
            "latency_ms": elapsed_ms,
        }
    except Exception as exc:
        elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
        return {
            "ok": False,
            "domain": clean_domain,
            "nameserver": nameserver_ip,
            "ips": [],
            "latency_ms": elapsed_ms,
            "error": str(exc) or "DNS timeout",
        }
    finally:
        transport.close()


async def run_traceroute(host: str, max_hops: int = 12) -> dict[str, Any]:
    """Run tracert/traceroute and return structured hop information."""
    clean_host = (host or "").strip()
    if not clean_host or not re.match(r"^[a-zA-Z0-9.\-:]+$", clean_host):
        return {"ok": False, "error": "Invalid host", "hops": []}

    is_win = platform.system().lower().startswith("win")
    cmd = (
        ["tracert", "-d", "-h", str(max_hops), "-w", "700", clean_host]
        if is_win
        else ["traceroute", "-n", "-m", str(max_hops), "-w", "1", clean_host]
    )
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=20.0)
        text = (stdout or b"").decode("utf-8", errors="replace")
        hops = []
        for line in text.splitlines():
            m = _TRACERT_HOP_RE.match(line)
            if m:
                hops.append({"hop": int(m.group(1)), "detail": m.group(2).strip()})
        return {"ok": True, "host": clean_host, "hops": hops, "raw": text.strip()}
    except Exception as exc:
        return {"ok": False, "host": clean_host, "hops": [], "error": str(exc)}


async def discover_subnet(
    cidr: str,
    ports: Optional[list[int]] = None,
    max_hosts: int = 64,
) -> dict[str, Any]:
    """Discover live hosts in a CIDR subnet via concurrent ping & common TCP ports."""
    try:
        net = ipaddress.ip_network(cidr.strip(), strict=False)
    except ValueError as exc:
        return {"ok": False, "error": f"Invalid CIDR: {exc}", "hosts": []}

    candidates = [str(ip) for ip in list(net.hosts())[:max_hosts]]
    if not candidates:
        candidates = [str(net.network_address)]

    scan_ports = ports if ports is not None else [22, 53, 80, 443, 8291, 3389]
    sem = asyncio.Semaphore(24)

    async def probe(ip: str) -> Optional[dict[str, Any]]:
        async with sem:
            ping_res = await ping_host(ip, count=1, timeout_ms=700)
            tcp_res = await check_tcp_ports(ip, scan_ports, timeout_sec=0.7)
            open_ports = [p for p in tcp_res if p.get("open")]
            if not ping_res.reachable and not open_ports:
                return None
            guessed_type = "server"
            open_nums = {p["port"] for p in open_ports}
            if 8291 in open_nums or 8728 in open_nums:
                guessed_type = "router"
            elif 53 in open_nums:
                guessed_type = "dns"
            elif 80 in open_nums or 443 in open_nums:
                guessed_type = "web"
            return {
                "host": ip,
                "reachable": ping_res.reachable,
                "latency_ms": ping_res.latency_ms,
                "open_ports": [p["port"] for p in open_ports],
                "suggested_type": guessed_type,
            }

    results = await asyncio.gather(*(probe(ip) for ip in candidates))
    alive = [r for r in results if r is not None]
    return {
        "ok": True,
        "cidr": str(net),
        "scanned": len(candidates),
        "alive_count": len(alive),
        "hosts": alive,
    }
