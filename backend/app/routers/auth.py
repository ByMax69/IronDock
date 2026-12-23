"""Authentication endpoints: login, logout, profile, and ephemeral WebSocket tickets."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response

from app.core.audit import record_audit_event
from app.core.security import (
    AuthenticatedUser,
    AuthStore,
    extract_client_ip,
    get_auth_store,
    get_current_user,
)
from app.models.schemas import LoginRequest, LoginResponse, UserProfile, WsTicketResponse

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    store: AuthStore = Depends(get_auth_store),
) -> LoginResponse:
    client_ip = extract_client_ip(request)
    try:
        user = store.authenticate(payload.username, payload.password, client_ip)
    except Exception:
        record_audit_event(
            actor=payload.username,
            role="unknown",
            action="auth.login",
            target="session",
            outcome="failure",
            client_ip=client_ip,
        )
        raise

    token = store.create_access_token(user)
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
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="auth.login",
        target="session",
        outcome="success",
        client_ip=client_ip,
    )
    return LoginResponse(
        access_token=token,
        expires_in=max_age,
        user=UserProfile(username=user.username, role=user.role, display_name=user.display_name),
    )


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
