import type {
  AuthMethod,
  AuthProviders,
  AuthSettings,
  AuthSettingsUpdate,
  ContainerInfo,
  ContainerListResponse,
  ContainerUpdatesResponse,
  FstabMountsResponse,
  HealthResponse,
  HostSummary,
  LoginResponse,
  NetworkHistoryResponse,
  NetworkSnapshot,
  NetworkWindow,
  NtfyIncomingEvent,
  NtfyIngestResponse,
  NtfyPriority,
  NtfySettings,
  NtfySettingsUpdate,
  NtfyTestResponse,
  NtfyTopicSamplesResponse,
  ResourceHistoryResponse,
  SfrBoxStatus,
  SmartResponse,
  SmartRunRecord,
  SmartSchedule,
  SmartScheduleCreate,
  SmartScheduleListResponse,
  TelemetrySettings,
  TelemetrySettingsUpdate,
  ThemeImportRequest,
  ThemeStoreCatalogResponse,
  ThemeStoreConfigUpdate,
  TmpfsCreateRequest,
  TmpfsListResponse,
  TmpfsMountInfo,
  UiSettings,
  UpnpBoxStatus,
  UserProfile,
  VmConsoleInfo,
  VmInfo,
  VmListResponse,
  VmSnapshotActionResponse,
  VmSnapshotCreateRequest,
  VmSnapshotInfo,
  VmSnapshotListResponse,
  WorkflowCreate,
  WorkflowDefinition,
  WorkflowListResponse,
  WorkflowRunRecord,
} from "../types";

const TOKEN_STORAGE_KEY = "irondock_access_token";

export function getStoredToken(): string | null {
  return sessionStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (!res.ok) {
    let msg = `Erreur HTTP ${res.status}`;
    try {
      const data = await res.json();
      msg = data?.error?.message || data?.detail || msg;
    } catch {
      // ignore non-json
    }
    throw new ApiError(res.status, msg);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
}

export function buildWsUrl(path: string, ticket: string, paramName: "ticket" | "token" = "ticket"): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sep = path.includes("?") ? "&" : "?";
  return `${proto}//${window.location.host}${path}${sep}${paramName}=${encodeURIComponent(ticket)}`;
}

