export type UnifiedStatus = "UP" | "DOWN" | "PAUSED" | "UNKNOWN";
export type SmartStatus = "PASSED" | "FAILED" | "UNKNOWN";
export type AlertLevel = "ok" | "warning" | "critical";
export type RoleType = "admin" | "operator" | "viewer";

export type AuthMethod = "local" | "linux";

export interface AuthProviders {
  local_enabled: boolean;
  linux_enabled: boolean;
  keycloak_enabled: boolean;
  keycloak_display_name: string;
  default_method: AuthMethod;
  mock_mode: boolean;
}

export interface AuthSettings {
  local_enabled: boolean;
  linux_enabled: boolean;
  linux_shadow_readable: boolean;
  linux_min_uid: number;
  linux_allow_root: boolean;
  linux_admin_groups: string;
  linux_operator_groups: string;
  linux_viewer_groups: string;
  keycloak_enabled: boolean;
  keycloak_url: string;
  keycloak_realm: string;
  keycloak_client_id: string;
  keycloak_redirect_uri?: string;
  keycloak_client_secret_set: boolean;
  keycloak_display_name: string;
  keycloak_admin_role: string;
  keycloak_operator_role: string;
  keycloak_viewer_role: string;
  keycloak_default_role: "none" | "viewer" | "operator";
  keycloak_verify_ssl: boolean;
}

export interface AuthSettingsUpdate {
  local_enabled: boolean;
  linux_enabled: boolean;
  linux_min_uid: number;
  linux_allow_root: boolean;
  linux_admin_groups: string;
  linux_operator_groups: string;
  linux_viewer_groups: string;
  keycloak_enabled: boolean;
  keycloak_url: string;
  keycloak_realm: string;
  keycloak_client_id: string;
  keycloak_redirect_uri?: string;
  keycloak_client_secret?: string | null;
  clear_keycloak_secret?: boolean;
  keycloak_display_name: string;
  keycloak_admin_role: string;
  keycloak_operator_role: string;
  keycloak_viewer_role: string;
  keycloak_default_role: "none" | "viewer" | "operator";
  keycloak_verify_ssl: boolean;
}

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

export type MountHealthStatus = "OK" | "WARNING" | "CRITICAL" | "UNMOUNTED";

export interface FstabMountInfo {
  mountpoint: string;
  fstab_spec: string;
  device: string;
  fstype: string;
  fstab_options: string;
  mount_options: string;
  in_fstab: boolean;
  is_mounted: boolean;
  read_only: boolean;
  status: MountHealthStatus;
  total_bytes?: number | null;
  used_bytes?: number | null;
  free_bytes?: number | null;
  percent?: number | null;
  alerts: string[];
  ignored?: boolean;
}

export interface FstabMountsResponse {
  collected_at: string;
  fstab_path: string;
  fstab_available: boolean;
  total: number;
  mounted: number;
  unmounted: number;
  alerts_count: number;
  ignored_count?: number;
  ignored_mounts?: string[];
  items: FstabMountInfo[];
}

export interface HealthResponse {
  status: "ok" | "degraded";
  version: string;
  build_id?: string;
}

export interface NetworkSample {
  timestamp: string;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
}

export interface NetworkInterfaceStats {
  name: string;
  display_name?: string | null;
  kind?: "physical" | "bridge" | "docker" | "kvm" | "containers" | "wan" | "other";
  master?: string | null;
  is_up: boolean;
  speed_mbps: number | null;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
  rx_total_bytes: number;
  tx_total_bytes: number;
  history: NetworkSample[];
}

export interface UpnpBoxStatus {
  enabled: boolean;
  available: boolean;
  friendly_name?: string | null;
  location_url?: string | null;
  link_status?: string | null;
  max_downstream_mbps?: number | null;
  max_upstream_mbps?: number | null;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
  rx_total_bytes: number;
  tx_total_bytes: number;
  message?: string | null;
}

