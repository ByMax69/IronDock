"""Host metrics, 24h network bandwidth, SMART health/scheduling, and RAM tmpfs endpoints."""

from __future__ import annotations

import asyncio
import hashlib
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse

from app.core.audit import record_audit_event
from app.core.security import AuthenticatedUser, extract_client_ip, require_role
from app.models.schemas import (
    ConnectorHealth,
    FstabMountsResponse,
    HealthResponse,
    HostSummary,
    MountIgnoreRequest,
    NetworkHistoryResponse,
    NetworkHistoryWindow,
    NetworkSnapshot,
    ResourceCounters,
    ResourceHistoryResponse,
    SfrBoxStatus,
    SmartResponse,
    SmartRunRecord,
    SmartSchedule,
    SmartScheduleCreate,
    SmartScheduleListResponse,
    SmartScheduleUpdate,
    TelemetrySettingsResponse,
    TelemetrySettingsUpdate,
    ThemeImportRequest,
    ThemeStoreCatalogResponse,
    ThemeStoreConfigUpdate,
    TmpfsCreateRequest,
    TmpfsListResponse,
    TmpfsMountInfo,
    UiSettings,
    UpnpBoxStatus,
)
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1", tags=["host"])


def _compute_build_id(version: str, static_dir: str) -> str:
    """Derive a stable build fingerprint from app_version + compiled SPA index.html for PWA update checks."""
    index_file = Path(static_dir) / "index.html"
    if index_file.exists():
        try:
            digest = hashlib.sha256(index_file.read_bytes()).hexdigest()[:10]
            return f"{version}-{digest}"
        except OSError:
            pass
    return version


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
        build_id=_compute_build_id(services.settings.app_version, services.settings.static_dir),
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