export const api = {
  getAuthProviders: () => request<AuthProviders>("/api/v1/auth/providers"),
  getAuthSettings: () => request<AuthSettings>("/api/v1/auth/settings"),
  updateAuthSettings: (payload: AuthSettingsUpdate) =>
    request<AuthSettings>("/api/v1/auth/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  login: (username: string, password: string, authMethod: AuthMethod = "local") =>
    request<LoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password, auth_method: authMethod }),
    }),
  logout: () => request<{ status: string }>("/api/v1/auth/logout", { method: "POST" }),
  me: () => request<UserProfile>("/api/v1/auth/me"),
  createWsTicket: () => request<{ ticket: string; expires_in: number }>("/api/v1/auth/ws-ticket", { method: "POST" }),

  getHealth: () => request<HealthResponse>("/api/v1/health"),
  getHostSummary: () => request<HostSummary>("/api/v1/host/summary"),
  getHostMounts: () => request<FstabMountsResponse>("/api/v1/host/mounts"),
  ignoreMount: (mountpoint: string) =>
    request<FstabMountsResponse>("/api/v1/host/mounts/ignore", {
      method: "POST",
      body: JSON.stringify({ mountpoint }),
    }),
  unignoreMount: (mountpoint: string) =>
    request<FstabMountsResponse>(
      `/api/v1/host/mounts/ignore?mountpoint=${encodeURIComponent(mountpoint)}`,
      { method: "DELETE" }
    ),
  getNetwork: () => request<NetworkSnapshot>("/api/v1/host/network"),
  getNetworkHistory: (window: NetworkWindow, iface: string) =>
    request<NetworkHistoryResponse>(
      `/api/v1/host/network/history?window=${encodeURIComponent(window)}&interface=${encodeURIComponent(iface)}`
    ),
  getResourcesHistory: (window: NetworkWindow) =>
    request<ResourceHistoryResponse>(`/api/v1/host/resources/history?window=${encodeURIComponent(window)}`),
  getTelemetrySettings: () => request<TelemetrySettings>("/api/v1/host/telemetry/settings"),
  updateTelemetrySettings: (payload: TelemetrySettingsUpdate) =>
    request<TelemetrySettings>("/api/v1/host/telemetry/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  flushTelemetryNow: () =>
    request<TelemetrySettings>("/api/v1/host/telemetry/flush", { method: "POST" }),
  discoverUpnpBox: () =>
    request<UpnpBoxStatus>("/api/v1/host/upnp/discover", { method: "POST" }),
  testSfrBox: () =>
    request<SfrBoxStatus>("/api/v1/host/sfr-box/test", { method: "POST" }),
  getSmart: () => request<SmartResponse>("/api/v1/host/smart"),
  refreshSmart: () => request<SmartResponse>("/api/v1/host/smart/refresh", { method: "POST" }),

  listSmartSchedules: () => request<SmartScheduleListResponse>("/api/v1/host/smart/schedules"),
  createSmartSchedule: (payload: SmartScheduleCreate) =>
    request<SmartSchedule>("/api/v1/host/smart/schedules", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSmartSchedule: (id: string, payload: Partial<SmartScheduleCreate>) =>
    request<SmartSchedule>(`/api/v1/host/smart/schedules/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSmartSchedule: (id: string) =>
    request<{ status: string; id: string }>(`/api/v1/host/smart/schedules/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  runSmartSchedule: (id: string) =>
    request<SmartRunRecord>(`/api/v1/host/smart/schedules/${encodeURIComponent(id)}/run`, {
      method: "POST",
    }),

  listTmpfs: () => request<TmpfsListResponse>("/api/v1/host/tmpfs"),
  createTmpfs: (payload: TmpfsCreateRequest) =>
    request<TmpfsMountInfo>("/api/v1/host/tmpfs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteTmpfs: (name: string) =>
    request<{ status: string; mountpoint: string }>(`/api/v1/host/tmpfs/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),

  listVms: () => request<VmListResponse>("/api/v1/vms"),
  getVm: (vmId: string) => request<VmInfo>(`/api/v1/vms/${encodeURIComponent(vmId)}`),
  getVmConsoleInfo: (vmId: string) =>
    request<VmConsoleInfo>(`/api/v1/vms/${encodeURIComponent(vmId)}/console-info`),
  vmAction: (vmId: string, action: "start" | "shutdown" | "destroy" | "reboot" | "reset") =>
    request<{ status: string; action: string; vm: VmInfo; message: string }>(`/api/v1/vms/${encodeURIComponent(vmId)}/action`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
  listVmSnapshots: (vmId: string) =>
    request<VmSnapshotListResponse>(`/api/v1/vms/${encodeURIComponent(vmId)}/snapshots`),
  createVmSnapshot: (vmId: string, payload: VmSnapshotCreateRequest) =>
    request<VmSnapshotInfo>(`/api/v1/vms/${encodeURIComponent(vmId)}/snapshots`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  revertVmSnapshot: (vmId: string, snapName: string) =>
    request<VmSnapshotActionResponse>(
      `/api/v1/vms/${encodeURIComponent(vmId)}/snapshots/${encodeURIComponent(snapName)}/revert`,
      { method: "POST" }
    ),
  deleteVmSnapshot: (vmId: string, snapName: string, deleteChildren = false) =>
    request<VmSnapshotActionResponse>(
      `/api/v1/vms/${encodeURIComponent(vmId)}/snapshots/${encodeURIComponent(snapName)}?delete_children=${deleteChildren ? "true" : "false"}`,
      { method: "DELETE" }
    ),

  listContainers: () => request<ContainerListResponse>("/api/v1/containers"),
  containerAction: (containerId: string, action: "start" | "stop" | "restart") =>
    request<{ status: string; action: string; container: ContainerInfo; message: string }>(
      `/api/v1/containers/${encodeURIComponent(containerId)}/action`,
      {
        method: "POST",
        body: JSON.stringify({ action }),
      }
    ),
  getContainerLogs: (containerId: string, tail = 200) =>
    request<{ container_id: string; container_name: string; lines: string[] }>(
      `/api/v1/containers/${encodeURIComponent(containerId)}/logs?tail=${tail}`
    ),

  getUiSettings: () => request<UiSettings>("/api/v1/ui/settings"),
  updateUiSettings: (payload: UiSettings) =>
    request<UiSettings>("/api/v1/ui/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  getThemeStore: (params?: { repo_url?: string; branch?: string; source?: "auto" | "git" | "local" }) => {
    const qs = new URLSearchParams();
    if (params?.repo_url !== undefined) qs.set("repo_url", params.repo_url);
    if (params?.branch !== undefined) qs.set("branch", params.branch);
    if (params?.source) qs.set("source", params.source);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ThemeStoreCatalogResponse>(`/api/v1/ui/themes/store${suffix}`);
  },
  updateThemeStoreConfig: (payload: ThemeStoreConfigUpdate) =>
    request<UiSettings>("/api/v1/ui/themes/store/config", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  importTheme: (payload: ThemeImportRequest) =>
    request<UiSettings>("/api/v1/ui/themes/import", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteTheme: (themeId: string) =>
    request<UiSettings>(`/api/v1/ui/themes/${encodeURIComponent(themeId)}`, {
      method: "DELETE",
    }),

  // --- NTFY Notifications ---
  getNtfySettings: () => request<NtfySettings>("/api/v1/ntfy/settings"),
  updateNtfySettings: (payload: NtfySettingsUpdate) =>
    request<NtfySettings>("/api/v1/ntfy/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testNtfyNotification: (payload?: { title?: string; message?: string; priority?: NtfyPriority; topic?: string }) =>
    request<NtfyTestResponse>("/api/v1/ntfy/test", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),

  // --- Workflows ---
  listWorkflows: () => request<WorkflowListResponse>("/api/v1/workflows"),
  createWorkflow: (payload: WorkflowCreate) =>
    request<WorkflowDefinition>("/api/v1/workflows", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateWorkflow: (id: string, payload: Partial<WorkflowCreate>) =>
    request<WorkflowDefinition>(`/api/v1/workflows/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  replaceWorkflow: (id: string, payload: WorkflowCreate) =>
    request<WorkflowDefinition>(`/api/v1/workflows/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteWorkflow: (id: string) =>
    request<{ status: string; id: string }>(`/api/v1/workflows/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  runWorkflow: (id: string) =>
    request<WorkflowRunRecord>(`/api/v1/workflows/${encodeURIComponent(id)}/run`, {
      method: "POST",
    }),
  ingestNtfyAlert: (payload: NtfyIncomingEvent) =>
    request<NtfyIngestResponse>("/api/v1/workflows/ntfy-ingest", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getNtfyTopicSamples: (topic?: string, opts?: { limit?: number; since?: string }) => {
    const params = new URLSearchParams();
    if (topic) params.set("topic", topic);
    if (opts?.limit) params.set("limit", String(opts.limit));
    if (opts?.since) params.set("since", opts.since);
    const qs = params.toString();
    return request<NtfyTopicSamplesResponse>(`/api/v1/workflows/ntfy-samples${qs ? `?${qs}` : ""}`);
  },

  // --- Container Image Updates ---
  getContainerUpdates: () => request<ContainerUpdatesResponse>("/api/v1/containers/updates"),
  checkContainerUpdates: (payload?: { container_id?: string | null; notify_ntfy?: boolean }) =>
    request<ContainerUpdatesResponse>("/api/v1/containers/updates/check", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
};
