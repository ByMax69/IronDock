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


def test_upnp_box_telemetry_settings_and_vm_snapshots(client: TestClient) -> None:
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # 1. UPnP Box present in live network snapshot + 24h/48h history
    net_snap = client.get("/api/v1/host/network", headers=viewer_headers)
    assert net_snap.status_code == 200
    snap_body = net_snap.json()
    assert snap_body["upnp_box"]["available"] is True
    assert any(i["name"] == "upnp_box" and i["kind"] == "wan" for i in snap_body["interfaces"])

    box_hist = client.get("/api/v1/host/network/history?window=24h&interface=upnp_box", headers=viewer_headers)
    assert box_hist.status_code == 200
    assert len(box_hist.json()["points"]) >= 100
    assert box_hist.json()["summary"]["total_rx_bytes"] > 0

    disc = client.post("/api/v1/host/upnp/discover", headers=admin_headers)
    assert disc.status_code == 200
    assert disc.json()["available"] is True

    # 2. Telemetry settings (retention + RAM-only / delayed flush) & RBAC
    assert client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 48,
            "ram_only": True,
            "flush_interval_minutes": 0,
            "flush_on_shutdown": False,
            "upnp_enabled": True,
            "upnp_location_url": "",
        },
        headers=viewer_headers,
    ).status_code == 403

    # Reject SSRF cloud-metadata (169.254.169.254) and public non-LAN IPs for UPnP
    bad_meta = client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 24,
            "ram_only": False,
            "flush_interval_minutes": 60,
            "flush_on_shutdown": True,
            "upnp_enabled": True,
            "upnp_location_url": "http://169.254.169.254/latest/meta-data/",
        },
        headers=admin_headers,
    )
    assert bad_meta.status_code == 422

    bad_pub = client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 24,
            "ram_only": False,
            "flush_interval_minutes": 60,
            "flush_on_shutdown": True,
            "upnp_enabled": True,
            "upnp_location_url": "http://8.8.8.8/gatedesc.xml",
        },
        headers=admin_headers,
    )
    assert bad_pub.status_code == 422

    upd = client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 72,
            "ram_only": True,
            "flush_interval_minutes": 0,
            "flush_on_shutdown": False,
            "upnp_enabled": True,
            "upnp_location_url": "",
        },
        headers=admin_headers,
    )
    assert upd.status_code == 200
    assert upd.json()["retention_hours"] == 72
    assert upd.json()["ram_only"] is True
    assert upd.json()["flush_interval_minutes"] == 0

    flushed = client.post("/api/v1/host/telemetry/flush", headers=admin_headers)
    assert flushed.status_code == 200
    assert flushed.json()["last_disk_flush_at"] is not None

    # 3. VM Snapshots CRUD + RBAC
    vms = client.get("/api/v1/vms", headers=viewer_headers).json()["items"]
    vm_id = vms[0]["id"]

    # Viewer can list snapshots but cannot create/revert/delete
    list_res = client.get(f"/api/v1/vms/{vm_id}/snapshots", headers=viewer_headers)
    assert list_res.status_code == 200
    initial_count = len(list_res.json()["items"])

    assert client.post(
        f"/api/v1/vms/{vm_id}/snapshots",
        json={"name": "snap-denied", "description": "", "disk_only": False},
        headers=viewer_headers,
    ).status_code == 403

    # Admin creates, reverts, and deletes a snapshot
    create_res = client.post(
        f"/api/v1/vms/{vm_id}/snapshots",
        json={"name": "snap-e2e-01", "description": "Avant test E2E", "disk_only": True},
        headers=admin_headers,
    )
    assert create_res.status_code == 201
    assert create_res.json()["name"] == "snap-e2e-01"
    assert create_res.json()["state"] == "disk-snapshot"
    assert create_res.json()["is_current"] is True

    # Duplicate name rejected with 409
    assert client.post(
        f"/api/v1/vms/{vm_id}/snapshots",
        json={"name": "snap-e2e-01", "description": "", "disk_only": False},
        headers=admin_headers,
    ).status_code == 409

    # Revert
    rev_res = client.post(f"/api/v1/vms/{vm_id}/snapshots/snap-e2e-01/revert", headers=admin_headers)
    assert rev_res.status_code == 200

    # Delete
    del_res = client.delete(f"/api/v1/vms/{vm_id}/snapshots/snap-e2e-01", headers=admin_headers)
    assert del_res.status_code == 200

    after_list = client.get(f"/api/v1/vms/{vm_id}/snapshots", headers=viewer_headers).json()["items"]
    assert len(after_list) == initial_count


