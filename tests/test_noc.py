import asyncio
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import config
from app.alerts import evaluate_device_alerts, reset_cooldowns
from app.database import init_db
from app.main import app, scheduler
from app.monitors.icmp import parse_ping_output, ping_host
from app.monitors.network_tools import check_dns_resolution, parse_dns_response
from app.monitors.service import check_tcp_ports
from app.monitors.snmp import (
    OID_IF_DESCR,
    OID_IF_IN_OCTETS,
    OID_IF_OPER_STATUS,
    OID_IF_OUT_OCTETS,
    OID_IF_SPEED,
    OID_SYS_DESCR,
    OID_SYS_NAME,
    OID_SYS_UPTIME,
    PDU_GET_RESP,
    TAG_COUNTER32,
    TAG_INT,
    TAG_OCTET_STR,
    TAG_SEQ,
    TAG_TIMETICKS,
    _encode_tlv,
    _read_tlv,
    encode_int,
    encode_oid,
    parse_snmp_response,
    poll_snmp_device,
)


def test_parse_ping_output_windows():
    sample = """
Pinging 127.0.0.1 with 32 bytes of data:
Reply from 127.0.0.1: bytes=32 time<1ms TTL=128
Reply from 127.0.0.1: bytes=32 time=3ms TTL=128
Reply from 127.0.0.1: bytes=32 time=5ms TTL=128

Ping statistics for 127.0.0.1:
    Packets: Sent = 3, Received = 3, Lost = 0 (0% loss),
"""
    res = parse_ping_output(sample, sent=3)
    assert res.reachable is True
    assert res.received == 3
    assert res.loss_pct == 0.0
    assert res.latency_ms == 2.83
    assert res.jitter_ms == 2.25


def test_parse_ping_unreachable():
    sample = """
Request timed out.
Request timed out.
Packets: Sent = 2, Received = 0, Lost = 2 (100% loss),
"""
    res = parse_ping_output(sample, sent=2)
    assert res.reachable is False
    assert res.loss_pct == 100.0
    assert res.latency_ms is None


def test_ping_host_subprocess_mock(monkeypatch):
    class FakeProc:
        async def communicate(self):
            out = (
                b"Reply from 127.0.0.1: bytes=32 time<1ms TTL=128\n"
                b"Reply from 127.0.0.1: bytes=32 time=2ms TTL=128\n"
                b"    Packets: Sent = 2, Received = 2, Lost = 0 (0% loss),\n"
            )
            return out, b""

    async def fake_exec(*args, **kwargs):
        return FakeProc()

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)
    res = asyncio.run(ping_host("127.0.0.1", count=2, timeout_ms=1000))
    assert res.reachable is True
    assert res.loss_pct == 0.0
    assert res.latency_ms == 1.25


def test_tcp_port_check_local_server():
    async def run():
        server = await asyncio.start_server(lambda r, w: w.close(), "127.0.0.1", 0)
        port = server.sockets[0].getsockname()[1]
        try:
            results = await check_tcp_ports("127.0.0.1", [port, 65431], timeout_sec=0.8)
            by_port = {r["port"]: r for r in results}
            assert by_port[port]["open"] is True
            assert by_port[65431]["open"] is False
        finally:
            server.close()
            await server.wait_closed()

    asyncio.run(run())


