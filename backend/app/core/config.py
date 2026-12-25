"""Application configuration via environment variables."""

from __future__ import annotations

import json
import secrets
from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Centralized configuration loaded from environment or .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "IronDock"
    app_version: str = "1.0.0"
    irondock_env: Literal["development", "production", "test"] = "production"
    mock_mode: bool = False

    # Server / Proxy
    host: str = "0.0.0.0"
    port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    static_dir: str = "/app/static"
    data_dir: str = "/data"

    # Security & JWT (auto-generated and persisted in data_dir if left empty)
    jwt_secret_key: str = ""
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 480
    cookie_name: str = "irondock_session"
    cookie_secure: bool = False
    ws_ticket_ttl_seconds: int = 30
    login_rate_limit_max: int = 10
    login_rate_limit_window_seconds: int = 300

    # Authentication providers selector (e.g. "local", "linux", "keycloak", "linux,keycloak", "local,linux,keycloak")
    # If set, overrides AUTH_LOCAL_ENABLED / AUTH_LINUX_ENABLED / AUTH_KEYCLOAK_ENABLED.
    auth_methods: str = ""

    # Built-in local users
    auth_local_enabled: bool = True
    irondock_admin_user: str = "admin"
    irondock_admin_password: str = "admin123!"
    irondock_admin_password_hash: str = ""
    irondock_users_json: str = ""

    # Native Linux OS Authentication (shadow/libcrypt or PAM)
    auth_linux_enabled: bool = False
    auth_linux_backend: Literal["auto", "shadow", "pam"] = "auto"
    auth_linux_pam_service: str = "login"
    auth_linux_etc_dir: str = "/host/etc"
    auth_linux_min_uid: int = 1000
    auth_linux_allow_root: bool = False
    auth_linux_admin_groups: str = "sudo,wheel,irondock-admin"
    auth_linux_operator_groups: str = "docker,libvirt,irondock-operator"
    auth_linux_viewer_groups: str = "users,irondock-viewer"

    # Keycloak / OpenID Connect (Authorization Code + PKCE S256)
    auth_keycloak_enabled: bool = False
    keycloak_url: str = ""
    keycloak_realm: str = ""
    keycloak_client_id: str = "irondock"
    keycloak_client_secret: str = ""
    keycloak_redirect_uri: str = ""
    keycloak_display_name: str = "Keycloak SSO"
    keycloak_admin_role: str = "irondock-admin"
    keycloak_operator_role: str = "irondock-operator"
    keycloak_viewer_role: str = "irondock-viewer"
    keycloak_default_role: Literal["none", "viewer", "operator"] = "none"
    keycloak_verify_ssl: bool = True

    # Host / Infrastructure Integrations
    docker_host: str = "unix:///var/run/docker.sock"
    libvirt_uri: str = "qemu:///system"
    host_proc: str = "/host/proc"
    host_sys: str = "/host/sys"
    host_fstab: str = "/host/etc/fstab"
    host_root_mount: str = "/host/root"
    smart_enabled: bool = True
    smart_cache_ttl_seconds: int = 60
    vnc_host_override: str = ""

    # RAM disk (tmpfs) management guardrails
    tmpfs_base_dir: str = "/mnt/irondock-tmpfs"
    tmpfs_max_ram_ratio: float = 0.7

    # Real-time Telemetry, Retention & Delayed Disk Persistence (anti-SSD wear)
    telemetry_interval_seconds: float = 2.0
    inventory_refresh_interval_seconds: float = 5.0
    network_history_points: int = 60
    network_retention_hours: int = 24
    network_24h_minutes: int = 1440
    # 0 = RAM only (never auto-write), 60 = once/hour (default), 1440 = once/day
    metrics_flush_interval_minutes: int = 60
    metrics_flush_on_shutdown: bool = True

    # UPnP / IGD Internet Gateway (Box) bandwidth monitoring
    upnp_enabled: bool = True
    upnp_location_url: str = ""

    # SFR Box NB6VAC / Neufbox (Home Assistant sfr_box style: /api/1.0/ XML + miniupnpd live throughput)
    sfr_box_enabled: bool = False
    sfr_box_host: str = "192.168.1.1"
    sfr_box_username: str = "admin"
    sfr_box_password: str = ""

    def resolve_jwt_secret(self) -> str:
        """Return configured JWT secret or load/create a persistent one in data_dir."""
        if self.jwt_secret_key.strip():
            return self.jwt_secret_key.strip()
        from pathlib import Path

        try:
            data_path = Path(self.data_dir)
            data_path.mkdir(parents=True, exist_ok=True)
            secret_file = data_path / ".jwt_secret"
            if secret_file.exists():
                val = secret_file.read_text(encoding="utf-8").strip()
                if len(val) >= 32:
                    self.jwt_secret_key = val
                    return val
            generated = secrets.token_hex(32)
            secret_file.write_text(generated, encoding="utf-8")
            secret_file.chmod(0o600)
            self.jwt_secret_key = generated
            return generated
        except OSError:
            generated = secrets.token_hex(32)
            self.jwt_secret_key = generated
            return generated

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def resolved_auth_flags(self) -> tuple[bool, bool, bool]:
        """Resolve (local_enabled, linux_enabled, keycloak_enabled) from AUTH_METHODS or individual flags."""
        if self.auth_methods.strip():
            tokens = {t.strip().lower() for t in self.auth_methods.split(",") if t.strip()}
            return ("local" in tokens, "linux" in tokens, "keycloak" in tokens)
        return (self.auth_local_enabled, self.auth_linux_enabled, self.auth_keycloak_enabled)

    def parse_extra_users(self) -> list[dict]:
        if not self.irondock_users_json.strip():
            return []
        try:
            data = json.loads(self.irondock_users_json)
            return data if isinstance(data, list) else []
        except json.JSONDecodeError:
            return []


@lru_cache
def get_settings() -> Settings:
    return Settings()
