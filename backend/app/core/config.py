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

    # Security & JWT
    jwt_secret_key: str = Field(default_factory=lambda: secrets.token_hex(32))
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 480
    cookie_name: str = "irondock_session"
    cookie_secure: bool = False
    ws_ticket_ttl_seconds: int = 30
    login_rate_limit_max: int = 10
    login_rate_limit_window_seconds: int = 300

    # Built-in users (stateless v1 configuration)
    irondock_admin_user: str = "admin"
    irondock_admin_password: str = "admin123!"
    irondock_admin_password_hash: str = ""
    irondock_users_json: str = ""

    # Host / Infrastructure Integrations
    docker_host: str = "unix:///var/run/docker.sock"
    libvirt_uri: str = "qemu:///system"
    host_proc: str = "/host/proc"
    host_sys: str = "/host/sys"
    smart_enabled: bool = True
    smart_cache_ttl_seconds: int = 60
    vnc_host_override: str = ""

    # Real-time Telemetry
    telemetry_interval_seconds: float = 2.0
    inventory_refresh_interval_seconds: float = 5.0
    network_history_points: int = 60

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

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
