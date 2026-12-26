import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  ExternalLink,
  FileText,
  Monitor,
  Play,
  RotateCw,
  Search,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useRealtime } from "../context/RealtimeContext";
import type { ContainerInfo, VmInfo } from "../types";
import { StatusBadge } from "./StatusBadge";

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  vms: VmInfo[];
  containers: ContainerInfo[];
  canOperate: boolean;
  onSelectVm: (vm: VmInfo) => void;
  onOpenVmConsole: (vm: VmInfo) => void;
  onSelectContainer: (container: ContainerInfo) => void;
  onOpenContainerLogs: (container: ContainerInfo) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  vms,
  containers,
  canOperate,
  onSelectVm,
  onOpenVmConsole,
  onSelectContainer,
  onOpenContainerLogs,
}) => {
  const { triggerRefresh } = useRealtime();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UP" | "DOWN">("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setActionFeedback(null);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const vmMatches = vms.filter((vm) => {
      if (statusFilter !== "ALL" && vm.status !== statusFilter) return false;
      if (!q) return true;
      const hay = `${vm.name} ${vm.id} ${vm.status} ${vm.os_variant || ""} ${vm.ip_addresses.join(" ")} ${vm.tags.join(" ")}`.toLowerCase();
      return hay.includes(q);
    });

    const containerMatches = containers.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (!q) return true;
      const labels = Object.entries(c.labels)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      const traefik = (c.traefik_urls || []).join(" ");
      const hay = `${c.name} ${c.id} ${c.short_id} ${c.image} ${c.status} ${c.tags.join(" ")} ${traefik} ${labels}`.toLowerCase();
      return hay.includes(q);
    });

    return { vmMatches, containerMatches };
  }, [query, statusFilter, vms, containers]);

  const runContainerAction = async (
    e: React.MouseEvent,
    container: ContainerInfo,
    action: "start" | "stop" | "restart"
  ) => {
    e.stopPropagation();
    if (!canOperate || busyId) return;
    setBusyId(container.id);
    setActionFeedback(null);
    try {
      const res = await api.containerAction(container.id, action);
      setActionFeedback({ type: "ok", msg: res.message });
      triggerRefresh();
    } catch (err: any) {
      setActionFeedback({
        type: "err",
        msg: err?.message || `Échec de l'action '${action}' sur ${container.name}.`,
      });
    } finally {
      setBusyId(null);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-sm pt-12 sm:pt-16 px-3 sm:px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-md border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 border-b border-slate-200 dark:border-slate-700 px-4 py-3">
          <Search className="h-5 w-5 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher VM, conteneur, image, tag, URL Traefik, UP/DOWN..."
            className="flex-1 min-w-[160px] bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          <div className="flex items-center gap-1">
            {(["ALL", "UP", "DOWN"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`rounded px-2 py-0.5 text-xs font-semibold transition ${
                  statusFilter === st
                    ? "bg-pf-blue text-white"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                {st === "ALL" ? "Tous" : st}
              </button>
            ))}
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600"
            aria-label="Fermer la recherche"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Action Feedback Toast */}
        {actionFeedback && (
          <div
            className={`px-4 py-2 text-xs font-medium border-b ${
              actionFeedback.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
                : "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
            }`}
          >
            {actionFeedback.msg}
          </div>
        )}

        {/* Results */}
        <div className="max-h-[68vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.vmMatches.length > 0 && (
            <div className="p-2">
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Machines Virtuelles ({filtered.vmMatches.length})
              </div>
              {filtered.vmMatches.map((vm) => (
                <div
                  key={vm.id}
                  onClick={() => {
                    onSelectVm(vm);
                    onClose();
                  }}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Monitor className="h-4 w-4 shrink-0 text-pf-blue dark:text-pf-blue-light" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {vm.name}
                        </span>
                        <StatusBadge status={vm.status} />
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                        {vm.id.slice(0, 8)} • {vm.vcpus} vCPU • {vm.memory_mb} MiB
                        {vm.ip_addresses[0] ? ` • ${vm.ip_addresses[0]}` : ""}
                      </div>
                    </div>
                  </div>
                  {canOperate && vm.status === "UP" && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenVmConsole(vm);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 rounded border border-pf-blue px-2 py-1 text-xs font-medium text-pf-blue hover:bg-pf-blue hover:text-white transition"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      Console
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {filtered.containerMatches.length > 0 && (
            <div className="p-2">
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Conteneurs Docker ({filtered.containerMatches.length})
              </div>
              {filtered.containerMatches.map((c) => {
                const isBusy = busyId === c.id;
                const safeUrls = (c.traefik_urls || []).filter((u) => /^https?:\/\//i.test(u));
                return (
                  <div
                    key={c.id}
                    onClick={() => {
                      onSelectContainer(c);
                      onClose();
                    }}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 rounded px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <Box className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {c.name}
                          </span>
                          <StatusBadge status={c.status} />
                          {safeUrls.slice(0, 2).map((url) => (
                            <a
                              key={url}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title={`Ouvrir ${url} (Traefik)`}
                              className="inline-flex items-center gap-1 rounded border border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/40 px-1.5 py-0.5 font-mono text-[10px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-600 hover:text-white transition"
                            >
                              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              <span className="max-w-[160px] truncate">{url.replace(/^https?:\/\//i, "")}</span>
                            </a>
                          ))}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                          {c.short_id} • {c.image}
                        </div>
                      </div>
                    </div>

                    {/* Direct Container Actions: Start / Restart / Stop / Logs */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {canOperate &&
                        (c.status !== "UP" ? (
                          <button
                            onClick={(e) => runContainerAction(e, c, "start")}
                            disabled={isBusy}
                            title="Démarrer le conteneur"
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 transition"
                          >
                            <Play className="h-3 w-3" />
                            Démarrer
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={(e) => runContainerAction(e, c, "restart")}
                              disabled={isBusy}
                              title="Redémarrer le conteneur"
                              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 transition"
                            >
                              <RotateCw className={`h-3 w-3 ${isBusy ? "animate-spin" : ""}`} />
                              <span className="hidden sm:inline">Redémarrer</span>
                            </button>
                            <button
                              onClick={(e) => runContainerAction(e, c, "stop")}
                              disabled={isBusy}
                              title="Arrêter le conteneur"
                              className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40 transition"
                            >
                              <Square className="h-3 w-3" />
                              <span className="hidden sm:inline">Arrêter</span>
                            </button>
                          </>
                        ))}

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenContainerLogs(c);
                          onClose();
                        }}
                        title="Voir les logs"
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                      >
                        <FileText className="h-3 w-3" />
                        Logs
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {filtered.vmMatches.length === 0 && filtered.containerMatches.length === 0 && (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Aucune VM ou conteneur ne correspond à « {query} ».
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
