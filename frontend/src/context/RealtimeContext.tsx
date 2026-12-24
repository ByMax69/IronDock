import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api, buildWsUrl } from "../api/client";
import { useAuth } from "./AuthContext";
import type {
  ContainerListResponse,
  FstabMountsResponse,
  HostAlert,
  HostSummary,
  NetworkSnapshot,
  SmartResponse,
  TelemetryPayload,
  VmListResponse,
} from "../types";

interface RealtimeContextValue {
  connected: boolean;
  host: HostSummary | null;
  network: NetworkSnapshot | null;
  smart: SmartResponse | null;
  mounts: FstabMountsResponse | null;
  vms: VmListResponse | null;
  containers: ContainerListResponse | null;
  alerts: HostAlert[];
  lastUpdated: string | null;
  triggerRefresh: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | undefined>(undefined);

export const RealtimeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [connected, setConnected] = useState(false);
  const [host, setHost] = useState<HostSummary | null>(null);
  const [network, setNetwork] = useState<NetworkSnapshot | null>(null);
  const [smart, setSmart] = useState<SmartResponse | null>(null);
  const [mounts, setMounts] = useState<FstabMountsResponse | null>(null);
  const [vms, setVms] = useState<VmListResponse | null>(null);
  const [containers, setContainers] = useState<ContainerListResponse | null>(null);
  const [alerts, setAlerts] = useState<HostAlert[]>([]);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);

  const loadSnapshotFallback = useCallback(async () => {
    try {
      const [h, n, s, m, v, c] = await Promise.all([
        api.getHostSummary(),
        api.getNetwork(),
        api.getSmart(),
        api.getHostMounts(),
        api.listVms(),
        api.listContainers(),
      ]);
      setHost(h);
      setNetwork(n);
      setSmart(s);
      setMounts(m);
      setVms(v);
      setContainers(c);
      setLastUpdated(new Date().toISOString());
    } catch {
      // handled on next tick
    }
  }, []);

  useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
      return;
    }

    let cancelled = false;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      try {
        const { ticket } = await api.createWsTicket();
        if (cancelled) return;

        const ws = new WebSocket(buildWsUrl("/ws/metrics", ticket));
        wsRef.current = ws;

        ws.onopen = () => {
          attempt = 0;
          setConnected(true);
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data) as TelemetryPayload;
            if (data.type === "telemetry") {
              setHost(data.host);
              setNetwork(data.network);
              if (data.smart) setSmart(data.smart);
              if (data.mounts) setMounts(data.mounts);
              if (data.vms) setVms(data.vms);
              if (data.containers) setContainers(data.containers);
              setAlerts(data.alerts || []);
              setLastUpdated(new Date().toISOString());
            }
          } catch {
            // ignore pong or malformed frames
          }
        };

        ws.onclose = () => {
          setConnected(false);
          wsRef.current = null;
          if (!cancelled) {
            attempt += 1;
            const delay = Math.min(15000, 1000 * Math.pow(1.6, attempt));
            reconnectTimer.current = window.setTimeout(connect, delay);
          }
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        setConnected(false);
        await loadSnapshotFallback();
        if (!cancelled) {
          attempt += 1;
          const delay = Math.min(15000, 1500 * attempt);
          reconnectTimer.current = window.setTimeout(connect, delay);
        }
      }
    };

    loadSnapshotFallback();
    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user, loadSnapshotFallback]);

  const triggerRefresh = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send("refresh");
    } else {
      loadSnapshotFallback();
    }
  }, [loadSnapshotFallback]);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
        host,
        network,
        smart,
        mounts,
        vms,
        containers,
        alerts,
        lastUpdated,
        triggerRefresh,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
};

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("useRealtime must be used inside RealtimeProvider");
  return ctx;
}
