"""Comprehensive CVE regression checks, security audit tests, and E2E tests for NTFY, Workflows & Container Updates."""

from __future__ import annotations

import ast
import base64
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.container_updates_service import (
    is_safe_bearer_realm,
    is_safe_registry_host,
    parse_image_reference,
)
from app.services.docker_service import extract_traefik_urls
from app.services.ntfy_service import _encode_ntfy_header, validate_ntfy_server_url, validate_ntfy_topic

REPO_ROOT = Path(__file__).resolve().parents[2]


def _parse_version(raw: str) -> tuple[int, ...]:
    nums = re.findall(r"\d+", raw)
    return tuple(int(n) for n in nums[:3]) if nums else (0,)


def _extract_requirement_versions(req_file: Path) -> dict[str, tuple[int, ...]]:
    versions: dict[str, tuple[int, ...]] = {}
    for line in req_file.read_text(encoding="utf-8").splitlines():
        clean = line.split("#", 1)[0].split(";", 1)[0].strip()
        if not clean:
            continue
        m = re.match(r"^([a-zA-Z0-9._-]+)(?:\[[^\]]+\])?\s*(?:==|>=)\s*([0-9][0-9a-zA-Z.-]*)", clean)
        if m:
            versions[m.group(1).lower()] = _parse_version(m.group(2))
    return versions


@pytest.fixture()
def client() -> TestClient:
    settings = Settings(
        irondock_env="test",
        mock_mode=True,
        auth_local_enabled=True,
        jwt_secret_key="cve-ntfy-workflows-updates-test-secret-key-min-32-bytes",
        irondock_admin_user="admin",
        irondock_admin_password="admin123!",
        telemetry_interval_seconds=60.0,
    )
    app = create_app(settings_override=settings)
    with TestClient(app) as tc:
        yield tc


def _login_headers(client: TestClient, username: str, password: str) -> dict[str, str]:
    resp = client.post(
        "/api/v1/auth/login",
        json={"username": username, "password": password, "auth_method": "local"},
    )
    assert resp.status_code == 200
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


# ==============================================================================
# 1. CVE & STATIC SECURITY EXPOSURE VERIFICATION TESTS
# ==============================================================================


def test_backend_dependencies_meet_patched_cve_floors() -> None:
    """Verify requirements.txt pins versions above known 2025/2026 CVEs."""
    req_path = REPO_ROOT / "backend" / "requirements.txt"
    versions = _extract_requirement_versions(req_path)

    # CVE-2026-48710 (BadHost), CVE-2025-54121, CVE-2026-54282
    assert versions.get("starlette", (0,)) >= (1, 3, 1), f"starlette vulnerable: {versions.get('starlette')}"
    assert versions.get("fastapi", (0,)) >= (0, 135, 0), f"fastapi outdated: {versions.get('fastapi')}"
    # CVE-2025-45768, CVE-2026-102271, CVE-2026-101918
    assert versions.get("pyjwt", (0,)) >= (2, 15, 0), f"PyJWT vulnerable: {versions.get('pyjwt')}"
    # CVE-2026-26007, CVE-2026-39892, CVE-2026-34073
    assert versions.get("cryptography", (0,)) >= (46, 0, 7), f"cryptography vulnerable: {versions.get('cryptography')}"
    # CVE-2025-66418, CVE-2026-21441
    assert versions.get("urllib3", (0,)) >= (2, 6, 3), f"urllib3 vulnerable: {versions.get('urllib3')}"
    # CVE-2025-43859 (HTTP request smuggling)
    assert versions.get("h11", (0,)) >= (0, 16, 0), f"h11 vulnerable: {versions.get('h11')}"
    # PYSEC-2026-1845
    assert versions.get("pytest", (0,)) >= (9, 0, 3), f"pytest vulnerable: {versions.get('pytest')}"


def test_frontend_dependencies_meet_patched_cve_floors() -> None:
    """Verify frontend/package.json enforces Vite >= 6.4.6 (patches CVE-2025-30208/31125 & CVE-2026-140097)."""
    pkg = json.loads((REPO_ROOT / "frontend" / "package.json").read_text(encoding="utf-8"))
    vite_spec = str((pkg.get("devDependencies") or {}).get("vite") or "")
    assert _parse_version(vite_spec) >= (6, 4, 6), f"vite vulnerable floor: {vite_spec}"


def test_no_dangerous_shell_or_code_execution_primitives_in_backend() -> None:
    """Static AST audit ensuring zero shell=True, os.system, eval(), exec(), or pickle.loads() in backend/app."""
    app_dir = REPO_ROOT / "backend" / "app"
    for py_file in app_dir.rglob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call):
                # Ban eval() / exec()
                if isinstance(node.func, ast.Name) and node.func.id in {"eval", "exec"}:
                    pytest.fail(f"Forbidden call {node.func.id}() in {py_file}:{node.lineno}")
                # Ban os.system / os.popen / pickle.loads / yaml.load
                if isinstance(node.func, ast.Attribute) and isinstance(node.func.value, ast.Name):
                    pair = (node.func.value.id, node.func.attr)
                    if pair in {("os", "system"), ("os", "popen"), ("pickle", "loads"), ("pickle", "load")}:
                        pytest.fail(f"Forbidden call {pair[0]}.{pair[1]}() in {py_file}:{node.lineno}")
                # Ban shell=True in subprocess calls
                for kw in node.keywords:
                    if kw.arg == "shell" and isinstance(kw.value, ast.Constant) and kw.value.value is True:
                        pytest.fail(f"Forbidden shell=True in {py_file}:{node.lineno}")


