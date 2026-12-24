"""Security hardening, CSRF, Linux OS auth, Keycloak OIDC PKCE and injection guardrail tests."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.keycloak import KeycloakOidcClient
from app.core.linux_auth import LinuxAuthenticator
from app.main import create_app


@pytest.fixture()
def client() -> TestClient:
    settings = Settings(
        irondock_env="test",
        mock_mode=True,
        auth_local_enabled=True,
        auth_linux_enabled=True,
        auth_keycloak_enabled=False,
        jwt_secret_key="security-test-secret-key-at-least-thirty-two-bytes",
        irondock_admin_user="admin",
        irondock_admin_password="admin123!",
        telemetry_interval_seconds=60.0,
    )
    app = create_app(settings_override=settings)
    with TestClient(app) as tc:
        yield tc


def test_security_headers_and_no_store_on_api(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.headers.get("x-content-type-options") == "nosniff"
    assert resp.headers.get("x-frame-options") == "SAMEORIGIN"
    assert "default-src 'self'" in (resp.headers.get("content-security-policy") or "")
    assert resp.headers.get("cache-control") == "no-store"


def test_auth_providers_and_linux_demo_login(client: TestClient) -> None:
    prov = client.get("/api/v1/auth/providers")
    assert prov.status_code == 200
    body = prov.json()
    assert body["local_enabled"] is True
    assert body["linux_enabled"] is True
    assert body["keycloak_enabled"] is False

    ok = client.post(
        "/api/v1/auth/login",
        json={"username": "sysadmin", "password": "linux123!", "auth_method": "linux"},
    )
    assert ok.status_code == 200
    assert ok.json()["user"]["role"] == "admin"

    bad = client.post(
        "/api/v1/auth/login",
        json={"username": "sysadmin", "password": "wrong", "auth_method": "linux"},
    )
    assert bad.status_code == 401


def test_csrf_origin_mismatch_blocked_for_cookie_mutations(client: TestClient) -> None:
    # Login sets HttpOnly cookie in TestClient jar
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123!", "auth_method": "local"},
    )
    assert login.status_code == 200

    # Cross-origin POST using only the cookie must be blocked with 403
    csrf_resp = client.post(
        "/api/v1/host/smart/refresh",
        headers={"Origin": "https://evil.attacker.example"},
    )
    assert csrf_resp.status_code == 403
    assert csrf_resp.json()["error"]["code"] == "CSRF_ORIGIN_MISMATCH"


def test_ws_ticket_rejected_on_regular_rest_endpoints(client: TestClient) -> None:
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123!", "auth_method": "local"},
    )
    token = login.json()["access_token"]
    ticket = client.post(
        "/api/v1/auth/ws-ticket",
        headers={"Authorization": f"Bearer {token}"},
    ).json()["ticket"]

    # Clear cookies so only ?ticket= is present
    client.cookies.clear()
    resp = client.get(f"/api/v1/vms?ticket={ticket}")
    assert resp.status_code == 401


def test_injection_and_path_traversal_guardrails(client: TestClient) -> None:
    login = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123!", "auth_method": "local"},
    )
    headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

    # Command injection attempt in SMART schedule device
    bad_smart = client.post(
        "/api/v1/host/smart/schedules",
        json={
            "name": "Evil",
            "device": "/dev/sda; id",
            "test_type": "short",
            "frequency": "daily",
        },
        headers=headers,
    )
    assert bad_smart.status_code == 400

    # Path traversal attempt in tmpfs name
    bad_tmpfs = client.post(
        "/api/v1/host/tmpfs",
        json={"name": "../../etc", "size_mb": 64},
        headers=headers,
    )
    assert bad_tmpfs.status_code == 422


def test_linux_authenticator_policy_checks(tmp_path: Path) -> None:
    etc = tmp_path / "etc"
    etc.mkdir()
    (etc / "passwd").write_text(
        "root:x:0:0:root:/root:/bin/bash\n"
        "daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\n"
        "svc:x:500:500:svc:/nonexistent:/bin/bash\n"
        "nologinuser:x:1001:1001:NoLogin:/home/nologin:/usr/sbin/nologin\n",
        encoding="utf-8",
    )
    (etc / "group").write_text("sudo:x:27:nologinuser\n", encoding="utf-8")
    (etc / "shadow").write_text("root:!:19000:0:99999:7:::\n", encoding="utf-8")

    settings = Settings(
        mock_mode=False,
        auth_linux_enabled=True,
        auth_linux_etc_dir=str(etc),
        auth_linux_allow_root=False,
        auth_linux_min_uid=1000,
    )
    auth = LinuxAuthenticator(settings)

    with pytest.raises(Exception) as exc_root:
        auth.authenticate("root", "anything")
    assert getattr(exc_root.value, "status_code", None) == 403

    with pytest.raises(Exception) as exc_sys:
        auth.authenticate("svc", "anything")
    assert getattr(exc_sys.value, "status_code", None) == 403

    with pytest.raises(Exception) as exc_shell:
        auth.authenticate("nologinuser", "anything")
    assert getattr(exc_shell.value, "status_code", None) == 403


def test_keycloak_role_mapping_and_invalid_state() -> None:
    settings = Settings(
        auth_keycloak_enabled=True,
        keycloak_url="https://auth.example.local",
        keycloak_realm="infra",
        keycloak_client_id="irondock",
        keycloak_admin_role="irondock-admin",
        keycloak_operator_role="irondock-operator",
        keycloak_viewer_role="irondock-viewer",
        keycloak_default_role="none",
    )
    kc = KeycloakOidcClient(settings)
    assert kc.is_configured is True
    assert kc.map_keycloak_role({"realm_access": {"roles": ["irondock-admin"]}}) == "admin"
    assert kc.map_keycloak_role({"resource_access": {"irondock": {"roles": ["irondock-operator"]}}}) == "operator"
    assert kc.map_keycloak_role({"realm_access": {"roles": ["unrelated"]}}) is None


def test_disable_local_auth_via_settings_and_anti_lockout(client: TestClient) -> None:
    admin_tok = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123!", "auth_method": "local"},
    ).json()["access_token"]
    admin_headers = {"Authorization": f"Bearer {admin_tok}"}

    viewer_tok = client.post(
        "/api/v1/auth/login",
        json={"username": "viewer", "password": "viewer123!", "auth_method": "local"},
    ).json()["access_token"]
    viewer_headers = {"Authorization": f"Bearer {viewer_tok}"}

    # Viewer cannot read or change auth settings
    assert client.get("/api/v1/auth/settings", headers=viewer_headers).status_code == 403

    # Anti-lockout: disabling all 3 providers must be rejected with 400
    lockout = client.put(
        "/api/v1/auth/settings",
        json={"local_enabled": False, "linux_enabled": False, "keycloak_enabled": False},
        headers=admin_headers,
    )
    assert lockout.status_code == 400

    # Admin disables local auth while keeping Linux OS + Keycloak enabled
    updated = client.put(
        "/api/v1/auth/settings",
        json={
            "local_enabled": False,
            "linux_enabled": True,
            "keycloak_enabled": True,
            "keycloak_url": "https://auth.example.local",
            "keycloak_realm": "infra",
            "keycloak_client_id": "irondock",
        },
        headers=admin_headers,
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["local_enabled"] is False
    assert body["linux_enabled"] is True
    assert body["keycloak_enabled"] is True

    # Public providers endpoint reflects disabled local account
    prov = client.get("/api/v1/auth/providers").json()
    assert prov["local_enabled"] is False
    assert prov["linux_enabled"] is True
    assert prov["keycloak_enabled"] is True
    assert prov["default_method"] == "linux"

    # Local login is now blocked (403) while Linux OS login continues to work (200)
    local_blocked = client.post(
        "/api/v1/auth/login",
        json={"username": "admin", "password": "admin123!", "auth_method": "local"},
    )
    assert local_blocked.status_code == 403

    linux_ok = client.post(
        "/api/v1/auth/login",
        json={"username": "sysadmin", "password": "linux123!", "auth_method": "linux"},
    )
    assert linux_ok.status_code == 200


def test_auth_methods_env_selector() -> None:
    s = Settings(auth_methods="linux,keycloak")
    assert s.resolved_auth_flags() == (False, True, True)
    s2 = Settings(auth_methods="local,linux,keycloak")
    assert s2.resolved_auth_flags() == (True, True, True)


def test_keycloak_redirect_uri_honors_https_proxy_headers() -> None:
    from urllib.parse import parse_qs, urlparse

    settings = Settings(
        irondock_env="test",
        mock_mode=True,
        auth_keycloak_enabled=True,
        keycloak_url="https://auth.example.local",
        keycloak_realm="infra",
        keycloak_client_id="irondock",
        jwt_secret_key="proxy-test-secret-key-at-least-thirty-two-bytes",
        telemetry_interval_seconds=60.0,
    )
    app = create_app(settings_override=settings)
    # Pre-seed discovery doc so no external HTTP call is made
    app.state.auth_store.keycloak._discovery_cache = {
        "authorization_endpoint": "https://auth.example.local/realms/infra/protocol/openid-connect/auth",
        "token_endpoint": "https://auth.example.local/realms/infra/protocol/openid-connect/token",
        "jwks_uri": "https://auth.example.local/realms/infra/protocol/openid-connect/certs",
        "issuer": "https://auth.example.local/realms/infra",
    }
    app.state.auth_store.keycloak._discovery_ts = 10**12

    with TestClient(app) as tc:
        resp = tc.get(
            "/api/v1/auth/keycloak/login",
            headers={
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Host": "irondock.example.local",
            },
            follow_redirects=False,
        )
        assert resp.status_code == 302
        loc = resp.headers["location"]
        qs = parse_qs(urlparse(loc).query)
        assert qs["redirect_uri"] == ["https://irondock.example.local/api/v1/auth/keycloak/callback"]
