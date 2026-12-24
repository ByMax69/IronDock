"""End-to-end API & WebSocket tests against IronDock in MOCK_MODE."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.security import reset_auth_store
from app.main import create_app


@pytest.fixture()
def client() -> TestClient:
    reset_auth_store()
    settings = Settings(
        irondock_env="test",
        mock_mode=True,
        jwt_secret_key="test-secret-key-at-least-thirty-two-bytes",
        irondock_admin_user="admin",
        irondock_admin_password="admin123!",
        telemetry_interval_seconds=60.0,
    )
    app = create_app(settings_override=settings)
    with TestClient(app) as tc:
        yield tc


def _auth_headers(client: TestClient, username: str, password: str) -> dict[str, str]:
    resp = client.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_is_public(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["connectors"]["mock_mode"] is True


def test_auth_and_rbac_enforcement(client: TestClient) -> None:
    # Unauthenticated blocked
    assert client.get("/api/v1/vms").status_code == 401

    # Viewer can read but cannot trigger actions or open VM console
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")
    vms_resp = client.get("/api/v1/vms", headers=viewer_headers)
    assert vms_resp.status_code == 200
    vm_id = vms_resp.json()["items"][0]["id"]

    action_resp = client.post(
        f"/api/v1/vms/{vm_id}/action",
        json={"action": "reboot"},
        headers=viewer_headers,
    )
    assert action_resp.status_code == 403

    console_resp = client.get(f"/api/v1/vms/{vm_id}/console-info", headers=viewer_headers)
    assert console_resp.status_code == 403


def test_vm_and_container_lifecycle_and_search(client: TestClient) -> None:
    headers = _auth_headers(client, "admin", "admin123!")

    # Start a stopped VM
    vms = client.get("/api/v1/vms", headers=headers).json()["items"]
    stopped_vm = next(v for v in vms if v["status"] == "DOWN")
    start_res = client.post(f"/api/v1/vms/{stopped_vm['id']}/action", json={"action": "start"}, headers=headers)
    assert start_res.status_code == 200
    assert start_res.json()["vm"]["status"] == "UP"

    # Stop & restart a Docker container
    containers = client.get("/api/v1/containers", headers=headers).json()["items"]
    running_c = next(c for c in containers if c["status"] == "UP")
    stop_res = client.post(
        f"/api/v1/containers/{running_c['id']}/action",
        json={"action": "stop"},
        headers=headers,
    )
    assert stop_res.status_code == 200
    assert stop_res.json()["container"]["status"] == "DOWN"

    logs_res = client.get(f"/api/v1/containers/{running_c['id']}/logs?tail=20", headers=headers)
    assert logs_res.status_code == 200
    assert len(logs_res.json()["lines"]) > 0

    # Unified search by status and keyword
    search_res = client.get("/api/v1/search?q=traefik&status=ALL", headers=headers)
    assert search_res.status_code == 200
    assert search_res.json()["total"] >= 1


def test_websockets_metrics_and_serial_console(client: TestClient) -> None:
    headers = _auth_headers(client, "admin", "admin123!")
    ticket_metrics = client.post("/api/v1/auth/ws-ticket", headers=headers).json()["ticket"]

    with client.websocket_connect(f"/ws/metrics?ticket={ticket_metrics}") as ws:
        data = ws.receive_json()
        assert data["type"] == "telemetry"
        assert "host" in data and "network" in data and "smart" in data

    vms = client.get("/api/v1/vms", headers=headers).json()["items"]
    up_vm = next(v for v in vms if v["status"] == "UP")
    ticket_serial = client.post("/api/v1/auth/ws-ticket", headers=headers).json()["ticket"]
    with client.websocket_connect(f"/ws/vms/{up_vm['id']}/serial?ticket={ticket_serial}") as ws:
        banner = ws.receive_text()
        assert up_vm["name"] in banner
        ws.send_text("whoami\r")
        out = "".join(ws.receive_text() for _ in range(8))
        assert "whoami" in out and "root" in out


def test_network_24h_history_smart_scheduler_and_tmpfs(client: TestClient) -> None:
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # 1. 24h Network Bandwidth History
    net24 = client.get("/api/v1/host/network/history?window=24h&interface=all", headers=viewer_headers)
    assert net24.status_code == 200
    net_body = net24.json()
    assert net_body["window"] == "24h"
    assert len(net_body["points"]) >= 100
    assert net_body["summary"]["total_rx_bytes"] > 0

    # 2. SMART Scheduling CRUD + Manual Run
    create_sched = client.post(
        "/api/v1/host/smart/schedules",
        json={
            "name": "Test NVMe Hebdo",
            "device": "/dev/nvme0n1",
            "test_type": "short",
            "frequency": "weekly",
            "run_hour": 2,
            "run_minute": 30,
            "day_of_week": 6,
            "enabled": True,
        },
        headers=admin_headers,
    )
    assert create_sched.status_code == 201
    sched_id = create_sched.json()["id"]

    run_res = client.post(f"/api/v1/host/smart/schedules/{sched_id}/run", headers=admin_headers)
    assert run_res.status_code == 200
    assert run_res.json()["status"] in {"success", "warning"}

    assert client.delete(f"/api/v1/host/smart/schedules/{sched_id}", headers=admin_headers).status_code == 200

    # 3. RAM tmpfs creation (admin only) & deletion
    denied = client.post(
        "/api/v1/host/tmpfs",
        json={"name": "testram", "size_mb": 256, "mode": "0755", "noexec": True, "nosuid": True, "nodev": True},
        headers=viewer_headers,
    )
    assert denied.status_code == 403

    created_tmpfs = client.post(
        "/api/v1/host/tmpfs",
        json={"name": "testram", "size_mb": 256, "mode": "0755", "noexec": True, "nosuid": True, "nodev": True},
        headers=admin_headers,
    )
    assert created_tmpfs.status_code == 201
    assert created_tmpfs.json()["name"] == "testram"

    listed_tmpfs = client.get("/api/v1/host/tmpfs", headers=viewer_headers)
    assert listed_tmpfs.status_code == 200
    assert any(m["name"] == "testram" for m in listed_tmpfs.json()["items"])

    del_tmpfs = client.delete("/api/v1/host/tmpfs/testram", headers=admin_headers)
    assert del_tmpfs.status_code == 200


def test_fstab_mounts_endpoint_and_coalesced_rfb_vnc(client: TestClient) -> None:
    headers = _auth_headers(client, "admin", "admin123!")

    # 1. fstab & HDD mount monitoring endpoint
    mounts_res = client.get("/api/v1/host/mounts", headers=headers)
    assert mounts_res.status_code == 200
    body = mounts_res.json()
    assert body["fstab_available"] is True
    assert body["total"] >= 4
    devices = {item["device"] for item in body["items"]}
    mountpoints = {item["mountpoint"] for item in body["items"]}
    assert "/" in mountpoints
    assert "/dev/sda1" in devices and "/dev/sdb1" in devices

    # 2. Console-info multi-channel token + VNC RFB coalesced frames (PC & iOS WebKit)
    vms = client.get("/api/v1/vms", headers=headers).json()["items"]
    up_vms = [v for v in vms if v["status"] == "UP"]
    up_vm = up_vms[0]
    other_vm = up_vms[1]
    info = client.get(f"/api/v1/vms/{up_vm['id']}/console-info", headers=headers)
    assert info.status_code == 200
    cinfo = info.json()
    assert cinfo["console_token"]
    assert cinfo["spice_ws_path"].endswith("/spice")
    console_token = cinfo["console_token"]

    # Console token is reusable across multiple channels on the same VM (needed for SPICE)
    for _ in range(2):
        with client.websocket_connect(f"/ws/vms/{up_vm['id']}/vnc?token={console_token}") as ws:
            ver = ws.receive_bytes()
            assert ver.startswith(b"RFB 003.008")
            ws.send_bytes(b"RFB 003.008\n")
            sec_types = ws.receive_bytes()
            assert sec_types == b"\x01\x01"
            ws.send_bytes(b"\x01")
            sec_res = ws.receive_bytes()
            assert sec_res == b"\x00\x00\x00\x00"
            ws.send_bytes(b"\x01")  # ClientInit shared=1
            server_init = ws.receive_bytes()
            assert len(server_init) >= 24

            # Coalesced SetPixelFormat (20B) + SetEncodings (8B, 1 encoding) + FramebufferUpdateRequest (10B)
            set_pf = b"\x00" + b"\x00" * 19
            set_enc = b"\x02\x00\x00\x01\x00\x00\x00\x00"
            fb_req = b"\x03\x00\x00\x00\x00\x00\x02\x80\x01\x68"
            ws.send_bytes(set_pf + set_enc + fb_req)
            fb_update = ws.receive_bytes()
            assert fb_update[0] == 0  # RFB FramebufferUpdate message type
            assert len(fb_update) > 1000

    # Console token scoped to up_vm MUST NOT work on another VM when no session cookie is present
    client.cookies.clear()
    with pytest.raises(Exception):
        with client.websocket_connect(f"/ws/vms/{other_vm['id']}/vnc?token={console_token}"):
            pass