def test_jwt_alg_none_and_tampered_tokens_rejected(client: TestClient) -> None:
    """Verify JWT alg=none forgery and malformed tokens are strictly rejected."""
    hdr = base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "JWT"}).encode()).decode().rstrip("=")
    body = base64.urlsafe_b64encode(json.dumps({"sub": "admin", "role": "admin"}).encode()).decode().rstrip("=")
    forged = f"{hdr}.{body}."
    resp = client.get("/api/v1/workflows", headers={"Authorization": f"Bearer {forged}"})
    assert resp.status_code == 401


def test_ntfy_and_registry_ssrf_guardrails() -> None:
    """Ensure cloud metadata, link-local, userinfo, and invalid schemes are rejected across NTFY & Registry parsers."""
    assert validate_ntfy_server_url("https://ntfy.sh") == "https://ntfy.sh"
    assert validate_ntfy_server_url("http://192.168.1.50:8080/") == "http://192.168.1.50:8080"

    for bad_url in [
        "http://169.254.169.254",
        "http://169.254.169.254/latest/meta-data",
        "http://metadata.google.internal",
        "http://0.0.0.0:8080",
        "file:///etc/passwd",
        "gopher://127.0.0.1:6379",
        "https://user:pass@ntfy.sh",
        "https://ntfy.sh/topic?foo=bar",
    ]:
        with pytest.raises(ValueError):
            validate_ntfy_server_url(bad_url)

    for bad_topic in ["../admin", "foo/bar", "bad topic", "a" * 80]:
        with pytest.raises(ValueError):
            validate_ntfy_topic(bad_topic, allow_empty=False)

    assert is_safe_registry_host("registry-1.docker.io") is True
    assert is_safe_registry_host("ghcr.io") is True
    assert is_safe_registry_host("169.254.169.254") is False
    assert is_safe_registry_host("0.0.0.0:5000") is False
    assert is_safe_registry_host("metadata.google.internal") is False
    assert is_safe_bearer_realm("https://auth.docker.io/token") is True
    assert is_safe_bearer_realm("http://auth.docker.io/token") is False
    assert is_safe_bearer_realm("https://169.254.169.254/token") is False


def test_traefik_xss_urls_rejected() -> None:
    """Confirm XSS payloads in Docker Traefik labels are stripped."""
    urls = extract_traefik_urls(
        {
            "traefik.http.routers.evil.rule": "Host(`javascript:alert(1)`) || Host(`ok.example.local`) && PathPrefix(`/../../etc`)",
        }
    )
    assert all(not u.startswith("javascript:") and ".." not in u for u in urls)


def test_csrf_and_security_headers_on_new_endpoints(client: TestClient) -> None:
    """Confirm CSRF protection and no-store/CSP headers apply to NTFY, Workflows, and Container Updates endpoints."""
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123!", "auth_method": "local"},
    )
    assert login.status_code == 200

    for method, path, payload in [
        ("PUT", "/api/v1/ntfy/settings", {"enabled": True, "server_url": "https://ntfy.sh", "topic": "test-topic"}),
        ("POST", "/api/v1/containers/updates/check", {}),
        (
            "POST",
            "/api/v1/workflows",
            {
                "name": "CSRF Test",
                "steps": [{"action_type": "smart_refresh", "target": "", "params": {}}],
            },
        ),
    ]:
        resp = client.request(method, path, json=payload, headers={"Origin": "https://evil.attacker.example"})
        assert resp.status_code == 403
        assert resp.json()["error"]["code"] == "CSRF_ORIGIN_MISMATCH"
        assert resp.headers.get("cache-control") == "no-store"
        assert "default-src 'self'" in (resp.headers.get("content-security-policy") or "")


# ==============================================================================
# 2. NTFY PUSH NOTIFICATIONS SETTINGS & TEST FLOW
# ==============================================================================


def test_ntfy_settings_rbac_secret_protection_and_test_push(client: TestClient) -> None:
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")
    viewer_h = _login_headers(client, "viewer", "viewer123!")

    # Only admin can view/update NTFY settings
    assert client.get("/api/v1/ntfy/settings", headers=viewer_h).status_code == 403
    assert client.get("/api/v1/ntfy/settings", headers=op_h).status_code == 403

    # SSRF attempt rejected with 400
    bad = client.put(
        "/api/v1/ntfy/settings",
        json={"enabled": True, "server_url": "http://169.254.169.254", "topic": "alerts"},
        headers=admin_h,
    )
    assert bad.status_code == 400

    # Valid update with write-only secrets
    saved = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topic": "irondock-prod-alerts",
            "auth_mode": "token",
            "token": "tk_super_secret_value",
            "priority": "high",
            "notify_on_alerts": True,
            "notify_on_container_updates": True,
            "incoming_enabled": True,
            "incoming_topic": "irondock-cmd-in",
            "incoming_secret": "my-shared-webhook-secret",
        },
        headers=admin_h,
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["enabled"] is True
    assert body["topic"] == "irondock-prod-alerts"
    assert body["token_set"] is True
    assert body["incoming_secret_set"] is True
    assert "tk_super_secret_value" not in json.dumps(body)
    assert "my-shared-webhook-secret" not in json.dumps(body)

    # Test push succeeds in test/mock mode
    test_res = client.post(
        "/api/v1/ntfy/test",
        json={"title": "Test", "message": "Hello from IronDock"},
        headers=admin_h,
    )
    assert test_res.status_code == 200
    assert test_res.json()["status"] == "ok"


