import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Box,
  Camera,
  CheckCircle2,
  Cpu,
  ExternalLink,
  HardDrive,
  MemoryStick,
  Monitor,
  Network,
  Play,
  Plus,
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
  onNavigate: (tab: "dashboard" | "vms" | "containers" | "updates" | "workflows" | "storage" | "settings") => void;
  onOpenVmConsole: (vm: VmInfo) => void;
  onOpenVmSnapshots: (vm: VmInfo) => void;
  onOpenContainerLogs: (container: ContainerInfo) => void;
}

/** Crisp circular SVG donut ring matching the Control Plane mockup's Resource Distribution gauges. */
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
          className="text-slate-200 dark:text-slate-800/90"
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

/** Smooth glowing area sparkline inside KPI cards (matching mockup Containers & CPU cards) */
const KpiSparkline: React.FC<{ values: number[]; color: string; gradId: string }> = ({
  values,
  color,
  gradId,
}) => {
  const pts = values.length >= 2 ? values : [18, 28, 22, 34, 29, 42, 38];
  const max = Math.max(100, ...pts);
  const w = 78;
  const h = 26;
  const coords = pts.map((v, i): [number, number] => [
    (i / Math.max(1, pts.length - 1)) * w,
    h - (Math.max(0, Math.min(max, v)) / max) * (h - 4) - 2,
  ]);
  let line = `M ${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i];
    const [x1, y1] = coords[i + 1];
    const mx = (x0 + x1) / 2;
    line += ` C ${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  const area = `${line} L ${w},${h} L 0,${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-7 w-[78px] shrink-0 overflow-visible">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

type InstanceFilter = "ALL" | "DOCKER" | "VM" | "UP" | "DOWN";

export const ControlPlaneDashboard: React.FC<ControlPlaneDashboardProps> = ({
  onNavigate,
  onOpenVmConsole,
  onOpenVmSnapshots,
  onOpenContainerLogs,
}) => {
  const { host, network, smart, mounts, vms, containers, alerts, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const { effectiveConfig } = useUiConfig();
  const mods = effectiveConfig.modules;
  const storageModuleEnabled = mods.smart || mods.storage_mounts || mods.tmpfs;
  const hasInstancesModule = mods.docker || mods.vms;

  const [perfTab, setPerfTab] = useState<"resources" | "network">("resources");
  const [instanceFilter, setInstanceFilter] = useState<InstanceFilter>("ALL");
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [instanceQuery, setInstanceQuery] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [cpuSpark, setCpuSpark] = useState<number[]>([]);
  const [refreshingSmart, setRefreshingSmart] = useState(false);
  const [flushingRam, setFlushingRam] = useState(false);

  // IMPORTANT: ALL React hooks MUST run unconditionally BEFORE any `if (!host) return ...`
  // (prevents React Error #310 blank white screen on mobile refresh when host starts as null!)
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

  useEffect(() => {
    if (!mods.network && perfTab === "network") {
      setPerfTab("resources");
    }
  }, [mods.network, perfTab]);

  useEffect(() => {
    if ((instanceFilter === "DOCKER" && !mods.docker) || (instanceFilter === "VM" && !mods.vms)) {
      setInstanceFilter("ALL");
    }
  }, [mods.docker, mods.vms, instanceFilter]);

  const effectiveInstanceFilter: InstanceFilter =
    (instanceFilter === "DOCKER" && !mods.docker) || (instanceFilter === "VM" && !mods.vms)
      ? "ALL"
      : instanceFilter;

  const unifiedInstances = useMemo(() => {
    type Row =
      | {
          kind: "DOCKER";
          id: string;
          shortId: string;
          name: string;
          status: string;
          stateDetail: string;
          cpu: number | null;
          ramBytes: number | null;
          endpoint: string;
          traefikUrl?: string;
          raw: ContainerInfo;
        }
      | {
          kind: "VM";
          id: string;
          shortId: string;
          name: string;
          status: string;
          stateDetail: string;
          cpu: number | null;
          ramBytes: number | null;
          endpoint: string;
          traefikUrl?: undefined;
          raw: VmInfo;
        };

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
          stateDetail: c.state_detail || c.raw_state,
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
          stateDetail: vm.raw_state,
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
        if (effectiveInstanceFilter === "DOCKER" && r.kind !== "DOCKER") return false;
        if (effectiveInstanceFilter === "VM" && r.kind !== "VM") return false;
        if (effectiveInstanceFilter === "UP" && r.status !== "UP") return false;
        if (effectiveInstanceFilter === "DOWN" && r.status === "UP") return false;
        if (q && !`${r.name} ${r.shortId} ${r.endpoint} ${r.kind} ${r.status}`.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "UP" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [mods.docker, mods.vms, containers, vms, effectiveInstanceFilter, instanceQuery]);

  // Safe loading state AFTER all hooks!
  if (!host) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 text-xs text-slate-400">
        <RefreshCw className="h-5 w-5 animate-spin text-pf-blue-light" />
        <span>Chargement du Dashboard Control Plane...</span>
      </div>
    );
  }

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

  const activeMounts = mods.storage_mounts && mounts ? mounts.items.filter((m) => !m.ignored) : [];
  const rootFs = activeMounts.find((m) => m.mountpoint === "/") || host.filesystems[0];
  const rootStoragePct =
    rootFs && "percent" in rootFs && rootFs.percent !== null && rootFs.percent !== undefined ? rootFs.percent : 0;
  const swapPct = host.swap_total_bytes > 0 ? Math.round((host.swap_used_bytes / host.swap_total_bytes) * 100) : 0;

  const containersHealthyPct =
    host.counters.containers_total > 0
      ? Math.round((host.counters.containers_up / host.counters.containers_total) * 100)
      : 100;
  const vmsRunningRatio = host.counters.vms_total > 0 ? host.counters.vms_up / host.counters.vms_total : 0;
  const totalNetBps = (network?.total_rx_bytes_per_sec ?? 0) + (network?.total_tx_bytes_per_sec ?? 0);

  const kpiCardCount = 2 + (mods.docker ? 1 : 0) + (mods.vms ? 1 : 0) + (mods.network ? 1 : 0);
  const kpiGridCols =
    kpiCardCount === 5
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-5"
      : kpiCardCount === 4
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
      : kpiCardCount === 3
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
      : "grid-cols-1 sm:grid-cols-2";

  const availableInstanceFilters: InstanceFilter[] =
    mods.docker && mods.vms ? ["ALL", "DOCKER", "VM", "UP", "DOWN"] : ["ALL", "UP", "DOWN"];

  const instancesTitle =
    mods.docker && mods.vms
      ? "Live Instances (Containers & VMs)"
      : mods.docker
      ? "Live Instances (Containers)"
      : "Live Instances (VMs)";

  const storageLinkLabel =
    mods.smart && (mods.storage_mounts || mods.tmpfs)
      ? "Disques & SMART →"
      : mods.smart
      ? "SMART →"
      : mods.storage_mounts
      ? "Stockage →"
      : "Disques RAM →";

  const storageButtonLabel = (() => {
    const parts: string[] = [];
    if (mods.storage_mounts) parts.push("Volumes");
    if (mods.smart) parts.push("SMART");
    if (mods.tmpfs) parts.push("tmpfs");
    if (parts.length === 3) return "Stockage, Volumes & tmpfs";
    return `Stockage (${parts.join(" & ")})`;
  })();

  const hasQuickActions = canOperate || storageModuleEnabled;

  // Build mockup-style multi-row Resource Distribution entries (Host + top mounted volumes / SMART disks)
  const secondaryMountRows = activeMounts
    .filter((m) => m.mountpoint !== "/" && m.is_mounted && m.total_bytes)
    .slice(0, 2);

  // Feed for Recent Activity & Alerts (real alerts + live operational status bullets so panel stays rich)
  const alertSourceTag = (src: string) =>
    src === "smart" ? "[SMART]" : src === "fstab" ? "[fstab]" : src === "host" ? "[Hôte]" : src === "docker" ? "[Docker]" : "[KVM]";
  const activityFeed: { id: string; dot: string; text: string }[] = [
    ...alerts.slice(0, 4).map((a) => ({
      id: a.id,
      dot: a.severity === "critical" ? "bg-red-500" : a.severity === "warning" ? "bg-amber-400" : "bg-sky-400",
      text: `${alertSourceTag(a.source)} ${a.title} : ${a.message}`,
    })),
  ];
  if (activityFeed.length < 3) {
    activityFeed.push({
      id: "status-host",
      dot: "bg-emerald-400",
      text: `Hôte ${host.hostname} actif depuis ${formatUptime(host.uptime_seconds)} (Load ${host.load_avg[0]?.toFixed(2) ?? "—"})`,
    });
    if (mods.docker) {
      activityFeed.push({
        id: "status-docker",
        dot: "bg-sky-400",
        text: `${host.counters.containers_up} / ${host.counters.containers_total} conteneurs Docker en cours d'exécution`,
      });
    }
    if (mods.vms) {
      activityFeed.push({
        id: "status-vms",
        dot: "bg-violet-400",
        text: `${host.counters.vms_up} / ${host.counters.vms_total} machines virtuelles KVM actives`,
      });
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Control Plane Header (matching mockup) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Dashboard Overview
          </h1>
          <span className="rounded-lg border border-pf-border dark:border-slate-700/80 bg-pf-card dark:bg-slate-800/70 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-pf-blue dark:text-sky-300">
            Host: {host.hostname}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNavigate("settings")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600/80 bg-pf-card dark:bg-slate-800/80 px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-pf-blue transition shadow-sm"
        >
          <Plus className="h-3.5 w-3.5 text-pf-blue dark:text-sky-400" />
          Organisation &amp; Modules
        </button>
      </div>

      {actionToast && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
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
          ROW 1 : MODULAR HIGH-DENSITY KPI STRIP
         ==================================================================== */}
      <div className={`grid ${kpiGridCols} gap-3.5`}>
        {/* 1. Active Containers */}
        {mods.docker && (
          <button
            type="button"
            onClick={() => onNavigate("containers")}
            className="text-left rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm hover:border-emerald-500/60 transition flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">Active Containers</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/25 text-emerald-400">
                <Box className="h-4 w-4" />
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-900 dark:text-white">
                {host.counters.containers_up}
              </span>
              <span className="text-xs text-slate-400">/ {host.counters.containers_total} Running</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-emerald-500 dark:text-emerald-400">
                ● {containersHealthyPct}% healthy
              </span>
              <KpiSparkline
                gradId="kpiContainersGrad"
                values={[
                  Math.max(15, containersHealthyPct - 14),
                  Math.max(18, containersHealthyPct - 8),
                  Math.max(20, containersHealthyPct - 11),
                  Math.max(25, containersHealthyPct - 4),
                  containersHealthyPct,
                ]}
                color="#10b981"
              />
            </div>
          </button>
        )}

        {/* 2. Virtual Machines */}
        {mods.vms && (
          <button
            type="button"
            onClick={() => onNavigate("vms")}
            className="text-left rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm hover:border-violet-500/60 transition flex flex-col justify-between gap-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">Virtual Machines</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/15 border border-violet-500/25 text-violet-400">
                <Monitor className="h-4 w-4" />
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-900 dark:text-white">{host.counters.vms_up}</span>
              <span className="text-xs text-slate-400">Running</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-rose-500 dark:text-rose-400">
                ● {host.counters.vms_down} Stopped
              </span>
              <svg viewBox="0 0 48 26" className="h-6 w-12 shrink-0">
                <path
                  d="M 5 23 A 19 19 0 0 1 43 23"
                  fill="none"
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                />
                <path
                  d="M 5 23 A 19 19 0 0 1 43 23"
                  fill="none"
                  stroke="#a855f7"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray="60"
                  strokeDashoffset={60 * (1 - vmsRunningRatio)}
                />
                <line
                  x1="24"
                  y1="23"
                  x2={24 + 13 * Math.cos(Math.PI * (1 - vmsRunningRatio))}
                  y2={23 - 13 * Math.sin(Math.PI * (1 - vmsRunningRatio))}
                  stroke="#e2e8f0"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
          </button>
        )}

        {/* 3. CPU Utilization */}
        <div className="rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">CPU Utilization</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 border border-sky-500/25 text-sky-400">
              <Cpu className="h-4 w-4" />
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-2xl font-bold font-mono text-slate-900 dark:text-white">
              {host.cpu_percent.toFixed(1)}%
            </span>
            <KpiSparkline gradId="kpiCpuGrad" values={cpuSpark} color="#38bdf8" />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Load {host.load_avg[0]?.toFixed(2) ?? "—"}</span>
            <span className="font-semibold text-slate-700 dark:text-slate-200">{host.cpu_cores} Cores</span>
          </div>
        </div>

        {/* 4. Memory Allocation */}
        <div className="rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">Memory Allocation</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 border border-indigo-500/25 text-indigo-400">
              <MemoryStick className="h-4 w-4" />
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-1">
            <div className="truncate">
              <span className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                {formatBytes(host.mem_used_bytes, 1)}
              </span>
              <span className="text-[11px] text-slate-400"> / {formatBytes(host.mem_total_bytes, 0)}</span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-300">
              {host.mem_percent.toFixed(1)}%
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-400 via-blue-500 to-violet-500 transition-all"
                style={{ width: `${Math.min(100, host.mem_percent)}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-400">● {formatBytes(host.mem_available_bytes, 1)} libre</div>
          </div>
        </div>

        {/* 5. Network Traffic */}
        {mods.network && (
          <div className="rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-300">Network Traffic</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-500/15 border border-teal-500/25 text-teal-400">
                <Network className="h-4 w-4" />
              </span>
            </div>
            <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white truncate">
              {formatBitrate(totalNetBps)}
            </div>
            <div className="grid grid-cols-2 gap-1 text-[10px]">
              <div>
                <div className="text-slate-400">Ingress</div>
                <div className="inline-flex items-center gap-0.5 font-mono font-semibold text-emerald-500 dark:text-emerald-400">
                  <ArrowUpRight className="h-3 w-3 shrink-0" />
                  {formatBitrate(network?.total_rx_bytes_per_sec ?? 0)}
                </div>
              </div>
              <div>
                <div className="text-slate-400">Egress</div>
                <div className="inline-flex items-center gap-0.5 font-mono font-semibold text-rose-500 dark:text-rose-400">
                  <ArrowDownRight className="h-3 w-3 shrink-0" />
                  {formatBitrate(network?.total_tx_bytes_per_sec ?? 0)}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ====================================================================
          ROW 2 : PERFECTLY ALIGNED 7-COL PERFORMANCE + 5-COL DISTRIBUTION
         ==================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Left 7 cols: Dual-curve CPU & RAM History (with inline header toggle to Network) */}
        <div className="xl:col-span-7 flex flex-col">
          {perfTab === "resources" || !mods.network ? (
            <ResourceHistoryChart
              host={host}
              defaultWindow="24h"
              title="Cluster & Host Performance (CPU vs RAM)"
              className="flex-1"
              headerExtra={
                mods.network ? (
                  <button
                    type="button"
                    onClick={() => setPerfTab("network")}
                    className="inline-flex items-center gap-1 rounded-full border border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/80 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:border-pf-blue hover:text-pf-blue-light transition"
                  >
                    <Network className="h-3 w-3" />
                    Réseau
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setPerfTab("resources")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-pf-blue/60 bg-pf-blue/15 px-3 py-1 text-xs font-semibold text-pf-blue dark:text-sky-300 hover:bg-pf-blue hover:text-white transition"
                >
                  <Activity className="h-3.5 w-3.5" />
                  Revenir à CPU &amp; RAM
                </button>
              </div>
              <NetworkChart network={network} />
            </div>
          )}
        </div>

        {/* Right 5 cols: Host Status & Resource Distribution (Multi-row circular rings like mockup) */}
        <div className="xl:col-span-5 rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2.5">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Node Status &amp; Resource Distribution
            </h3>
            {storageModuleEnabled && (
              <button
                type="button"
                onClick={() => onNavigate("storage")}
                className="text-[11px] font-medium text-pf-blue dark:text-sky-400 hover:underline"
              >
                {storageLinkLabel}
              </button>
            )}
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-200/70 dark:border-slate-800">
                <tr>
                  <th className="py-2 text-left font-semibold">
                    {mods.storage_mounts || mods.smart ? "Host / Storage" : "Host"}
                  </th>
                  <th className="py-2 text-center font-semibold">CPU</th>
                  <th className="py-2 text-center font-semibold">RAM</th>
                  <th className="py-2 text-center font-semibold">Storage</th>
                  <th className="py-2 text-center font-semibold">{mods.smart ? "Swap / Temp" : "Swap"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {/* Primary Host Node Row */}
                <tr>
                  <td className="py-2.5 pr-2">
                    <div className="flex items-center gap-2">
                      <Server className="h-4 w-4 text-slate-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[130px]">
                          {host.hostname}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[130px]">
                          {host.os_name}
                        </div>
                      </div>
                    </div>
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

                {/* Additional Mounted Filesystems / SMART Disks styled cleanly as secondary distribution rows */}
                {secondaryMountRows.map((m) => {
                  const pct = m.percent ?? 0;
                  return (
                    <tr key={m.mountpoint}>
                      <td className="py-2.5 pr-2">
                        <div className="flex items-center gap-2">
                          <HardDrive className="h-4 w-4 text-slate-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[130px]">
                              {m.mountpoint}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 truncate max-w-[130px]">
                              {m.device.split("/").pop()} ({m.fstype})
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2 text-center text-[10px] font-mono text-slate-500">—</td>
                      <td className="py-2 text-center text-[10px] font-mono text-slate-500">
                        {formatBytes(m.used_bytes, 0)}
                      </td>
                      <td className="py-2 text-center">
                        <MiniDonutRing
                          percent={pct}
                          color={pct >= 90 ? "#ef4444" : pct >= 75 ? "#f59e0b" : "#10b981"}
                        />
                      </td>
                      <td className="py-2 text-center text-[10px] font-mono text-emerald-400">
                        {m.read_only ? "RO" : "RW"}
                      </td>
                    </tr>
                  );
                })}

                {mods.smart &&
                  smart &&
                  smart.disks.slice(0, Math.max(1, 3 - secondaryMountRows.length)).map((d) => {
                    const wear = d.wear_level_pct ?? 0;
                    const tempPct = d.temperature_c ? Math.min(100, Math.round((d.temperature_c / 70) * 100)) : 0;
                    return (
                      <tr key={d.device}>
                        <td className="py-2.5 pr-2">
                          <div className="flex items-center gap-2">
                            <HardDrive className="h-4 w-4 text-emerald-400 shrink-0" />
                            <div className="min-w-0">
                              <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[130px]">
                                {d.device.replace("/dev/", "")}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[130px]">
                                {d.model || d.protocol}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2 text-center text-[10px] font-mono text-slate-400">{d.protocol}</td>
                        <td className="py-2 text-center">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              d.smart_status === "PASSED"
                                ? "bg-emerald-500/15 text-emerald-400"
                                : "bg-red-500/15 text-red-400"
                            }`}
                          >
                            {d.smart_status}
                          </span>
                        </td>
                        <td className="py-2 text-center">
                          <MiniDonutRing
                            percent={wear}
                            color={wear >= 80 ? "#ef4444" : wear >= 50 ? "#f59e0b" : "#10b981"}
                          />
                        </td>
                        <td className="py-2 text-center">
                          <MiniDonutRing
                            percent={tempPct}
                            label={d.temperature_c !== null && d.temperature_c !== undefined ? `${d.temperature_c}°` : "—"}
                            color={(d.temperature_c ?? 0) >= 55 ? "#f59e0b" : "#38bdf8"}
                          />
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ====================================================================
          ROW 3 : LIVE INSTANCES TABLE (DOCKER & VMS) + RECENT ACTIVITY & ALERTS
         ==================================================================== */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Left 9 cols: Unified Live Instances (hidden when both Docker & VMs are disabled) */}
        {hasInstancesModule && (
        <div className="xl:col-span-9 rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {instancesTitle}
              <span className="ml-2 font-mono text-xs font-normal text-slate-400">
                ({unifiedInstances.length})
              </span>
            </h3>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="inline-flex rounded-lg border border-pf-border dark:border-slate-700/80 bg-slate-100/70 dark:bg-slate-900/70 p-0.5 text-[11px]">
                {availableInstanceFilters.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setInstanceFilter(f)}
                    className={`rounded-md px-2 py-0.5 font-semibold transition ${
                      effectiveInstanceFilter === f
                        ? "bg-pf-blue text-white"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {f === "ALL" ? "Tous" : f}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowFilterBar((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  showFilterBar || instanceQuery
                    ? "border-pf-blue bg-pf-blue/15 text-pf-blue dark:text-sky-300"
                    : "border-pf-border dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                Filtrer
              </button>
            </div>
          </div>

          {showFilterBar && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={instanceQuery}
                onChange={(e) => setInstanceQuery(e.target.value)}
                placeholder="Rechercher par nom, ID, IP, port, type..."
                className="w-full rounded-lg border border-pf-border dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-8 pr-3 py-1.5 text-xs"
              />
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800/80 text-xs">
              <thead className="text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="py-2 pr-2 text-left">Status</th>
                  <th className="py-2 px-2 text-left">Name &amp; ID</th>
                  <th className="py-2 px-2 text-left">Type</th>
                  <th className="py-2 px-2 text-left hidden lg:table-cell">Node</th>
                  <th className="py-2 px-2 text-right">CPU</th>
                  <th className="py-2 px-2 text-right">RAM</th>
                  <th className="py-2 px-2 text-left">IP / Ports</th>
                  <th className="py-2 px-2 text-left hidden md:table-cell">State</th>
                  <th className="py-2 pl-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {unifiedInstances.slice(0, 12).map((row) => {
                  const key = `${row.kind === "DOCKER" ? "c" : "v"}:${row.id}`;
                  const isBusy = busyKey === key;
                  return (
                    <tr key={key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition">
                      <td className="py-2.5 pr-2">
                        <span
                          className={`inline-block h-2.5 w-2.5 rounded-full ${
                            row.status === "UP"
                              ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]"
                              : "bg-slate-500"
                          }`}
                          title={row.status}
                        />
                      </td>
                      <td className="py-2.5 px-2">
                        <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[170px]">
                          {row.name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">{row.shortId}</div>
                      </td>
                      <td className="py-2.5 px-2">
                        <span
                          className={`inline-flex rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                            row.kind === "DOCKER"
                              ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-500/35"
                              : "bg-violet-500/15 text-violet-600 dark:text-violet-300 border border-violet-500/35"
                          }`}
                        >
                          {row.kind}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-slate-400 hidden lg:table-cell truncate max-w-[110px]">
                        {host.hostname}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-700 dark:text-slate-200">
                        {row.cpu !== null ? `${row.cpu.toFixed(1)}%` : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-slate-700 dark:text-slate-200">
                        {row.ramBytes !== null ? formatBytes(row.ramBytes, 1) : "—"}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[11px] text-slate-500 dark:text-slate-300">
                        <div className="flex items-center gap-1.5 max-w-[160px] truncate">
                          <span className="truncate">{row.endpoint || "—"}</span>
                          {row.traefikUrl && (
                            <a
                              href={row.traefikUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Ouvrir ${row.traefikUrl}`}
                              className="text-sky-400 hover:underline shrink-0"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-[11px] text-slate-400 hidden md:table-cell truncate max-w-[110px]">
                        {row.stateDetail}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!canOperate || isBusy || row.status === "UP"}
                            onClick={() =>
                              row.kind === "DOCKER"
                                ? handleContainerAction(row.raw, "start")
                                : handleVmAction(row.raw, "start")
                            }
                            title="Démarrer"
                            className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-1 text-emerald-500 hover:bg-emerald-500 hover:text-white disabled:opacity-30 transition"
                          >
                            <Play className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!canOperate || isBusy || row.status !== "UP"}
                            onClick={() =>
                              row.kind === "DOCKER"
                                ? handleContainerAction(row.raw, "stop")
                                : handleVmAction(row.raw, "shutdown")
                            }
                            title="Arrêter"
                            className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-1 text-rose-400 hover:bg-rose-500 hover:text-white disabled:opacity-30 transition"
                          >
                            <Square className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!canOperate || isBusy || row.status !== "UP"}
                            onClick={() =>
                              row.kind === "DOCKER"
                                ? handleContainerAction(row.raw, "restart")
                                : handleVmAction(row.raw, "reboot")
                            }
                            title="Redémarrer"
                            className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-1 text-sky-400 hover:bg-sky-500 hover:text-white disabled:opacity-30 transition"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={row.kind === "VM" && (!canOperate || row.status !== "UP")}
                            onClick={() =>
                              row.kind === "DOCKER"
                                ? onOpenContainerLogs(row.raw)
                                : onOpenVmConsole(row.raw)
                            }
                            title={row.kind === "DOCKER" ? "Logs en direct" : "Ouvrir console VM"}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-1 text-slate-600 dark:text-slate-300 hover:bg-pf-blue hover:text-white disabled:opacity-30 transition"
                          >
                            <Terminal className="h-3.5 w-3.5" />
                          </button>
                          {row.kind === "VM" && (
                            <button
                              type="button"
                              onClick={() => onOpenVmSnapshots(row.raw)}
                              title="Snapshots de la VM"
                              className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 p-1 text-violet-400 hover:bg-violet-600 hover:text-white transition"
                            >
                              <Camera className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {unifiedInstances.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-xs text-slate-500">
                      Aucune instance trouvée pour ce filtre.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        )}

        {/* Right 3 cols (or full 12 cols when Live Instances is hidden): Recent Activity & Alerts */}
        <div
          className={`${
            hasInstancesModule ? "xl:col-span-3 flex flex-col justify-between gap-4" : "xl:col-span-12 flex flex-col md:flex-row md:items-start md:justify-between gap-4"
          } rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm`}
        >
          <div className={`space-y-3 ${hasInstancesModule ? "" : "flex-1"}`}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Activity &amp; Alerts
              </h3>
              {alerts.length === 0 ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              )}
            </div>

            <div className="space-y-3 text-xs">
              {activityFeed.map((item) => (
                <div key={item.id} className="flex items-start gap-2.5">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.dot}`} />
                  <p className="text-slate-700 dark:text-slate-200 leading-relaxed">{item.text}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Bottom stacked sleek action buttons */}
          {hasQuickActions && (
            <div
              className={`space-y-2 text-xs ${
                hasInstancesModule
                  ? "border-t border-slate-200 dark:border-slate-800 pt-3"
                  : "border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800 pt-3 md:pt-0 md:pl-4 md:w-64 shrink-0"
              }`}
            >
              {mods.smart && canOperate && (
                <button
                  type="button"
                  disabled={refreshingSmart}
                  onClick={handleRefreshSmart}
                  className="w-full flex items-center gap-2.5 rounded-lg border border-pf-border dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 text-sky-400 ${refreshingSmart ? "animate-spin" : ""}`} />
                  Rafraîchir disques SMART
                </button>
              )}
              {canOperate && (
                <button
                  type="button"
                  disabled={flushingRam}
                  onClick={handleFlushRamToDisk}
                  className="w-full flex items-center gap-2.5 rounded-lg border border-pf-border dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5 text-emerald-400" />
                  {flushingRam ? "Sauvegarde..." : "Flusher RAM → Disque"}
                </button>
              )}
              {storageModuleEnabled && (
                <button
                  type="button"
                  onClick={() => onNavigate("storage")}
                  className="w-full flex items-center gap-2.5 rounded-lg border border-pf-border dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 px-3 py-2 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition"
                >
                  <HardDrive className="h-3.5 w-3.5 text-violet-400" />
                  {storageButtonLabel}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
