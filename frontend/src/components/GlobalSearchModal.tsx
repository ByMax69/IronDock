import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Monitor, Search, Terminal, X } from "lucide-react";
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
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UP" | "DOWN">("ALL");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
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
      const hay = `${c.name} ${c.id} ${c.short_id} ${c.image} ${c.status} ${c.tags.join(" ")} ${labels}`.toLowerCase();
      return hay.includes(q);
    });

    return { vmMatches, containerMatches };
  }, [query, statusFilter, vms, containers]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-sm pt-16 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-md border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-700 px-4 py-3">
          <Search className="h-5 w-5 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher une VM ou un conteneur (nom, ID, image, tag, IP, UP/DOWN)..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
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

        {/* Results */}
        <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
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
                  className="flex items-center justify-between gap-3 rounded px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80"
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
              {filtered.containerMatches.map((c) => (
                <div
                  key={c.id}
                  onClick={() => {
                    onSelectContainer(c);
                    onClose();
                  }}
                  className="flex items-center justify-between gap-3 rounded px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Box className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {c.name}
                        </span>
                        <StatusBadge status={c.status} />
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                        {c.short_id} • {c.image}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenContainerLogs(c);
                      onClose();
                    }}
                    className="rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                  >
                    Logs
                  </button>
                </div>
              ))}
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
