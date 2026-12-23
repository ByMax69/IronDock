import type {
  ContainerInfo,
  ContainerListResponse,
  HostSummary,
  LoginResponse,
  NetworkSnapshot,
  SmartResponse,
  UserProfile,
  VmInfo,
  VmListResponse,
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

export function buildWsUrl(path: string, ticket: string): string {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sep = path.includes("?") ? "&" : "?";
  return `${proto}//${window.location.host}${path}${sep}ticket=${encodeURIComponent(ticket)}`;
}

export const api = {
  login: (username: string, password: string) =>
    request<LoginResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ status: string }>("/api/v1/auth/logout", { method: "POST" }),
  me: () => request<UserProfile>("/api/v1/auth/me"),
  createWsTicket: () => request<{ ticket: string; expires_in: number }>("/api/v1/auth/ws-ticket", { method: "POST" }),

  getHostSummary: () => request<HostSummary>("/api/v1/host/summary"),
  getNetwork: () => request<NetworkSnapshot>("/api/v1/host/network"),
  getSmart: () => request<SmartResponse>("/api/v1/host/smart"),
  refreshSmart: () => request<SmartResponse>("/api/v1/host/smart/refresh", { method: "POST" }),

  listVms: () => request<VmListResponse>("/api/v1/vms"),
  vmAction: (vmId: string, action: "start" | "shutdown" | "destroy" | "reboot" | "reset") =>
    request<{ status: string; action: string; vm: VmInfo; message: string }>(`/api/v1/vms/${encodeURIComponent(vmId)}/action`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),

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
};
