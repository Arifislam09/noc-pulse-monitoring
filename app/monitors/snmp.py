import asyncio
import random
import struct
import time
from typing import Any, Optional


# ASN.1 / BER tags for SNMP v1 / v2c
TAG_INT = 0x02
TAG_OCTET_STR = 0x04
TAG_NULL = 0x05
TAG_OID = 0x06
TAG_SEQ = 0x30
TAG_IPADDR = 0x40
TAG_COUNTER32 = 0x41
TAG_GAUGE32 = 0x42
TAG_TIMETICKS = 0x43
TAG_OPAQUE = 0x44
TAG_COUNTER64 = 0x46

PDU_GET_REQ = 0xA0
PDU_GETNEXT_REQ = 0xA1
PDU_GET_RESP = 0xA2

ERR_NOSUCHOBJECT = 0x80
ERR_NOSUCHINSTANCE = 0x81
ERR_ENDOFMIBVIEW = 0x82

# Standard OIDs
OID_SYS_DESCR = "1.3.6.1.2.1.1.1.0"
OID_SYS_UPTIME = "1.3.6.1.2.1.1.3.0"
OID_SYS_NAME = "1.3.6.1.2.1.1.5.0"

# CPU / Memory OIDs across vendors
OID_HR_PROC_LOAD = "1.3.6.1.2.1.25.3.3.1.2"
OID_HR_STORAGE_TYPE = "1.3.6.1.2.1.25.2.3.1.2"
OID_HR_STORAGE_DESCR = "1.3.6.1.2.1.25.2.3.1.3"
OID_HR_STORAGE_UNITS = "1.3.6.1.2.1.25.2.3.1.4"
OID_HR_STORAGE_SIZE = "1.3.6.1.2.1.25.2.3.1.5"
OID_HR_STORAGE_USED = "1.3.6.1.2.1.25.2.3.1.6"
OID_HR_STORAGE_RAM_TYPE = "1.3.6.1.2.1.25.2.1.2"

OID_CISCO_CPU_5S = "1.3.6.1.4.1.9.9.109.1.1.1.1.7.1"
OID_CISCO_CPU_1M = "1.3.6.1.4.1.9.9.109.1.1.1.1.8.1"
OID_UCD_CPU_IDLE = "1.3.6.1.4.1.2021.11.11.0"
OID_UCD_MEM_TOTAL = "1.3.6.1.4.1.2021.4.5.0"
OID_UCD_MEM_AVAIL = "1.3.6.1.4.1.2021.4.6.0"

# IF-MIB
OID_IF_DESCR = "1.3.6.1.2.1.2.2.1.2"
OID_IF_SPEED = "1.3.6.1.2.1.2.2.1.5"
OID_IF_OPER_STATUS = "1.3.6.1.2.1.2.2.1.8"
OID_IF_IN_OCTETS = "1.3.6.1.2.1.2.2.1.10"
OID_IF_OUT_OCTETS = "1.3.6.1.2.1.2.2.1.16"
OID_IF_HC_IN_OCTETS = "1.3.6.1.2.1.31.1.1.1.6"
OID_IF_HC_OUT_OCTETS = "1.3.6.1.2.1.31.1.1.1.10"
OID_IF_NAME = "1.3.6.1.2.1.31.1.1.1.1"


def _encode_length(length: int) -> bytes:
    if length < 0x80:
        return bytes([length])
    encoded = length.to_bytes((length.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(encoded)]) + encoded


def _encode_tlv(tag: int, value: bytes) -> bytes:
    return bytes([tag]) + _encode_length(len(value)) + value


