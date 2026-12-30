"""Background real-time telemetry hub broadcasting snapshots to WebSocket subscribers."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from fastapi import WebSocket

from app.core.config import Settings
from app.models.schemas import (
    ContainerListResponse,
    FstabMountsResponse,
    HostAlert,
    HostSummary,
    NetworkSnapshot,
    ResourceCounters,
    SmartResponse,
    VmListResponse,
)
from app.services.docker_service import DockerService
from app.services.fstab_service import FstabMountService
from app.services.host_service import HostMetricsService
from app.services.libvirt_service import LibvirtService
from app.services.smart_service import SmartService
from app.services.ui_settings_service import UiSettingsService

logger = logging.getLogger("irondock.hub")


class TelemetryHub:
    """Periodically collects host/network/SMART/mounts/VMs/Docker state and pushes to WS clients."""

    def __init__(
        self,
        *,
        settings: Settings,
        host_service: HostMetricsService,
        fstab_service: FstabMountService,
        smart_service: SmartService,
        libvirt_service: LibvirtService,
        docker_service: DockerService,
        ui_settings_service: UiSettingsService | None = None,
        ntfy_service: Any = None,
        workflow_service: Any = None,
    ) -> None:
        self.settings = settings
        self.host_service = host_service
        self.fstab_service = fstab_service
        self.smart_service = smart_service
        self.libvirt_service = libvirt_service
        self.docker_service = docker_service
        self.ui_settings_service = ui_settings_service
        self.ntfy_service = ntfy_service
        self.workflow_service = workflow_service

        self._clients: set[WebSocket] = set()
        self._task: asyncio.Task[None] | None = None
        self._last_inventory_ts: float = 0.0
        self._latest_vms: VmListResponse | None = None
        self._latest_containers: ContainerListResponse | None = None
        self._latest_smart: SmartResponse | None = None
        self._latest_mounts: FstabMountsResponse | None = None
        self._latest_network: NetworkSnapshot | None = None
        self._latest_host: HostSummary | None = None

    async def start(self) -> None:
        if self._task is None or self._task.done():
            await self.refresh_all(force_inventory=True)
            self._task = asyncio.create_task(self._loop(), name="irondock-telemetry-hub")

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None

    async def register(self, websocket: WebSocket) -> None:
        self._clients.add(websocket)
        payload = self.build_snapshot_payload()
        if payload:
            try:
                await websocket.send_json(payload)
            except Exception:
                self._clients.discard(websocket)

    def unregister(self, websocket: WebSocket) -> None:
        self._clients.discard(websocket)

    def _enabled_modules(self):
        if self.ui_settings_service:
            return self.ui_settings_service.get_settings().modules
        from app.models.schemas import ModulesConfig

        return ModulesConfig()

    def _compute_alerts(self) -> list[HostAlert]:
        mods = self._enabled_modules()
        alerts: list[HostAlert] = []
        if mods.smart and self._latest_smart:
            for disk in self._latest_smart.disks:
                if disk.alert_level in {"warning", "critical"}:
                    alerts.append(
                        HostAlert(
                            id=f"smart-{disk.device}",
                            severity=disk.alert_level,
                            source="smart",
                            title=f"Disque {disk.device} ({disk.model})",
                            message="; ".join(disk.alerts) or f"Statut SMART {disk.smart_status}",
                        )
                    )
        if mods.storage_mounts and self._latest_mounts:
            for m in self._latest_mounts.items:
                if m.ignored:
                    continue
                if m.status in {"UNMOUNTED", "CRITICAL", "WARNING"}:
                    alerts.append(
                        HostAlert(
                            id=f"mount-{m.mountpoint}",
                            severity="critical" if m.status in {"UNMOUNTED", "CRITICAL"} else "warning",
                            source="fstab",
                            title=f"Montage {m.mountpoint} ({m.device})",
                            message="; ".join(m.alerts) or f"Statut montage {m.status}",
                        )
                    )
        if self._latest_host:
            if self._latest_host.cpu_percent >= 90:
                alerts.append(
                    HostAlert(
                        id="host-cpu",
                        severity="critical",
                        source="host",
                        title="Saturation CPU hôte",
                        message=f"Utilisation CPU à {self._latest_host.cpu_percent}%",
                    )
                )
            if self._latest_host.mem_percent >= 90:
                alerts.append(
                    HostAlert(
                        id="host-ram",
                        severity="critical",
                        source="host",
                        title="Mémoire vive hôte critique",
                        message=f"RAM utilisée à {self._latest_host.mem_percent}%",
                    )
                )
        if mods.vms and self._latest_vms and not self._latest_vms.available:
            alerts.append(
                HostAlert(
                    id="libvirt-offline",
                    severity="warning",
                    source="libvirt",
                    title="Connecteur libvirt indisponible",
                    message=self._latest_vms.message or "Vérifiez le montage /var/run/libvirt/libvirt-sock.",
                )
            )
        if mods.docker and self._latest_containers and not self._latest_containers.available:
            alerts.append(
                HostAlert(
                    id="docker-offline",
                    severity="warning",
                    source="docker",
                    title="Connecteur Docker indisponible",
                    message=self._latest_containers.message or "Vérifiez le montage /var/run/docker.sock.",
                )
            )
        return alerts

    async def refresh_all(self, force_inventory: bool = False) -> None:
        mods = self._enabled_modules()
        now = time.monotonic()
        need_inventory = (
            force_inventory
            or (mods.vms and self._latest_vms is None)
            or (mods.docker and self._latest_containers is None)
            or (now - self._last_inventory_ts) >= self.settings.inventory_refresh_interval_seconds
        )
        if need_inventory:
            async def _noop():
                return None

            vms, containers, smart, mounts = await asyncio.gather(
                self.libvirt_service.list_vms() if mods.vms else _noop(),
                self.docker_service.list_containers(include_stats=True) if mods.docker else _noop(),
                self.smart_service.get_smart_data(force_refresh=False) if mods.smart else _noop(),
                asyncio.to_thread(self.fstab_service.collect_mounts) if mods.storage_mounts else _noop(),
            )
            self._latest_vms = vms
            self._latest_containers = containers
            self._latest_smart = smart
            self._latest_mounts = mounts
            self._last_inventory_ts = now

        counters = ResourceCounters(
            vms_total=len(self._latest_vms.items) if self._latest_vms else 0,
            vms_up=sum(1 for v in (self._latest_vms.items if self._latest_vms else []) if v.status == "UP"),
            vms_down=sum(1 for v in (self._latest_vms.items if self._latest_vms else []) if v.status != "UP"),
            containers_total=len(self._latest_containers.items) if self._latest_containers else 0,
            containers_up=sum(
                1 for c in (self._latest_containers.items if self._latest_containers else []) if c.status == "UP"
            ),
            containers_down=sum(
                1 for c in (self._latest_containers.items if self._latest_containers else []) if c.status != "UP"
            ),
        )
        self._latest_network = await asyncio.to_thread(self.host_service.collect_network)
        self._latest_host = await asyncio.to_thread(self.host_service.collect_host_summary, counters)

        if self.settings.irondock_env != "test":
            alerts = self._compute_alerts()
            if alerts:
                if self.ntfy_service is not None:
                    try:
                        await self.ntfy_service.notify_alerts(alerts)
                    except Exception as exc:
                        logger.debug("NTFY alert dispatch skipped: %s", exc)
                if self.workflow_service is not None and mods.workflows:
                    try:
                        await self.workflow_service.handle_alerts(alerts)
                    except Exception as exc:
                        logger.debug("Workflow alert dispatch skipped: %s", exc)

    def build_snapshot_payload(self) -> dict[str, Any] | None:
        if not self._latest_host or not self._latest_network:
            return None
        return {
            "type": "telemetry",
            "host": self._latest_host.model_dump(),
            "network": self._latest_network.model_dump(),
            "smart": self._latest_smart.model_dump() if self._latest_smart else None,
            "mounts": self._latest_mounts.model_dump() if self._latest_mounts else None,
            "vms": self._latest_vms.model_dump() if self._latest_vms else None,
            "containers": self._latest_containers.model_dump() if self._latest_containers else None,
            "alerts": [a.model_dump() for a in self._compute_alerts()],
        }

    async def broadcast_now(self, force_inventory: bool = True) -> None:
        await self.refresh_all(force_inventory=force_inventory)
        await self._broadcast()

    async def _broadcast(self) -> None:
        if not self._clients:
            return
        payload = self.build_snapshot_payload()
        if not payload:
            return
        dead: list[WebSocket] = []
        for ws in list(self._clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self._clients.discard(ws)

    async def _loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(self.settings.telemetry_interval_seconds)
                await self.refresh_all(force_inventory=False)
                await self._broadcast()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.exception("Telemetry hub loop error: %s", exc)
                await asyncio.sleep(2.0)
