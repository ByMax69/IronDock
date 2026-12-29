import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Box,
  CheckCircle2,
  Cpu,
  ExternalLink,
  HardDrive,
  MemoryStick,
  Monitor,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Server,
  SlidersHorizontal,
  Square,
  Terminal,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { useUiConfig } from "../context/UiConfigContext";
import type { ContainerInfo, ResourceHistoryPoint, VmInfo } from "../types";
import { formatBitrate, formatBytes, formatUptime } from "../utils/format";
import { NetworkChart } from "./NetworkChart";
import { ResourceHistoryChart } from "./ResourceHistoryChart";

interface ControlPlaneDashboardProps {
  onNavigate: (tab: "dashboard" | "vms" | "containers" | "storage" | "settings") => void;
  onOpenVmConsole: (vm: VmInfo) => void;
  onOpenContainerLogs: (container: ContainerInfo) => void;
}

/** Compact circular SVG ring matching the Control Plane mockup's Host Status & Resource Distribution gauges. */
const MiniDonutRing: React.FC<{ percent: number; color: string; label?: string }> = ({
  percent,
  color,
  label,
}) => {
  const safe = Math.max(0, Math.min(100, Math.round(percent)));
  const r = 18;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - safe / 100);
  return (
    <div className="relative inline-flex items-center justify-center h-11 w-11 shrink-0">
      <svg viewBox="0 0 44 44" className="h-11 w-11 -rotate-90">
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeWidth="3.5"
        />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute font-mono text-[10px] font-bold text-slate-800 dark:text-slate-100">
        {label ?? `${safe}%`}
      </span>
    </div>
  );
};

