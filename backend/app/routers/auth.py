"""Authentication endpoints: local, native Linux OS (shadow/PAM), Keycloak OIDC & WS tickets."""

from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse

from app.core.audit import record_audit_event
from app.core.security import (
    AuthenticatedUser,
    AuthStore,
    extract_client_ip,
    get_auth_store,
    get_current_user,
    require_role,
)
from app.models.schemas import (
    AuthProvidersResponse,
    AuthSettingsResponse,
    AuthSettingsUpdateRequest,
    LoginRequest,
    LoginResponse,
    UserProfile,
    WsTicketResponse,
)

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _set_session_cookie(response: Response, store: AuthStore, token: str) -> int:
    max_age = store.settings.jwt_expire_minutes * 60
    response.set_cookie(
        key=store.settings.cookie_name,
        value=token,
        httponly=True,
        samesite="lax",
        secure=store.settings.cookie_secure,
        max_age=max_age,
        path="/",
    )
    return max_age


@router.get("/providers", response_model=AuthProvidersResponse)
async def list_auth_providers(store: AuthStore = Depends(get_auth_store)) -> AuthProvidersResponse:
    """Public non-sensitive metadata describing enabled authentication providers."""
    local_ok = store.settings.auth_local_enabled
    linux_ok = store.settings.auth_linux_enabled
    kc_ok = store.keycloak.is_configured
    default_method = "local" if local_ok else ("linux" if linux_ok else "local")
    return AuthProvidersResponse(
        local_enabled=local_ok,
        linux_enabled=linux_ok,
        keycloak_enabled=kc_ok,
        keycloak_display_name=store.settings.keycloak_display_name,
        default_method=default_method,
        mock_mode=store.settings.mock_mode,
    )


@router.post("/login", response_model=LoginResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    store: AuthStore = Depends(get_auth_store),
) -> LoginResponse:
    client_ip = extract_client_ip(request)
    try:
        user = store.authenticate(
            payload.username,
            payload.password,
            client_ip,
            auth_method=payload.auth_method,
        )
    except Exception:
        record_audit_event(
            actor=payload.username,
            role="unknown",
            action=f"auth.login.{payload.auth_method}",
            target="session",
            outcome="failure",
            client_ip=client_ip,
        )
        raise

    token = store.create_access_token(user)
    max_age = _set_session_cookie(response, store, token)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action=f"auth.login.{payload.auth_method}",
        target="session",
        outcome="success",
        client_ip=client_ip,
    )
    return LoginResponse(
        access_token=token,
        expires_in=max_age,
        user=UserProfile(username=user.username, role=user.role, display_name=user.display_name),
    )


def _resolve_public_base_url(request: Request, store: AuthStore) -> str:
    """Resolve external public base URL honoring X-Forwarded-Proto/Host behind TLS reverse proxies."""
    fwd_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    scheme = fwd_proto if fwd_proto in {"http", "https"} else request.url.scheme
    if store.settings.cookie_secure:
        scheme = "https"

    fwd_host = (request.headers.get("x-forwarded-host") or "").split(",")[0].strip()
    host = fwd_host or request.headers.get("host") or request.url.netloc
    return f"{scheme}://{host}".rstrip("/")


@router.get("/keycloak/login")
async def keycloak_login(
    request: Request,
    store: AuthStore = Depends(get_auth_store),
) -> RedirectResponse:
    """Initiate Keycloak OIDC Authorization Code + PKCE S256 login flow."""
    base_url = _resolve_public_base_url(request, store)
    auth_url = await store.keycloak.build_authorization_url(base_url)
    return RedirectResponse(url=auth_url, status_code=302)