export interface SfrBoxStatus {
  enabled: boolean;
  available: boolean;
  host: string;
  product_id?: string | null;
  firmware?: string | null;
  net_infra?: string | null;
  wan_status?: string | null;
  wan_ip?: string | null;
  wan_ipv6?: string | null;
  uptime_seconds?: number | null;
  temperature_c?: number | null;
  dsl_linemode?: string | null;
  dsl_rate_down_kbps?: number | null;
  dsl_rate_up_kbps?: number | null;
  dsl_noise_down_db?: number | null;
  dsl_noise_up_db?: number | null;
  ftth_status?: string | null;
  ftth_wanfibre?: string | null;
  throughput_source: "upnp_igd" | "dsl_sync" | "none";
  max_downstream_mbps?: number | null;
  max_upstream_mbps?: number | null;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
  rx_total_bytes: number;
  tx_total_bytes: number;
  message?: string | null;
}

export interface NetworkSnapshot {
  collected_at: string;
  total_rx_bytes_per_sec: number;
  total_tx_bytes_per_sec: number;
  total_rx_bytes?: number;
  total_tx_bytes?: number;
  total_interfaces?: string[];
  containers_rx_bytes_per_sec?: number;
  containers_tx_bytes_per_sec?: number;
  upnp_box?: UpnpBoxStatus | null;
  sfr_box?: SfrBoxStatus | null;
  total_history: NetworkSample[];
  interfaces: NetworkInterfaceStats[];
}

export type NetworkWindow = "live" | "1h" | "6h" | "24h" | "48h" | "7d" | "14d" | "30d";

export interface NetworkHistoryPoint {
  timestamp: string;
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
  rx_peak_bytes_per_sec: number;
  tx_peak_bytes_per_sec: number;
}

export interface NetworkHistorySummary {
  avg_rx_bytes_per_sec: number;
  avg_tx_bytes_per_sec: number;
  peak_rx_bytes_per_sec: number;
  peak_tx_bytes_per_sec: number;
  total_rx_bytes: number;
  total_tx_bytes: number;
}

export interface NetworkHistoryResponse {
  window: NetworkWindow;
  interface: string;
  granularity_seconds: number;
  retention_hours?: number;
  retention_days?: number;
  points: NetworkHistoryPoint[];
  summary: NetworkHistorySummary;
}

export interface ResourceHistoryPoint {
  timestamp: string;
  cpu_percent: number;
  cpu_peak_percent?: number;
  ram_percent: number;
  ram_peak_percent?: number;
  ram_used_bytes: number;
  ram_total_bytes: number;
}

export interface ResourceHistorySummary {
  avg_cpu_percent: number;
  peak_cpu_percent: number;
  avg_ram_percent: number;
  peak_ram_percent: number;
  ram_total_bytes: number;
}

export interface ResourceHistoryResponse {
  window: NetworkWindow;
  granularity_seconds: number;
  retention_hours: number;
  retention_days?: number;
  points: ResourceHistoryPoint[];
  summary: ResourceHistorySummary;
}

export interface TelemetrySettings {
  retention_hours: number;
  retention_days?: number;
  ram_only: boolean;
  flush_interval_minutes: number;
  flush_on_shutdown: boolean;
  upnp_enabled: boolean;
  upnp_location_url: string;
  sfr_box_enabled: boolean;
  sfr_box_host: string;
  sfr_box_username: string;
  sfr_box_password_set: boolean;
  last_disk_flush_at?: string | null;
  ram_points_count: number;
  dirty: boolean;
  upnp_status?: UpnpBoxStatus | null;
  sfr_box_status?: SfrBoxStatus | null;
}