def test_sfr_box_nb6vac_config_security_and_metrics(client: TestClient) -> None:
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # SSRF host rejected (422)
    bad_host = client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 24,
            "ram_only": False,
            "flush_interval_minutes": 60,
            "flush_on_shutdown": True,
            "upnp_enabled": True,
            "upnp_location_url": "",
            "sfr_box_enabled": True,
            "sfr_box_host": "169.254.169.254",
            "sfr_box_username": "admin",
        },
        headers=admin_headers,
    )
    assert bad_host.status_code == 422

    # Enable SFR Box NB6VAC with optional password -> password MUST NOT be echoed back
    upd = client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 24,
            "ram_only": False,
            "flush_interval_minutes": 60,
            "flush_on_shutdown": True,
            "upnp_enabled": True,
            "upnp_location_url": "",
            "sfr_box_enabled": True,
            "sfr_box_host": "192.168.1.1",
            "sfr_box_username": "admin",
            "sfr_box_password": "sfr-secret-wifi-key",
        },
        headers=admin_headers,
    )
    assert upd.status_code == 200
    body = upd.json()
    assert body["sfr_box_enabled"] is True
    assert body["sfr_box_host"] == "192.168.1.1"
    assert body["sfr_box_password_set"] is True
    assert "sfr-secret-wifi-key" not in upd.text

    # Viewer forbidden from triggering SFR Box test probe
    assert client.post("/api/v1/host/sfr-box/test", headers=viewer_headers).status_code == 403

    # Admin tests SFR Box -> NB6VAC mock data returned
    probe = client.post("/api/v1/host/sfr-box/test", headers=admin_headers)
    assert probe.status_code == 200
    st = probe.json()
    assert st["available"] is True
    assert st["product_id"].startswith("NB6VAC")
    assert st["throughput_source"] == "upnp_igd"
    assert st["rx_bytes_per_sec"] > 0 and st["tx_bytes_per_sec"] > 0

    # Live network snapshot & 24h history include `sfr_box`
    net = client.get("/api/v1/host/network", headers=viewer_headers).json()
    assert net["sfr_box"]["available"] is True
    assert any(i["name"] == "sfr_box" and i["kind"] == "wan" for i in net["interfaces"])

    hist = client.get("/api/v1/host/network/history?window=24h&interface=sfr_box", headers=viewer_headers)
    assert hist.status_code == 200
    assert len(hist.json()["points"]) >= 100
    assert hist.json()["summary"]["total_rx_bytes"] > 0


def test_fs_inhibition_traefik_urls_and_health_build_id(client: TestClient) -> None:
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # 1. Health exposes build_id for PWA update checks
    health = client.get("/api/v1/health").json()
    assert health["build_id"]

    # 2. Traefik URLs exposed on containers and searchable
    containers = client.get("/api/v1/containers", headers=viewer_headers).json()["items"]
    grafana = next(c for c in containers if c["name"] == "grafana-dashboards")
    assert "https://grafana.homelab.local" in grafana["traefik_urls"]

    search_traefik = client.get("/api/v1/search?q=grafana.homelab.local", headers=viewer_headers).json()
    assert search_traefik["total"] >= 1

    # 3. Filesystem inhibition CRUD + RBAC + alert suppression
    assert (
        client.post(
            "/api/v1/host/mounts/ignore",
            json={"mountpoint": "/mnt/hdd-docker"},
            headers=viewer_headers,
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/host/mounts/ignore",
            json={"mountpoint": "not-an-absolute-path"},
            headers=admin_headers,
        ).status_code
        == 422
    )

    ign = client.post(
        "/api/v1/host/mounts/ignore",
        json={"mountpoint": "/mnt/hdd-docker"},
        headers=admin_headers,
    )
    assert ign.status_code == 200
    ign_body = ign.json()
    assert ign_body["ignored_count"] == 1
    assert ign_body["alerts_count"] == 0
    assert "/mnt/hdd-docker" in ign_body["ignored_mounts"]

    # Re-enable mountpoint
    unign = client.delete(
        "/api/v1/host/mounts/ignore?mountpoint=/mnt/hdd-docker",
        headers=admin_headers,
    )
    assert unign.status_code == 200
    assert unign.json()["ignored_count"] == 0
    assert unign.json()["alerts_count"] == 1


