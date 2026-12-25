"""Unified search across KVM VMs and Docker containers."""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, Query

from app.core.security import AuthenticatedUser, require_role
from app.models.schemas import SearchResponse, SearchResultItem
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1", tags=["search"])


@router.get("/search", response_model=SearchResponse)
async def unified_search(
    q: str = Query(default="", description="Recherche par nom, ID, image, tag ou état UP/DOWN"),
    status_filter: str = Query(default="ALL", alias="status"),
    resource_type: str = Query(default="ALL", alias="type"),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> SearchResponse:
    vms_res, containers_res = await asyncio.gather(
        services.libvirt_service.list_vms(),
        services.docker_service.list_containers(include_stats=False),
    )

    needle = q.strip().lower()
    st_filter = status_filter.upper()
    type_filter = resource_type.lower()
    results: list[SearchResultItem] = []

    if type_filter in {"all", "vm"}:
        for vm in vms_res.items:
            if st_filter in {"UP", "DOWN", "PAUSED"} and vm.status != st_filter:
                continue
            haystack = " ".join(
                [
                    vm.name,
                    vm.id,
                    vm.status,
                    vm.raw_state,
                    vm.os_variant or "",
                    *vm.ip_addresses,
                    *vm.tags,
                ]
            ).lower()
            if needle and needle not in haystack:
                continue
            results.append(
                SearchResultItem(
                    resource_type="vm",
                    id=vm.id,
                    short_id=vm.id[:8],
                    name=vm.name,
                    status=vm.status,
                    subtitle=f"{vm.vcpus} vCPU • {vm.memory_mb} MiB"
                    + (f" • {vm.ip_addresses[0]}" if vm.ip_addresses else ""),
                    tags=vm.tags,
                    meta={"vcpus": vm.vcpus, "memory_mb": vm.memory_mb, "ip": vm.ip_addresses[0] if vm.ip_addresses else None},
                )
            )

    if type_filter in {"all", "container"}:
        for c in containers_res.items:
            if st_filter in {"UP", "DOWN"} and c.status != st_filter:
                continue
            haystack = " ".join(
                [
                    c.name,
                    c.id,
                    c.short_id,
                    c.image,
                    c.status,
                    c.raw_state,
                    *c.tags,
                    *c.traefik_urls,
                    *[f"{k}={v}" for k, v in c.labels.items()],
                ]
            ).lower()
            if needle and needle not in haystack:
                continue
            results.append(
                SearchResultItem(
                    resource_type="container",
                    id=c.id,
                    short_id=c.short_id,
                    name=c.name,
                    status=c.status,
                    subtitle=c.image,
                    tags=c.tags,
                    meta={"image": c.image, "state_detail": c.state_detail},
                )
            )

    results.sort(key=lambda r: (0 if r.status == "UP" else 1, r.name.lower()))
    return SearchResponse(query=q, total=len(results), items=results)
