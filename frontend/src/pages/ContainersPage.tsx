import React, { useMemo, useState } from "react";
import { Box, FileText, Play, RotateCw, Search, Square } from "lucide-react";
import { api } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import type { ContainerInfo } from "../types";
import { formatBytes } from "../utils/format";

interface ContainersPageProps {
  onOpenLogs: (container: ContainerInfo) => void;
}

export const ContainersPage: React.FC<ContainersPageProps> = ({ onOpenLogs }) => {
  const { containers, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UP" | "DOWN">("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const items = useMemo(() => {
    const list = containers?.items || [];
    const q = query.trim().toLowerCase();
    return list.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (!q) return true;
      const labels = Object.entries(c.labels)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      const hay = `${c.name} ${c.id} ${c.short_id} ${c.image} ${c.status} ${c.tags.join(" ")} ${labels}`.toLowerCase();
      return hay.includes(q);
    });
  }, [containers, query, statusFilter]);

  const runAction = async (c: ContainerInfo, action: "start" | "stop" | "restart") => {
    setBusyId(c.id);
    setToast(null);
    try {
      const res = await api.containerAction(c.id, action);
      setToast({ type: "ok", msg: res.message });
      triggerRefresh();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'action conteneur." });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Box className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            Conteneurs Docker
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Endpoint : <span className="font-mono">{containers?.docker_host || "unix:///var/run/docker.sock"}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrer par nom, ID, image, tag..."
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

      {containers && !containers.available && (
        <div className="rounded border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40 p-4 text-xs text-amber-900 dark:text-amber-200">
          {containers.message || "Démon Docker indisponible."}
        </div>
      )}

      <div className="overflow-x-auto rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
          <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-4 py-3">Conteneur</th>
              <th className="px-4 py-3">État</th>
              <th className="px-4 py-3">Image</th>
              <th className="px-4 py-3">Ports</th>
              <th className="px-4 py-3">CPU / RAM</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((c) => {
              const isBusy = busyId === c.id;
              return (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{c.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{c.short_id}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={c.status} detail={c.state_detail} />
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{c.state_detail}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">
                    <div>{c.image}</div>
                    {c.tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {c.tags.slice(0, 4).map((t) => (
                          <span
                            key={t}
                            className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-sans text-slate-600 dark:text-slate-300"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {c.ports.length > 0 ? (
                      <div className="space-y-0.5">
                        {c.ports.map((p, idx) => (
                          <div key={idx}>
                            {p.public_port ? `${p.host_ip || "0.0.0.0"}:${p.public_port}→` : ""}
                            {p.private_port}/{p.protocol}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">
                    <div>{c.cpu_percent !== null && c.cpu_percent !== undefined ? `${c.cpu_percent.toFixed(1)}% CPU` : "—"}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatBytes(c.mem_used_bytes)}
                      {c.mem_limit_bytes ? ` / ${formatBytes(c.mem_limit_bytes, 0)}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => onOpenLogs(c)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Logs
                      </button>

                      {c.status !== "UP" ? (
                        <button
                          onClick={() => runAction(c, "start")}
                          disabled={!canOperate || isBusy}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                        >
                          <Play className="h-3.5 w-3.5" />
                          Démarrer
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={() => runAction(c, "restart")}
                            disabled={!canOperate || isBusy}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                            Redémarrer
                          </button>
                          <button
                            onClick={() => runAction(c, "stop")}
                            disabled={!canOperate || isBusy}
                            className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40"
                          >
                            <Square className="h-3.5 w-3.5" />
                            Arrêter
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
                  Aucun conteneur Docker trouvé.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
