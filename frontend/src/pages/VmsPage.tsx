import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Monitor,
  Play,
  Power,
  RotateCw,
  Search,
  Smartphone,
  Square,
  Terminal,
} from "lucide-react";
import { api } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import type { VmInfo } from "../types";

interface VmsPageProps {
  onOpenConsole: (vm: VmInfo) => void;
  onOpenSnapshots: (vm: VmInfo) => void;
}

export const VmsPage: React.FC<VmsPageProps> = ({ onOpenConsole, onOpenSnapshots }) => {
  const { vms, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UP" | "DOWN">("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDestroy, setConfirmDestroy] = useState<VmInfo | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const items = useMemo(() => {
    const list = vms?.items || [];
    const q = query.trim().toLowerCase();
    return list.filter((vm) => {
      if (statusFilter !== "ALL" && vm.status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${vm.name} ${vm.id} ${vm.status} ${vm.os_variant || ""} ${vm.ip_addresses.join(" ")} ${vm.tags.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
  }, [vms, query, statusFilter]);

  const runAction = async (vm: VmInfo, action: "start" | "shutdown" | "destroy" | "reboot" | "reset") => {
    setBusyId(vm.id);
    setToast(null);
    try {
      const res = await api.vmAction(vm.id, action);
      setToast({ type: "ok", msg: res.message });
      triggerRefresh();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'action VM." });
    } finally {
      setBusyId(null);
      setConfirmDestroy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Monitor className="h-5 w-5 text-pf-blue dark:text-pf-blue-light" />
            Machines Virtuelles (libvirt / KVM)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            URI : <span className="font-mono">{vms?.libvirt_uri || "qemu:///system"}</span>
          </p>
        </div>

        {/* Search & Status Filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrer par nom, UUID, IP, tag..."
              className="w-64 rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-pf-blue focus:outline-none"
            />
          </div>
          <div className="inline-flex rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark p-0.5 text-xs">
            {(["ALL", "UP", "DOWN"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`rounded px-2.5 py-1 font-semibold transition ${
                  statusFilter === st
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {st === "ALL" ? "Tous" : st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded border px-3 py-2 text-xs font-medium ${
            toast.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
          }`}
        >
          {toast.msg}
        </div>
      )}

      {vms && !vms.available && (
        <div className="rounded border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40 p-4 text-xs text-amber-900 dark:text-amber-200">
          {vms.message || "Service libvirt indisponible."}
        </div>
      )}

      {/* Mobile Card List (< md) */}
      <div className="space-y-3 md:hidden">
        {items.map((vm) => {
          const isBusy = busyId === vm.id;
          return (
            <div
              key={vm.id}
              className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-3.5 shadow-sm space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">{vm.name}</div>
                  <div className="font-mono text-[11px] text-slate-400 truncate">
                    {vm.vcpus} vCPU • {vm.memory_mb} MiB {vm.ip_addresses[0] ? `• ${vm.ip_addresses[0]}` : ""}
                  </div>
                </div>
                <StatusBadge status={vm.status} detail={vm.raw_state} />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <button
                  onClick={() => onOpenConsole(vm)}
                  disabled={!canOperate || vm.status !== "UP"}
                  className="inline-flex items-center gap-1 rounded border border-pf-blue px-2.5 py-1.5 font-medium text-pf-blue dark:text-pf-blue-light disabled:opacity-40"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  Console
                </button>
                {canOperate && vm.status === "UP" && (
                  <a
                    href={`/console/${encodeURIComponent(vm.id)}?proto=${
                      vm.console.vnc_available ? "vnc" : vm.console.spice_available ? "spice" : "serial"
                    }`}
                    className="inline-flex items-center gap-1 rounded border border-indigo-400 dark:border-indigo-500 px-2.5 py-1.5 font-medium text-indigo-700 dark:text-indigo-300"
                    title="Ouvrir cette VM en WebApp dédiée plein écran (installable sur iOS/Android)"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    WebApp {vm.console.vnc_available ? "VNC" : vm.console.spice_available ? "SPICE" : "TTY"}
                  </a>
                )}
                <button
                  onClick={() => onOpenSnapshots(vm)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Snapshots
                </button>
                {vm.status !== "UP" ? (
                  <button
                    onClick={() => runAction(vm, "start")}
                    disabled={!canOperate || isBusy}
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white disabled:opacity-40"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Démarrer
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => runAction(vm, "reboot")}
                      disabled={!canOperate || isBusy}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      Reboot
                    </button>
                    <button
                      onClick={() => runAction(vm, "shutdown")}
                      disabled={!canOperate || isBusy}
                      className="inline-flex items-center gap-1 rounded border border-amber-400 px-2.5 py-1.5 font-medium text-amber-700 dark:text-amber-300 disabled:opacity-40"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Arrêter
                    </button>
                    <button
                      onClick={() => setConfirmDestroy(vm)}
                      disabled={!canOperate || isBusy}
                      className="inline-flex items-center gap-1 rounded border border-red-400 px-2.5 py-1.5 font-medium text-red-700 dark:text-red-300 disabled:opacity-40"
                    >
                      <Power className="h-3.5 w-3.5" />
                      Forcer
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
        {items.length === 0 && (
          <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
            Aucune machine virtuelle trouvée.
          </div>
        )}
      </div>

      {/* Desktop Table (md+) */}
      <div className="hidden md:block overflow-x-auto rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3">Machine Virtuelle</th>
              <th className="px-4 py-3">État</th>
              <th className="px-4 py-3">Ressources</th>
              <th className="px-4 py-3">Adresse IP</th>
              <th className="px-4 py-3">Console</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((vm) => {
              const isBusy = busyId === vm.id;
              return (
                <tr key={vm.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{vm.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">
                      {vm.id.slice(0, 8)} {vm.os_variant ? `• ${vm.os_variant}` : ""}
                    </div>
                    {vm.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {vm.tags.map((t) => (
                          <span
                            key={t}
                            className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={vm.status} detail={vm.raw_state} />
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">
                    <div>{vm.vcpus} vCPU</div>
                    <div className="text-[11px] text-slate-500">
                      {vm.memory_used_mb ? `${vm.memory_used_mb} / ` : ""}
                      {vm.memory_mb} MiB
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">
                    {vm.ip_addresses.length > 0 ? vm.ip_addresses.join(", ") : <span className="text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col items-start gap-1">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => onOpenConsole(vm)}
                          disabled={!canOperate || vm.status !== "UP"}
                          title={
                            !canOperate
                              ? "Rôle operator requis"
                              : vm.status !== "UP"
                              ? "VM arrêtée"
                              : "Ouvrir la console intégrée (VNC / SPICE / Série)"
                          }
                          className="inline-flex items-center gap-1.5 rounded border border-pf-blue px-2.5 py-1 font-medium text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
                        >
                          <Terminal className="h-3.5 w-3.5" />
                          Console
                        </button>
                        {canOperate && vm.status === "UP" && (
                          <a
                            href={`/console/${encodeURIComponent(vm.id)}?proto=${
                              vm.console.vnc_available ? "vnc" : vm.console.spice_available ? "spice" : "serial"
                            }`}
                            title="Ouvrir cette VM en WebApp dédiée plein écran (installable sur smartphone)"
                            className="inline-flex items-center gap-1 rounded border border-indigo-400 dark:border-indigo-500 px-2 py-1 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-600 hover:text-white transition"
                          >
                            <Smartphone className="h-3.5 w-3.5" />
                            WebApp {vm.console.vnc_available ? "VNC" : vm.console.spice_available ? "SPICE" : "TTY"}
                          </a>
                        )}
                      </div>
                      <div className="flex gap-1 text-[10px] font-mono text-slate-400">
                        {vm.console.vnc_available && <span className="rounded bg-slate-100 dark:bg-slate-800 px-1">VNC</span>}
                        {vm.console.spice_available && <span className="rounded bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 px-1">SPICE</span>}
                        {vm.console.serial_available && <span className="rounded bg-slate-100 dark:bg-slate-800 px-1">TTY</span>}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => onOpenSnapshots(vm)}
                        title="Gérer les snapshots de la VM (créer, restaurer, supprimer)"
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Snapshots
                      </button>
                      {vm.status !== "UP" ? (
                        <button
                          onClick={() => runAction(vm, "start")}
                          disabled={!canOperate || isBusy}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Démarrer
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={() => runAction(vm, "reboot")}
                            disabled={!canOperate || isBusy}
                            title="Redémarrer (ACPI)"
                            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            Redémarrer
                          </button>
                          <button
                            onClick={() => runAction(vm, "shutdown")}
                            disabled={!canOperate || isBusy}
                            title="Arrêt propre via signal ACPI"
                            className="inline-flex items-center gap-1 rounded border border-amber-400 px-2 py-1 font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 disabled:opacity-40"
                          >
                            <Square className="h-3.5 w-3.5" />
                            Arrêter
                          </button>
                          <button
                            onClick={() => setConfirmDestroy(vm)}
                            disabled={!canOperate || isBusy}
                            title="Arrêt forcé immédiat (destroy)"
                            className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40"
                          >
                            <Power className="h-3.5 w-3.5" />
                            Forcer
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                  Aucune machine virtuelle trouvée.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Confirmation modal for force destroy */}
      {confirmDestroy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
          <div className="w-full max-w-md rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-pf-card-dark p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-pf-danger shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Confirmer l&apos;arrêt forcé (destroy)
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Vous êtes sur le point de couper brutalement l&apos;alimentation de{" "}
                  <span className="font-mono font-semibold">{confirmDestroy.name}</span>. Des données non
                  synchronisées dans le système invité pourraient être perdues.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setConfirmDestroy(null)}
                className="rounded border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                onClick={() => runAction(confirmDestroy, "destroy")}
                className="rounded bg-pf-danger px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                Forcer l&apos;arrêt
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
