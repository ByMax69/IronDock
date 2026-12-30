import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  Box,
  Cpu,
  HardDrive,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "../api/client";
import { ControlPlaneDashboard } from "../components/ControlPlaneDashboard";
import { GaugeRing } from "../components/GaugeRing";
import { NetworkChart } from "../components/NetworkChart";
import { ResourceHistoryChart } from "../components/ResourceHistoryChart";
import { SmartDiskCard } from "../components/SmartDiskCard";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { useUiConfig } from "../context/UiConfigContext";
import type { ContainerInfo, DashboardSectionId, VmInfo } from "../types";
import { formatBytes, formatUptime } from "../utils/format";

interface DashboardPageProps {
  onNavigate: (tab: "dashboard" | "vms" | "containers" | "updates" | "workflows" | "storage" | "settings") => void;
  onOpenVmConsole: (vm: VmInfo) => void;
  onOpenVmSnapshots: (vm: VmInfo) => void;
  onOpenContainerLogs: (container: ContainerInfo) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onNavigate,
  onOpenVmConsole,
  onOpenVmSnapshots,
  onOpenContainerLogs,
}) => {
  const { host, network, smart, mounts, alerts, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const { effectiveConfig } = useUiConfig();
  const [refreshingSmart, setRefreshingSmart] = useState(false);

  const mods = effectiveConfig.modules;

  if (effectiveConfig.layout_preset === "control_plane") {
    return (
      <ControlPlaneDashboard
        onNavigate={onNavigate}
        onOpenVmConsole={onOpenVmConsole}
        onOpenVmSnapshots={onOpenVmSnapshots}
        onOpenContainerLogs={onOpenContainerLogs}
      />
    );
  }

  const handleRefreshSmart = async () => {
    setRefreshingSmart(true);
    try {
      await api.refreshSmart();
      triggerRefresh();
    } finally {
      setRefreshingSmart(false);
    }
  };

  if (!host) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-slate-500">
        Chargement de la télémétrie hôte...
      </div>
    );
  }

  const resourceCardCount = 2 + (mods.vms ? 1 : 0) + (mods.docker ? 1 : 0);
  const resourceGridCols =
    resourceCardCount === 4
      ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-4"
      : resourceCardCount === 3
      ? "grid-cols-1 md:grid-cols-3"
      : "grid-cols-1 md:grid-cols-2";

  const renderSection = (sectionId: DashboardSectionId) => {
    if (sectionId === "resources") {
      return (
        <div key="resources" className="space-y-4">
          <div className={`grid ${resourceGridCols} gap-4`}>
            <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-3">
                <Cpu className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
                Processeur (CPU)
              </div>
              <GaugeRing
                percent={host.cpu_percent}
                label={`${host.cpu_cores} cœurs logiques`}
                sublabel={`Load 1m : ${host.load_avg[0]?.toFixed(2) ?? "—"}`}
              />
            </div>

            <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-3">
                <Activity className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
                Mémoire (RAM)
              </div>
              <GaugeRing
                percent={host.mem_percent}
                label={`${formatBytes(host.mem_used_bytes)} / ${formatBytes(host.mem_total_bytes)}`}
                sublabel={`Libre : ${formatBytes(host.mem_available_bytes)}`}
              />
            </div>

            {mods.vms && (
              <button
                onClick={() => onNavigate("vms")}
                className="text-left rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm hover:border-pf-blue transition"
              >
                <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Monitor className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
                    Machines Virtuelles
                  </span>
                  <span className="text-pf-blue dark:text-pf-blue-light">Voir →</span>
                </div>
                <div className="mt-4 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900 dark:text-white">
                    {host.counters.vms_total}
                  </span>
                  <span className="text-xs text-slate-500">domaines KVM</span>
                </div>
                <div className="mt-3 flex items-center gap-3 text-xs font-semibold">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    ● {host.counters.vms_up} UP
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    ● {host.counters.vms_down} DOWN
                  </span>
                </div>
              </button>
            )}

            {mods.docker && (
              <button
                onClick={() => onNavigate("containers")}
                className="text-left rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm hover:border-pf-blue transition"
              >
                <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Box className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    Conteneurs Docker
                  </span>
                  <span className="text-pf-blue dark:text-pf-blue-light">Voir →</span>
                </div>
                <div className="mt-4 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900 dark:text-white">
                    {host.counters.containers_total}
                  </span>
                  <span className="text-xs text-slate-500">conteneurs</span>
                </div>
                <div className="mt-3 flex items-center gap-3 text-xs font-semibold">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    ● {host.counters.containers_up} UP
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    ● {host.counters.containers_down} DOWN
                  </span>
                </div>
              </button>
            )}
          </div>

          <ResourceHistoryChart host={host} defaultWindow="24h" compact={true} />
        </div>
      );
    }

    if (sectionId === "network") {
      if (!mods.network) return null;
      return (
        <div key="network">
          <NetworkChart network={network} />
        </div>
      );
    }

    if (sectionId === "mounts") {
      if (!mods.storage_mounts) return null;
      const activeMounts = mounts ? mounts.items.filter((m) => !m.ignored) : [];
      return (
        <div
          key="mounts"
          className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Points de montage (fstab & HDD)
              </h3>
            </div>
            <button
              onClick={() => onNavigate("storage")}
              className="text-xs font-medium text-pf-blue dark:text-pf-blue-light hover:underline"
            >
              Détails →
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {activeMounts.length > 0
              ? activeMounts.slice(0, 6).map((m) => (
                  <div key={m.mountpoint}>
                    <div className="flex items-center justify-between text-xs mb-1 gap-2">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate flex items-center gap-1.5">
                        <span>{m.mountpoint}</span>
                        {!m.is_mounted && (
                          <span className="rounded bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300 px-1.5 py-0.5 font-sans text-[10px] font-bold">
                            NON MONTÉ
                          </span>
                        )}
                        {m.read_only && (
                          <span className="rounded bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 px-1.5 py-0.5 font-sans text-[10px] font-bold">
                            RO
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {m.percent !== null && m.percent !== undefined && m.total_bytes
                          ? `${formatBytes(m.used_bytes, 0)} / ${formatBytes(m.total_bytes, 0)} (${m.percent}%)`
                          : m.is_mounted
                          ? "Monté"
                          : "Hors ligne"}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          !m.is_mounted || (m.percent ?? 0) >= 90
                            ? "bg-pf-danger"
                            : (m.percent ?? 0) >= 80
                            ? "bg-pf-warning"
                            : "bg-pf-blue"
                        }`}
                        style={{ width: `${m.is_mounted ? Math.min(100, m.percent ?? 0) : 100}%` }}
                      />
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono text-slate-400 flex justify-between gap-2">
                      <span className="truncate">
                        {m.device} ({m.fstype})
                      </span>
                      {m.in_fstab && <span className="shrink-0 text-[10px] text-pf-blue-light">fstab</span>}
                    </div>
                  </div>
                ))
              : host.filesystems.map((fs) => (
                  <div key={fs.mountpoint}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {fs.mountpoint}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                        {formatBytes(fs.used_bytes, 0)} / {formatBytes(fs.total_bytes, 0)} ({fs.percent}%)
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          fs.percent >= 90 ? "bg-pf-danger" : fs.percent >= 75 ? "bg-pf-warning" : "bg-pf-blue"
                        }`}
                        style={{ width: `${Math.min(100, fs.percent)}%` }}
                      />
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono text-slate-400">
                      {fs.device} ({fs.fstype})
                    </div>
                  </div>
                ))}
          </div>
        </div>
      );
    }

    if (sectionId === "smart") {
      if (!mods.smart) return null;
      return (
        <div key="smart">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Santé matérielle & SMART ({smart?.disks.length ?? 0} disques)
              </h2>
            </div>
            {canOperate && (
              <button
                onClick={handleRefreshSmart}
                disabled={refreshingSmart}
                className="inline-flex items-center gap-1.5 rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingSmart ? "animate-spin" : ""}`} />
                Rafraîchir SMART
              </button>
            )}
          </div>

          {smart && smart.disks.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {smart.disks.map((disk) => (
                <SmartDiskCard key={disk.device} disk={disk} />
              ))}
            </div>
          ) : (
            <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500">
              {smart?.message || "Aucune donnée SMART disponible. Vérifiez les montages /dev et CAP_SYS_RAWIO."}
            </div>
          )}
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-5">
      {/* Host Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <img
            src="/icon-192.png"
            alt="IronDock"
            className="h-9 w-9 shrink-0 rounded-lg object-cover shadow-sm"
            draggable={false}
          />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                IronDock - Unified Linux Host Control Plane
              </h1>
              <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono text-xs font-semibold text-pf-blue dark:text-pf-blue-light">
                {host.hostname}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {host.os_name} • Noyau <span className="font-mono">{host.kernel}</span> • Uptime{" "}
              <span className="font-semibold text-slate-700 dark:text-slate-200">{formatUptime(host.uptime_seconds)}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <div className="text-right">
            <div className="text-slate-500 dark:text-slate-400">Load average (1 / 5 / 15m)</div>
            <div className="font-mono font-semibold text-slate-800 dark:text-slate-100">
              {host.load_avg.map((v) => v.toFixed(2)).join("  /  ")}
            </div>
          </div>
          <button
            onClick={() => onNavigate("settings")}
            title="Personnaliser l'ordre d'affichage, les modules, les thèmes et les formes"
            className="inline-flex items-center gap-1.5 rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue transition"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
            <span className="hidden sm:inline">Personnaliser</span>
          </button>
        </div>
      </div>

      {/* Active Alerts Banner */}
      {alerts.length > 0 && (
        <div className="rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-300 mb-1.5">
            <AlertTriangle className="h-4 w-4" />
            Alertes actives ({alerts.length})
          </div>
          <div className="space-y-1">
            {alerts.map((a) => {
              const srcLabel =
                a.source === "smart"
                  ? "SMART"
                  : a.source === "fstab"
                  ? "FSTAB"
                  : a.source === "host"
                  ? "HÔTE"
                  : a.source === "docker"
                  ? "DOCKER"
                  : "KVM";
              return (
                <div key={a.id} className="text-xs text-amber-900 dark:text-amber-100 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      a.severity === "critical" ? "bg-pf-danger" : "bg-pf-warning"
                    }`}
                  />
                  <span className="rounded bg-amber-200/80 dark:bg-amber-900/70 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:text-amber-200">
                    {srcLabel}
                  </span>
                  <span className="font-semibold">{a.title} :</span>
                  <span>{a.message}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* User-Ordered Modular Sections */}
      {effectiveConfig.dashboard_order.map((secId) => renderSection(secId))}
    </div>
  );
};