def encode_int(val: int) -> bytes:
    if val == 0:
        return _encode_tlv(TAG_INT, b"\x00")
    raw = val.to_bytes((val.bit_length() + 8) // 8, "big", signed=True)
    return _encode_tlv(TAG_INT, raw)


def encode_oid(oid_str: str) -> bytes:
    parts = [int(p) for p in oid_str.strip(".").split(".") if p]
    if len(parts) < 2:
        raise ValueError(f"Invalid OID: {oid_str}")
    out = bytearray([parts[0] * 40 + parts[1]])
    for sub in parts[2:]:
        if sub == 0:
            out.append(0)
        else:
            chunks = []
            while sub > 0:
                chunks.append(sub & 0x7F)
                sub >>= 7
            chunks.reverse()
            for i, c in enumerate(chunks):
                out.append(c | (0x80 if i < len(chunks) - 1 else 0))
    return _encode_tlv(TAG_OID, bytes(out))


def build_snmp_packet(
    community: str,
    oids: list[str],
    pdu_type: int = PDU_GET_REQ,
    version: str = "2c",
    request_id: Optional[int] = None,
) -> tuple[int, bytes]:
    req_id = request_id if request_id is not None else random.randint(1000, 2_000_000_000)
    ver_num = 0 if version == "1" else 1
    varbinds = b"".join(
        _encode_tlv(TAG_SEQ, encode_oid(o) + _encode_tlv(TAG_NULL, b"")) for o in oids
    )
    varbind_list = _encode_tlv(TAG_SEQ, varbinds)
    pdu_body = encode_int(req_id) + encode_int(0) + encode_int(0) + varbind_list
    pdu = _encode_tlv(pdu_type, pdu_body)
    msg_body = (
        encode_int(ver_num)
        + _encode_tlv(TAG_OCTET_STR, community.encode("utf-8"))
        + pdu
    )
    return req_id, _encode_tlv(TAG_SEQ, msg_body)


def _read_tlv(data: bytes, offset: int) -> tuple[int, bytes, int]:
    tag = data[offset]
    offset += 1
    length_byte = data[offset]
    offset += 1
    if length_byte < 0x80:
        length = length_byte
    else:
        num_bytes = length_byte & 0x7F
        length = int.from_bytes(data[offset : offset + num_bytes], "big")
        offset += num_bytes
    value = data[offset : offset + length]
    return tag, value, offset + length


def _decode_oid(raw: bytes) -> str:
    if not raw:
        return ""
    first = raw[0]
    parts = [first // 40, first % 40]
    val = 0
    for b in raw[1:]:
        val = (val << 7) | (b & 0x7F)
        if not (b & 0x80):
            parts.append(val)
            val = 0
    return ".".join(str(p) for p in parts)


def _decode_value(tag: int, raw: bytes) -> Any:
    if tag == TAG_INT:
        return int.from_bytes(raw, "big", signed=True) if raw else 0
    if tag in (TAG_COUNTER32, TAG_GAUGE32, TAG_TIMETICKS, TAG_COUNTER64):
        return int.from_bytes(raw, "big", signed=False) if raw else 0
    if tag == TAG_OCTET_STR:
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return raw.hex(":")
    if tag == TAG_OID:
        return _decode_oid(raw)
    if tag == TAG_IPADDR and len(raw) == 4:
        return ".".join(str(b) for b in raw)
    if tag in (TAG_NULL, ERR_NOSUCHOBJECT, ERR_NOSUCHINSTANCE, ERR_ENDOFMIBVIEW):
        return None
    return raw.hex()


def parse_snmp_response(packet: bytes) -> tuple[int, int, list[tuple[str, Any, int]]]:
    tag, msg_body, _ = _read_tlv(packet, 0)
    if tag != TAG_SEQ:
        raise ValueError("Invalid SNMP message")
    pos = 0
    _, _ver, pos = _read_tlv(msg_body, pos)
    _, _comm, pos = _read_tlv(msg_body, pos)
    pdu_tag, pdu_body, _ = _read_tlv(msg_body, pos)
    if pdu_tag != PDU_GET_RESP:
        raise ValueError(f"Unexpected PDU tag: {hex(pdu_tag)}")

    ppos = 0
    _, req_raw, ppos = _read_tlv(pdu_body, ppos)
    _, err_raw, ppos = _read_tlv(pdu_body, ppos)
    _, _err_idx, ppos = _read_tlv(pdu_body, ppos)
    _, vb_list_raw, _ = _read_tlv(pdu_body, ppos)

    req_id = int.from_bytes(req_raw, "big", signed=True)
    err_status = int.from_bytes(err_raw, "big", signed=True)

    results: list[tuple[str, Any, int]] = []
    vpos = 0
    while vpos < len(vb_list_raw):
        _, vb_raw, vpos = _read_tlv(vb_list_raw, vpos)
        _, oid_raw, next_pos = _read_tlv(vb_raw, 0)
        val_tag, val_raw, _ = _read_tlv(vb_raw, next_pos)
        oid_str = _decode_oid(oid_raw)
        val = _decode_value(val_tag, val_raw)
        results.append((oid_str, val, val_tag))

    return req_id, err_status, results


class _SnmpUdpProtocol(asyncio.DatagramProtocol):
    def __init__(self, expected_req_id: int, future: asyncio.Future):
        self.expected_req_id = expected_req_id
        self.future = future

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        if self.future.done():
            return
        try:
            parsed = parse_snmp_response(data)
            if parsed[0] == self.expected_req_id:
                self.future.set_result(parsed)
        except Exception as exc:
            if not self.future.done():
                self.future.set_exception(exc)

    def error_received(self, exc: Exception) -> None:
        if not self.future.done():
            self.future.set_exception(exc)


async def _snmp_request(
    host: str,
    community: str,
    oids: list[str],
    pdu_type: int,
    port: int = 161,
    version: str = "2c",
    timeout: float = 2.0,
) -> list[tuple[str, Any, int]]:
    loop = asyncio.get_running_loop()
    req_id, payload = build_snmp_packet(community, oids, pdu_type=pdu_type, version=version)
    future: asyncio.Future = loop.create_future()
    transport, _ = await loop.create_datagram_endpoint(
        lambda: _SnmpUdpProtocol(req_id, future),
        remote_addr=(host, port),
    )
    try:
        transport.sendto(payload)
        _, err_status, results = await asyncio.wait_for(future, timeout=timeout)
        if err_status != 0 and version == "1":
            return results
        return results
    finally:
        transport.close()


async def snmp_get(
    host: str,
    community: str,
    oids: list[str],
    port: int = 161,
    version: str = "2c",
    timeout: float = 2.0,
) -> dict[str, Any]:
    results = await _snmp_request(
        host, community, oids, PDU_GET_REQ, port=port, version=version, timeout=timeout
    )
    out: dict[str, Any] = {}
    for oid, val, tag in results:
        if tag not in (ERR_NOSUCHOBJECT, ERR_NOSUCHINSTANCE, ERR_ENDOFMIBVIEW):
            out[oid] = val
    return out


async def snmp_walk(
    host: str,
    community: str,
    base_oid: str,
    port: int = 161,
    version: str = "2c",
    timeout: float = 2.0,
    max_rows: int = 128,
) -> list[tuple[str, Any]]:
    rows: list[tuple[str, Any]] = []
    current_oid = base_oid
    prefix = base_oid.rstrip(".") + "."
    for _ in range(max_rows):
        res = await _snmp_request(
            host,
            community,
            [current_oid],
            PDU_GETNEXT_REQ,
            port=port,
            version=version,
            timeout=timeout,
        )
        if not res:
            break
        oid, val, tag = res[0]
        if tag == ERR_ENDOFMIBVIEW or not oid.startswith(prefix) or oid == current_oid:
            break
        rows.append((oid, val))
        current_oid = oid
    return rows


def format_timeticks(ticks: Optional[int]) -> Optional[str]:
    if ticks is None:
        return None
    seconds = int(ticks // 100)
    days, rem = divmod(seconds, 86400)
    hours, rem = divmod(rem, 3600)
    mins, secs = divmod(rem, 60)
    if days > 0:
        return f"{days}d {hours}h {mins}m"
    if hours > 0:
        return f"{hours}h {mins}m {secs}s"
    return f"{mins}m {secs}s"


async def poll_snmp_device(
    host: str,
    community: str = "public",
    port: int = 161,
    version: str = "2c",
    prev_snapshot: Optional[dict[str, Any]] = None,
    timeout: float = 2.0,
) -> dict[str, Any]:
    """Poll system info, CPU, memory, and interface bandwidth via SNMPv1/v2c."""
    now = time.time()
    try:
        sys_info = await snmp_get(
            host,
            community,
            [OID_SYS_NAME, OID_SYS_DESCR, OID_SYS_UPTIME, OID_CISCO_CPU_5S, OID_UCD_CPU_IDLE, OID_UCD_MEM_TOTAL, OID_UCD_MEM_AVAIL],
            port=port,
            version=version,
            timeout=timeout,
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    if not sys_info:
        return {"ok": False, "error": "No SNMP response"}

    sys_name = sys_info.get(OID_SYS_NAME)
    sys_descr = sys_info.get(OID_SYS_DESCR)
    uptime_ticks = sys_info.get(OID_SYS_UPTIME)

    # CPU calculation (Cisco -> UCD -> HOST-RESOURCES-MIB)
    cpu_pct: Optional[float] = None
    if isinstance(sys_info.get(OID_CISCO_CPU_5S), int):
        cpu_pct = float(sys_info[OID_CISCO_CPU_5S])
    elif isinstance(sys_info.get(OID_UCD_CPU_IDLE), int):
        cpu_pct = round(max(0.0, 100.0 - float(sys_info[OID_UCD_CPU_IDLE])), 1)
    else:
        try:
            proc_loads = await snmp_walk(
                host, community, OID_HR_PROC_LOAD, port=port, version=version, timeout=timeout, max_rows=32
            )
            vals = [float(v) for _, v in proc_loads if isinstance(v, (int, float))]
            if vals:
                cpu_pct = round(sum(vals) / len(vals), 1)
        except Exception:
            pass

    # Memory calculation (UCD -> HOST-RESOURCES-MIB)
    mem_pct: Optional[float] = None
    total_kb = sys_info.get(OID_UCD_MEM_TOTAL)
    avail_kb = sys_info.get(OID_UCD_MEM_AVAIL)
    if isinstance(total_kb, int) and total_kb > 0 and isinstance(avail_kb, int):
        mem_pct = round(((total_kb - avail_kb) / total_kb) * 100.0, 1)
    else:
        try:
            types = await snmp_walk(host, community, OID_HR_STORAGE_TYPE, port=port, version=version, timeout=timeout, max_rows=32)
            sizes = dict(await snmp_walk(host, community, OID_HR_STORAGE_SIZE, port=port, version=version, timeout=timeout, max_rows=32))
            useds = dict(await snmp_walk(host, community, OID_HR_STORAGE_USED, port=port, version=version, timeout=timeout, max_rows=32))
            for oid, stype in types:
                if stype == OID_HR_STORAGE_RAM_TYPE:
                    idx = oid.split(".")[-1]
                    sz = sizes.get(f"{OID_HR_STORAGE_SIZE}.{idx}")
                    us = useds.get(f"{OID_HR_STORAGE_USED}.{idx}")
                    if isinstance(sz, int) and sz > 0 and isinstance(us, int):
                        mem_pct = round((us / sz) * 100.0, 1)
                        break
        except Exception:
            pass

    # Interfaces
    interfaces: list[dict[str, Any]] = []
    total_rx_bps = 0.0
    total_tx_bps = 0.0
    try:
        descrs = await snmp_walk(host, community, OID_IF_DESCR, port=port, version=version, timeout=timeout, max_rows=48)
        statuses = dict(await snmp_walk(host, community, OID_IF_OPER_STATUS, port=port, version=version, timeout=timeout, max_rows=48))
        speeds = dict(await snmp_walk(host, community, OID_IF_SPEED, port=port, version=version, timeout=timeout, max_rows=48))
        in_octs = dict(await snmp_walk(host, community, OID_IF_IN_OCTETS, port=port, version=version, timeout=timeout, max_rows=48))
        out_octs = dict(await snmp_walk(host, community, OID_IF_OUT_OCTETS, port=port, version=version, timeout=timeout, max_rows=48))

        hc_in = {}
        hc_out = {}
        if version == "2c":
            hc_in = dict(await snmp_walk(host, community, OID_IF_HC_IN_OCTETS, port=port, version=version, timeout=timeout, max_rows=48))
            hc_out = dict(await snmp_walk(host, community, OID_IF_HC_OUT_OCTETS, port=port, version=version, timeout=timeout, max_rows=48))

        prev_ifaces = {}
        prev_ts = None
        if prev_snapshot and isinstance(prev_snapshot, dict):
            prev_ts = prev_snapshot.get("polled_at")
            for pif in prev_snapshot.get("interfaces", []):
                prev_ifaces[str(pif.get("index"))] = pif

        dt = (now - prev_ts) if (prev_ts and now > prev_ts) else None

        for oid, name in descrs:
            idx = oid.split(".")[-1]
            oper = statuses.get(f"{OID_IF_OPER_STATUS}.{idx}", 2)
            speed_bps = speeds.get(f"{OID_IF_SPEED}.{idx}", 0) or 0
            in_val = hc_in.get(f"{OID_IF_HC_IN_OCTETS}.{idx}")
            is_64 = True
            if in_val is None:
                in_val = in_octs.get(f"{OID_IF_IN_OCTETS}.{idx}")
                is_64 = False
            out_val = hc_out.get(f"{OID_IF_HC_OUT_OCTETS}.{idx}")
            if out_val is None:
                out_val = out_octs.get(f"{OID_IF_OUT_OCTETS}.{idx}")

            rx_bps = 0.0
            tx_bps = 0.0
            if dt and dt > 0.2 and idx in prev_ifaces:
                p_in = prev_ifaces[idx].get("in_octets")
                p_out = prev_ifaces[idx].get("out_octets")
                wrap = 2**64 if is_64 else 2**32
                if isinstance(in_val, int) and isinstance(p_in, int):
                    delta_in = (in_val - p_in) if in_val >= p_in else (wrap - p_in + in_val)
                    rx_bps = round((delta_in * 8.0) / dt, 1)
                if isinstance(out_val, int) and isinstance(p_out, int):
                    delta_out = (out_val - p_out) if out_val >= p_out else (wrap - p_out + out_val)
                    tx_bps = round((delta_out * 8.0) / dt, 1)

            if oper == 1:
                total_rx_bps += rx_bps
                total_tx_bps += tx_bps

            interfaces.append(
                {
                    "index": idx,
                    "name": str(name),
                    "oper_status": "up" if oper == 1 else "down",
                    "speed_mbps": round(speed_bps / 1_000_000, 1) if isinstance(speed_bps, int) else 0,
                    "in_octets": in_val,
                    "out_octets": out_val,
                    "rx_bps": rx_bps,
                    "tx_bps": tx_bps,
                }
            )
    except Exception:
        pass

    return {
        "ok": True,
        "polled_at": now,
        "sys_name": sys_name,
        "sys_descr": sys_descr,
        "uptime": format_timeticks(uptime_ticks),
        "uptime_ticks": uptime_ticks,
        "cpu_pct": cpu_pct,
        "mem_pct": mem_pct,
        "rx_bps": round(total_rx_bps, 1),
        "tx_bps": round(total_tx_bps, 1),
        "interfaces": interfaces[:24],
    }