def test_ui_settings_modules_order_themes_shapes_and_security(client: TestClient) -> None:
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # 1. Default modular UI settings readable by any authenticated role
    res = client.get("/api/v1/ui/settings", headers=viewer_headers)
    assert res.status_code == 200
    cfg = res.json()
    assert cfg["theme_id"] == "default"
    assert cfg["shape_style"] == "rectangle"
    assert cfg["modules"]["vms"] is True and cfg["modules"]["docker"] is True

    # 2. Viewer cannot mutate global UI settings (403)
    assert client.put("/api/v1/ui/settings", json=cfg, headers=viewer_headers).status_code == 403

    # 3. Anti-CSS-injection & validation checks on custom themes (422)
    malicious_theme = {
        **cfg,
        "custom_themes": [
            {
                "id": "evil-theme",
                "name": "Evil",
                "base_mode": "dark",
                "primary": "red; background: url(https://evil.example)",
                "accent": "#00ff41",
                "surface": "#000000",
                "card": "#111111",
                "masthead": "#000000",
                "sidebar": "#111111",
                "border": "#222222",
                "monospace": False,
                "matrix_rain": False,
            }
        ],
    }
    assert client.put("/api/v1/ui/settings", json=malicious_theme, headers=admin_headers).status_code == 422

    bad_shape = {**cfg, "shape_style": "invalid_shape"}
    assert client.put("/api/v1/ui/settings", json=bad_shape, headers=admin_headers).status_code == 422

    # 4. Valid update: custom theme active, Pill shape, custom order, disable SMART & VMs
    updated_payload = {
        "modules": {
            "vms": False,
            "docker": True,
            "network": True,
            "storage_mounts": True,
            "smart": False,
            "tmpfs": True,
        },
        "dashboard_order": ["network", "smart", "mounts", "resources"],
        "nav_order": ["dashboard", "containers", "storage", "vms"],
        "theme_id": "cyber-amber",
        "shape_style": "pill",
        "matrix_rain_enabled": True,
        "custom_themes": [
            {
                "id": "cyber-amber",
                "name": "Cyber Amber",
                "base_mode": "dark",
                "primary": "#d97706",
                "accent": "#fbbf24",
                "surface": "#120d06",
                "card": "#1f160a",
                "masthead": "#0d0904",
                "sidebar": "#171007",
                "border": "#78350f",
                "monospace": True,
                "matrix_rain": False,
            }
        ],
    }
    upd = client.put("/api/v1/ui/settings", json=updated_payload, headers=admin_headers)
    assert upd.status_code == 200
    body = upd.json()
    assert body["theme_id"] == "cyber-amber"
    assert body["shape_style"] == "pill"
    assert body["dashboard_order"] == ["network", "smart", "mounts", "resources"]
    assert body["modules"]["vms"] is False and body["modules"]["smart"] is False
    assert len(body["custom_themes"]) == 1

    # 5. Disabled modules stop producing alerts in WS telemetry
    ticket = client.post("/api/v1/auth/ws-ticket", headers=admin_headers).json()["ticket"]
    with client.websocket_connect(f"/ws/metrics?ticket={ticket}") as ws:
        snap = ws.receive_json()
        assert snap["vms"] is None
        assert snap["smart"] is None
        assert all(a["source"] != "smart" for a in snap["alerts"])

    # 6. Attempt to shadow protected base theme ID ("default") with a custom theme must be stripped
    shadow_resp = client.put(
        "/api/v1/ui/settings",
        json={
            **updated_payload,
            "theme_id": "default",
            "custom_themes": [
                {
                    "id": "default",
                    "name": "Fake Base",
                    "base_mode": "dark",
                    "primary": "#112233",
                    "accent": "#445566",
                    "surface": "#000000",
                    "card": "#111111",
                    "masthead": "#000000",
                    "sidebar": "#111111",
                    "border": "#222222",
                    "monospace": False,
                    "matrix_rain": False,
                }
            ],
        },
        headers=admin_headers,
    )
    assert shadow_resp.status_code == 200
    assert shadow_resp.json()["custom_themes"] == []


