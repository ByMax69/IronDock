"""Docker Containers REST & SSE log streaming endpoints."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse

from app.core.audit import record_audit_event
from app.core.security import AuthenticatedUser, extract_client_ip, get_sse_user, require_role
from app.models.schemas import (
    ContainerActionRequest,
    ContainerActionResponse,
    ContainerInfo,
    ContainerListResponse,
    ContainerLogsResponse,
    ContainerUpdateCheckRequest,
    ContainerUpdatesResponse,
)
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1/containers", tags=["containers"])


@router.get("", response_model=ContainerListResponse)
async def list_containers(
    q: str = Query(default="", description="Filtre texte sur nom, ID, image, labels ou état"),
    status_filter: str = Query(default="ALL", alias="status", description="ALL, UP ou DOWN"),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> ContainerListResponse:
    res = await services.docker_service.list_containers(include_stats=True)
    items = res.items
    if status_filter.upper() in {"UP", "DOWN"}:
        target = status_filter.upper()
        items = [c for c in items if c.status == target]
    if q.strip():
        needle = q.strip().lower()
        items = [
            c
            for c in items
            if needle in c.name.lower()
            or needle in c.id.lower()
            or needle in c.short_id.lower()
            or needle in c.image.lower()
            or any(needle in t.lower() for t in c.tags)
            or any(needle in f"{k}={v}".lower() for k, v in c.labels.items())
            or needle == c.status.lower()
        ]
    return ContainerListResponse(
        available=res.available,
        docker_host=res.docker_host,
        message=res.message,
        items=items,
    )


@router.get("/updates", response_model=ContainerUpdatesResponse)
async def get_container_updates(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> ContainerUpdatesResponse:
    return services.container_updates_service.get_cached()


@router.post("/updates/check", response_model=ContainerUpdatesResponse)
async def check_container_updates(
    request: Request,
    body: ContainerUpdateCheckRequest | None = None,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> ContainerUpdatesResponse:
    req = body or ContainerUpdateCheckRequest()
    res = await services.container_updates_service.check_updates(
        container_id=req.container_id,
        notify_ntfy=req.notify_ntfy,
    )
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="containers.updates.check",
        target=req.container_id or "all",
        outcome="success",
        client_ip=extract_client_ip(request),
        details=f"total={res.total} updates={res.updates_available}",
    )
    return res


@router.get("/{container_id}", response_model=ContainerInfo)
async def get_container(
    container_id: str,
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> ContainerInfo:
    return await services.docker_service.get_container(container_id)


@router.post("/{container_id}/action", response_model=ContainerActionResponse)
async def container_action(
    container_id: str,
    body: ContainerActionRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> ContainerActionResponse:
    container = await services.docker_service.perform_action(container_id, body.action)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action=f"container.{body.action}",
        target=f"{container.name} ({container.short_id})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return ContainerActionResponse(
        status="ok",
        action=body.action,
        container=container,
        message=f"Action '{body.action}' appliquée au conteneur {container.name}.",
    )


@router.get("/{container_id}/logs", response_model=ContainerLogsResponse)
async def get_container_logs(
    container_id: str,
    tail: int = Query(default=200, ge=1, le=2000),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> ContainerLogsResponse:
    name, lines = await services.docker_service.get_logs(container_id, tail=tail)
    return ContainerLogsResponse(container_id=container_id, container_name=name, lines=lines)


@router.get("/{container_id}/logs/stream")
async def stream_container_logs(
    container_id: str,
    tail: int = Query(default=100, ge=1, le=1000),
    _user: AuthenticatedUser = Depends(get_sse_user),
    services: ServiceContainer = Depends(get_services),
) -> StreamingResponse:
    async def event_generator():
        async for line in services.docker_service.stream_logs(container_id, tail=tail):
            yield f"data: {json.dumps({'line': line}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