def _build_mock_snmp_response(req_bytes: bytes, counter_offset: int) -> bytes:
    """Decode incoming SNMP GET/GETNEXT and respond from an in-memory MIB."""
    _, msg_body, _ = _read_tlv(req_bytes, 0)
    pos = 0
    _, ver_raw, pos = _read_tlv(msg_body, pos)
    _, comm_raw, pos = _read_tlv(msg_body, pos)
    pdu_tag, pdu_body, _ = _read_tlv(msg_body, pos)
    ppos = 0
    _, req_raw, ppos = _read_tlv(pdu_body, ppos)
    _, _, ppos = _read_tlv(pdu_body, ppos)
    _, _, ppos = _read_tlv(pdu_body, ppos)
    _, vb_list_raw, _ = _read_tlv(pdu_body, ppos)

    req_id = int.from_bytes(req_raw, "big", signed=True)

    mib = [
        (OID_SYS_DESCR, _encode_tlv(TAG_OCTET_STR, b"MikroTik CCR2004")),
        (OID_SYS_UPTIME, _encode_tlv(TAG_TIMETICKS, (123456).to_bytes(4, "big"))),
        (OID_SYS_NAME, _encode_tlv(TAG_OCTET_STR, b"core-rtr-01")),
        (f"{OID_IF_DESCR}.1", _encode_tlv(TAG_OCTET_STR, b"ether1-WAN")),
        (f"{OID_IF_SPEED}.1", _encode_tlv(TAG_INT, (1_000_000_000).to_bytes(5, "big"))),
        (f"{OID_IF_OPER_STATUS}.1", encode_int(1)),
        (f"{OID_IF_IN_OCTETS}.1", _encode_tlv(TAG_COUNTER32, (1000 + counter_offset).to_bytes(4, "big"))),
        (f"{OID_IF_OUT_OCTETS}.1", _encode_tlv(TAG_COUNTER32, (2000 + counter_offset * 2).to_bytes(4, "big"))),
    ]
    mib_map = dict(mib)

    def oid_tuple(o: str):
        return tuple(int(x) for x in o.split("."))

    sorted_oids = sorted([o for o, _ in mib], key=oid_tuple)

    from app.monitors.snmp import _decode_oid

    vpos = 0
    resp_vbs = []
    while vpos < len(vb_list_raw):
        _, vb_raw, vpos = _read_tlv(vb_list_raw, vpos)
        _, oid_raw, _ = _read_tlv(vb_raw, 0)
        q_oid = _decode_oid(oid_raw)
        if pdu_tag == 0xA0:  # GET
            val_tlv = mib_map.get(q_oid, _encode_tlv(0x80, b""))
            resp_vbs.append(_encode_tlv(TAG_SEQ, encode_oid(q_oid) + val_tlv))
        else:  # GETNEXT
            qt = oid_tuple(q_oid)
            nxt = next((o for o in sorted_oids if oid_tuple(o) > qt), None)
            if nxt:
                resp_vbs.append(_encode_tlv(TAG_SEQ, encode_oid(nxt) + mib_map[nxt]))
            else:
                resp_vbs.append(_encode_tlv(TAG_SEQ, encode_oid(q_oid) + _encode_tlv(0x82, b"")))

    pdu_body_out = encode_int(req_id) + encode_int(0) + encode_int(0) + _encode_tlv(TAG_SEQ, b"".join(resp_vbs))
    return _encode_tlv(TAG_SEQ, _encode_tlv(TAG_INT, ver_raw) + _encode_tlv(TAG_OCTET_STR, comm_raw) + _encode_tlv(PDU_GET_RESP, pdu_body_out))


def test_snmp_poll_and_bandwidth_delta():
    async def run():
        offset = {"val": 0}

        class MockSnmpServer(asyncio.DatagramProtocol):
            def connection_made(self, transport):
                self.transport = transport

            def datagram_received(self, data, addr):
                resp = _build_mock_snmp_response(data, offset["val"])
                self.transport.sendto(resp, addr)

        loop = asyncio.get_running_loop()
        transport, _ = await loop.create_datagram_endpoint(
            MockSnmpServer, local_addr=("127.0.0.1", 0)
        )
        port = transport.get_extra_info("sockname")[1]
        try:
            snap1 = await poll_snmp_device("127.0.0.1", "public", port=port, version="2c")
            assert snap1["ok"] is True
            assert snap1["sys_name"] == "core-rtr-01"
            assert snap1["interfaces"][0]["name"] == "ether1-WAN"

            # Simulate 125,000 bytes (1 Mbit) over ~0.3s
            offset["val"] = 125_000
            await asyncio.sleep(0.3)
            snap2 = await poll_snmp_device(
                "127.0.0.1", "public", port=port, version="2c", prev_snapshot=snap1
            )
            assert snap2["ok"] is True
            assert snap2["rx_bps"] > 0
            assert snap2["tx_bps"] > snap2["rx_bps"]
        finally:
            transport.close()

    asyncio.run(run())