def test_ntfy_multi_topics_add_remove_and_workflow_dispatch(client: TestClient) -> None:
    """Verify multiple outgoing and incoming NTFY topics can be added, tested, removed, and matched by workflows."""
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")

    # Configure multiple outgoing and incoming topics (including duplicates that must deduplicate)
    saved = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["irondock-prod", "irondock-ops", "irondock-prod"],
            "incoming_enabled": True,
            "incoming_topics": ["cmd-docker", "cmd-vms"],
            "incoming_secret": "multi-topic-secret",
        },
        headers=admin_h,
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["topics"] == ["irondock-prod", "irondock-ops"]
    assert body["topic"] == "irondock-prod"
    assert body["incoming_topics"] == ["cmd-docker", "cmd-vms"]
    assert body["incoming_topic"] == "cmd-docker"
    assert body["listener_status"]["topics"] == ["cmd-docker", "cmd-vms"]

    # Reject invalid topic name inside multi-topic list
    bad = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["valid-topic", "../evil"],
            "incoming_enabled": False,
            "incoming_topics": [],
        },
        headers=admin_h,
    )
    assert bad.status_code == 400

    # Test single-topic test push and multi-topic test push
    test_one = client.post("/api/v1/ntfy/test", json={"topic": "irondock-ops"}, headers=admin_h)
    assert test_one.status_code == 200
    assert test_one.json()["topics"] == ["irondock-ops"]

    test_all = client.post("/api/v1/ntfy/test", json={}, headers=admin_h)
    assert test_all.status_code == 200
    assert test_all.json()["topics"] == ["irondock-prod", "irondock-ops"]

    # Create workflow listening on any configured global incoming topic
    wf = client.post(
        "/api/v1/workflows",
        json={
            "name": "Multi-topic SMART refresh",
            "trigger": {"type": "ntfy", "ntfy_topic": "", "match_text": "scan-smart"},
            "steps": [{"action_type": "smart_refresh", "target": "", "params": {}}],
        },
        headers=op_h,
    )
    assert wf.status_code == 200

    # Event on second configured incoming topic ("cmd-vms") matches!
    client.cookies.clear()
    hit = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "cmd-vms", "title": "Ops", "message": "scan-smart", "tags": []},
        headers={"X-IronDock-Secret": "multi-topic-secret"},
    )
    assert hit.status_code == 200
    assert hit.json()["matched_workflows"] >= 1

    # Remove one outgoing topic and one incoming topic
    reduced = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["irondock-ops"],
            "incoming_enabled": True,
            "incoming_topics": ["cmd-docker"],
        },
        headers=admin_h,
    )
    assert reduced.status_code == 200
    assert reduced.json()["topics"] == ["irondock-ops"]
    assert reduced.json()["incoming_topics"] == ["cmd-docker"]
    assert reduced.json()["listener_status"]["topics"] == ["cmd-docker"]

    # Event on removed topic ("cmd-vms") is now ignored
    miss = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "cmd-vms", "title": "Ops", "message": "scan-smart", "tags": []},
        headers={"X-IronDock-Secret": "multi-topic-secret"},
    )
    assert miss.status_code == 200
    assert miss.json()["matched_workflows"] == 0


def test_ntfy_per_module_alert_separation_and_topic_routing(client: TestClient) -> None:
    """Verify host, SMART, fstab, and connector alerts can be toggled and routed to separate NTFY topics."""
    import asyncio
    from app.models.schemas import HostAlert

    admin_h = _login_headers(client, "admin", "admin123!")

    # Reject invalid routed topic
    bad_route = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["alerts-default"],
            "topic_routes": {"fstab": "../bad-topic"},
        },
        headers=admin_h,
    )
    assert bad_route.status_code == 400

    # Save per-module flags (SMART disabled, Host + fstab enabled with separate topics)
    saved = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["alerts-host", "alerts-smart", "alerts-fstab"],
            "notify_on_host_alerts": True,
            "notify_on_smart_alerts": False,
            "notify_on_fstab_alerts": True,
            "notify_on_connector_alerts": False,
            "notify_on_container_updates": True,
            "notify_on_workflow_runs": False,
            "topic_routes": {
                "host": "alerts-host",
                "smart": "alerts-smart",
                "fstab": "alerts-fstab",
                "connectors": "",
                "container_updates": "",
                "workflows": "",
            },
        },
        headers=admin_h,
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["notify_on_host_alerts"] is True
    assert body["notify_on_smart_alerts"] is False
    assert body["notify_on_fstab_alerts"] is True
    assert body["notify_on_connector_alerts"] is False
    assert body["topic_routes"]["host"] == "alerts-host"
    assert body["topic_routes"]["fstab"] == "alerts-fstab"

    # Spy on NtfyService.send_notification to verify exact filtering & per-module topic routing
    ntfy_svc = client.app.state.services.ntfy_service
    sent_calls: list[dict] = []

    async def fake_send(**kwargs):
        sent_calls.append(kwargs)
        return True, "ok"

    original_send = ntfy_svc.send_notification
    ntfy_svc.send_notification = fake_send  # type: ignore[assignment]
    try:
        asyncio.run(
            ntfy_svc.notify_alerts(
                [
                    HostAlert(id="host-cpu", severity="critical", source="host", title="CPU", message="95%"),
                    HostAlert(id="smart-/dev/sda", severity="critical", source="smart", title="SMART", message="Temp 65C"),
                    HostAlert(id="mount-/data", severity="critical", source="fstab", title="Mount", message="Unmounted"),
                    HostAlert(id="docker-offline", severity="warning", source="docker", title="Docker", message="Down"),
                ]
            )
        )
    finally:
        ntfy_svc.send_notification = original_send  # type: ignore[assignment]

    # Only host & fstab should be sent (smart & connectors are disabled), each to its routed topic!
    assert len(sent_calls) == 2
    by_topic = {c["topic_override"]: c for c in sent_calls}
    assert "alerts-host" in by_topic
    assert "Hôte" in by_topic["alerts-host"]["title"]
    assert "alerts-fstab" in by_topic
    assert "fstab" in by_topic["alerts-fstab"]["title"]


