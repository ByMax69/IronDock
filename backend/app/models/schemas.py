"""Pydantic v2 models matching the LLD REST and WebSocket contracts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

UnifiedStatus = Literal["UP", "DOWN", "PAUSED", "UNKNOWN"]
SmartStatus = Literal["PASSED", "FAILED", "UNKNOWN"]
AlertLevel = Literal["ok", "warning", "critical"]
RoleType = Literal["admin", "operator", "viewer"]


# --- Auth ---
AuthMethod = Literal["local", "linux"]


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    auth_method: AuthMethod = "local"


class AuthProvidersResponse(BaseModel):
    local_enabled: bool
    linux_enabled: bool
    keycloak_enabled: bool
    keycloak_display_name: str = "Keycloak SSO"
    default_method: AuthMethod = "local"
    mock_mode: bool = False


class AuthSettingsResponse(BaseModel):
    local_enabled: bool
    linux_enabled: bool
    linux_shadow_readable: bool = False
    linux_min_uid: int = 1000
    linux_allow_root: bool = False
    linux_admin_groups: str = "sudo,wheel,irondock-admin"
    linux_operator_groups: str = "docker,libvirt,irondock-operator"
    linux_viewer_groups: str = "users,irondock-viewer"
    keycloak_enabled: bool
    keycloak_url: str = ""
    keycloak_realm: str = ""
    keycloak_client_id: str = "irondock"
    keycloak_redirect_uri: str = ""
    keycloak_client_secret_set: bool = False
    keycloak_display_name: str = "Keycloak SSO"
    keycloak_admin_role: str = "irondock-admin"
    keycloak_operator_role: str = "irondock-operator"
    keycloak_viewer_role: str = "irondock-viewer"
    keycloak_default_role: Literal["none", "viewer", "operator"] = "none"
    keycloak_verify_ssl: bool = True


class AuthSettingsUpdateRequest(BaseModel):
    local_enabled: bool
    linux_enabled: bool
    linux_min_uid: int = Field(default=1000, ge=0, le=65534)
    linux_allow_root: bool = False
    linux_admin_groups: str = "sudo,wheel,irondock-admin"
    linux_operator_groups: str = "docker,libvirt,irondock-operator"
    linux_viewer_groups: str = "users,irondock-viewer"
    keycloak_enabled: bool
    keycloak_url: str = ""
    keycloak_realm: str = ""
    keycloak_client_id: str = "irondock"
    keycloak_redirect_uri: str = ""
    keycloak_client_secret: str | None = None
    clear_keycloak_secret: bool = False
    keycloak_display_name: str = "Keycloak SSO"
    keycloak_admin_role: str = "irondock-admin"
    keycloak_operator_role: str = "irondock-operator"
    keycloak_viewer_role: str = "irondock-viewer"
    keycloak_default_role: Literal["none", "viewer", "operator"] = "none"
    keycloak_verify_ssl: bool = True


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


MountHealthStatus = Literal["OK", "WARNING", "CRITICAL", "UNMOUNTED"]


class FstabMountInfo(BaseModel):
    mountpoint: str
    fstab_spec: str
    device: str
    fstype: str
    fstab_options: str = ""
    mount_options: str = ""
    in_fstab: bool = True
    is_mounted: bool = False
    read_only: bool = False
    status: MountHealthStatus = "OK"
    total_bytes: int | None = None
    used_bytes: int | None = None
    free_bytes: int | None = None
    percent: float | None = None
    alerts: list[str] = Field(default_factory=list)
    ignored: bool = False


class FstabMountsResponse(BaseModel):
    collected_at: str
    fstab_path: str
    fstab_available: bool
    total: int = 0
    mounted: int = 0
    unmounted: int = 0
    alerts_count: int = 0
    ignored_count: int = 0
    ignored_mounts: list[str] = Field(default_factory=list)
    items: list[FstabMountInfo] = Field(default_factory=list)


class MountIgnoreRequest(BaseModel):
    mountpoint: str = Field(min_length=1, max_length=256)


class NetworkSample(BaseModel):
    timestamp: str
    rx_bytes_per_sec: float
    tx_bytes_per_sec: float


class NetworkInterfaceStats(BaseModel):
    name: str
    display_name: str | None = None
    kind: Literal["physical", "bridge", "docker", "kvm", "containers", "wan", "other"] = "other"
    master: str | None = None
    is_up: bool
    speed_mbps: int | None = None
    rx_bytes_per_sec: float
    tx_bytes_per_sec: float
    rx_total_bytes: int
    tx_total_bytes: int
    history: list[NetworkSample] = Field(default_factory=list)


class UpnpBoxStatus(BaseModel):
    enabled: bool = True
    available: bool = False
    friendly_name: str | None = None
    location_url: str | None = None
    link_status: str | None = None
    max_downstream_mbps: int | None = None
    max_upstream_mbps: int | None = None
    rx_bytes_per_sec: float = 0.0
    tx_bytes_per_sec: float = 0.0
    rx_total_bytes: int = 0
    tx_total_bytes: int = 0
    message: str | None = None


class SfrBoxStatus(BaseModel):
    enabled: bool = False
    available: bool = False
    host: str = "192.168.1.1"
    product_id: str | None = None
    firmware: str | None = None
    net_infra: str | None = None  # "ftth", "dsl", "adsl", ...
    wan_status: str | None = None  # "up", "down"
    wan_ip: str | None = None
    wan_ipv6: str | None = None
    uptime_seconds: int | None = None
    temperature_c: float | None = None
    # DSL sync rates (from dsl.getInfo, in kbps)
    dsl_linemode: str | None = None
    dsl_rate_down_kbps: int | None = None
    dsl_rate_up_kbps: int | None = None
    dsl_noise_down_db: float | None = None
    dsl_noise_up_db: float | None = None
    # FTTH optical state (from ftth.getInfo)
    ftth_status: str | None = None
    ftth_wanfibre: str | None = None
    # Real-time upload/download throughput (from NB6VAC miniupnpd UPnP IGD or byte counters)
    throughput_source: Literal["upnp_igd", "dsl_sync", "none"] = "none"
    max_downstream_mbps: int | None = None
    max_upstream_mbps: int | None = None
    rx_bytes_per_sec: float = 0.0
    tx_bytes_per_sec: float = 0.0
    rx_total_bytes: int = 0
    tx_total_bytes: int = 0
    message: str | None = None


class NetworkSnapshot(BaseModel):
    collected_at: str
    total_rx_bytes_per_sec: float
    total_tx_bytes_per_sec: float
    total_rx_bytes: int = 0
    total_tx_bytes: int = 0
    total_interfaces: list[str] = Field(default_factory=list)
    containers_rx_bytes_per_sec: float = 0.0
    containers_tx_bytes_per_sec: float = 0.0
    upnp_box: UpnpBoxStatus | None = None
    sfr_box: SfrBoxStatus | None = None
    total_history: list[NetworkSample] = Field(default_factory=list)
    interfaces: list[NetworkInterfaceStats] = Field(default_factory=list)


class NetworkHistoryPoint(BaseModel):
    timestamp: str
    rx_bytes_per_sec: float
    tx_bytes_per_sec: float
    rx_peak_bytes_per_sec: float = 0.0
    tx_peak_bytes_per_sec: float = 0.0


class NetworkHistorySummary(BaseModel):
    avg_rx_bytes_per_sec: float = 0.0
    avg_tx_bytes_per_sec: float = 0.0
    peak_rx_bytes_per_sec: float = 0.0
    peak_tx_bytes_per_sec: float = 0.0
    total_rx_bytes: int = 0
    total_tx_bytes: int = 0


NetworkHistoryWindow = Literal["live", "1h", "6h", "24h", "48h", "7d", "14d", "30d"]


class NetworkHistoryResponse(BaseModel):
    window: NetworkHistoryWindow
    interface: str
    granularity_seconds: int
    retention_hours: int = 24
    retention_days: int = 1
    points: list[NetworkHistoryPoint] = Field(default_factory=list)
    summary: NetworkHistorySummary = Field(default_factory=NetworkHistorySummary)


class ResourceHistoryPoint(BaseModel):
    timestamp: str
    cpu_percent: float = 0.0
    cpu_peak_percent: float = 0.0
    ram_percent: float = 0.0
    ram_peak_percent: float = 0.0
    ram_used_bytes: int = 0
    ram_total_bytes: int = 0


class ResourceHistorySummary(BaseModel):
    avg_cpu_percent: float = 0.0
    peak_cpu_percent: float = 0.0
    avg_ram_percent: float = 0.0
    peak_ram_percent: float = 0.0
    ram_total_bytes: int = 0


class ResourceHistoryResponse(BaseModel):
    window: NetworkHistoryWindow
    granularity_seconds: int
    retention_hours: int = 24
    retention_days: int = 1
    points: list[ResourceHistoryPoint] = Field(default_factory=list)
    summary: ResourceHistorySummary = Field(default_factory=ResourceHistorySummary)


class TelemetrySettingsResponse(BaseModel):
    retention_hours: int = 24
    retention_days: int = 1
    ram_only: bool = False
    flush_interval_minutes: int = 60
    flush_on_shutdown: bool = True
    upnp_enabled: bool = True
    upnp_location_url: str = ""
    sfr_box_enabled: bool = False
    sfr_box_host: str = "192.168.1.1"
    sfr_box_username: str = "admin"
    sfr_box_password_set: bool = False
    last_disk_flush_at: str | None = None
    ram_points_count: int = 0
    dirty: bool = False
    upnp_status: UpnpBoxStatus | None = None
    sfr_box_status: SfrBoxStatus | None = None


class TelemetrySettingsUpdate(BaseModel):
    retention_hours: int = Field(default=24, ge=1, le=720)
    retention_days: int | None = Field(default=None, ge=1, le=30)
    ram_only: bool = False
    flush_interval_minutes: int = Field(default=60, ge=0, le=10080)
    flush_on_shutdown: bool = True
    upnp_enabled: bool = True
    upnp_location_url: str = ""
    sfr_box_enabled: bool = False
    sfr_box_host: str = "192.168.1.1"
    sfr_box_username: str = "admin"
    sfr_box_password: str | None = None
    clear_sfr_box_password: bool = False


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
    source: Literal["smart", "host", "fstab", "libvirt", "docker"]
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


SmartTestType = Literal["health_scan", "short", "long"]
SmartFrequency = Literal["hourly", "daily", "weekly", "custom"]


class SmartScheduleCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    device: str = Field(default="all", max_length=64)
    test_type: SmartTestType = "short"
    frequency: SmartFrequency = "daily"
    interval_minutes: int | None = Field(default=None, ge=15, le=43200)
    run_hour: int = Field(default=3, ge=0, le=23)
    run_minute: int = Field(default=0, ge=0, le=59)
    day_of_week: int | None = Field(default=None, ge=0, le=6)  # 0=Monday .. 6=Sunday
    enabled: bool = True


class SmartScheduleUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    device: str | None = Field(default=None, max_length=64)
    test_type: SmartTestType | None = None
    frequency: SmartFrequency | None = None
    interval_minutes: int | None = Field(default=None, ge=15, le=43200)
    run_hour: int | None = Field(default=None, ge=0, le=23)
    run_minute: int | None = Field(default=None, ge=0, le=59)
    day_of_week: int | None = Field(default=None, ge=0, le=6)
    enabled: bool | None = None


class SmartSchedule(BaseModel):
    id: str
    name: str
    device: str
    test_type: SmartTestType
    frequency: SmartFrequency
    interval_minutes: int | None = None
    run_hour: int = 3
    run_minute: int = 0
    day_of_week: int | None = None
    enabled: bool = True
    created_at: str
    last_run_at: str | None = None
    last_status: Literal["never", "success", "warning", "error"] = "never"
    last_summary: str | None = None
    next_run_at: str | None = None


class SmartRunRecord(BaseModel):
    id: str
    schedule_id: str | None = None
    schedule_name: str
    device: str
    test_type: SmartTestType
    started_at: str
    finished_at: str
    status: Literal["success", "warning", "error"]
    summary: str
    triggered_by: str = "scheduler"


class SmartScheduleListResponse(BaseModel):
    schedules: list[SmartSchedule] = Field(default_factory=list)
    recent_runs: list[SmartRunRecord] = Field(default_factory=list)


# --- RAM Disk (tmpfs) ---
class TmpfsMountInfo(BaseModel):
    name: str
    mountpoint: str
    size_bytes: int
    used_bytes: int
    free_bytes: int
    percent: float
    options: str
    managed: bool = True


class TmpfsCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=48, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]*$")
    size_mb: int = Field(ge=16, le=262144)
    mode: Literal["1777", "0755", "0750", "0700"] = "0755"
    noexec: bool = True
    nosuid: bool = True
    nodev: bool = True


class TmpfsListResponse(BaseModel):
    available: bool
    base_dir: str
    host_ram_total_bytes: int
    host_ram_available_bytes: int
    max_recommended_mb: int
    message: str | None = None
    items: list[TmpfsMountInfo] = Field(default_factory=list)


# --- Virtual Machines (libvirt/KVM) ---
class VmConsoleCapabilities(BaseModel):
    vnc_available: bool = False
    spice_available: bool = False
    serial_available: bool = False
    vnc_index: int | None = None
    vnc_port: int | None = None
    vnc_host: str | None = None
    vnc_socket: str | None = None
    vnc_password_required: bool = False
    spice_index: int | None = None
    spice_port: int | None = None
    spice_tls_port: int | None = None
    spice_host: str | None = None
    spice_socket: str | None = None
    spice_password_required: bool = False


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
    console_token: str
    token_expires_in: int = 60
    vnc_ws_path: str
    spice_ws_path: str
    serial_ws_path: str


class VmSnapshotInfo(BaseModel):
    name: str
    description: str = ""
    created_at: str
    state: str = "unknown"
    parent: str | None = None
    is_current: bool = False


class VmSnapshotListResponse(BaseModel):
    vm_id: str
    vm_name: str
    items: list[VmSnapshotInfo] = Field(default_factory=list)


class VmSnapshotCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]*$")
    description: str = Field(default="", max_length=256)
    disk_only: bool = False


class VmSnapshotActionResponse(BaseModel):
    status: str
    vm_id: str
    snapshot_name: str
    message: str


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
    traefik_urls: list[str] = Field(default_factory=list)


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
    build_id: str = ""
    connectors: ConnectorHealth


# --- Modular UI, Layout Order, Organizations, Themes, Git Theme Store & Shapes ---
LayoutPreset = Literal["classic", "control_plane"]
ShapeStyle = Literal["rectangle", "rounded", "pill", "sharp", "glass"]
DashboardSectionId = Literal["resources", "network", "mounts", "smart"]
NavSectionId = Literal["dashboard", "vms", "containers", "updates", "workflows", "storage"]

ThemeStylePreset = Literal[
    "none",
    "matrix",
    "apple",
    "debian",
    "suse",
    "fma",
    "dmc",
    "ff7_cloud",
    "ff7_sephiroth",
    "star_wars",
    "ocean",
]
ThemeEffectType = Literal[
    "none",
    "matrix_rain",
    "apple_glass",
    "fma_circle",
    "dmc_embers",
    "ff7_cloud",
    "ff7_sephiroth",
    "star_wars",
    "distro_watermark",
    "image_bg",
]
ThemeSoundPack = Literal["none", "ff7", "star_wars"]
ThemeEmblemPreset = Literal["none", "matrix", "fma", "dmc", "star_wars"]

_SAFE_ASSET_PATTERN = r"^(?:|[a-zA-Z0-9._-]{1,64}\.(?:png|webp|jpg|jpeg))$"


class ModulesConfig(BaseModel):
    vms: bool = True
    docker: bool = True
    network: bool = True
    storage_mounts: bool = True
    smart: bool = True
    tmpfs: bool = True
    workflows: bool = True
    container_updates: bool = True


class CustomThemeDefinition(BaseModel):
    id: str = Field(min_length=2, max_length=32, pattern=r"^[a-z0-9][a-z0-9_-]{1,31}$")
    name: str = Field(min_length=2, max_length=60)
    description: str = Field(default="", max_length=240)
    author: str = Field(default="", max_length=64)
    version: str = Field(default="1.0.0", max_length=24)
    category: str = Field(default="Personnalisé", max_length=40)
    base_mode: Literal["dark", "light"] = "dark"
    primary: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    accent: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    surface: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    card: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    masthead: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    sidebar: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    border: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    monospace: bool = False
    matrix_rain: bool = False
    style_preset: ThemeStylePreset = "none"
    effect: ThemeEffectType = "none"
    sound_pack: ThemeSoundPack = "none"
    emblem_preset: ThemeEmblemPreset = "none"
    emblem_asset: str = Field(default="", pattern=_SAFE_ASSET_PATTERN)
    background_asset: str = Field(default="", pattern=_SAFE_ASSET_PATTERN)
    watermark_asset: str = Field(default="", pattern=_SAFE_ASSET_PATTERN)
    source: Literal["custom", "store", "json"] = "custom"


class UiSettings(BaseModel):
    modules: ModulesConfig = Field(default_factory=ModulesConfig)
    dashboard_order: list[DashboardSectionId] = Field(
        default_factory=lambda: ["resources", "network", "mounts", "smart"]
    )
    nav_order: list[NavSectionId] = Field(
        default_factory=lambda: ["dashboard", "vms", "containers", "updates", "workflows", "storage"]
    )
    theme_id: str = Field(default="default", min_length=2, max_length=32, pattern=r"^[a-z0-9][a-z0-9_-]{1,31}$")
    layout_preset: LayoutPreset = "classic"
    shape_style: ShapeStyle = "rectangle"
    matrix_rain_enabled: bool = True
    theme_store_repo_url: str = Field(default="https://github.com/ByMax69/IronDock", max_length=256)
    theme_store_branch: str = Field(default="main", min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._/-]{1,64}$")
    custom_themes: list[CustomThemeDefinition] = Field(default_factory=list, max_length=32)


class ThemeStorePreview(BaseModel):
    bg: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    card: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    primary: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    accent: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    border: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")


class ThemeStoreItem(BaseModel):
    id: str = Field(min_length=2, max_length=32, pattern=r"^[a-z0-9][a-z0-9_-]{1,31}$")
    name: str = Field(min_length=2, max_length=60)
    description: str = Field(default="", max_length=240)
    author: str = Field(default="", max_length=64)
    version: str = Field(default="1.0.0", max_length=24)
    category: str = Field(default="Communauté", max_length=40)
    base_mode: Literal["dark", "light"] = "dark"
    manifest_path: str = Field(min_length=3, max_length=128)
    assets_path: str = Field(default="", max_length=128)
    has_sound: bool = False
    has_animation: bool = False
    installed: bool = False
    preview: ThemeStorePreview


class ThemeStoreCatalogResponse(BaseModel):
    store_name: str = "IronDock Theme Store"
    description: str = ""
    repo_url: str
    branch: str
    source_used: Literal["git", "local"]
    resolved_catalog_url: str
    warning: str | None = None
    items: list[ThemeStoreItem] = Field(default_factory=list)


class ThemeStoreConfigUpdate(BaseModel):
    repo_url: str = Field(default="https://github.com/ByMax69/IronDock", max_length=256)
    branch: str = Field(default="main", min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._/-]{1,64}$")


class ThemeImportRequest(BaseModel):
    store_theme_id: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9_-]{1,31}$")
    repo_url: str | None = Field(default=None, max_length=256)
    branch: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._/-]{1,64}$")
    source: Literal["auto", "git", "local"] = "auto"
    activate: bool = True
    theme_definition: CustomThemeDefinition | None = None


# --- NTFY Push Notifications & Incoming Alert Listener ---
NtfyPriority = Literal["min", "low", "default", "high", "urgent"]
NtfyAuthMode = Literal["none", "token", "basic"]


class NtfyListenerStatus(BaseModel):
    enabled: bool = False
    connected: bool = False
    topic: str = ""
    topics: list[str] = Field(default_factory=list)
    last_event_at: str | None = None
    last_event_summary: str | None = None
    last_match_result: str | None = None
    last_error: str | None = None
    events_received: int = 0


class NtfyTopicRoutes(BaseModel):
    host: str = Field(default="", max_length=64)
    smart: str = Field(default="", max_length=64)
    fstab: str = Field(default="", max_length=64)
    connectors: str = Field(default="", max_length=64)
    container_updates: str = Field(default="", max_length=64)
    workflows: str = Field(default="", max_length=64)


class NtfySettings(BaseModel):
    enabled: bool = False
    server_url: str = Field(default="https://ntfy.sh", max_length=256)
    topic: str = Field(default="", max_length=64)
    topics: list[str] = Field(default_factory=list, max_length=20)
    auth_mode: NtfyAuthMode = "none"
    username: str = Field(default="", max_length=128)
    token_set: bool = False
    password_set: bool = False
    priority: NtfyPriority = "default"
    verify_ssl: bool = True
    notify_on_alerts: bool = True
    notify_on_host_alerts: bool = True
    notify_on_smart_alerts: bool = True
    notify_on_fstab_alerts: bool = True
    notify_on_connector_alerts: bool = True
    notify_on_container_updates: bool = True
    notify_on_workflow_runs: bool = False
    topic_routes: NtfyTopicRoutes = Field(default_factory=NtfyTopicRoutes)
    incoming_enabled: bool = False
    incoming_topic: str = Field(default="", max_length=64)
    incoming_topics: list[str] = Field(default_factory=list, max_length=20)
    incoming_secret_set: bool = False
    incoming_topic_secrets_set: list[str] = Field(default_factory=list)
    listener_status: NtfyListenerStatus = Field(default_factory=NtfyListenerStatus)


class NtfySettingsUpdate(BaseModel):
    enabled: bool = False
    server_url: str = Field(default="https://ntfy.sh", max_length=256)
    topic: str = Field(default="", max_length=64)
    topics: list[str] | None = Field(default=None, max_length=20)
    auth_mode: NtfyAuthMode = "none"
    username: str = Field(default="", max_length=128)
    token: str | None = Field(default=None, max_length=512)
    clear_token: bool = False
    password: str | None = Field(default=None, max_length=256)
    clear_password: bool = False
    priority: NtfyPriority = "default"
    verify_ssl: bool = True
    notify_on_alerts: bool = True
    notify_on_host_alerts: bool | None = None
    notify_on_smart_alerts: bool | None = None
    notify_on_fstab_alerts: bool | None = None
    notify_on_connector_alerts: bool | None = None
    notify_on_container_updates: bool = True
    notify_on_workflow_runs: bool = False
    topic_routes: NtfyTopicRoutes | None = None
    incoming_enabled: bool = False
    incoming_topic: str = Field(default="", max_length=64)
    incoming_topics: list[str] | None = Field(default=None, max_length=20)
    incoming_secret: str | None = Field(default=None, max_length=256)
    clear_incoming_secret: bool = False
    incoming_topic_secrets: dict[str, str] | None = None
    clear_incoming_topic_secrets: list[str] = Field(default_factory=list, max_length=40)


class NtfyTestRequest(BaseModel):
    title: str = Field(default="IronDock — Test NTFY", max_length=120)
    message: str = Field(
        default="Notification de test envoyée avec succès depuis IronDock.",
        max_length=512,
    )
    priority: NtfyPriority | None = None
    topic: str | None = Field(default=None, max_length=64)


class NtfyTestResponse(BaseModel):
    status: Literal["ok", "error"]
    message: str
    topic: str = ""
    topics: list[str] = Field(default_factory=list)
    server_url: str = ""


# --- Workflows Automation Module ---
WorkflowTriggerType = Literal["manual", "ntfy", "alert"]
WorkflowActionType = Literal[
    "container_action",
    "vm_action",
    "vm_snapshot",
    "smart_refresh",
    "telemetry_flush",
    "check_container_updates",
    "ntfy_notify",
]


NtfyNotificationState = Literal["any", "down", "up"]


class WorkflowTrigger(BaseModel):
    type: WorkflowTriggerType = "manual"
    ntfy_topic: str = Field(default="", max_length=64)
    ntfy_state: NtfyNotificationState = "any"
    match_text: str = Field(default="", max_length=128)
    match_tag: str = Field(default="", max_length=64)
    alert_source: Literal["any", "smart", "host", "fstab", "libvirt", "docker"] = "any"
    alert_severity: Literal["any", "warning", "critical"] = "critical"


class WorkflowStep(BaseModel):
    action_type: WorkflowActionType
    target: str = Field(default="", max_length=128)
    params: dict[str, str | int | float | bool] = Field(default_factory=dict)


class WorkflowDefinition(BaseModel):
    id: str
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=240)
    enabled: bool = True
    trigger: WorkflowTrigger = Field(default_factory=WorkflowTrigger)
    steps: list[WorkflowStep] = Field(min_length=1, max_length=10)
    retry_count: int = Field(default=0, ge=0, le=10)
    retry_delay_seconds: int = Field(default=30, ge=0, le=3600)
    created_at: str
    last_run_at: str | None = None
    last_status: Literal["never", "success", "error"] = "never"
    last_summary: str | None = None
    run_count: int = 0


class WorkflowCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str = Field(default="", max_length=240)
    enabled: bool = True
    trigger: WorkflowTrigger = Field(default_factory=WorkflowTrigger)
    steps: list[WorkflowStep] = Field(min_length=1, max_length=10)
    retry_count: int = Field(default=0, ge=0, le=10)
    retry_delay_seconds: int = Field(default=30, ge=0, le=3600)


class WorkflowUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    description: str | None = Field(default=None, max_length=240)
    enabled: bool | None = None
    trigger: WorkflowTrigger | None = None
    steps: list[WorkflowStep] | None = Field(default=None, min_length=1, max_length=10)
    retry_count: int | None = Field(default=None, ge=0, le=10)
    retry_delay_seconds: int | None = Field(default=None, ge=0, le=3600)


class WorkflowStepResult(BaseModel):
    step_index: int
    action_type: WorkflowActionType
    target: str = ""
    status: Literal["success", "error"]
    message: str


class WorkflowRunRecord(BaseModel):
    id: str
    workflow_id: str
    workflow_name: str
    triggered_by: str
    trigger_detail: str = ""
    started_at: str
    finished_at: str
    status: Literal["success", "error"]
    attempts: int = 1
    summary: str
    step_results: list[WorkflowStepResult] = Field(default_factory=list)


class WorkflowListResponse(BaseModel):
    workflows: list[WorkflowDefinition] = Field(default_factory=list)
    recent_runs: list[WorkflowRunRecord] = Field(default_factory=list)
    ntfy_listener: NtfyListenerStatus = Field(default_factory=NtfyListenerStatus)


class NtfyIncomingEvent(BaseModel):
    topic: str = Field(default="", max_length=64)
    title: str = Field(default="", max_length=200)
    message: str = Field(default="", max_length=2048)
    tags: list[str] = Field(default_factory=list, max_length=16)
    priority: int | str | None = None


class NtfyIngestResponse(BaseModel):
    status: Literal["ok", "ignored"]
    matched_workflows: int
    runs: list[WorkflowRunRecord] = Field(default_factory=list)
    message: str


class NtfyTopicNotificationSample(BaseModel):
    topic: str
    title: str = ""
    message: str = ""
    suggested_keyword: str = ""
    tags: list[str] = Field(default_factory=list)
    state: Literal["up", "down", "unknown"] = "unknown"
    timestamp: str | None = None


class NtfyTopicSamplesResponse(BaseModel):
    topic: str
    source: Literal["ntfy_server", "local_cache", "mock"]
    items: list[NtfyTopicNotificationSample] = Field(default_factory=list)
    total_available: int = 0
    limit: int = 150
    has_more: bool = False
    warning: str | None = None


# --- Container Image Updates Module ---
ContainerUpdateStatus = Literal["up_to_date", "update_available", "local_only", "error"]


class ContainerUpdateItem(BaseModel):
    container_id: str
    short_id: str
    container_name: str
    container_status: UnifiedStatus
    image: str
    registry: str
    repository: str
    tag: str
    local_digest: str | None = None
    remote_digest: str | None = None
    status: ContainerUpdateStatus
    message: str = ""
    checked_at: str


class ContainerUpdatesResponse(BaseModel):
    checked_at: str | None = None
    checking: bool = False
    total: int = 0
    updates_available: int = 0
    up_to_date: int = 0
    local_only: int = 0
    errors: int = 0
    items: list[ContainerUpdateItem] = Field(default_factory=list)


class ContainerUpdateCheckRequest(BaseModel):
    container_id: str | None = Field(default=None, max_length=128)
    notify_ntfy: bool = True
