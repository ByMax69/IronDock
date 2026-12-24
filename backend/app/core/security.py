"""Authentication, PBKDF2 password hashing, JWT, RBAC, WS tickets & rate limiting."""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Literal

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
        self.users: dict[str, UserAccount] = {}
        self.linux_auth = LinuxAuthenticator(settings)
        self.keycloak = KeycloakOidcClient(settings)
        self._ws_tickets: dict[str, tuple[AuthenticatedUser, float]] = {}
        self._console_tokens: dict[str, tuple[AuthenticatedUser, str, float]] = {}
        self._failed_logins: dict[str, deque[float]] = defaultdict(deque)
        self._load_users()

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