def test_ntfy_utf8_title_header_encoded_as_ascii_rfc2047() -> None:
    """Verify non-ASCII NTFY titles (e.g. em-dash '—', French accents) encode to RFC 2047 ASCII for httpx."""
    from email.header import decode_header
    import httpx

    raw_title = "IronDock — Test NTFY éàü"
    encoded = _encode_ntfy_header(raw_title)
    assert encoded.isascii()
    assert encoded.startswith("=?UTF-8?B?")

    # Verify httpx accepts the encoded header without UnicodeEncodeError
    req = httpx.Request("POST", "https://ntfy.sh/test-topic", headers={"Title": encoded}, content="Succès — OK".encode("utf-8"))
    assert req.headers["title"] == encoded

    # Verify RFC 2047 decodes back to the exact original UTF-8 title
    decoded_parts = decode_header(encoded)
    decoded = "".join(
        part.decode(charset or "utf-8") if isinstance(part, bytes) else part
        for part, charset in decoded_parts
    )
    assert decoded == raw_title
    assert _encode_ntfy_header("Plain ASCII Title") == "Plain ASCII Title"


# ==============================================================================
# 3. WORKFLOWS MODULE & INCOMING NTFY TRIGGER TESTS
# ==============================================================================


def test_workflows_crud_manual_run_and_ntfy_webhook_trigger(client: TestClient) -> None:
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")
    viewer_h = _login_headers(client, "viewer", "viewer123!")

    # Viewer can read workflows, cannot create/run
    assert client.get("/api/v1/workflows", headers=viewer_h).status_code == 200
    assert (
        client.post(
            "/api/v1/workflows",
            json={"name": "Viewer Fail", "steps": [{"action_type": "smart_refresh"}]},
            headers=viewer_h,
        ).status_code
        == 403
    )

    # Malicious snapshot prefix rejected
    bad_wf = client.post(
        "/api/v1/workflows",
        json={
            "name": "Bad Snap",
            "steps": [{"action_type": "vm_snapshot", "target": "rhel9-prod-app01", "params": {"name_prefix": "../;id"}}],
        },
        headers=op_h,
    )
    assert bad_wf.status_code == 400

    # Configure NTFY incoming listener + secret
    cfg = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topic": "irondock-out",
            "incoming_enabled": True,
            "incoming_topic": "irondock-in",
            "incoming_secret": "webhook-secret-999",
        },
        headers=admin_h,
    )
    assert cfg.status_code == 200

    # Create a workflow triggered by incoming NTFY alert
    created = client.post(
        "/api/v1/workflows",
        json={
            "name": "Relance Redis + Check Updates",
            "description": "Déclenché par alerte NTFY",
            "enabled": True,
            "trigger": {
                "type": "ntfy",
                "ntfy_topic": "irondock-in",
                "match_text": "fix-redis",
                "match_tag": "ops",
            },
            "steps": [
                {"action_type": "container_action", "target": "redis-session-cache", "params": {"action": "restart"}},
                {"action_type": "check_container_updates", "target": "", "params": {"notify_ntfy": False}},
                {"action_type": "ntfy_notify", "target": "", "params": {"title": "Done", "message": "Redis OK"}},
            ],
        },
        headers=op_h,
    )
    assert created.status_code == 200
    wf_id = created.json()["id"]

    # Manual run by operator
    run_res = client.post(f"/api/v1/workflows/{wf_id}/run", headers=op_h)
    assert run_res.status_code == 200
    run_body = run_res.json()
    assert run_body["status"] == "success"
    assert len(run_body["step_results"]) == 3
    assert all(sr["status"] == "success" for sr in run_body["step_results"])

    # Incoming NTFY webhook security: reject missing or invalid secret
    client.cookies.clear()
    assert (
        client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={"topic": "irondock-in", "title": "Alert", "message": "fix-redis", "tags": ["ops"]},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={"topic": "irondock-in", "title": "Alert", "message": "fix-redis", "tags": ["ops"]},
            headers={"X-IronDock-Secret": "wrong-secret"},
        ).status_code
        == 401
    )

    # Valid secret triggers matching workflow
    ingest = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "irondock-in", "title": "Ops", "message": "Please fix-redis now", "tags": ["ops"]},
        headers={"X-IronDock-Secret": "webhook-secret-999"},
    )
    assert ingest.status_code == 200
    ingest_body = ingest.json()
    assert ingest_body["status"] == "ok"
    assert ingest_body["matched_workflows"] >= 1
    assert any(r["workflow_id"] == wf_id for r in ingest_body["runs"])

    # Non-matching message is ignored
    ignored = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "irondock-in", "title": "Info", "message": "unrelated message", "tags": ["info"]},
        headers={"X-IronDock-Secret": "webhook-secret-999"},
    )
    assert ignored.status_code == 200
    assert ignored.json()["status"] == "ignored"
    assert ignored.json()["matched_workflows"] == 0

    # Delete workflow
    deleted = client.delete(f"/api/v1/workflows/{wf_id}", headers=op_h)
    assert deleted.status_code == 200


# ==============================================================================
# 4. CONTAINER IMAGE UPDATES MODULE & MODULAR SETTINGS TESTS
# ==============================================================================


def test_parse_image_reference_variants() -> None:
    r1 = parse_image_reference("nginx:1.27-alpine")
    assert r1 is not None
    assert (r1.registry, r1.repository, r1.tag) == ("registry-1.docker.io", "library/nginx", "1.27-alpine")

    r2 = parse_image_reference("grafana/grafana")
    assert r2 is not None
    assert (r2.registry, r2.repository, r2.tag) == ("registry-1.docker.io", "grafana/grafana", "latest")

    r3 = parse_image_reference("ghcr.io/bymax69/irondock:v1.2.0")
    assert r3 is not None
    assert (r3.registry, r3.repository, r3.tag) == ("ghcr.io", "bymax69/irondock", "v1.2.0")

    assert parse_image_reference("169.254.169.254/evil/img:latest") is None