def test_alerts_and_api_end_to_end(tmp_path: Path, monkeypatch):
    test_db = tmp_path / "test_noc.db"
    monkeypatch.setattr(config, "DB_PATH", test_db)
    import app.database as db_mod
    import app.main as main_mod
    import app.alerts as alerts_mod
    monkeypatch.setattr(db_mod, "DB_PATH", test_db)
    monkeypatch.setattr(main_mod, "DB_PATH", test_db)
    monkeypatch.setattr(alerts_mod, "DB_PATH", test_db)
    scheduler.db_path = test_db
    reset_cooldowns()

    asyncio.run(init_db(test_db))
    evs = asyncio.run(
        evaluate_device_alerts(
            {"id": 1, "name": "TestCore", "host": "10.0.0.1"},
            "up",
            "down",
            ["ICMP unreachable"],
            db_path=test_db,
        )
    )
    assert len(evs) == 1
    assert evs[0]["severity"] == "critical"

    rec = asyncio.run(
        evaluate_device_alerts(
            {"id": 1, "name": "TestCore", "host": "10.0.0.1"},
            "down",
            "up",
            [],
            db_path=test_db,
        )
    )
    assert len(rec) == 1
    assert rec[0]["severity"] == "recovery"

    import socket
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.bind(("127.0.0.1", 0))
    srv.listen(5)
    local_port = srv.getsockname()[1]

    try:
        with TestClient(app) as client:
            r = client.get("/")
            assert r.status_code == 200
            assert "NOC PULSE" in r.text

            ov = client.get("/api/overview").json()
            assert ov["summary"]["total"] >= 3

            created = client.post(
                "/api/devices",
                json={
                    "name": "Local Web Check",
                    "host": "127.0.0.1",
                    "device_type": "server",
                    "group_name": "Test",
                    "ping_enabled": False,
                    "tcp_ports": [local_port],
                    "poll_interval": 30,
                },
            ).json()
            did = created["id"]

            chk = client.post(f"/api/devices/{did}/check")
            assert chk.status_code == 200
            assert chk.json()["status"] == "up"
            assert chk.json()["last_ports"][0]["open"] is True

            hist = client.get(f"/api/devices/{did}/history").json()
            assert hist["uptime_pct"] == 100.0
            assert len(hist["samples"]) >= 1

            bulk = client.post(
                "/api/devices/bulk",
                json={"targets": "Router-A,127.0.0.1\n192.168.50.0/30", "group_name": "Bulk"},
            )
            assert bulk.status_code == 201
            assert bulk.json()["created_count"] == 3

            alerts = client.get("/api/alerts").json()
            assert len(alerts) >= 2
            ack = client.post(
                f"/api/alerts/{alerts[0]['id']}/ack",
                json={"notes": "Fiber flap verified"},
            )
            assert ack.status_code == 200
            assert ack.json()["notes"] == "Fiber flap verified"

            # SLA report & CSV export
            sla = client.get("/api/reports/sla?hours=24")
            assert sla.status_code == 200
            assert "fleet_uptime_pct" in sla.json()
            csv_resp = client.get("/api/reports/export.csv?hours=24")
            assert csv_resp.status_code == 200
            assert "Device Name,Host" in csv_resp.text

            # Maintenance window & device maintenance mode
            mw = client.post(
                "/api/maintenance",
                json={"title": "Upgrade", "target_type": "group", "target_value": "Test", "duration_minutes": 30},
            )
            assert mw.status_code == 201
            mw_id = mw.json()["id"]
            chk_maint = client.post(f"/api/devices/{did}/check")
            assert chk_maint.status_code == 200
            assert chk_maint.json()["status"] == "maintenance"
            assert client.delete(f"/api/maintenance/{mw_id}").status_code == 200

            sett = client.put("/api/settings", json={"alert_cooldown_sec": "120"}).json()
            assert sett["alert_cooldown_sec"] == "120"

            dele = client.delete(f"/api/devices/{did}")
            assert dele.status_code == 200
    finally:
        srv.close()


def test_dns_packet_parser():
    import struct

    tx_id = 0x1234
    header = struct.pack(">HHHHHH", tx_id, 0x8180, 1, 1, 0, 0)
    qname = b"\x07example\x03com\x00"
    question = qname + struct.pack(">HH", 1, 1)
    answer = b"\xc0\x0c" + struct.pack(">HHIH", 1, 1, 60, 4) + bytes([1, 2, 3, 4])
    ips = parse_dns_response(header + question + answer, tx_id)
    assert ips == ["1.2.3.4"]