def test_git_theme_store_import_delete_assets_and_ssrf_guard(client):
    """Git Theme Store (Theme/) supports browsing, importing, serving assets, deleting themes & blocks SSRF."""
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # 1. Browse local Theme/ catalog (contains all 10 packaged themes)
    cat_resp = client.get("/api/v1/ui/themes/store?source=local", headers=viewer_headers)
    assert cat_resp.status_code == 200
    cat = cat_resp.json()
    assert cat["source_used"] == "local"
    ids = {it["id"] for it in cat["items"]}
    assert {"matrix", "apple", "debian", "suse", "fma", "dmc", "ff7_cloud", "ff7_sephiroth", "star_wars", "ocean"}.issubset(ids)

    # 2. Viewer cannot configure store URL, import, or delete themes (403)
    assert client.put(
        "/api/v1/ui/themes/store/config",
        json={"repo_url": "local", "branch": "main"},
        headers=viewer_headers,
    ).status_code == 403
    assert client.post(
        "/api/v1/ui/themes/import",
        json={"store_theme_id": "star_wars", "source": "local", "activate": True},
        headers=viewer_headers,
    ).status_code == 403

    # 3. Anti-SSRF: loopback / cloud metadata / file URLs rejected on store config & fetch
    for bad_url in (
        "http://127.0.0.1:8080/Theme",
        "http://169.254.169.254/latest/meta-data",
        "file:///etc/passwd",
        "http://localhost/Theme",
    ):
        assert client.put(
            "/api/v1/ui/themes/store/config",
            json={"repo_url": bad_url, "branch": "main"},
            headers=admin_headers,
        ).status_code == 422

    # 4. Admin can save store URL (GitHub URL -> raw.githubusercontent.com)
    from app.services.theme_store_service import resolve_git_theme_base_url, validate_image_asset_bytes

    assert (
        resolve_git_theme_base_url("https://github.com/ByMax69/IronDock", "main")
        == "https://raw.githubusercontent.com/ByMax69/IronDock/main/Theme"
    )
    assert (
        resolve_git_theme_base_url("https://gitlab.com/org/themes.git", "dev")
        == "https://gitlab.com/org/themes/-/raw/dev/Theme"
    )

    # Magic-byte image validator rejects forged PNG / SVG XSS
    import pytest as _pytest

    with _pytest.raises(ValueError):
        validate_image_asset_bytes("evil.svg", b"<svg onload=alert(1)></svg>")
    with _pytest.raises(ValueError):
        validate_image_asset_bytes("fake.png", b"not-a-real-png")

    # 5. Admin imports Star Wars & FF7 Sephiroth from Store and activates them
    imp_sw = client.post(
        "/api/v1/ui/themes/import",
        json={"store_theme_id": "star_wars", "source": "local", "activate": True},
        headers=admin_headers,
    )
    assert imp_sw.status_code == 200
    assert imp_sw.json()["theme_id"] == "star_wars"

    imp_seph = client.post(
        "/api/v1/ui/themes/import",
        json={"store_theme_id": "ff7_sephiroth", "source": "local", "activate": True},
        headers=admin_headers,
    )
    assert imp_seph.status_code == 200
    assert imp_seph.json()["theme_id"] == "ff7_sephiroth"

    # 6. Imported theme image asset is served safely on same-origin and blocks path traversal
    asset_ok = client.get("/api/v1/ui/themes/ff7_sephiroth/assets/ff7-sephiroth-bg.webp", headers=viewer_headers)
    assert asset_ok.status_code == 200
    assert asset_ok.headers["content-type"] == "image/webp"

    asset_bad = client.get("/api/v1/ui/themes/ff7_sephiroth/assets/evil.svg", headers=viewer_headers)
    assert asset_bad.status_code == 400

    # 7. Deleting the active theme switches cleanly back to "default"; deleting "default" is rejected (400)
    assert client.delete("/api/v1/ui/themes/default", headers=admin_headers).status_code == 400

    del_resp = client.delete("/api/v1/ui/themes/ff7_sephiroth", headers=admin_headers)
    assert del_resp.status_code == 200
    assert del_resp.json()["theme_id"] == "default"
    remaining_ids = {t["id"] for t in del_resp.json()["custom_themes"]}
    assert "ff7_sephiroth" not in remaining_ids
    assert "star_wars" in remaining_ids