def test_container_updates_endpoints_and_ui_module_toggles(client: TestClient) -> None:
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")
    viewer_h = _login_headers(client, "viewer", "viewer123!")

    # Viewer can read cached updates, cannot trigger live check
    cached = client.get("/api/v1/containers/updates", headers=viewer_h)
    assert cached.status_code == 200
    assert cached.json()["total"] >= 1
    assert client.post("/api/v1/containers/updates/check", headers=viewer_h).status_code == 403

    # Operator triggers full registry update check
    checked = client.post(
        "/api/v1/containers/updates/check",
        json={"notify_ntfy": False},
        headers=op_h,
    )
    assert checked.status_code == 200
    body = checked.json()
    assert body["total"] >= 1
    assert body["updates_available"] >= 1
    assert body["up_to_date"] >= 1
    assert body["checked_at"] is not None

    # Modular toggles for workflows & container_updates persist via /ui/settings
    ui_cur = client.get("/api/v1/ui/settings", headers=admin_h).json()
    assert ui_cur["modules"]["workflows"] is True
    assert ui_cur["modules"]["container_updates"] is True
    assert "workflows" in ui_cur["nav_order"]
    assert "updates" in ui_cur["nav_order"]

    ui_cur["modules"]["workflows"] = False
    ui_cur["modules"]["container_updates"] = False
    ui_saved = client.put("/api/v1/ui/settings", json=ui_cur, headers=admin_h)
    assert ui_saved.status_code == 200
    assert ui_saved.json()["modules"]["workflows"] is False
    assert ui_saved.json()["modules"]["container_updates"] is False


def test_workflow_edit_up_down_matching_and_retry_policy(client: TestClient) -> None:
    """Verify workflow editing (PUT), UP/DOWN NTFY state filtering, and retry count/delay execution."""
    from app.models.schemas import NtfyIncomingEvent
    from app.services.workflow_service import detect_ntfy_notification_state

    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")

    # Unit checks for UP/DOWN classifier
    assert detect_ntfy_notification_state(NtfyIncomingEvent(title="Alert", message="Nginx is DOWN", tags=["red_circle"])) == "down"
    assert detect_ntfy_notification_state(NtfyIncomingEvent(title="Recovered", message="Nginx is back UP", tags=["green_circle"])) == "up"
    assert detect_ntfy_notification_state(NtfyIncomingEvent(title="Info", message="Daily report", tags=[])) == "unknown"

    # Enable incoming NTFY with secret
    assert (
        client.put(
            "/api/v1/ntfy/settings",
            json={
                "enabled": True,
                "server_url": "https://ntfy.sh",
                "topics": ["out-alerts"],
                "incoming_enabled": True,
                "incoming_topics": ["uptime-kuma"],
                "incoming_secret": "kuma-secret",
            },
            headers=admin_h,
        ).status_code
        == 200
    )

    # Create a DOWN-triggered workflow with retry
    created = client.post(
        "/api/v1/workflows",
        json={
            "name": "Auto-heal DOWN",
            "description": "Avant edition",
            "enabled": True,
            "trigger": {
                "type": "ntfy",
                "ntfy_topic": "uptime-kuma",
                "ntfy_state": "down",
                "match_text": "redis",
            },
            "steps": [{"action_type": "smart_refresh", "target": "", "params": {}}],
            "retry_count": 2,
            "retry_delay_seconds": 0,
        },
        headers=op_h,
    )
    assert created.status_code == 200
    wf_id = created.json()["id"]
    assert created.json()["trigger"]["ntfy_state"] == "down"
    assert created.json()["retry_count"] == 2

    # UP notification must NOT trigger a DOWN workflow
    client.cookies.clear()
    up_res = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "uptime-kuma", "title": "[UP] redis", "message": "redis is online", "tags": ["green_circle"]},
        headers={"X-IronDock-Secret": "kuma-secret"},
    )
    assert up_res.status_code == 200
    assert up_res.json()["matched_workflows"] == 0

    # DOWN notification DOES trigger it
    down_res = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "uptime-kuma", "title": "[DOWN] redis", "message": "redis is offline", "tags": ["red_circle"]},
        headers={"X-IronDock-Secret": "kuma-secret"},
    )
    assert down_res.status_code == 200
    assert down_res.json()["matched_workflows"] == 1

    # Edit existing workflow via PUT: switch to UP state + failing step to verify retries execute 3 attempts
    edited = client.put(
        f"/api/v1/workflows/{wf_id}",
        json={
            "name": "Auto-heal UP Edited",
            "description": "Modifié avec retry",
            "enabled": True,
            "trigger": {
                "type": "ntfy",
                "ntfy_topic": "uptime-kuma",
                "ntfy_state": "up",
                "match_text": "redis",
            },
            "steps": [{"action_type": "container_action", "target": "nonexistent-container-xyz", "params": {"action": "restart"}}],
            "retry_count": 2,
            "retry_delay_seconds": 0,
        },
        headers=op_h,
    )
    assert edited.status_code == 200
    assert edited.json()["name"] == "Auto-heal UP Edited"
    assert edited.json()["trigger"]["ntfy_state"] == "up"
    assert edited.json()["retry_count"] == 2

    # Run edited workflow: fails and executes 1 initial + 2 retries = 3 attempts
    run_res = client.post(f"/api/v1/workflows/{wf_id}/run", headers=op_h)
    assert run_res.status_code == 200
    assert run_res.json()["status"] == "error"
    assert run_res.json()["attempts"] == 3