@router.get("/keycloak/callback")
async def keycloak_callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    error_description: str | None = Query(default=None),
    store: AuthStore = Depends(get_auth_store),
) -> RedirectResponse:
    """Complete Keycloak OIDC callback, verify JWKS signature, set HttpOnly cookie and redirect."""
    client_ip = extract_client_ip(request)
    if error:
        msg = error_description or error
        record_audit_event(
            actor="keycloak",
            role="unknown",
            action="auth.login.keycloak",
            target="session",
            outcome="failure",
            client_ip=client_ip,
            details={"error": msg},
        )
        return RedirectResponse(url=f"/?auth_error={quote(msg[:140])}", status_code=302)

    if not code or not state:
        return RedirectResponse(url="/?auth_error=Parametres+OIDC+manquants", status_code=302)

    try:
        username, role, display_name = await store.keycloak.exchange_code(code, state)
    except HTTPException as exc:
        record_audit_event(
            actor="keycloak",
            role="unknown",
            action="auth.login.keycloak",
            target="session",
            outcome="failure",
            client_ip=client_ip,
            details={"detail": str(exc.detail)},
        )
        return RedirectResponse(url=f"/?auth_error={quote(str(exc.detail)[:160])}", status_code=302)

    user = AuthenticatedUser(username=username, role=role, display_name=display_name)  # type: ignore[arg-type]
    token = store.create_access_token(user)
    redirect = RedirectResponse(url="/", status_code=302)
    _set_session_cookie(redirect, store, token)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="auth.login.keycloak",
        target="session",
        outcome="success",
        client_ip=client_ip,
    )
    return redirect


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    user: AuthenticatedUser = Depends(get_current_user),
    store: AuthStore = Depends(get_auth_store),
) -> dict[str, str]:
    response.delete_cookie(key=store.settings.cookie_name, path="/")
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="auth.logout",
        target="session",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return {"status": "ok"}


@router.get("/me", response_model=UserProfile)
async def get_me(user: AuthenticatedUser = Depends(get_current_user)) -> UserProfile:
    return UserProfile(username=user.username, role=user.role, display_name=user.display_name)


@router.post("/ws-ticket", response_model=WsTicketResponse)
async def create_ws_ticket(
    user: AuthenticatedUser = Depends(get_current_user),
    store: AuthStore = Depends(get_auth_store),
) -> WsTicketResponse:
    ticket = store.issue_ws_ticket(user)
    return WsTicketResponse(ticket=ticket, expires_in=store.settings.ws_ticket_ttl_seconds)


def _build_auth_settings_response(store: AuthStore) -> AuthSettingsResponse:
    s = store.settings
    return AuthSettingsResponse(
        local_enabled=s.auth_local_enabled,
        linux_enabled=s.auth_linux_enabled,
        linux_shadow_readable=store.is_linux_shadow_readable(),
        linux_min_uid=s.auth_linux_min_uid,
        linux_allow_root=s.auth_linux_allow_root,
        linux_admin_groups=s.auth_linux_admin_groups,
        linux_operator_groups=s.auth_linux_operator_groups,
        linux_viewer_groups=s.auth_linux_viewer_groups,
        keycloak_enabled=s.auth_keycloak_enabled,
        keycloak_url=s.keycloak_url,
        keycloak_realm=s.keycloak_realm,
        keycloak_client_id=s.keycloak_client_id,
        keycloak_redirect_uri=s.keycloak_redirect_uri,
        keycloak_client_secret_set=bool(s.keycloak_client_secret.strip()),
        keycloak_display_name=s.keycloak_display_name,
        keycloak_admin_role=s.keycloak_admin_role,
        keycloak_operator_role=s.keycloak_operator_role,
        keycloak_viewer_role=s.keycloak_viewer_role,
        keycloak_default_role=s.keycloak_default_role,
        keycloak_verify_ssl=s.keycloak_verify_ssl,
    )


@router.get("/settings", response_model=AuthSettingsResponse)
async def get_auth_settings(
    _user: AuthenticatedUser = Depends(require_role("admin")),
    store: AuthStore = Depends(get_auth_store),
) -> AuthSettingsResponse:
    return _build_auth_settings_response(store)


@router.put("/settings", response_model=AuthSettingsResponse)
async def update_auth_settings(
    body: AuthSettingsUpdateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    store: AuthStore = Depends(get_auth_store),
) -> AuthSettingsResponse:
    store.update_auth_settings(body.model_dump())
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="auth.settings.update",
        target="auth_providers",
        outcome="success",
        client_ip=extract_client_ip(request),
        details={
            "local_enabled": store.settings.auth_local_enabled,
            "linux_enabled": store.settings.auth_linux_enabled,
            "keycloak_enabled": store.settings.auth_keycloak_enabled,
        },
    )
    return _build_auth_settings_response(store)