/** Small decorative sparkline inside KPI cards */
const KpiSparkline: React.FC<{ values: number[]; color: string }> = ({ values, color }) => {
  const pts = values.length >= 2 ? values : [18, 24, 21, 28, 26, 32, 30];
  const max = Math.max(100, ...pts);
  const w = 74;
  const h = 24;
  const d = pts
    .map((v, i) => {
      const x = (i / Math.max(1, pts.length - 1)) * w;
      const y = h - (Math.max(0, Math.min(max, v)) / max) * (h - 4) - 2;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-6 w-[74px] shrink-0 overflow-visible">
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

type InstanceFilter = "ALL" | "DOCKER" | "VM" | "UP" | "DOWN";

export const ControlPlaneDashboard: React.FC<ControlPlaneDashboardProps> = ({
  onNavigate,
  onOpenVmConsole,
  onOpenContainerLogs,
}) => {
  const { host, network, smart, mounts, vms, containers, alerts, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const { effectiveConfig } = useUiConfig();
  const mods = effectiveConfig.modules;

  const [perfTab, setPerfTab] = useState<"resources" | "network">("resources");
  const [instanceFilter, setInstanceFilter] = useState<InstanceFilter>("ALL");
  const [instanceQuery, setInstanceQuery] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [cpuSpark, setCpuSpark] = useState<number[]>([]);
  const [refreshingSmart, setRefreshingSmart] = useState(false);
  const [flushingRam, setFlushingRam] = useState(false);

  // Feed live CPU sparkline from host + initial 1h points
  useEffect(() => {
    api
      .getResourcesHistory("1h")
      .then((res) => {
        if (res.points.length > 0) {
          setCpuSpark(res.points.slice(-16).map((p: ResourceHistoryPoint) => p.cpu_percent));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!host) return;
    setCpuSpark((prev) => [...prev.slice(-15), host.cpu_percent]);
  }, [host?.collected_at]);

  if (!host) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Chargement du Control Plane...
      </div>
    );
  }

  const unifiedInstances = useMemo(() => {
    type Row =
      | { kind: "DOCKER"; id: string; shortId: string; name: string; status: string; cpu: number | null; ramBytes: number | null; endpoint: string; traefikUrl?: string; raw: ContainerInfo }
      | { kind: "VM"; id: string; shortId: string; name: string; status: string; cpu: number | null; ramBytes: number | null; endpoint: string; traefikUrl?: undefined; raw: VmInfo };

    const rows: Row[] = [];
    if (mods.docker && containers?.items) {
      for (const c of containers.items) {
        const portsStr = c.ports
          .map((p) => (p.public_port ? `${p.public_port}:${p.private_port}` : `${p.private_port}/${p.protocol}`))
          .slice(0, 2)
          .join(", ");
        rows.push({
          kind: "DOCKER",
          id: c.id,
          shortId: c.short_id,
          name: c.name,
          status: c.status,
          cpu: c.cpu_percent ?? null,
          ramBytes: c.mem_used_bytes ?? null,
          endpoint: portsStr || c.image.split(":")[0],
          traefikUrl: c.traefik_urls?.[0],
          raw: c,
        });
      }
    }
    if (mods.vms && vms?.items) {
      for (const vm of vms.items) {
        rows.push({
          kind: "VM",
          id: vm.id,
          shortId: vm.id.slice(0, 8),
          name: vm.name,
          status: vm.status,
          cpu: vm.cpu_percent ?? null,
          ramBytes: (vm.memory_used_mb ?? vm.memory_mb) * 1024 * 1024,
          endpoint: vm.ip_addresses[0] || `${vm.vcpus} vCPU`,
          raw: vm,
        });
      }
    }

    const q = instanceQuery.trim().toLowerCase();
    return rows
      .filter((r) => {
        if (instanceFilter === "DOCKER" && r.kind !== "DOCKER") return false;
        if (instanceFilter === "VM" && r.kind !== "VM") return false;
        if (instanceFilter === "UP" && r.status !== "UP") return false;
        if (instanceFilter === "DOWN" && r.status === "UP") return false;
        if (q && !`${r.name} ${r.shortId} ${r.endpoint} ${r.kind} ${r.status}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "UP" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [mods.docker, mods.vms, containers, vms, instanceFilter, instanceQuery]);

  const handleContainerAction = async (c: ContainerInfo, action: "start" | "stop" | "restart") => {
    const key = `c:${c.id}`;
    setBusyKey(key);
    setActionToast(null);
    try {
      const res = await api.containerAction(c.id, action);
      setActionToast({ type: "ok", msg: res.message });
      triggerRefresh();
    } catch (err: any) {
      setActionToast({ type: "err", msg: err?.message || "Erreur d'action conteneur." });
    } finally {
      setBusyKey(null);
    }
  };

  const handleVmAction = async (vm: VmInfo, action: "start" | "shutdown" | "reboot") => {
    const key = `v:${vm.id}`;
    setBusyKey(key);
    setActionToast(null);
    try {
      const res = await api.vmAction(vm.id, action);
      setActionToast({ type: "ok", msg: res.message });
      triggerRefresh();
    } catch (err: any) {
      setActionToast({ type: "err", msg: err?.message || "Erreur d'action VM." });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRefreshSmart = async () => {
    setRefreshingSmart(true);
    try {
      await api.refreshSmart();
      triggerRefresh();
      setActionToast({ type: "ok", msg: "Sondes SMART rafraîchies." });
    } catch (err: any) {
      setActionToast({ type: "err", msg: err?.message || "Erreur rafraîchissement SMART." });
    } finally {
      setRefreshingSmart(false);
    }
  };

  const handleFlushRamToDisk = async () => {
    setFlushingRam(true);
    try {
      await api.flushTelemetryNow();
      setActionToast({ type: "ok", msg: "Historique RAM (CPU, RAM & Réseau) sauvegardé sur disque." });
    } catch (err: any) {
      setActionToast({ type: "err", msg: err?.message || "Erreur sauvegarde disque." });
    } finally {
      setFlushingRam(false);
    }
  };

  const activeMounts = mounts ? mounts.items.filter((m) => !m.ignored) : [];
  const rootFs = activeMounts.find((m) => m.mountpoint === "/") || host.filesystems[0];
  const rootStoragePct = rootFs && "percent" in rootFs && rootFs.percent !== null && rootFs.percent !== undefined ? rootFs.percent : 0;
  const swapPct = host.swap_total_bytes > 0 ? Math.round((host.swap_used_bytes / host.swap_total_bytes) * 100) : 0;

  const containersHealthyPct =
    host.counters.containers_total > 0
      ? Math.round((host.counters.containers_up / host.counters.containers_total) * 100)
      : 100;
  const vmsRunningRatio =
    host.counters.vms_total > 0 ? host.counters.vms_up / host.counters.vms_total : 0;

  const totalNetBps = (network?.total_rx_bytes_per_sec ?? 0) + (network?.total_tx_bytes_per_sec ?? 0);

  return (
    <div className="space-y-4">
      {/* Top Control Plane Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
            Dashboard Overview
            <span className="rounded-full border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-2.5 py-0.5 font-mono text-[11px] font-semibold text-pf-blue dark:text-pf-blue-light">
              {host.hostname}
            </span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {host.os_name} • Noyau <span className="font-mono">{host.kernel}</span> • Uptime{" "}
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {formatUptime(host.uptime_seconds)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => onNavigate("settings")}
            className="inline-flex items-center gap-1.5 rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-3 py-1.5 font-semibold text-slate-700 dark:text-slate-200 hover:border-pf-blue transition"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
            Organisation &amp; Thèmes
          </button>
        </div>
      </div>

      {actionToast && (
        <div
          className={`flex items-center justify-between gap-2 rounded border px-3 py-2 text-xs font-medium ${
            actionToast.type === "ok"
              ? "border-emerald-400/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
              : "border-red-400/50 bg-red-500/10 text-red-700 dark:text-red-200"
          }`}
        >
          <span>{actionToast.msg}</span>
          <button onClick={() => setActionToast(null)} className="text-[11px] opacity-70 hover:opacity-100">
            ✕
          </button>
        </div>
      )}

      {/* ====================================================================
          ROW 1 : 5-KPI HIGH-DENSITY STRIP (Mockup-inspired)
         ==================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {/* 1. Active Containers */}
        <button
          type="button"
          onClick={() => mods.docker && onNavigate("containers")}
          className="text-left rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-3.5 shadow-sm hover:border-pf-blue transition flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Active Containers</span>
            <span className="flex h-7 w-7 items-center justify-center rounded bg-emerald-500/15 text-emerald-500">
              <Box className="h-4 w-4" />
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">
              {host.counters.containers_up}
            </span>
            <span className="text-xs text-slate-500">/ {host.counters.containers_total} Running</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              ● {containersHealthyPct}% healthy
            </span>
            <KpiSparkline
              values={[
                Math.max(10, containersHealthyPct - 8),
                Math.max(15, containersHealthyPct - 4),
                Math.max(12, containersHealthyPct - 6),
                containersHealthyPct,
              ]}
              color="#10b981"
            />
          </div>
        </button>

        {/* 2. Virtual Machines */}
        <button
          type="button"
          onClick={() => mods.vms && onNavigate("vms")}
          className="text-left rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-3.5 shadow-sm hover:border-pf-blue transition flex flex-col justify-between gap-2"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Virtual Machines</span>
            <span className="flex h-7 w-7 items-center justify-center rounded bg-violet-500/15 text-violet-400">
              <Monitor className="h-4 w-4" />
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">{host.counters.vms_up}</span>
            <span className="text-xs text-slate-500">Running</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-rose-500 dark:text-rose-400">
              ● {host.counters.vms_down} Stopped
            </span>
            <svg viewBox="0 0 44 24" className="h-5 w-11 shrink-0">
              <path
                d="M 4 21 A 18 18 0 0 1 40 21"
                fill="none"
                stroke="currentColor"
                className="text-slate-200 dark:text-slate-800"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <path
                d="M 4 21 A 18 18 0 0 1 40 21"
                fill="none"
                stroke="#a855f7"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray="57"
                strokeDashoffset={57 * (1 - vmsRunningRatio)}
              />
            </svg>
          </div>
        </button>

        {/* 3. CPU Utilization */}
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-3.5 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">CPU Utilization</span>
            <span className="flex h-7 w-7 items-center justify-center rounded bg-sky-500/15 text-sky-400">
              <Cpu className="h-4 w-4" />
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-2xl font-bold font-mono text-slate-900 dark:text-white">
              {host.cpu_percent.toFixed(1)}%
            </span>
            <KpiSparkline values={cpuSpark} color="#38bdf8" />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>Load {host.load_avg[0]?.toFixed(2) ?? "—"}</span>
            <span className="font-semibold text-slate-700 dark:text-slate-300">{host.cpu_cores} Cores</span>
          </div>
        </div>

        {/* 4. Memory Allocation */}
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-3.5 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Memory Allocation</span>
            <span className="flex h-7 w-7 items-center justify-center rounded bg-indigo-500/15 text-indigo-400">
              <MemoryStick className="h-4 w-4" />
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-1">
            <div className="truncate">
              <span className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                {formatBytes(host.mem_used_bytes, 1)}
              </span>
              <span className="text-[11px] text-slate-500"> / {formatBytes(host.mem_total_bytes, 0)}</span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-300">
              {host.mem_percent.toFixed(1)}%
            </span>
          </div>
          <div className="space-y-1">
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-500 transition-all"
                style={{ width: `${Math.min(100, host.mem_percent)}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-500">Libre : {formatBytes(host.mem_available_bytes, 1)}</div>
          </div>
        </div>

        {/* 5. Network Traffic */}
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-3.5 shadow-sm flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Network Traffic</span>
            <span className="flex h-7 w-7 items-center justify-center rounded bg-teal-500/15 text-teal-400">
              <Network className="h-4 w-4" />
            </span>
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white truncate">
            {formatBitrate(totalNetBps)}
          </div>
          <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
            <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400 truncate">
              <ArrowDownRight className="h-3 w-3 shrink-0" />
              {formatBitrate(network?.total_rx_bytes_per_sec ?? 0)}
            </span>
            <span className="inline-flex items-center gap-0.5 text-rose-500 dark:text-rose-400 truncate">
              <ArrowUpRight className="h-3 w-3 shrink-0" />
              {formatBitrate(network?.total_tx_bytes_per_sec ?? 0)}
            </span>
          </div>
        </div>
      </div>

      {/* ====================================================================
          ROW 2 : HOST PERFORMANCE (CPU & RAM / NETWORK) + RESOURCE DISTRIBUTION
         ==================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left 7 cols: Dual-curve CPU & RAM History (with switch to Network Chart) */}
        <div className="xl:col-span-7 space-y-2">
          {mods.network && (
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setPerfTab("resources")}
                className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-semibold transition ${
                  perfTab === "resources"
                    ? "border-pf-blue bg-pf-blue text-white"
                    : "border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark text-slate-600 dark:text-slate-300"
                }`}
              >
                <Activity className="h-3.5 w-3.5" />
                CPU &amp; RAM (Historique)
              </button>
              <button
                type="button"
                onClick={() => setPerfTab("network")}
                className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-semibold transition ${
                  perfTab === "network"
                    ? "border-pf-blue bg-pf-blue text-white"
                    : "border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark text-slate-600 dark:text-slate-300"
                }`}
              >
                <Network className="h-3.5 w-3.5" />
                Bande passante &amp; Box
              </button>
            </div>
          )}

          {perfTab === "resources" || !mods.network ? (
            <ResourceHistoryChart host={host} defaultWindow="24h" />
          ) : (
            <NetworkChart network={network} />
          )}
        </div>

        {/* Right 5 cols: Host Status & Resource Distribution (Circular Rings) */}
        <div className="xl:col-span-5 rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/80 pb-2.5">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Host Status &amp; Resource Distribution
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("storage")}
              className="text-[11px] font-medium text-pf-blue dark:text-pf-blue-light hover:underline"
            >
              Stockage →
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-200/70 dark:border-slate-800">
                <tr>
                  <th className="py-1.5 text-left font-semibold">Nœud / Volume</th>
                  <th className="py-1.5 text-center font-semibold">CPU</th>
                  <th className="py-1.5 text-center font-semibold">RAM</th>
                  <th className="py-1.5 text-center font-semibold">Disque</th>
                  <th className="py-1.5 text-center font-semibold">Swap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                <tr>
                  <td className="py-2.5 pr-2">
                    <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[140px]">
                      {host.hostname}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate max-w-[140px]">{host.os_name}</div>
                  </td>
                  <td className="py-2 text-center">
                    <MiniDonutRing percent={host.cpu_percent} color="#38bdf8" />
                  </td>
                  <td className="py-2 text-center">
                    <MiniDonutRing percent={host.mem_percent} color="#a855f7" />
                  </td>
                  <td className="py-2 text-center">
                    <MiniDonutRing
                      percent={rootStoragePct}
                      color={rootStoragePct >= 90 ? "#ef4444" : rootStoragePct >= 75 ? "#f59e0b" : "#10b981"}
                    />
                  </td>
                  <td className="py-2 text-center">
                    <MiniDonutRing percent={swapPct} color="#64748b" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Mounted Partitions & SMART Disks Summary */}
          <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-2.5 text-xs">
            {mods.storage_mounts && activeMounts.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Points de montage ({activeMounts.length})
                </div>
                {activeMounts.slice(0, 3).map((m) => (
                  <div key={m.mountpoint} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-slate-700 dark:text-slate-200 truncate">
                      {m.mountpoint}{" "}
                      <span className="text-slate-400">({m.device.split("/").pop()})</span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-20 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            !m.is_mounted || (m.percent ?? 0) >= 90
                              ? "bg-red-500"
                              : (m.percent ?? 0) >= 80
                              ? "bg-amber-500"
                              : "bg-emerald-500"
                          }`}
                          style={{ width: `${m.is_mounted ? Math.min(100, m.percent ?? 0) : 100}%` }}
                        />
                      </div>
                      <span className="font-mono w-9 text-right text-slate-500 dark:text-slate-300">
                        {m.is_mounted ? `${Math.round(m.percent ?? 0)}%` : "OFF"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {mods.smart && smart && smart.disks.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {smart.disks.slice(0, 4).map((d) => (
                  <span
                    key={d.device}
                    className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[10px] ${
                      d.alert_level === "critical"
                        ? "border-red-500/60 bg-red-500/10 text-red-400"
                        : d.alert_level === "warning"
                        ? "border-amber-500/60 bg-amber-500/10 text-amber-300"
                        : "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                    }`}
                  >
                    <HardDrive className="h-3 w-3" />
                    {d.device.replace("/dev/", "")}
                    {d.temperature_c !== null && d.temperature_c !== undefined ? ` ${d.temperature_c}°C` : ""}
                    {" • "}
                    {d.smart_status}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ====================================================================
          ROW 3 : LIVE INSTANCES TABLE (DOCKER & VMS) + RECENT ALERTS & ACTIONS
         ==================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left 9 cols: Unified Live Instances (Containers & VMs) */}
        <div className="xl:col-span-9 rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Live Instances (Containers &amp; VMs)
              <span className="ml-2 font-mono text-xs font-normal text-slate-400">
                ({unifiedInstances.length})
              </span>
            </h3>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={instanceQuery}
                  onChange={(e) => setInstanceQuery(e.target.value)}
                  placeholder="Filtrer..."
                  className="w-40 rounded border border-pf-border dark:border-pf-border-dark bg-slate-50 dark:bg-slate-900/70 pl-7 pr-2 py-1 text-xs"
                />
              </div>
              <div className="inline-flex rounded border border-pf-border dark:border-pf-border-dark bg-slate-100/70 dark:bg-slate-900/70 p-0.5 text-[11px]">
                {(["ALL", "DOCKER", "VM", "UP", "DOWN"] as InstanceFilter[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setInstanceFilter(f)}
                    className={`rounded px-2 py-0.5 font-semibold transition ${
                      instanceFilter === f
                        ? "bg-pf-blue text-white"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {f === "ALL" ? "Tous" : f}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="py-2 pr-2 text-left">Status</th>
                  <th className="py-2 px-2 text-left">Name &amp; ID</th>
                  <th className="py-2 px-2 text-left">Type</th>
                  <th className="py-2 px-2 text-right">CPU</th>
                  <th className="py-2 px-2 text-right">RAM</th>
                  <th className="py-2 px-2 text-left">IP / Ports</th>
                  <th className="py-2 pl-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {unifiedInstances.slice(0, 12).map((row) => {
                  const key = `${row.kind === "DOCKER" ? "c" : "v"}:${row.id}`;
                  const isBusy = busyKey === key;
                  return (
                    <tr key={key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 pr-2">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full ${
                            row.status === "UP"
                              ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]"
                              : "bg-slate-500"
                          }`}
                          title={row.status}
                        />
                      </td>
                      <td className="py-2 px-2">
                        <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[180px]">
                          {row.name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">{row.shortId}</div>
                      </td>
                      <td className="py-2 px-2">
                        <span
                          className={`inline-flex rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                            row.kind === "DOCKER"
                              ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-500/30"
                              : "bg-violet-500/15 text-violet-600 dark:text-violet-300 border border-violet-500/30"
                          }`}
                        >
                          {row.kind}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-700 dark:text-slate-200">
                        {row.cpu !== null ? `${row.cpu.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-slate-700 dark:text-slate-200">
                        {row.ramBytes !== null ? formatBytes(row.ramBytes, 1) : "—"}
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px] text-slate-500 dark:text-slate-300">
                        <div className="flex items-center gap-1.5 max-w-[180px] truncate">
                          <span className="truncate">{row.endpoint || "—"}</span>
                          {row.traefikUrl && (
                            <a
                              href={row.traefikUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Ouvrir ${row.traefikUrl}`}
                              className="text-pf-blue-light hover:underline shrink-0"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2 pl-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          {row.status !== "UP" ? (
                            <button
                              type="button"
                              disabled={!canOperate || isBusy}
                              onClick={() =>
                                row.kind === "DOCKER"
                                  ? handleContainerAction(row.raw, "start")
                                  : handleVmAction(row.raw, "start")
                              }
                              title="Démarrer"
                              className="rounded border border-emerald-500/50 bg-emerald-500/10 p-1 text-emerald-500 hover:bg-emerald-500 hover:text-white disabled:opacity-40"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={!canOperate || isBusy}
                                onClick={() =>
                                  row.kind === "DOCKER"
                                    ? handleContainerAction(row.raw, "stop")
                                    : handleVmAction(row.raw, "shutdown")
                                }
                                title="Arrêter"
                                className="rounded border border-rose-500/40 bg-rose-500/10 p-1 text-rose-400 hover:bg-rose-500 hover:text-white disabled:opacity-40"
                              >
                                <Square className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={!canOperate || isBusy}
                                onClick={() =>
                                  row.kind === "DOCKER"
                                    ? handleContainerAction(row.raw, "restart")
                                    : handleVmAction(row.raw, "reboot")
                                }
                                title="Redémarrer"
                                className="rounded border border-slate-500/40 bg-slate-500/10 p-1 text-slate-400 hover:bg-slate-600 hover:text-white disabled:opacity-40"
                              >
                                <RotateCw className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={row.kind === "VM" && (!canOperate || row.status !== "UP")}
                            onClick={() =>
                              row.kind === "DOCKER"
                                ? onOpenContainerLogs(row.raw)
                                : onOpenVmConsole(row.raw)
                            }
                            title={row.kind === "DOCKER" ? "Logs en direct" : "Ouvrir console VM"}
                            className="rounded border border-pf-blue/50 bg-pf-blue/10 p-1 text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white disabled:opacity-35"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {unifiedInstances.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                      Aucune instance trouvée pour ce filtre.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right 3 cols: Recent Activity & Alerts + Quick Controls */}
        <div className="xl:col-span-3 rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              Recent Activity &amp; Alerts
            </h3>

            {alerts.length > 0 ? (
              <div className="space-y-2.5 text-xs">
                {alerts.slice(0, 5).map((a) => (
                  <div key={a.id} className="flex items-start gap-2">
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                        a.severity === "critical"
                          ? "bg-red-500"
                          : a.severity === "warning"
                          ? "bg-amber-400"
                          : "bg-sky-400"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                        {a.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                        {a.message}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Aucune alerte active — tous les sous-systèmes sont nominaux.</span>
              </div>
            )}
          </div>

          {/* Quick Control Actions (Mockup bottom-right style) */}
          <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3 text-xs">
            {mods.smart && canOperate && (
              <button
                type="button"
                disabled={refreshingSmart}
                onClick={handleRefreshSmart}
                className="w-full flex items-center gap-2 rounded border border-pf-border dark:border-pf-border-dark bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-pf-blue-light ${refreshingSmart ? "animate-spin" : ""}`} />
                Rafraîchir disques SMART
              </button>
            )}
            {canOperate && (
              <button
                type="button"
                disabled={flushingRam}
                onClick={handleFlushRamToDisk}
                className="w-full flex items-center gap-2 rounded border border-pf-border dark:border-pf-border-dark bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5 text-emerald-400" />
                {flushingRam ? "Sauvegarde..." : "Flusher RAM → Disque"}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate("storage")}
              className="w-full flex items-center gap-2 rounded border border-pf-border dark:border-pf-border-dark bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition"
            >
              <HardDrive className="h-3.5 w-3.5 text-amber-400" />
              Stockage, SMART &amp; tmpfs
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