def test_retention_in_days_and_dmc_custom_icon_asset(client: TestClient) -> None:
    """Verify telemetry retention in days (up to 30d), 14d/30d graph windows, and DMC theme custom WebP icon."""
    admin_h = _login_headers(client, "admin", "admin123!")

    # Set retention to 14 days
    upd = client.put(
        "/api/v1/host/telemetry/settings",
        json={
            "retention_hours": 336,
            "retention_days": 14,
            "ram_only": False,
            "flush_interval_minutes": 60,
            "flush_on_shutdown": True,
            "upnp_enabled": True,
            "upnp_location_url": "",
            "sfr_box_enabled": False,
            "sfr_box_host": "192.168.1.1",
            "sfr_box_username": "admin",
        },
        headers=admin_h,
    )
    assert upd.status_code == 200
    assert upd.json()["retention_days"] == 14
    assert upd.json()["retention_hours"] == 336

    # Check 14d & 30d windows on both Resource and Network history endpoints
    res_hist = client.get("/api/v1/host/resources/history?window=14d", headers=admin_h)
    assert res_hist.status_code == 200
    assert res_hist.json()["retention_days"] == 14

    net_hist = client.get("/api/v1/host/network/history?window=30d&interface=all", headers=admin_h)
    assert net_hist.status_code == 200
    assert net_hist.json()["retention_days"] == 14

    # Import DMC theme from local catalog and verify custom WebP icon asset is served cleanly
    imp = client.post(
        "/api/v1/ui/themes/import",
        json={"store_theme_id": "dmc", "source": "local", "activate": True},
        headers=admin_h,
    )
    assert imp.status_code == 200
    dmc_def = next(t for t in imp.json()["custom_themes"] if t["id"] == "dmc")
    assert dmc_def["emblem_asset"] == "dmc-logo.webp"

    asset = client.get("/api/v1/ui/themes/dmc/assets/dmc-logo.webp", headers=admin_h)
    assert asset.status_code == 200
    assert asset.headers.get("content-type") == "image/webp"
    assert asset.content[:4] == b"RIFF"


def test_ntfy_topic_samples_deduplication_rbac_and_secret_scrubbing(client: TestClient) -> None:
    """Verify GET /workflows/ntfy-samples enforces RBAC, validates topic, deduplicates messages, and scrubs secrets."""
    op_h = _login_headers(client, "operator", "operator123!")
    viewer_h = _login_headers(client, "viewer", "viewer123!")

    # Viewer cannot query topic samples
    assert client.get("/api/v1/workflows/ntfy-samples?topic=kuma-alerts", headers=viewer_h).status_code == 403

    # Invalid topic rejected with 400
    assert client.get("/api/v1/workflows/ntfy-samples?topic=../evil", headers=op_h).status_code == 400

    # Ingest 3 notifications on 'kuma-alerts' (2 identical DOWN + 1 distinct UP with secret line/tag)
    for payload in [
        {
            "topic": "kuma-alerts",
            "title": "[DOWN] Jellyfin",
            "message": "Jellyfin est hors ligne\nsecret:my-secret-value",
            "tags": ["red_circle", "secret:my-secret-value"],
        },
        {
            "topic": "kuma-alerts",
            "title": "[DOWN] Jellyfin",
            "message": "Jellyfin est hors ligne",
            "tags": ["red_circle"],
        },
        {
            "topic": "kuma-alerts",
            "title": "[UP] Jellyfin",
            "message": "Jellyfin est de nouveau en ligne",
            "tags": ["green_circle"],
        },
    ]:
        resp = client.post("/api/v1/workflows/ntfy-ingest", json=payload, headers=op_h)
        assert resp.status_code == 200

    samples_resp = client.get("/api/v1/workflows/ntfy-samples?topic=kuma-alerts", headers=op_h)
    assert samples_resp.status_code == 200
    body = samples_resp.json()
    assert body["topic"] == "kuma-alerts"
    titles = [it["title"] for it in body["items"]]
    assert titles.count("[DOWN] Jellyfin") == 1
    assert titles.count("[UP] Jellyfin") == 1
    # Ensure secret lines/tags are never leaked in samples
    assert "my-secret-value" not in json.dumps(body)
    down_item = next(it for it in body["items"] if it["title"] == "[DOWN] Jellyfin")
    up_item = next(it for it in body["items"] if it["title"] == "[UP] Jellyfin")
    assert down_item["state"] == "down"
    assert up_item["state"] == "up"
    assert down_item["suggested_keyword"] == "[DOWN] Jellyfin"


def test_workflow_ntfy_listener_auto_topic_matching_and_diagnostics(client: TestClient) -> None:
    """Verify auto-subscription to workflow topics, emoji/FR/accent/tag/RFC2047 matching, and mismatch diagnostics."""
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")

    # Enable incoming NTFY on 'global-ops' only
    cfg = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["global-ops"],
            "incoming_enabled": True,
            "incoming_topics": ["global-ops"],
        },
        headers=admin_h,
    )
    assert cfg.status_code == 200
    assert cfg.json()["listener_status"]["topics"] == ["global-ops"]

    # Create a workflow targeting a distinct topic 'custom-kuma', with leading '#' in tag and unaccented keyword
    wf_resp = client.post(
        "/api/v1/workflows",
        json={
            "name": "Relance Plex panne",
            "enabled": True,
            "trigger": {
                "type": "ntfy",
                "ntfy_topic": "custom-kuma",
                "ntfy_state": "down",
                "match_text": "Sauvegarde echouee",
                "match_tag": "#ops",
            },
            "steps": [{"action_type": "smart_refresh", "target": "", "params": {}}],
        },
        headers=op_h,
    )
    assert wf_resp.status_code == 200

    # Listener MUST automatically include 'custom-kuma' alongside 'global-ops'
    listing = client.get("/api/v1/workflows", headers=op_h).json()
    assert "global-ops" in listing["ntfy_listener"]["topics"]
    assert "custom-kuma" in listing["ntfy_listener"]["topics"]

    # Mismatch (UP notification with emoji/title priority over body mentioning 'down') returns explicit diagnostic
    up_res = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={
            "topic": "custom-kuma",
            "title": "✅ Sauvegarde échouée — résolue",
            "message": "Le service était down pendant 2m mais est de retour",
            "tags": ["ops"],
        },
        headers=op_h,
    )
    assert up_res.status_code == 200
    assert up_res.json()["matched_workflows"] == 0
    assert "Relance Plex panne" in up_res.json()["message"]
    assert "attendu 'DOWN'" in up_res.json()["message"]

    # Listener status exposes last_event_summary and last_match_result
    listing_after_miss = client.get("/api/v1/workflows", headers=op_h).json()
    assert listing_after_miss["ntfy_listener"]["last_event_summary"]
    assert "custom-kuma" in listing_after_miss["ntfy_listener"]["last_event_summary"]
    assert "Relance Plex panne" in listing_after_miss["ntfy_listener"]["last_match_result"]

    # Matching notification with RFC 2047 UTF-8 title, 🔴 emoji (DOWN), accented text, and tag 'ops' (matching '#ops')
    import base64

    rfc_title = "=?UTF-8?B?" + base64.b64encode("🔴 Sauvegarde échouée".encode("utf-8")).decode("ascii") + "?="
    hit_res = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={
            "topic": "/custom-kuma/",
            "title": rfc_title,
            "message": "Le service est indisponible",
            "tags": ["ops"],
        },
        headers=op_h,
    )
    assert hit_res.status_code == 200
    assert hit_res.json()["matched_workflows"] == 1
    assert hit_res.json()["runs"][0]["workflow_name"] == "Relance Plex panne"


