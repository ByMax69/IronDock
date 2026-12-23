"""Pydantic v2 models matching the LLD REST and WebSocket contracts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

UnifiedStatus = Literal["UP", "DOWN", "PAUSED", "UNKNOWN"]
SmartStatus = Literal["PASSED", "FAILED", "UNKNOWN"]
AlertLevel = Literal["ok", "warning", "critical"]
RoleType = Literal["admin", "operator", "viewer"]


# --- Auth ---
class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class UserProfile(BaseModel):
    username: str
    role: RoleType
    display_name: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserProfile


class WsTicketResponse(BaseModel):
    ticket: str
    expires_in: int


# --- Host & Network ---
class FilesystemUsage(BaseModel):
    mountpoint: str
    device: str
    fstype: str
    total_bytes: int
    used_bytes: int
    free_bytes: int
    percent: float


class NetworkSample(BaseModel):
    timestamp: str
    rx_bytes_per_sec: float
    tx_bytes_per_sec: float


class NetworkInterfaceStats(BaseModel):
    name: str
    is_up: bool
    speed_mbps: int | None = None
    rx_bytes_per_sec: float
    tx_bytes_per_sec: float
    rx_total_bytes: int
    tx_total_bytes: int
    history: list[NetworkSample] = Field(default_factory=list)


class NetworkSnapshot(BaseModel):
    collected_at: str
    total_rx_bytes_per_sec: float
    total_tx_bytes_per_sec: float
    total_history: list[NetworkSample] = Field(default_factory=list)
    interfaces: list[NetworkInterfaceStats] = Field(default_factory=list)


class ResourceCounters(BaseModel):
    vms_total: int = 0
    vms_up: int = 0
    vms_down: int = 0
    containers_total: int = 0
    containers_up: int = 0
    containers_down: int = 0


class HostAlert(BaseModel):
    id: str
    severity: Literal["warning", "critical", "info"]
    source: Literal["smart", "host", "libvirt", "docker"]
    title: str
    message: str


class HostSummary(BaseModel):
    hostname: str
    os_name: str
    kernel: str
    uptime_seconds: int
    collected_at: str
    cpu_percent: float
    cpu_cores: int
    load_avg: list[float]
    mem_total_bytes: int
    mem_used_bytes: int
    mem_available_bytes: int
    mem_percent: float
    swap_total_bytes: int = 0
    swap_used_bytes: int = 0
    filesystems: list[FilesystemUsage] = Field(default_factory=list)
    counters: ResourceCounters = Field(default_factory=ResourceCounters)


# --- SMART ---
class SmartDiskInfo(BaseModel):
    device: str
    model: str
    serial: str
    protocol: str
    capacity_bytes: int | None = None
    smart_status: SmartStatus = "UNKNOWN"
    temperature_c: int | None = None
    wear_level_pct: int | None = None
    power_on_hours: int | None = None
    reallocated_sectors: int | None = None
    alert_level: AlertLevel = "ok"
    alerts: list[str] = Field(default_factory=list)


class SmartResponse(BaseModel):
    available: bool
    collected_at: str
    message: str | None = None
    disks: list[SmartDiskInfo] = Field(default_factory=list)


# --- Virtual Machines (libvirt/KVM) ---
class VmConsoleCapabilities(BaseModel):
    vnc_available: bool = False
    spice_available: bool = False
    serial_available: bool = False
    vnc_port: int | None = None
    vnc_host: str | None = None
    vnc_socket: str | None = None


class VmInfo(BaseModel):
    id: str
    name: str
    status: UnifiedStatus
    raw_state: str
    vcpus: int
    memory_mb: int
    memory_used_mb: int | None = None
    cpu_percent: float | None = None
    ip_addresses: list[str] = Field(default_factory=list)
    autostart: bool = False
    os_variant: str | None = None
    tags: list[str] = Field(default_factory=list)
    console: VmConsoleCapabilities = Field(default_factory=VmConsoleCapabilities)


class VmListResponse(BaseModel):
    available: bool
    libvirt_uri: str
    message: str | None = None
    items: list[VmInfo] = Field(default_factory=list)


class VmActionRequest(BaseModel):
    action: Literal["start", "shutdown", "destroy", "reboot", "reset"]


class VmActionResponse(BaseModel):
    status: str
    action: str
    vm: VmInfo
    message: str


class VmConsoleInfoResponse(BaseModel):
    vm_id: str
    vm_name: str
    vm_status: UnifiedStatus
    console: VmConsoleCapabilities
    vnc_ws_path: str
    serial_ws_path: str


# --- Docker Containers ---
class ContainerPort(BaseModel):
    private_port: int
    public_port: int | None = None
    protocol: str = "tcp"
    host_ip: str | None = None


class ContainerInfo(BaseModel):
    id: str
    short_id: str
    name: str
    image: str
    status: UnifiedStatus
    raw_state: str
    state_detail: str
    created_at: str
    ports: list[ContainerPort] = Field(default_factory=list)
    cpu_percent: float | None = None
    mem_used_bytes: int | None = None
    mem_limit_bytes: int | None = None
    labels: dict[str, str] = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list)


class ContainerListResponse(BaseModel):
    available: bool
    docker_host: str
    message: str | None = None
    items: list[ContainerInfo] = Field(default_factory=list)


class ContainerActionRequest(BaseModel):
    action: Literal["start", "stop", "restart"]


class ContainerActionResponse(BaseModel):
    status: str
    action: str
    container: ContainerInfo
    message: str


class ContainerLogsResponse(BaseModel):
    container_id: str
    container_name: str
    lines: list[str]


# --- Unified Search & Health ---
class SearchResultItem(BaseModel):
    resource_type: Literal["vm", "container"]
    id: str
    short_id: str
    name: str
    status: UnifiedStatus
    subtitle: str
    tags: list[str] = Field(default_factory=list)
    meta: dict[str, str | int | float | None] = Field(default_factory=dict)


class SearchResponse(BaseModel):
    query: str
    total: int
    items: list[SearchResultItem]


class ConnectorHealth(BaseModel):
    docker: bool
    libvirt: bool
    smart: bool
    mock_mode: bool


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    connectors: ConnectorHealth
