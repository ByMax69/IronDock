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
        out = ws.receive_text() + ws.receive_text()
        assert "whoami" in out or "root" in out