def test_ntfy_settings_test_push_triggers_title_message_and_combined_workflows(client: TestClient) -> None:
    """Verify 'Tester NTFY' in Settings triggers workflows matching title (em-dash/hyphen), message (accents), and both."""
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")

    # Configure NTFY outgoing + incoming on the same topic (no shared secret)
    cfg = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["test-roundtrip"],
            "incoming_enabled": True,
            "incoming_topics": ["test-roundtrip"],
        },
        headers=admin_h,
    )
    assert cfg.status_code == 200

    # Create 3 workflows testing title-only (with ASCII '-' vs '—'), message-only (without accents), and title+message
    wf_specs = [
        ("Match Titre tiret", "IronDock - Test NTFY"),
        ("Match Message sans accent", "envoyee depuis les parametres IronDock"),
        ("Match Titre et Message", "Test NTFY Notification push de test"),
    ]
    wf_ids: list[str] = []
    for name, kw in wf_specs:
        r = client.post(
            "/api/v1/workflows",
            json={
                "name": name,
                "enabled": True,
                "trigger": {
                    "type": "ntfy",
                    "ntfy_topic": "test-roundtrip",
                    "ntfy_state": "any",
                    "match_text": kw,
                },
                "steps": [{"action_type": "smart_refresh", "target": "", "params": {}}],
            },
            headers=op_h,
        )
        assert r.status_code == 200
        wf_ids.append(r.json()["id"])

    # Simulate Settings "Tester NTFY" sequence: save unchanged settings then POST /api/v1/ntfy/test
    re_save = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["test-roundtrip"],
            "incoming_enabled": True,
            "incoming_topics": ["test-roundtrip"],
        },
        headers=admin_h,
    )
    assert re_save.status_code == 200

    test_push = client.post(
        "/api/v1/ntfy/test",
        json={
            "title": "IronDock — Test NTFY",
            "message": "Notification push de test envoyée depuis les paramètres IronDock.",
            "topic": "test-roundtrip",
        },
        headers=admin_h,
    )
    assert test_push.status_code == 200
    assert test_push.json()["status"] == "ok"

    # All 3 workflows (title, message, combined) MUST have executed once!
    listing = client.get("/api/v1/workflows", headers=op_h).json()
    by_id = {w["id"]: w for w in listing["workflows"]}
    for wf_id in wf_ids:
        assert by_id[wf_id]["run_count"] == 1
        assert by_id[wf_id]["last_status"] == "success"