export interface TelemetrySettingsUpdate {
  retention_hours: number;
  retention_days?: number;
  ram_only: boolean;
  flush_interval_minutes: number;
  flush_on_shutdown: boolean;
  upnp_enabled: boolean;
  upnp_location_url: string;
  sfr_box_enabled: boolean;
  sfr_box_host: string;
  sfr_box_username: string;
  sfr_box_password?: string | null;
  clear_sfr_box_password?: boolean;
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
  source: "smart" | "host" | "fstab" | "libvirt" | "docker";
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

export type SmartTestType = "health_scan" | "short" | "long";
export type SmartFrequency = "hourly" | "daily" | "weekly" | "custom";

export interface SmartSchedule {
  id: string;
  name: string;
  device: string;
  test_type: SmartTestType;
  frequency: SmartFrequency;
  interval_minutes?: number | null;
  run_hour: number;
  run_minute: number;
  day_of_week?: number | null;
  enabled: boolean;
  created_at: string;
  last_run_at?: string | null;
  last_status: "never" | "success" | "warning" | "error";
  last_summary?: string | null;
  next_run_at?: string | null;
}

export interface SmartScheduleCreate {
  name: string;
  device: string;
  test_type: SmartTestType;
  frequency: SmartFrequency;
  interval_minutes?: number | null;
  run_hour: number;
  run_minute: number;
  day_of_week?: number | null;
  enabled: boolean;
}

export interface SmartRunRecord {
  id: string;
  schedule_id?: string | null;
  schedule_name: string;
  device: string;
  test_type: SmartTestType;
  started_at: string;
  finished_at: string;
  status: "success" | "warning" | "error";
  summary: string;
  triggered_by: string;
}

export interface SmartScheduleListResponse {
  schedules: SmartSchedule[];
  recent_runs: SmartRunRecord[];
}

export interface TmpfsMountInfo {
  name: string;
  mountpoint: string;
  size_bytes: number;
  used_bytes: number;
  free_bytes: number;
  percent: number;
  options: string;
  managed: boolean;
}

export interface TmpfsCreateRequest {
  name: string;
  size_mb: number;
  mode: "1777" | "0755" | "0750" | "0700";
  noexec: boolean;
  nosuid: boolean;
  nodev: boolean;
}

export interface TmpfsListResponse {
  available: boolean;
  base_dir: string;
  host_ram_total_bytes: number;
  host_ram_available_bytes: number;
  max_recommended_mb: number;
  message?: string | null;
  items: TmpfsMountInfo[];
}

export interface VmConsoleCapabilities {
  vnc_available: boolean;
  spice_available: boolean;
  serial_available: boolean;
  vnc_index?: number | null;
  vnc_port?: number | null;
  vnc_host?: string | null;
  vnc_socket?: string | null;
  vnc_password_required?: boolean;
  spice_index?: number | null;
  spice_port?: number | null;
  spice_tls_port?: number | null;
  spice_host?: string | null;
  spice_socket?: string | null;
  spice_password_required?: boolean;
}

export interface VmConsoleInfo {
  vm_id: string;
  vm_name: string;
  vm_status: UnifiedStatus;
  console: VmConsoleCapabilities;
  console_token: string;
  token_expires_in: number;
  vnc_ws_path: string;
  spice_ws_path: string;
  serial_ws_path: string;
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

export interface VmSnapshotInfo {
  name: string;
  description: string;
  created_at: string;
  state: string;
  parent?: string | null;
  is_current: boolean;
}

export interface VmSnapshotListResponse {
  vm_id: string;
  vm_name: string;
  items: VmSnapshotInfo[];
}

export interface VmSnapshotCreateRequest {
  name: string;
  description: string;
  disk_only: boolean;
}

export interface VmSnapshotActionResponse {
  status: string;
  vm_id: string;
  snapshot_name: string;
  message: string;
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
  traefik_urls?: string[];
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
  mounts: FstabMountsResponse | null;
  vms: VmListResponse | null;
  containers: ContainerListResponse | null;
  alerts: HostAlert[];
}

export type LayoutPreset = "classic" | "control_plane";
export type ShapeStyle = "rectangle" | "rounded" | "pill" | "sharp" | "glass";
export type DashboardSectionId = "resources" | "network" | "mounts" | "smart";
export type NavSectionId = "dashboard" | "vms" | "containers" | "updates" | "workflows" | "storage";

export interface ModulesConfig {
  vms: boolean;
  docker: boolean;
  network: boolean;
  storage_mounts: boolean;
  smart: boolean;
  tmpfs: boolean;
  workflows: boolean;
  container_updates: boolean;
}

export type ThemeStylePreset =
  | "none"
  | "matrix"
  | "apple"
  | "debian"
  | "suse"
  | "fma"
  | "dmc"
  | "ff7_cloud"
  | "ff7_sephiroth"
  | "star_wars"
  | "ocean";

export type ThemeEffectType =
  | "none"
  | "matrix_rain"
  | "apple_glass"
  | "fma_circle"
  | "dmc_embers"
  | "ff7_cloud"
  | "ff7_sephiroth"
  | "star_wars"
  | "distro_watermark"
  | "image_bg";

export type ThemeSoundPack = "none" | "ff7" | "star_wars";
export type ThemeEmblemPreset = "none" | "matrix" | "fma" | "dmc" | "star_wars";

export interface CustomThemeDefinition {
  id: string;
  name: string;
  description?: string;
  author?: string;
  version?: string;
  category?: string;
  base_mode: "dark" | "light";
  primary: string;
  accent: string;
  surface: string;
  card: string;
  masthead: string;
  sidebar: string;
  border: string;
  monospace: boolean;
  matrix_rain: boolean;
  style_preset?: ThemeStylePreset;
  effect?: ThemeEffectType;
  sound_pack?: ThemeSoundPack;
  emblem_preset?: ThemeEmblemPreset;
  emblem_asset?: string;
  background_asset?: string;
  watermark_asset?: string;
  source?: "custom" | "store" | "json";
}

export interface UiSettings {
  modules: ModulesConfig;
  dashboard_order: DashboardSectionId[];
  nav_order: NavSectionId[];
  theme_id: string;
  layout_preset: LayoutPreset;
  shape_style: ShapeStyle;
  matrix_rain_enabled: boolean;
  theme_store_repo_url: string;
  theme_store_branch: string;
  custom_themes: CustomThemeDefinition[];
}

export interface ThemeStorePreview {
  bg: string;
  card: string;
  primary: string;
  accent: string;
  border: string;
}

export interface ThemeStoreItem {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  category: string;
  base_mode: "dark" | "light";
  manifest_path: string;
  assets_path: string;
  has_sound: boolean;
  has_animation: boolean;
  installed: boolean;
  preview: ThemeStorePreview;
}

export interface ThemeStoreCatalogResponse {
  store_name: string;
  description: string;
  repo_url: string;
  branch: string;
  source_used: "git" | "local";
  resolved_catalog_url: string;
  warning?: string | null;
  items: ThemeStoreItem[];
}

export interface ThemeStoreConfigUpdate {
  repo_url: string;
  branch: string;
}

export interface ThemeImportRequest {
  store_theme_id?: string;
  repo_url?: string;
  branch?: string;
  source?: "auto" | "git" | "local";
  activate?: boolean;
  theme_definition?: CustomThemeDefinition;
}

// --- NTFY Notifications ---
export type NtfyPriority = "min" | "low" | "default" | "high" | "urgent";
export type NtfyAuthMode = "none" | "token" | "basic";

export interface NtfyListenerStatus {
  enabled: boolean;
  connected: boolean;
  topic: string;
  topics: string[];
  last_event_at?: string | null;
  last_event_summary?: string | null;
  last_match_result?: string | null;
  last_error?: string | null;
  events_received: number;
}

export interface NtfyTopicRoutes {
  host: string;
  smart: string;
  fstab: string;
  connectors: string;
  container_updates: string;
  workflows: string;
}

export interface NtfySettings {
  enabled: boolean;
  server_url: string;
  topic: string;
  topics: string[];
  auth_mode: NtfyAuthMode;
  username: string;
  token_set: boolean;
  password_set: boolean;
  priority: NtfyPriority;
  verify_ssl: boolean;
  notify_on_alerts: boolean;
  notify_on_host_alerts: boolean;
  notify_on_smart_alerts: boolean;
  notify_on_fstab_alerts: boolean;
  notify_on_connector_alerts: boolean;
  notify_on_container_updates: boolean;
  notify_on_workflow_runs: boolean;
  topic_routes: NtfyTopicRoutes;
  incoming_enabled: boolean;
  incoming_topic: string;
  incoming_topics: string[];
  incoming_secret_set: boolean;
  incoming_topic_secrets_set: string[];
  listener_status: NtfyListenerStatus;
}

export interface NtfySettingsUpdate {
  enabled: boolean;
  server_url: string;
  topic: string;
  topics: string[];
  auth_mode: NtfyAuthMode;
  username: string;
  token?: string | null;
  clear_token?: boolean;
  password?: string | null;
  clear_password?: boolean;
  priority: NtfyPriority;
  verify_ssl: boolean;
  notify_on_alerts: boolean;
  notify_on_host_alerts: boolean;
  notify_on_smart_alerts: boolean;
  notify_on_fstab_alerts: boolean;
  notify_on_connector_alerts: boolean;
  notify_on_container_updates: boolean;
  notify_on_workflow_runs: boolean;
  topic_routes: NtfyTopicRoutes;
  incoming_enabled: boolean;
  incoming_topic: string;
  incoming_topics: string[];
  incoming_secret?: string | null;
  clear_incoming_secret?: boolean;
  incoming_topic_secrets?: Record<string, string>;
  clear_incoming_topic_secrets?: string[];
}

export interface NtfyTestResponse {
  status: "ok" | "error";
  message: string;
  topic: string;
  topics: string[];
  server_url: string;
}

// --- Workflows ---
export type WorkflowTriggerType = "manual" | "ntfy" | "alert";
export type NtfyNotificationState = "any" | "down" | "up";
export type WorkflowActionType =
  | "container_action"
  | "vm_action"
  | "vm_snapshot"
  | "smart_refresh"
  | "telemetry_flush"
  | "check_container_updates"
  | "ntfy_notify";

export interface WorkflowTrigger {
  type: WorkflowTriggerType;
  ntfy_topic: string;
  ntfy_state: NtfyNotificationState;
  match_text: string;
  match_tag: string;
  alert_source: "any" | "smart" | "host" | "fstab" | "libvirt" | "docker";
  alert_severity: "any" | "warning" | "critical";
}

export interface WorkflowStep {
  action_type: WorkflowActionType;
  target: string;
  params: Record<string, string | number | boolean>;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  retry_count: number;
  retry_delay_seconds: number;
  created_at: string;
  last_run_at?: string | null;
  last_status: "never" | "success" | "error";
  last_summary?: string | null;
  run_count: number;
}

export interface WorkflowCreate {
  name: string;
  description: string;
  enabled: boolean;
  trigger: WorkflowTrigger;
  steps: WorkflowStep[];
  retry_count: number;
  retry_delay_seconds: number;
}

export interface WorkflowStepResult {
  step_index: number;
  action_type: WorkflowActionType;
  target: string;
  status: "success" | "error";
  message: string;
}

export interface WorkflowRunRecord {
  id: string;
  workflow_id: string;
  workflow_name: string;
  triggered_by: string;
  trigger_detail: string;
  started_at: string;
  finished_at: string;
  status: "success" | "error";
  attempts?: number;
  summary: string;
  step_results: WorkflowStepResult[];
}

export interface WorkflowListResponse {
  workflows: WorkflowDefinition[];
  recent_runs: WorkflowRunRecord[];
  ntfy_listener: NtfyListenerStatus;
}

export interface NtfyIncomingEvent {
  topic: string;
  title: string;
  message: string;
  tags: string[];
  priority?: number | string | null;
}

export interface NtfyIngestResponse {
  status: "ok" | "ignored";
  matched_workflows: number;
  runs: WorkflowRunRecord[];
  message: string;
}

export interface NtfyTopicNotificationSample {
  topic: string;
  title: string;
  message: string;
  suggested_keyword: string;
  tags: string[];
  state: "up" | "down" | "unknown";
  timestamp?: string | null;
}

export interface NtfyTopicSamplesResponse {
  topic: string;
  source: "ntfy_server" | "local_cache" | "mock";
  items: NtfyTopicNotificationSample[];
  total_available?: number;
  limit?: number;
  has_more?: boolean;
  warning?: string | null;
}

// --- Container Image Updates ---
export type ContainerUpdateStatus = "up_to_date" | "update_available" | "local_only" | "error";

export interface ContainerUpdateItem {
  container_id: string;
  short_id: string;
  container_name: string;
  container_status: UnifiedStatus;
  image: string;
  registry: string;
  repository: string;
  tag: string;
  local_digest?: string | null;
  remote_digest?: string | null;
  status: ContainerUpdateStatus;
  message: string;
  checked_at: string;
}

export interface ContainerUpdatesResponse {
  checked_at?: string | null;
  checking: boolean;
  total: number;
  updates_available: number;
  up_to_date: number;
  local_only: number;
  errors: number;
  items: ContainerUpdateItem[];
}
