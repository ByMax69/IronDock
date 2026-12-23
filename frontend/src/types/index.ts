export type UnifiedStatus = "UP" | "DOWN" | "PAUSED" | "UNKNOWN";
export type SmartStatus = "PASSED" | "FAILED" | "UNKNOWN";
export type AlertLevel = "ok" | "warning" | "critical";
export type RoleType = "admin" | "operator" | "viewer";

export interface UserProfile {
  username: string;
  role: RoleType;
  display_name: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: UserProfile;
}

export interface FilesystemUsage {
  mountpoint: string;
  device: string;
  fstype: string;
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
  percent: number;
}

export interface NetworkSample {
  timestamp: string;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
}

export interface NetworkInterfaceStats {
  name: string;
  is_up: boolean;
  speed_mbps: number | null;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
  rx_total_bytes: number;
  tx_total_bytes: number;
  history: NetworkSample[];
}

export interface NetworkSnapshot {
  collected_at: string;
  total_rx_bytes_per_sec: number;
  total_tx_bytes_per_sec: number;
  total_history: NetworkSample[];
  interfaces: NetworkInterfaceStats[];
}

export interface ResourceCounters {
  vms_total: number;
  vms_up: number;
  vms_down: number;
  containers_total: number;
  containers_up: number;
  containers_down: number;
}

export interface HostAlert {
  id: string;
  severity: "warning" | "critical" | "info";
  source: "smart" | "host" | "libvirt" | "docker";
  title: string;
  message: string;
}

export interface HostSummary {
  hostname: string;
  os_name: string;
  kernel: string;
  uptime_seconds: number;
  collected_at: string;
  cpu_percent: number;
  cpu_cores: number;
  load_avg: number[];
  mem_total_bytes: number;
  mem_used_bytes: number;
  mem_available_bytes: number;
  mem_percent: number;
  swap_total_bytes: number;
  swap_used_bytes: number;
  filesystems: FilesystemUsage[];
  counters: ResourceCounters;
}

export interface SmartDiskInfo {
  device: string;
  model: string;
  serial: string;
  protocol: string;
  capacity_bytes: number | null;
  smart_status: SmartStatus;
  temperature_c: number | null;
  wear_level_pct: number | null;
  power_on_hours: number | null;
  reallocated_sectors: number | null;
  alert_level: AlertLevel;
  alerts: string[];
}

export interface SmartResponse {
  available: boolean;
  collected_at: string;
  message?: string | null;
  disks: SmartDiskInfo[];
}

export interface VmConsoleCapabilities {
  vnc_available: boolean;
  spice_available: boolean;
  serial_available: boolean;
  vnc_port?: number | null;
  vnc_host?: string | null;
  vnc_socket?: string | null;
}

export interface VmInfo {
  id: string;
  name: string;
  status: UnifiedStatus;
  raw_state: string;
  vcpus: number;
  memory_mb: number;
  memory_used_mb?: number | null;
  cpu_percent?: number | null;
  ip_addresses: string[];
  autostart: boolean;
  os_variant?: string | null;
  tags: string[];
  console: VmConsoleCapabilities;
}

export interface VmListResponse {
  available: boolean;
  libvirt_uri: string;
  message?: string | null;
  items: VmInfo[];
}

export interface ContainerPort {
  private_port: number;
  public_port?: number | null;
  protocol: string;
  host_ip?: string | null;
}

export interface ContainerInfo {
  id: string;
  short_id: string;
  name: string;
  image: string;
  status: UnifiedStatus;
  raw_state: string;
  state_detail: string;
  created_at: string;
  ports: ContainerPort[];
  cpu_percent?: number | null;
  mem_used_bytes?: number | null;
  mem_limit_bytes?: number | null;
  labels: Record<string, string>;
  tags: string[];
}

export interface ContainerListResponse {
  available: boolean;
  docker_host: string;
  message?: string | null;
  items: ContainerInfo[];
}

export interface TelemetryPayload {
  type: "telemetry";
  host: HostSummary;
  network: NetworkSnapshot;
  smart: SmartResponse | null;
  vms: VmListResponse | null;
  containers: ContainerListResponse | null;
  alerts: HostAlert[];
}