@router.get("/host/network/history", response_model=NetworkHistoryResponse)
async def get_host_network_history(
    window: NetworkHistoryWindow = Query(default="24h"),
    interface: str = Query(default="all"),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> NetworkHistoryResponse:
    return await asyncio.to_thread(services.host_service.get_network_history, window, interface)


@router.get("/host/resources/history", response_model=ResourceHistoryResponse)
async def get_host_resources_history(
    window: NetworkHistoryWindow = Query(default="24h"),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> ResourceHistoryResponse:
    return await asyncio.to_thread(services.host_service.get_resource_history, window)


@router.get("/host/telemetry/settings", response_model=TelemetrySettingsResponse)
async def get_telemetry_settings(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> TelemetrySettingsResponse:
    return services.host_service.get_telemetry_settings()


@router.put("/host/telemetry/settings", response_model=TelemetrySettingsResponse)
async def update_telemetry_settings(
    body: TelemetrySettingsUpdate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> TelemetrySettingsResponse:
    try:
        res = await asyncio.to_thread(services.host_service.update_telemetry_settings, body)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="telemetry.settings.update",
        target=(
            f"retention={res.retention_hours}h ram_only={res.ram_only} "
            f"flush={res.flush_interval_minutes}m upnp={res.upnp_enabled} "
            f"sfr_box={res.sfr_box_enabled}@{res.sfr_box_host}"
        ),
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return res


@router.post("/host/telemetry/flush", response_model=TelemetrySettingsResponse)
async def flush_telemetry_now(
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> TelemetrySettingsResponse:
    res = await asyncio.to_thread(services.host_service.flush_history_now)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="telemetry.history.flush",
        target="bandwidth_history",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return res


@router.post("/host/upnp/discover", response_model=UpnpBoxStatus)
async def discover_upnp_box(
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> UpnpBoxStatus:
    status = await asyncio.to_thread(services.upnp_service.discover_sync, True)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="upnp.discover",
        target=status.friendly_name or status.location_url or "ssdp",
        outcome="success" if status.available else "unavailable",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=False)
    return status


@router.post("/host/sfr-box/test", response_model=SfrBoxStatus)
async def test_sfr_box_connection(
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> SfrBoxStatus:
    status = await asyncio.to_thread(services.sfr_box_service.test_connection_sync)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="sfr_box.test",
        target=f"{status.host} ({status.product_id or 'NB6VAC'})",
        outcome="success" if status.available else "unavailable",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=False)
    return status


@router.get("/host/mounts", response_model=FstabMountsResponse)
async def get_host_mounts(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> FstabMountsResponse:
    return await asyncio.to_thread(services.fstab_service.collect_mounts)


@router.post("/host/mounts/ignore", response_model=FstabMountsResponse)
async def ignore_host_mount(
    body: MountIgnoreRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> FstabMountsResponse:
    try:
        await asyncio.to_thread(services.fstab_service.ignore_mount, body.mountpoint)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="mount.ignore",
        target=body.mountpoint,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return await asyncio.to_thread(services.fstab_service.collect_mounts)


@router.delete("/host/mounts/ignore", response_model=FstabMountsResponse)
async def unignore_host_mount(
    request: Request,
    mountpoint: str = Query(..., min_length=1, max_length=256),
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> FstabMountsResponse:
    try:
        await asyncio.to_thread(services.fstab_service.unignore_mount, mountpoint)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="mount.unignore",
        target=mountpoint,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return await asyncio.to_thread(services.fstab_service.collect_mounts)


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


# --- SMART Schedules ---
@router.get("/host/smart/schedules", response_model=SmartScheduleListResponse)
async def list_smart_schedules(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> SmartScheduleListResponse:
    return services.smart_scheduler.list_schedules()


@router.post("/host/smart/schedules", response_model=SmartSchedule, status_code=201)
async def create_smart_schedule(
    body: SmartScheduleCreate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> SmartSchedule:
    sched = await services.smart_scheduler.create_schedule(body)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="smart.schedule.create",
        target=f"{sched.name} ({sched.device}, {sched.test_type})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return sched


@router.patch("/host/smart/schedules/{schedule_id}", response_model=SmartSchedule)
async def update_smart_schedule(
    schedule_id: str,
    body: SmartScheduleUpdate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> SmartSchedule:
    sched = await services.smart_scheduler.update_schedule(schedule_id, body)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="smart.schedule.update",
        target=f"{sched.name} ({schedule_id})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return sched


@router.delete("/host/smart/schedules/{schedule_id}")
async def delete_smart_schedule(
    schedule_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> dict[str, str]:
    await services.smart_scheduler.delete_schedule(schedule_id)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="smart.schedule.delete",
        target=schedule_id,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return {"status": "deleted", "id": schedule_id}


@router.post("/host/smart/schedules/{schedule_id}/run", response_model=SmartRunRecord)
async def run_smart_schedule_now(
    schedule_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> SmartRunRecord:
    record = await services.smart_scheduler.run_schedule_now(schedule_id, triggered_by=user.username)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="smart.schedule.run",
        target=f"{record.schedule_name} ({record.device})",
        outcome=record.status,
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return record


# --- RAM Disks (tmpfs) ---
@router.get("/host/tmpfs", response_model=TmpfsListResponse)
async def list_tmpfs_mounts(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> TmpfsListResponse:
    return await services.tmpfs_service.list_tmpfs()


@router.post("/host/tmpfs", response_model=TmpfsMountInfo, status_code=201)
async def create_tmpfs_mount(
    body: TmpfsCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> TmpfsMountInfo:
    info = await services.tmpfs_service.create_tmpfs(body)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="tmpfs.create",
        target=f"{info.mountpoint} ({body.size_mb}MB)",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return info


@router.delete("/host/tmpfs/{name}")
async def delete_tmpfs_mount(
    name: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> dict[str, str]:
    mountpoint = await services.tmpfs_service.delete_tmpfs(name)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="tmpfs.delete",
        target=mountpoint,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return {"status": "unmounted", "mountpoint": mountpoint}


# --- Modular UI, Layout Order, Themes & Shape Styles ---
@router.get("/ui/settings", response_model=UiSettings)
async def get_ui_settings(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> UiSettings:
    return services.ui_settings_service.get_settings()


@router.put("/ui/settings", response_model=UiSettings)
async def update_ui_settings(
    body: UiSettings,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> UiSettings:
    updated = await asyncio.to_thread(services.ui_settings_service.update_settings, body)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="ui.settings.update",
        target=f"theme={updated.theme_id} shape={updated.shape_style} modules={updated.modules.model_dump()}",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return updated


# --- Git Theme Store, Import, Delete & Validated Theme Assets ---
@router.get("/ui/themes/store", response_model=ThemeStoreCatalogResponse)
async def get_theme_store_catalog(
    repo_url: str | None = Query(default=None, max_length=256),
    branch: str | None = Query(default=None, max_length=64),
    source: str = Query(default="auto", pattern="^(auto|git|local)$"),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> ThemeStoreCatalogResponse:
    try:
        return await services.theme_store_service.fetch_catalog(
            repo_url=repo_url,
            branch=branch,
            source=source,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/ui/themes/store/config", response_model=UiSettings)
async def update_theme_store_config(
    body: ThemeStoreConfigUpdate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> UiSettings:
    clean_url = body.repo_url.strip()
    if clean_url and clean_url.lower() != "local":
        try:
            from app.services.theme_store_service import resolve_git_theme_base_url, validate_remote_store_url

            base_url = resolve_git_theme_base_url(clean_url, body.branch)
            validate_remote_store_url(base_url)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    updated = await asyncio.to_thread(
        services.ui_settings_service.update_store_config,
        body.repo_url,
        body.branch,
    )
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="ui.theme_store.config",
        target=f"{updated.theme_store_repo_url}@{updated.theme_store_branch}",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return updated


@router.post("/ui/themes/import", response_model=UiSettings)
async def import_ui_theme(
    body: ThemeImportRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> UiSettings:
    try:
        if body.store_theme_id:
            updated = await services.theme_store_service.import_from_store(
                store_theme_id=body.store_theme_id,
                repo_url=body.repo_url,
                branch=body.branch,
                source=body.source,
                activate=body.activate,
            )
            target_label = f"store:{body.store_theme_id}"
        elif body.theme_definition is not None:
            updated = await asyncio.to_thread(
                services.theme_store_service.import_from_json,
                body.theme_definition,
                body.activate,
            )
            target_label = f"json:{body.theme_definition.id}"
        else:
            raise HTTPException(
                status_code=422,
                detail="Fournissez soit 'store_theme_id' (Store Git), soit 'theme_definition' (JSON).",
            )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    record_audit_event(
        actor=user.username,
        role=user.role,
        action="ui.theme.import",
        target=target_label,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return updated


@router.delete("/ui/themes/{theme_id}", response_model=UiSettings)
async def delete_ui_theme(
    theme_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("admin")),
    services: ServiceContainer = Depends(get_services),
) -> UiSettings:
    try:
        updated = await asyncio.to_thread(services.theme_store_service.delete_theme, theme_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    record_audit_event(
        actor=user.username,
        role=user.role,
        action="ui.theme.delete",
        target=theme_id,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return updated


@router.get("/ui/themes/{theme_id}/assets/{filename}", include_in_schema=False)
async def get_ui_theme_asset(
    theme_id: str,
    filename: str,
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> FileResponse:
    try:
        file_path, media_type = services.theme_store_service.resolve_asset_file(theme_id, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(
        str(file_path),
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )
