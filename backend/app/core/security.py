"""Authentication, PBKDF2 password hashing, JWT, RBAC, WS tickets & rate limiting."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import jwt
from fastapi import Depends, HTTPException, Request, WebSocket, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings
from app.core.keycloak import KeycloakOidcClient
from app.core.linux_auth import LinuxAuthenticator

Role = Literal["admin", "operator", "viewer"]
ROLE_LEVEL: dict[str, int] = {"viewer": 1, "operator": 2, "admin": 3}

PBKDF2_ITERATIONS = 260_000
bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class UserAccount:
    username: str
    password_hash: str
    role: Role
    display_name: str


@dataclass(frozen=True)
class AuthenticatedUser:
    username: str
    role: Role
    display_name: str


def hash_password(password: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    """Hash a password with PBKDF2-HMAC-SHA256 using a random 16-byte salt."""
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    salt_b64 = base64.b64encode(salt).decode("ascii")
    dk_b64 = base64.b64encode(dk).decode("ascii")
    return f"pbkdf2_sha256${iterations}${salt_b64}${dk_b64}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored PBKDF2-HMAC-SHA256 hash."""
    try:
        scheme, iter_str, salt_b64, dk_b64 = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected = base64.b64decode(dk_b64.encode("ascii"))
        computed = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
        return hmac.compare_digest(computed, expected)
    except (ValueError, TypeError):
        return False


