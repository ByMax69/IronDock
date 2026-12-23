"""Host metrics, network bandwidth, SMART health, and connector health endpoints."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Request

from app.core.audit import record_audit_event
from app.core.security import AuthenticatedUser, extract_client_ip, require_role
from app.models.schemas import (
    ConnectorHealth,
    HealthResponse,
    HostSummary,
    NetworkSnapshot,
    ResourceCounters,
    SmartResponse,
)
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1", tags=["host"])


@router.get("/health", response_model=HealthResponse)
async def health_check(services: ServiceContainer = Depends(get_services)) -> HealthResponse:
    docker_ok = await asyncio.to_thread(services.docker_service.is_available)
    libvirt_ok = await asyncio.to_thread(services.libvirt_service.is_available)
    smart_data = await services.smart_service.get_smart_data(force_refresh=False)
    connectors = ConnectorHealth(
        docker=docker_ok,
        libvirt=libvirt_ok,
        smart=smart_data.available,
        mock_mode=services.settings.mock_mode,
    )
    overall = "ok" if (docker_ok or libvirt_ok or services.settings.mock_mode) else "degraded"
    return HealthResponse(
        status=overall,
        version=services.settings.app_version,
        connectors=connectors,
    )


@router.get("/host/summary", response_model=HostSummary)
async def get_host_summary(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> HostSummary:
    vms, containers = await asyncio.gather(
        services.libvirt_service.list_vms(),
        services.docker_service.list_containers(include_stats=False),
    )
    counters = ResourceCounters(
        vms_total=len(vms.items),
        vms_up=sum(1 for v in vms.items if v.status == "UP"),
        vms_down=sum(1 for v in vms.items if v.status != "UP"),
        containers_total=len(containers.items),
        containers_up=sum(1 for c in containers.items if c.status == "UP"),
        containers_down=sum(1 for c in containers.items if c.status != "UP"),
    )
    return await asyncio.to_thread(services.host_service.collect_host_summary, counters)


@router.get("/host/network", response_model=NetworkSnapshot)
async def get_host_network(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> NetworkSnapshot:
    return await asyncio.to_thread(services.host_service.collect_network)


@router.get("/host/smart", response_model=SmartResponse)
async def get_host_smart(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> SmartResponse:
    return await services.smart_service.get_smart_data(force_refresh=False)


@router.post("/host/smart/refresh", response_model=SmartResponse)
async def refresh_host_smart(
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> SmartResponse:
    result = await services.smart_service.get_smart_data(force_refresh=True)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="smart.refresh",
        target="host",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return result