def test_layout_preset_organization_and_cpu_ram_history_with_sync_flush(client, tmp_path):
    """Layout organization (classic/control_plane) and CPU/RAM history share RAM retention & flush policy."""
    admin_headers = _auth_headers(client, "admin", "admin123!")
    viewer_headers = _auth_headers(client, "viewer", "viewer123!")

    # 1. Switch organization preset to control_plane and verify validation rejects invalid presets
    cfg = client.get("/api/v1/ui/settings", headers=viewer_headers).json()
    assert cfg["layout_preset"] == "classic"

    bad_layout = {**cfg, "layout_preset": "unknown_layout"}
    assert client.put("/api/v1/ui/settings", json=bad_layout, headers=admin_headers).status_code == 422

    ok_layout = client.put(
        "/api/v1/ui/settings",
        json={**cfg, "layout_preset": "control_plane"},
        headers=admin_headers,
    )
    assert ok_layout.status_code == 200
    assert ok_layout.json()["layout_preset"] == "control_plane"

    # 2. Fetch CPU & RAM history across live, 1h, 24h and 7d windows
    assert client.get("/api/v1/host/summary", headers=viewer_headers).status_code == 200
    for win in ("live", "1h", "6h", "24h", "48h", "7d"):
        resp = client.get(f"/api/v1/host/resources/history?window={win}", headers=viewer_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert data["window"] == win
        assert len(data["points"]) >= 1
        pt = data["points"][-1]
        assert 0.0 <= pt["cpu_percent"] <= 100.0
        assert 0.0 <= pt["ram_percent"] <= 100.0
        assert data["summary"]["peak_cpu_percent"] >= data["summary"]["avg_cpu_percent"]

    # 3. Verify synchronized RAM-only & delayed disk flush writes both bandwidth & resources history together
    from app.core.config import Settings
    from app.services.host_service import HostMetricsService

    svc = HostMetricsService(
        Settings(
            mock_mode=False,
            irondock_env="production",
            data_dir=str(tmp_path),
            metrics_flush_interval_minutes=0,  # RAM-only
        )
    )
    svc.collect_host_summary()
    svc._dirty = True
    assert svc._persist_24h_history(force=True) is False
    assert not (tmp_path / "resources_history.json").exists()

    # Manual flush writes both files atomically together
    svc.flush_history_now()
    assert (tmp_path / "bandwidth_24h.json").exists()
    assert (tmp_path / "resources_history.json").exists()


def test_per_vm_console_pwa_manifest_and_anti_leak(client):
    """Per-VM WebApp manifest works for standalone VNC/SPICE consoles without leaking VM names unauthenticated."""
    admin_headers = _auth_headers(client, "admin", "admin123!")
    vms = client.get("/api/v1/vms", headers=admin_headers).json()["items"]
    assert len(vms) > 0
    vm = vms[0]

    # 1. Invalid VM ID (path traversal / injection chars) rejected with 400
    bad = client.get("/api/v1/vms/..%2Fetc%2Fpasswd/manifest.webmanifest")
    assert bad.status_code in (400, 404)
    bad2 = client.get("/api/v1/vms/bad$id;rm/manifest.webmanifest")
    assert bad2.status_code == 400

    # 2. Unauthenticated request returns valid generic PWA manifest without leaking internal VM name
    anon_client = TestClient(client.app)
    pub = anon_client.get(f"/api/v1/vms/{vm['id']}/manifest.webmanifest?proto=spice")
    assert pub.status_code == 200
    assert "application/manifest+json" in pub.headers["content-type"]
    pub_data = pub.json()
    assert pub_data["start_url"] == f"/console/{vm['id']}?proto=spice"
    assert pub_data["scope"] == f"/console/{vm['id']}"
    assert pub_data["display"] == "standalone"
    assert pub_data["name"] == "Console SPICE — IronDock"
    assert pub_data["icons"][0]["src"] == "/console-icon-192.png"
    assert vm["name"] not in pub_data["name"]

    # 3. Authenticated cookie request personalizes the manifest with the VM name
    login_resp = anon_client.post("/api/v1/auth/login", json={"username": "admin", "password": "admin123!"})
    assert login_resp.status_code == 200
    authed = anon_client.get(f"/api/v1/vms/{vm['id']}/manifest.webmanifest?proto=vnc")
    assert authed.status_code == 200
    authed_data = authed.json()
    assert vm["name"] in authed_data["name"]
    assert authed_data["start_url"] == f"/console/{vm['id']}?proto=vnc"
    assert authed_data["scope"] == f"/console/{vm['id']}"

    # 4. Server-side HTML injection on /console/{vm_id} injects the VM manifest & VNC icon directly into index.html
    html_resp = anon_client.get(f"/console/{vm['id']}?proto=vnc")
    if html_resp.status_code == 200 and "<html" in html_resp.text.lower():
        assert f'/api/v1/vms/{vm["id"]}/manifest.webmanifest?proto=vnc' in html_resp.text
        assert "/console-apple-touch-icon.png" in html_resp.text
        assert vm["name"] in html_resp.text
        assert html_resp.headers.get("cache-control") == "no-store"
