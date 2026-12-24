"""WebSocket endpoints for real-time telemetry and interactive VM consoles (VNC & Serial)."""

from __future__ import annotations

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core.audit import record_audit_event
from app.core.security import authenticate_websocket

router = APIRouter(tags=["websockets"])


@router.websocket("/ws/metrics")
async def ws_metrics(websocket: WebSocket) -> None:
    services = websocket.app.state.services
    store = websocket.app.state.auth_store
    user = authenticate_websocket(websocket, store, min_role="viewer")
    if user is None:
        await websocket.close(code=4401, reason="Authentification WebSocket requise.")
        return

    await websocket.accept()
    hub = services.telemetry_hub
    await hub.register(websocket)
    try:
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_text("pong")
            elif msg == "refresh":
                await hub.broadcast_now(force_inventory=True)
    except WebSocketDisconnect:
        pass
    finally:
        hub.unregister(websocket)


@router.websocket("/ws/vms/{vm_id}/vnc")
async def ws_vm_vnc(websocket: WebSocket, vm_id: str) -> None:
    services = websocket.app.state.services
    store = websocket.app.state.auth_store
    user = authenticate_websocket(websocket, store, min_role="operator", vm_id=vm_id)
    if user is None:
        await websocket.close(code=4403, reason="Authentification ou rôle operator requis.")
        return

    try:
        vm = await services.libvirt_service.get_vm(vm_id)
    except Exception:
        await websocket.close(code=4404, reason="Machine virtuelle introuvable.")
        return

    client_ip = websocket.client.host if websocket.client else "unknown"
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="vm.console.vnc.open",
        target=f"{vm.name} ({vm.id})",
        outcome="success",
        client_ip=client_ip,
    )
    await services.console_proxy.proxy_vnc(websocket, vm)


@router.websocket("/ws/vms/{vm_id}/spice")
async def ws_vm_spice(websocket: WebSocket, vm_id: str) -> None:
    services = websocket.app.state.services
    store = websocket.app.state.auth_store
    user = authenticate_websocket(websocket, store, min_role="operator", vm_id=vm_id)
    if user is None:
        await websocket.close(code=4403, reason="Authentification ou rôle operator requis.")
        return

    try:
        vm = await services.libvirt_service.get_vm(vm_id)
    except Exception:
        await websocket.close(code=4404, reason="Machine virtuelle introuvable.")
        return

    client_ip = websocket.client.host if websocket.client else "unknown"
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="vm.console.spice.open",
        target=f"{vm.name} ({vm.id})",
        outcome="success",
        client_ip=client_ip,
    )
    await services.console_proxy.proxy_spice(websocket, vm)


@router.websocket("/ws/vms/{vm_id}/serial")
async def ws_vm_serial(websocket: WebSocket, vm_id: str) -> None:
    services = websocket.app.state.services
    store = websocket.app.state.auth_store
    user = authenticate_websocket(websocket, store, min_role="operator", vm_id=vm_id)
    if user is None:
        await websocket.close(code=4403, reason="Authentification ou rôle operator requis.")
        return

    try:
        vm = await services.libvirt_service.get_vm(vm_id)
    except Exception:
        await websocket.close(code=4404, reason="Machine virtuelle introuvable.")
        return

    client_ip = websocket.client.host if websocket.client else "unknown"
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="vm.console.serial.open",
        target=f"{vm.name} ({vm.id})",
        outcome="success",
        client_ip=client_ip,
    )
    await services.console_proxy.proxy_serial(websocket, vm)
