"""NTFY push notification & incoming alert settings endpoints."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Request

from app.core.audit import record_audit_event
from app.core.security import AuthenticatedUser, extract_client_ip, require_role
from app.models.schemas import (
    NtfyIncomingEvent,
    NtfySettings,
    NtfySettingsUpdate,
    NtfyTestRequest,
    NtfyTestResponse,
)
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1/ntfy", tags=["ntfy"])


@router.get("/settings", response_model=NtfySettings)
async def get_ntfy_settings(
    _user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> NtfySettings:
    return services.ntfy_service.get_settings()


@router.put("/settings", response_model=NtfySettings)
async def update_ntfy_settings(
    body: NtfySettingsUpdate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> NtfySettings:
    updated = await asyncio.to_thread(services.ntfy_service.update_settings, body)
    await services.workflow_service.restart_listener()
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="ntfy.settings.update",
        target=f"server={updated.server_url} topics={','.join(updated.topics) or '-'} incoming={','.join(updated.incoming_topics) or '-'}",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return services.ntfy_service.get_settings()


@router.post("/test", response_model=NtfyTestResponse)
async def test_ntfy_notification(
    body: NtfyTestRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> NtfyTestResponse:
    # Ensure any recently restarted NTFY listener has confirmed subscription before publishing the test message
    await services.workflow_service.wait_listener_ready(timeout=2.5)

    res = await services.ntfy_service.send_test(
        title=body.title,
        message=body.message,
        priority=body.priority,
        topic=body.topic,
    )

    # In demo/mock mode there is no remote NTFY broker pushing back over HTTP; mirror the test event locally
    # onto subscribed incoming topics when incoming NTFY is enabled without an incompatible shared secret.
    if res.status == "ok" and (services.settings.mock_mode or services.settings.irondock_env == "test"):
        st = services.ntfy_service.get_listener_status()
        if st.enabled and st.topics:
            for t in res.topics:
                if t in st.topics and not services.ntfy_service.has_incoming_secret(topic=t):
                    await services.workflow_service.ingest_ntfy_event(
                        NtfyIncomingEvent(
                            topic=t,
                            title=body.title,
                            message=body.message,
                            tags=["white_check_mark", "irondock"],
                            priority=body.priority or "default",
                        ),
                        triggered_by=f"ntfy:{t}",
                    )

    record_audit_event(
        actor=user.username,
        role=user.role,
        action="ntfy.test",
        target=f"{res.server_url}/{res.topic}",
        outcome="success" if res.status == "ok" else "error",
        client_ip=extract_client_ip(request),
        details=res.message[:160],
    )
    return res
