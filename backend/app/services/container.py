"""Service container holding initialized infrastructure adapters."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Request

from app.core.config import Settings
from app.services.console_proxy import ConsoleProxyService
from app.services.container_updates_service import ContainerUpdatesService
from app.services.docker_service import DockerService
from app.services.fstab_service import FstabMountService
from app.services.host_service import HostMetricsService
from app.services.libvirt_service import LibvirtService
from app.services.mock_provider import MockInfrastructureState
from app.services.ntfy_service import NtfyService
from app.services.sfr_box_service import SfrBoxService
from app.services.smart_scheduler import SmartSchedulerService
from app.services.smart_service import SmartService
from app.services.telemetry_hub import TelemetryHub
from app.services.theme_store_service import ThemeStoreService
from app.services.tmpfs_service import TmpfsService
from app.services.ui_settings_service import UiSettingsService
from app.services.upnp_service import UpnpBoxService
from app.services.workflow_service import WorkflowService


@dataclass
class ServiceContainer:
    settings: Settings
    mock_state: MockInfrastructureState | None
    ui_settings_service: UiSettingsService
    theme_store_service: ThemeStoreService
    upnp_service: UpnpBoxService
    sfr_box_service: SfrBoxService
    host_service: HostMetricsService
    fstab_service: FstabMountService
    smart_service: SmartService
    smart_scheduler: SmartSchedulerService
    tmpfs_service: TmpfsService
    libvirt_service: LibvirtService
    docker_service: DockerService
    ntfy_service: NtfyService
    container_updates_service: ContainerUpdatesService
    workflow_service: WorkflowService
    console_proxy: ConsoleProxyService
    telemetry_hub: TelemetryHub


def build_services(settings: Settings) -> ServiceContainer:
    mock_state = MockInfrastructureState(history_points=settings.network_history_points) if settings.mock_mode else None
    ui_settings_service = UiSettingsService(settings)
    theme_store_service = ThemeStoreService(settings, ui_settings_service)
    upnp_service = UpnpBoxService(settings)
    sfr_box_service = SfrBoxService(settings)
    host_service = HostMetricsService(settings, mock_state, upnp_service, sfr_box_service)
    fstab_service = FstabMountService(settings)
    smart_service = SmartService(settings, mock_state)
    smart_scheduler = SmartSchedulerService(settings, smart_service)
    tmpfs_service = TmpfsService(settings)
    libvirt_service = LibvirtService(settings, mock_state)
    docker_service = DockerService(settings, mock_state)
    ntfy_service = NtfyService(settings)
    container_updates_service = ContainerUpdatesService(settings, docker_service, ntfy_service)
    workflow_service = WorkflowService(
        settings=settings,
        ntfy_service=ntfy_service,
        docker_service=docker_service,
        libvirt_service=libvirt_service,
        smart_service=smart_service,
        host_service=host_service,
        container_updates_service=container_updates_service,
    )
    console_proxy = ConsoleProxyService(settings, libvirt_service)
    telemetry_hub = TelemetryHub(
        settings=settings,
        host_service=host_service,
        fstab_service=fstab_service,
        smart_service=smart_service,
        libvirt_service=libvirt_service,
        docker_service=docker_service,
        ui_settings_service=ui_settings_service,
        ntfy_service=ntfy_service,
        workflow_service=workflow_service,
    )
    workflow_service.set_on_workflow_executed(lambda: telemetry_hub.broadcast_now(force_inventory=True))
    return ServiceContainer(
        settings=settings,
        mock_state=mock_state,
        ui_settings_service=ui_settings_service,
        theme_store_service=theme_store_service,
        upnp_service=upnp_service,
        sfr_box_service=sfr_box_service,
        host_service=host_service,
        fstab_service=fstab_service,
        smart_service=smart_service,
        smart_scheduler=smart_scheduler,
        tmpfs_service=tmpfs_service,
        libvirt_service=libvirt_service,
        docker_service=docker_service,
        ntfy_service=ntfy_service,
        container_updates_service=container_updates_service,
        workflow_service=workflow_service,
        console_proxy=console_proxy,
        telemetry_hub=telemetry_hub,
    )


def get_services(request: Request) -> ServiceContainer:
    return request.app.state.services