class AuthStore:
    """In-memory user registry, ephemeral WS tickets, and login rate limiter."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.jwt_secret = settings.resolve_jwt_secret()
        self._settings_file = Path(settings.data_dir) / "auth_settings.json"
        self.users: dict[str, UserAccount] = {}
        self._apply_initial_auth_flags()
        self._load_persisted_auth_settings()
        self.linux_auth = LinuxAuthenticator(settings)
        self.keycloak = KeycloakOidcClient(settings)
        self._ws_tickets: dict[str, tuple[AuthenticatedUser, float]] = {}
        self._console_tokens: dict[str, tuple[AuthenticatedUser, str, float]] = {}
        self._failed_logins: dict[str, deque[float]] = defaultdict(deque)
        self._load_users()

    def _apply_initial_auth_flags(self) -> None:
        local_en, linux_en, kc_en = self.settings.resolved_auth_flags()
        self.settings.auth_local_enabled = local_en
        self.settings.auth_linux_enabled = linux_en
        self.settings.auth_keycloak_enabled = kc_en

    def _load_persisted_auth_settings(self) -> None:
        # In test mode, do not cross-contaminate from /data on disk
        if self.settings.irondock_env == "test":
            return
        if not self._settings_file.exists():
            return
        try:
            raw = json.loads(self._settings_file.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            mapping = {
                "local_enabled": "auth_local_enabled",
                "linux_enabled": "auth_linux_enabled",
                "linux_min_uid": "auth_linux_min_uid",
                "linux_allow_root": "auth_linux_allow_root",
                "linux_admin_groups": "auth_linux_admin_groups",
                "linux_operator_groups": "auth_linux_operator_groups",
                "linux_viewer_groups": "auth_linux_viewer_groups",
                "keycloak_enabled": "auth_keycloak_enabled",
                "keycloak_url": "keycloak_url",
                "keycloak_realm": "keycloak_realm",
                "keycloak_client_id": "keycloak_client_id",
                "keycloak_redirect_uri": "keycloak_redirect_uri",
                "keycloak_client_secret": "keycloak_client_secret",
                "keycloak_display_name": "keycloak_display_name",
                "keycloak_admin_role": "keycloak_admin_role",
                "keycloak_operator_role": "keycloak_operator_role",
                "keycloak_viewer_role": "keycloak_viewer_role",
                "keycloak_default_role": "keycloak_default_role",
                "keycloak_verify_ssl": "keycloak_verify_ssl",
            }
            for src_key, attr in mapping.items():
                if src_key in raw and raw[src_key] is not None:
                    setattr(self.settings, attr, raw[src_key])
        except Exception:
            pass

    def update_auth_settings(self, data: dict[str, Any]) -> None:
        """Apply and persist runtime authentication provider settings with anti-lockout checks."""
        local_en = bool(data["local_enabled"])
        linux_en = bool(data["linux_enabled"])
        kc_en = bool(data["keycloak_enabled"])

        if not (local_en or linux_en or kc_en):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Au moins un fournisseur d'authentification (Local, Linux OS ou Keycloak) doit rester actif.",
            )

        kc_url = str(data.get("keycloak_url", "")).strip()
        kc_realm = str(data.get("keycloak_realm", "")).strip()
        kc_client_id = str(data.get("keycloak_client_id", "")).strip()
        if kc_en and (not kc_url or not kc_realm or not kc_client_id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Keycloak requiert URL, Realm et Client ID pour être activé.",
            )

        self.settings.auth_local_enabled = local_en
        self.settings.auth_linux_enabled = linux_en
        self.settings.auth_linux_min_uid = int(data.get("linux_min_uid", 1000))
        self.settings.auth_linux_allow_root = bool(data.get("linux_allow_root", False))
        self.settings.auth_linux_admin_groups = str(data.get("linux_admin_groups", "sudo,wheel,irondock-admin")).strip()
        self.settings.auth_linux_operator_groups = str(data.get("linux_operator_groups", "docker,libvirt,irondock-operator")).strip()
        self.settings.auth_linux_viewer_groups = str(data.get("linux_viewer_groups", "users,irondock-viewer")).strip()

        self.settings.auth_keycloak_enabled = kc_en
        self.settings.keycloak_url = kc_url
        self.settings.keycloak_realm = kc_realm
        self.settings.keycloak_client_id = kc_client_id or "irondock"
        self.settings.keycloak_redirect_uri = str(data.get("keycloak_redirect_uri", "")).strip()
        if data.get("clear_keycloak_secret"):
            self.settings.keycloak_client_secret = ""
        elif data.get("keycloak_client_secret"):
            self.settings.keycloak_client_secret = str(data["keycloak_client_secret"]).strip()
        self.settings.keycloak_display_name = str(data.get("keycloak_display_name", "Keycloak SSO")).strip() or "Keycloak SSO"
        self.settings.keycloak_admin_role = str(data.get("keycloak_admin_role", "irondock-admin")).strip()
        self.settings.keycloak_operator_role = str(data.get("keycloak_operator_role", "irondock-operator")).strip()
        self.settings.keycloak_viewer_role = str(data.get("keycloak_viewer_role", "irondock-viewer")).strip()
        self.settings.keycloak_default_role = data.get("keycloak_default_role", "none")
        self.settings.keycloak_verify_ssl = bool(data.get("keycloak_verify_ssl", True))

        # Rebuild provider instances so updated groups/Keycloak config take effect immediately
        self.linux_auth = LinuxAuthenticator(self.settings)
        self.keycloak = KeycloakOidcClient(self.settings)

        if self.settings.irondock_env != "test":
            try:
                self._settings_file.parent.mkdir(parents=True, exist_ok=True)
                persisted = {
                    "local_enabled": self.settings.auth_local_enabled,
                    "linux_enabled": self.settings.auth_linux_enabled,
                    "linux_min_uid": self.settings.auth_linux_min_uid,
                    "linux_allow_root": self.settings.auth_linux_allow_root,
                    "linux_admin_groups": self.settings.auth_linux_admin_groups,
                    "linux_operator_groups": self.settings.auth_linux_operator_groups,
                    "linux_viewer_groups": self.settings.auth_linux_viewer_groups,
                    "keycloak_enabled": self.settings.auth_keycloak_enabled,
                    "keycloak_url": self.settings.keycloak_url,
                    "keycloak_realm": self.settings.keycloak_realm,
                    "keycloak_client_id": self.settings.keycloak_client_id,
                    "keycloak_redirect_uri": self.settings.keycloak_redirect_uri,
                    "keycloak_client_secret": self.settings.keycloak_client_secret,
                    "keycloak_display_name": self.settings.keycloak_display_name,
                    "keycloak_admin_role": self.settings.keycloak_admin_role,
                    "keycloak_operator_role": self.settings.keycloak_operator_role,
                    "keycloak_viewer_role": self.settings.keycloak_viewer_role,
                    "keycloak_default_role": self.settings.keycloak_default_role,
                    "keycloak_verify_ssl": self.settings.keycloak_verify_ssl,
                }
                self._settings_file.write_text(json.dumps(persisted, indent=2), encoding="utf-8")
                self._settings_file.chmod(0o600)
            except OSError:
                pass

    def is_linux_shadow_readable(self) -> bool:
        if self.settings.mock_mode:
            return True
        shadow = self.linux_auth._etc_file("shadow")
        if not shadow:
            return False
        try:
            with shadow.open("r", encoding="utf-8"):
                return True
        except OSError:
            return False

    def _load_users(self) -> None:
        admin_hash = self.settings.irondock_admin_password_hash.strip()
        if not admin_hash:
            admin_hash = hash_password(self.settings.irondock_admin_password)

        self.users[self.settings.irondock_admin_user] = UserAccount(
            username=self.settings.irondock_admin_user,
            password_hash=admin_hash,
            role="admin",
            display_name="Administrateur",
        )

        # In mock/dev mode, provide demo operator and viewer accounts for RBAC evaluation
        if self.settings.mock_mode or self.settings.irondock_env in {"development", "test"}:
            self.users.setdefault(
                "operator",
                UserAccount(
                    username="operator",
                    password_hash=hash_password("operator123!"),
                    role="operator",
                    display_name="Opérateur Infra",
                ),
            )
            self.users.setdefault(
                "viewer",
                UserAccount(
                    username="viewer",
                    password_hash=hash_password("viewer123!"),
                    role="viewer",
                    display_name="Observateur (Lecture seule)",
                ),
            )

        for entry in self.settings.parse_extra_users():
            username = str(entry.get("username", "")).strip()
            pwd_hash = str(entry.get("password_hash", "")).strip()
            plain_pwd = str(entry.get("password", "")).strip()
            role = entry.get("role", "viewer")
            if not username or role not in ROLE_LEVEL:
                continue
            if not pwd_hash and plain_pwd:
                pwd_hash = hash_password(plain_pwd)
            if not pwd_hash:
                continue
            self.users[username] = UserAccount(
                username=username,
                password_hash=pwd_hash,
                role=role,
                display_name=str(entry.get("display_name") or username),
            )

    def check_rate_limit(self, client_ip: str) -> None:
        now = time.monotonic()
        window = self.settings.login_rate_limit_window_seconds
        attempts = self._failed_logins[client_ip]
        while attempts and now - attempts[0] > window:
            attempts.popleft()
        if len(attempts) >= self.settings.login_rate_limit_max:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Trop de tentatives de connexion. Réessayez ultérieurement.",
            )

    def record_failed_login(self, client_ip: str) -> None:
        self._failed_logins[client_ip].append(time.monotonic())

    def clear_failed_logins(self, client_ip: str) -> None:
        self._failed_logins.pop(client_ip, None)

    def authenticate(
        self,
        username: str,
        password: str,
        client_ip: str,
        auth_method: Literal["local", "linux"] = "local",
    ) -> AuthenticatedUser:
        self.check_rate_limit(client_ip)

        if auth_method == "linux":
            try:
                uname, role, display = self.linux_auth.authenticate(username, password)
            except HTTPException:
                self.record_failed_login(client_ip)
                raise
            self.clear_failed_logins(client_ip)
            return AuthenticatedUser(username=uname, role=role, display_name=display)  # type: ignore[arg-type]

        if not self.settings.auth_local_enabled:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="L'authentification locale est désactivée par l'administrateur.",
            )

        account = self.users.get(username)
        if not account or not verify_password(password, account.password_hash):
            self.record_failed_login(client_ip)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Identifiant ou mot de passe incorrect.",
            )
        self.clear_failed_logins(client_ip)
        return AuthenticatedUser(
            username=account.username,
            role=account.role,
            display_name=account.display_name,
        )

    def create_access_token(self, user: AuthenticatedUser) -> str:
        now = datetime.now(timezone.utc)
        exp = now + timedelta(minutes=self.settings.jwt_expire_minutes)
        payload = {
            "sub": user.username,
            "role": user.role,
            "display_name": user.display_name,
            "type": "access",
            "iat": int(now.timestamp()),
            "exp": int(exp.timestamp()),
        }
        return jwt.encode(
            payload,
            self.jwt_secret,
            algorithm=self.settings.jwt_algorithm,
        )

    def decode_token(self, token: str) -> AuthenticatedUser:
        try:
            payload = jwt.decode(
                token,
                self.jwt_secret,
                algorithms=[self.settings.jwt_algorithm],
            )
            username = payload.get("sub")
            role = payload.get("role")
            if not username or role not in ROLE_LEVEL:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Jeton d'authentification invalide.",
                )
            display_name = payload.get("display_name") or username
            return AuthenticatedUser(username=username, role=role, display_name=display_name)
        except jwt.ExpiredSignatureError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session expirée, veuillez vous reconnecter.",
            ) from exc
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Jeton d'authentification invalide.",
            ) from exc

    def issue_ws_ticket(self, user: AuthenticatedUser) -> str:
        self._prune_expired_tickets()
        ticket = secrets.token_urlsafe(32)
        expires_at = time.monotonic() + self.settings.ws_ticket_ttl_seconds
        self._ws_tickets[ticket] = (user, expires_at)
        return ticket

    def consume_ws_ticket(self, ticket: str) -> AuthenticatedUser | None:
        self._prune_expired_tickets()
        entry = self._ws_tickets.pop(ticket, None)
        if not entry:
            return None
        user, expires_at = entry
        if time.monotonic() > expires_at:
            return None
        return user

    def issue_console_token(self, user: AuthenticatedUser, vm_id: str, ttl_seconds: int = 60) -> str:
        """Issue a short-lived multi-channel token scoped strictly to one VM console (required by SPICE)."""
        self._prune_expired_tickets()
        token = secrets.token_urlsafe(32)
        self._console_tokens[token] = (user, vm_id, time.monotonic() + ttl_seconds)
        return token

    def verify_console_token(self, token: str, vm_id: str) -> AuthenticatedUser | None:
        """Verify a VM-scoped console token without consuming it (SPICE opens multiple WS channels)."""
        self._prune_expired_tickets()
        entry = self._console_tokens.get(token)
        if not entry:
            return None
        user, scoped_vm_id, expires_at = entry
        if time.monotonic() > expires_at or scoped_vm_id != vm_id:
            return None
        return user

    def _prune_expired_tickets(self) -> None:
        now = time.monotonic()
        expired = [k for k, (_, exp) in self._ws_tickets.items() if now > exp]
        for k in expired:
            self._ws_tickets.pop(k, None)
        expired_c = [k for k, (_, _, exp) in self._console_tokens.items() if now > exp]
        for k in expired_c:
            self._console_tokens.pop(k, None)


def get_auth_store(request: Request) -> AuthStore:
    return request.app.state.auth_store


def reset_auth_store() -> None:
    """No-op kept for backwards compatibility; AuthStore is scoped per app instance."""
    return None


def extract_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    store: AuthStore = Depends(get_auth_store),
) -> AuthenticatedUser:
    token: str | None = None
    if credentials and credentials.scheme.lower() == "bearer":
        token = credentials.credentials
    elif request.cookies.get(store.settings.cookie_name):
        token = request.cookies.get(store.settings.cookie_name)

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentification requise.",
        )
    return store.decode_token(token)


def get_sse_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    store: AuthStore = Depends(get_auth_store),
) -> AuthenticatedUser:
    """Dedicated dependency for EventSource (SSE) endpoints allowing single-use tickets."""
    ticket = request.query_params.get("ticket")
    if ticket:
        user = store.consume_ws_ticket(ticket)
        if user:
            return user
    return get_current_user(request, credentials, store)


def require_role(min_role: Role):
    """FastAPI dependency enforcing minimum RBAC role."""

    def _dependency(user: AuthenticatedUser = Depends(get_current_user)) -> AuthenticatedUser:
        if ROLE_LEVEL[user.role] < ROLE_LEVEL[min_role]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Accès refusé : rôle minimum '{min_role}' requis (actuel : '{user.role}').",
            )
        return user

    return _dependency


def authenticate_websocket(
    websocket: WebSocket,
    store: AuthStore,
    min_role: Role = "viewer",
    vm_id: str | None = None,
) -> AuthenticatedUser | None:
    """Validate WebSocket via VM console token, single-use ticket, cookie, or Authorization header."""
    user: AuthenticatedUser | None = None
    console_token = websocket.query_params.get("token")
    if console_token and vm_id:
        user = store.verify_console_token(console_token, vm_id)

    if user is None:
        ticket = websocket.query_params.get("ticket")
        if ticket:
            user = store.consume_ws_ticket(ticket)

    if user is None:
        token = websocket.cookies.get(store.settings.cookie_name)
        if not token:
            auth_header = websocket.headers.get("authorization", "")
            if auth_header.lower().startswith("bearer "):
                token = auth_header[7:].strip()
        if token:
            try:
                user = store.decode_token(token)
            except HTTPException:
                user = None

    if user is None:
        return None
    if ROLE_LEVEL[user.role] < ROLE_LEVEL[min_role]:
        return None
    return user
