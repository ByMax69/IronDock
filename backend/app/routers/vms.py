"""Virtual Machines (libvirt / KVM) REST endpoints."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from app.core.audit import record_audit_event
from app.core.security import AuthenticatedUser, AuthStore, extract_client_ip, get_auth_store, require_role
from app.models.schemas import (
    VmActionRequest,
    VmActionResponse,
    VmConsoleInfoResponse,
    VmInfo,
    VmListResponse,
    VmSnapshotActionResponse,
    VmSnapshotCreateRequest,
    VmSnapshotInfo,
    VmSnapshotListResponse,
)
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1/vms", tags=["vms"])

_SAFE_VM_ID_RE = re.compile(r"^[a-zA-Z0-9._-]{1,128}$")
_ALLOWED_PROTOS = {"vnc", "spice", "serial"}


@router.get("/{vm_id}/manifest.webmanifest", include_in_schema=False)
async def vm_console_manifest(
    vm_id: str,
    request: Request,
    proto: str = Query(default="vnc"),
    store: AuthStore = Depends(get_auth_store),
    services: ServiceContainer = Depends(get_services),
) -> JSONResponse:
    """Dynamic per-VM PWA Web Manifest allowing 1-tap standalone VNC/SPICE console WebApp."""
    if not _SAFE_VM_ID_RE.match(vm_id):
        raise HTTPException(status_code=400, detail="Identifiant de VM invalide.")
    safe_proto = proto.lower() if proto.lower() in _ALLOWED_PROTOS else "vnc"

    # Personalize name ONLY when a valid authenticated session cookie is present (never leak VM names unauthenticated)
    app_name = f"Console {safe_proto.upper()} — IronDock"
    short_name = f"VM {safe_proto.upper()}"
    cookie_token = request.cookies.get(store.settings.cookie_name)
    if cookie_token:
        try:
            store.decode_token(cookie_token)
            vm = await services.libvirt_service.get_vm(vm_id)
            clean_name = vm.name.strip()[:40]
            if clean_name:
                app_name = f"{clean_name} ({safe_proto.upper()})"
                short_name = clean_name[:18]
        except Exception:
            pass

    start_url = f"/console/{vm_id}?proto={safe_proto}"
    manifest = {
        "id": f"/console/{vm_id}?proto={safe_proto}",
        "name": app_name,
        "short_name": short_name,
        "description": f"WebApp console {safe_proto.upper()} dédiée pour machine virtuelle.",
        "start_url": start_url,
        "scope": f"/console/{vm_id}",
        "display": "standalone",
        "orientation": "any",
        "background_color": "#111418",
        "theme_color": "#0f172a",
        "icons": [
            {"src": "/console-icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any maskable"},
            {"src": "/console-icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
            {"src": "/console-icon.svg", "sizes": "any", "type": "image/svg+xml"},
        ],
    }
    return JSONResponse(content=manifest, media_type="application/manifest+json")


@router.get("", response_model=VmListResponse)
async def list_vms(
    q: str = Query(default="", description="Filtre texte sur nom, UUID, IP ou tags"),
    status_filter: str = Query(default="ALL", alias="status", description="ALL, UP ou DOWN"),
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> VmListResponse:
    res = await services.libvirt_service.list_vms()
    items = res.items
    if status_filter.upper() in {"UP", "DOWN", "PAUSED"}:
        target = status_filter.upper()
        items = [v for v in items if v.status == target]
    if q.strip():
        needle = q.strip().lower()
        items = [
            v
            for v in items
            if needle in v.name.lower()
            or needle in v.id.lower()
            or any(needle in ip.lower() for ip in v.ip_addresses)
            or any(needle in t.lower() for t in v.tags)
            or needle == v.status.lower()
        ]
    return VmListResponse(
        available=res.available,
        libvirt_uri=res.libvirt_uri,
        message=res.message,
        items=items,
    )


@router.get("/{vm_id}", response_model=VmInfo)
async def get_vm(
    vm_id: str,
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> VmInfo:
    return await services.libvirt_service.get_vm(vm_id)


@router.post("/{vm_id}/action", response_model=VmActionResponse)
async def vm_action(
    vm_id: str,
    body: VmActionRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> VmActionResponse:
    vm = await services.libvirt_service.perform_action(vm_id, body.action)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action=f"vm.{body.action}",
        target=f"{vm.name} ({vm.id})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return VmActionResponse(
        status="ok",
        action=body.action,
        vm=vm,
        message=f"Action '{body.action}' appliquée à la VM {vm.name}.",
    )


@router.get("/{vm_id}/console-info", response_model=VmConsoleInfoResponse)
async def vm_console_info(
    vm_id: str,
    user: AuthenticatedUser = Depends(require_role("operator")),
    store: AuthStore = Depends(get_auth_store),
    services: ServiceContainer = Depends(get_services),
) -> VmConsoleInfoResponse:
    vm = await services.libvirt_service.get_vm(vm_id)
    token = store.issue_console_token(user, vm.id, ttl_seconds=60)
    return VmConsoleInfoResponse(
        vm_id=vm.id,
        vm_name=vm.name,
        vm_status=vm.status,
        console=vm.console,
        console_token=token,
        token_expires_in=60,
        vnc_ws_path=f"/ws/vms/{vm.id}/vnc",
        spice_ws_path=f"/ws/vms/{vm.id}/spice",
        serial_ws_path=f"/ws/vms/{vm.id}/serial",
    )


# --- VM Snapshots ---
@router.get("/{vm_id}/snapshots", response_model=VmSnapshotListResponse)
async def list_vm_snapshots(
    vm_id: str,
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> VmSnapshotListResponse:
    return await services.libvirt_service.list_snapshots(vm_id)


@router.post("/{vm_id}/snapshots", response_model=VmSnapshotInfo, status_code=201)
async def create_vm_snapshot(
    vm_id: str,
    body: VmSnapshotCreateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> VmSnapshotInfo:
    resolved_id, vm_name, snap = await services.libvirt_service.create_snapshot(
        vm_id,
        name=body.name,
        description=body.description,
        disk_only=body.disk_only,
    )
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="vm.snapshot.create",
        target=f"{vm_name} ({resolved_id}) :: {snap.name}",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return snap


@router.post("/{vm_id}/snapshots/{snap_name}/revert", response_model=VmSnapshotActionResponse)
async def revert_vm_snapshot(
    vm_id: str,
    snap_name: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> VmSnapshotActionResponse:
    resolved_id, vm_name = await services.libvirt_service.revert_snapshot(vm_id, snap_name)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="vm.snapshot.revert",
        target=f"{vm_name} ({resolved_id}) :: {snap_name}",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return VmSnapshotActionResponse(
        status="ok",
        vm_id=resolved_id,
        snapshot_name=snap_name,
        message=f"Snapshot '{snap_name}' restauré sur la VM {vm_name}.",
    )


@router.delete("/{vm_id}/snapshots/{snap_name}", response_model=VmSnapshotActionResponse)
async def delete_vm_snapshot(
    vm_id: str,
    snap_name: str,
    request: Request,
    delete_children: bool = Query(default=False, description="Supprimer aussi les snapshots enfants"),
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> VmSnapshotActionResponse:
    resolved_id, vm_name = await services.libvirt_service.delete_snapshot(
        vm_id,
        snap_name,
        delete_children=delete_children,
    )
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="vm.snapshot.delete",
        target=f"{vm_name} ({resolved_id}) :: {snap_name} (children={delete_children})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    return VmSnapshotActionResponse(
        status="deleted",
        vm_id=resolved_id,
        snapshot_name=snap_name,
        message=f"Snapshot '{snap_name}' supprimé de la VM {vm_name}.",
    )