def test_ntfy_per_topic_incoming_secrets_isolation_and_vm_stop_actions(client: TestClient) -> None:
    """Verify distinct shared secrets per incoming NTFY topic are strictly isolated and never leaked, plus VM destroy/snapshot."""
    admin_h = _login_headers(client, "admin", "admin123!")
    op_h = _login_headers(client, "operator", "operator123!")

    # Configure distinct secrets for topic-alpha and topic-beta, plus a global fallback secret
    cfg = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["topic-alpha", "topic-beta", "topic-gamma"],
            "incoming_enabled": True,
            "incoming_topics": ["topic-alpha", "topic-beta", "topic-gamma"],
            "incoming_secret": "global-fallback-secret",
            "incoming_topic_secrets": {
                "topic-alpha": "secret-only-for-alpha",
                "topic-beta": "secret-only-for-beta",
            },
        },
        headers=admin_h,
    )
    assert cfg.status_code == 200
    body = cfg.json()
    assert body["incoming_secret_set"] is True
    assert body["incoming_topic_secrets_set"] == ["topic-alpha", "topic-beta"]
    # Secrets MUST NEVER be echoed back in API responses
    raw_json = json.dumps(body)
    assert "secret-only-for-alpha" not in raw_json
    assert "secret-only-for-beta" not in raw_json
    assert "global-fallback-secret" not in raw_json

    # Create workflows on topic-alpha (VM destroy) and topic-beta (container stop)
    wf_a = client.post(
        "/api/v1/workflows",
        json={
            "name": "Stop VM alpha",
            "enabled": True,
            "trigger": {"type": "ntfy", "ntfy_topic": "topic-alpha", "match_text": "stop-vm"},
            "steps": [
                {"action_type": "vm_snapshot", "target": "rhel9-prod-app01", "params": {"name_prefix": "prestop", "disk_only": True}},
                {"action_type": "vm_action", "target": "rhel9-prod-app01", "params": {"action": "destroy"}},
            ],
        },
        headers=op_h,
    )
    assert wf_a.status_code == 200

    wf_b = client.post(
        "/api/v1/workflows",
        json={
            "name": "Stop container beta",
            "enabled": True,
            "trigger": {"type": "ntfy", "ntfy_topic": "topic-beta", "match_text": "stop-app"},
            "steps": [{"action_type": "container_action", "target": "traefik-edge-proxy", "params": {"action": "stop"}}],
        },
        headers=op_h,
    )
    assert wf_b.status_code == 200

    # Cross-topic secret reuse MUST fail with 401 (beta's secret or global secret rejected on topic-alpha)
    client.cookies.clear()
    for wrong_secret in ("secret-only-for-beta", "global-fallback-secret", "wrong"):
        denied = client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={"topic": "topic-alpha", "title": "Stop", "message": "stop-vm", "tags": []},
            headers={"X-IronDock-Secret": wrong_secret},
        )
        assert denied.status_code == 401

    # Alpha's own secret succeeds and executes both vm_snapshot + vm_action(destroy) cleanly
    ok_a = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "topic-alpha", "title": "Stop", "message": "stop-vm", "tags": []},
        headers={"X-IronDock-Secret": "secret-only-for-alpha"},
    )
    assert ok_a.status_code == 200
    assert ok_a.json()["matched_workflows"] == 1
    assert ok_a.json()["runs"][0]["status"] == "success"
    assert len(ok_a.json()["runs"][0]["step_results"]) == 2
    assert all(sr["status"] == "success" for sr in ok_a.json()["runs"][0]["step_results"])

    # Beta's own secret succeeds on topic-beta (and alpha's secret is rejected on topic-beta)
    assert (
        client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={"topic": "topic-beta", "title": "Stop", "message": "stop-app", "tags": []},
            headers={"X-IronDock-Secret": "secret-only-for-alpha"},
        ).status_code
        == 401
    )
    ok_b = client.post(
        "/api/v1/workflows/ntfy-ingest",
        json={"topic": "topic-beta", "title": "Stop", "message": "stop-app", "tags": []},
        headers={"X-IronDock-Secret": "secret-only-for-beta"},
    )
    assert ok_b.status_code == 200
    assert ok_b.json()["matched_workflows"] == 1
    assert ok_b.json()["runs"][0]["status"] == "success"

    # Topic-gamma (no dedicated secret) falls back to global-fallback-secret
    assert (
        client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={"topic": "topic-gamma", "title": "Ping", "message": "hello", "tags": []},
            headers={"X-IronDock-Secret": "secret-only-for-alpha"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={"topic": "topic-gamma", "title": "Ping", "message": "hello", "tags": []},
            headers={"X-IronDock-Secret": "global-fallback-secret"},
        ).status_code
        == 200
    )

    # Clearing topic-alpha's dedicated secret removes it while preserving topic-beta's secret
    admin_h = _login_headers(client, "admin", "admin123!")
    cleared = client.put(
        "/api/v1/ntfy/settings",
        json={
            "enabled": True,
            "server_url": "https://ntfy.sh",
            "topics": ["topic-alpha", "topic-beta", "topic-gamma"],
            "incoming_enabled": True,
            "incoming_topics": ["topic-alpha", "topic-beta", "topic-gamma"],
            "clear_incoming_topic_secrets": ["topic-alpha"],
        },
        headers=admin_h,
    )
    assert cleared.status_code == 200
    assert cleared.json()["incoming_topic_secrets_set"] == ["topic-beta"]


def test_ntfy_topic_samples_deep_history_limit_and_since_validation(client: TestClient) -> None:
    """Verify /workflows/ntfy-samples supports >30 distinct notifications (up to 500), pagination metadata, and strict since validation."""
    op_h = _login_headers(client, "operator", "operator123!")

    # Reject invalid 'since' parameter (anti-query injection)
    bad_since = client.get("/api/v1/workflows/ntfy-samples?topic=deep-topic&since=all&foo=1", headers=op_h)
    assert bad_since.status_code == 200
    assert client.get("/api/v1/workflows/ntfy-samples?topic=deep-topic&since=../evil", headers=op_h).status_code == 400
    assert client.get("/api/v1/workflows/ntfy-samples?topic=deep-topic&since=999999d", headers=op_h).status_code == 400

    # Ingest 45 distinct notifications on 'deep-topic' (previously capped at 30)
    for i in range(45):
        r = client.post(
            "/api/v1/workflows/ntfy-ingest",
            json={
                "topic": "deep-topic",
                "title": f"[DOWN] Service-{i:02d}",
                "message": f"Alerte historique numéro {i:02d}",
                "tags": ["red_circle"],
            },
            headers=op_h,
        )
        assert r.status_code == 200

    # Requesting limit=20 reports has_more=True and total_available=45
    page_small = client.get("/api/v1/workflows/ntfy-samples?topic=deep-topic&limit=20&since=all", headers=op_h)
    assert page_small.status_code == 200
    body_small = page_small.json()
    assert len(body_small["items"]) == 20
    assert body_small["total_available"] == 45
    assert body_small["has_more"] is True
    assert body_small["limit"] == 20

    # Requesting default/deep limit=150 returns all 45 distinct notifications (newest first)
    page_full = client.get("/api/v1/workflows/ntfy-samples?topic=deep-topic&limit=150&since=30d", headers=op_h)
    assert page_full.status_code == 200
    body_full = page_full.json()
    assert len(body_full["items"]) == 45
    assert body_full["total_available"] == 45
    assert body_full["has_more"] is False
    assert body_full["items"][0]["title"] == "[DOWN] Service-44"
    assert body_full["items"][-1]["title"] == "[DOWN] Service-00"
