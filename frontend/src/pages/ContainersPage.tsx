import React, { useMemo, useState } from "react";
import {
  Activity,
  Box,
  Cpu,
  ExternalLink,
  FileText,
  Globe,
  LayoutGrid,
  List,
  Play,
  RotateCw,
  Search,
  Square,
  Tag,
} from "lucide-react";
import { api } from "../api/client";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import type { ContainerInfo } from "../types";
import { formatBytes } from "../utils/format";

interface ContainersPageProps {
  onOpenLogs: (container: ContainerInfo) => void;
}

type ViewMode = "cards" | "table";
type SortKey = "name" | "status" | "cpu" | "mem";

export const ContainersPage: React.FC<ContainersPageProps> = ({ onOpenLogs }) => {
  const { containers, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UP" | "DOWN">("ALL");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [sortBy, setSortBy] = useState<SortKey>("status");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const allItems = containers?.items || [];

  const summary = useMemo(() => {
    const up = allItems.filter((c) => c.status === "UP").length;
    const totalCpu = allItems.reduce((acc, c) => acc + (c.cpu_percent || 0), 0);
    const totalMem = allItems.reduce((acc, c) => acc + (c.mem_used_bytes || 0), 0);
    return { total: allItems.length, up, down: allItems.length - up, totalCpu, totalMem };
  }, [allItems]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = allItems.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (!q) return true;
      const labels = Object.entries(c.labels)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      const traefik = (c.traefik_urls || []).join(" ");
      const hay = `${c.name} ${c.id} ${c.short_id} ${c.image} ${c.status} ${c.tags.join(" ")} ${traefik} ${labels}`.toLowerCase();
      return hay.includes(q);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "status") {
        if (a.status !== b.status) return a.status === "UP" ? -1 : 1;
        return a.name.localeCompare(b.name);
      }
      if (sortBy === "cpu") return (b.cpu_percent || 0) - (a.cpu_percent || 0);
      if (sortBy === "mem") return (b.mem_used_bytes || 0) - (a.mem_used_bytes || 0);
      return a.name.localeCompare(b.name);
    });
  }, [allItems, query, statusFilter, sortBy]);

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
      {/* Header */}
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

        {/* Controls: Search, Status, Sort, View Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nom, ID, image, tag, label..."
              className="w-60 rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white focus:border-pf-blue focus:outline-none"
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

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            aria-label="Trier les conteneurs"
            className="rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:border-pf-blue focus:outline-none"
          >
            <option value="status">Trier : État</option>
            <option value="name">Trier : Nom</option>
            <option value="cpu">Trier : CPU</option>
            <option value="mem">Trier : RAM</option>
          </select>

          <div className="inline-flex rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark p-0.5">
            <button
              onClick={() => setViewMode("cards")}
              title="Vue cartes"
              className={`rounded p-1.5 transition ${
                viewMode === "cards"
                  ? "bg-pf-blue text-white"
                  : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => setViewMode("table")}
              title="Vue tableau"
              className={`rounded p-1.5 transition ${
                viewMode === "table"
                  ? "bg-pf-blue text-white"
                  : "text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-4 py-3 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Total Conteneurs
          </div>
          <div className="mt-1 flex items-baseline gap-3">
            <span className="text-2xl font-bold text-slate-900 dark:text-white">{summary.total}</span>
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              {summary.up} UP
            </span>
            <span className="text-xs font-semibold text-slate-400">{summary.down} DOWN</span>
          </div>
        </div>

        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-4 py-3 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
            CPU cumulé
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white">
            {summary.totalCpu.toFixed(1)}%
          </div>
        </div>

        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-4 py-3 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            RAM conteneurs
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white">
            {formatBytes(summary.totalMem)}
          </div>
        </div>

        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-4 py-3 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Taux de disponibilité
          </div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white">
            {summary.total > 0 ? `${Math.round((summary.up / summary.total) * 100)}%` : "—"}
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

      {/* Cards Grid View */}
      {viewMode === "cards" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {items.map((c) => {
            const isBusy = busyId === c.id;
            const memRatio =
              c.mem_used_bytes && c.mem_limit_bytes && c.mem_limit_bytes > 0
                ? Math.min(100, (c.mem_used_bytes / c.mem_limit_bytes) * 100)
                : 0;
            const cpuPct = Math.min(100, c.cpu_percent || 0);
            const [imgRepo, imgTag] = c.image.includes(":") ? c.image.split(/:(?=[^:]+$)/) : [c.image, "latest"];

            return (
              <div
                key={c.id}
                className={`flex flex-col justify-between rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm transition hover:shadow-md border-l-4 ${
                  c.status === "UP" ? "border-l-pf-success" : "border-l-slate-400"
                }`}
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Box className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate" title={c.name}>
                          {c.name}
                        </h3>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        <span>{c.short_id}</span>
                        <span>•</span>
                        <span className="truncate">{c.state_detail}</span>
                      </div>
                    </div>
                    <StatusBadge status={c.status} detail={c.state_detail} />
                  </div>

                  {/* Image Pill */}
                  <div className="mt-3 flex items-center gap-1.5 rounded bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700 px-2.5 py-1.5 font-mono text-[11px]">
                    <span className="truncate text-slate-700 dark:text-slate-200" title={c.image}>
                      {imgRepo}
                    </span>
                    <span className="shrink-0 rounded bg-pf-blue/10 px-1.5 py-0.5 text-[10px] font-semibold text-pf-blue dark:text-pf-blue-light">
                      :{imgTag}
                    </span>
                  </div>

                  {/* Resource Bars */}
                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-500 dark:text-slate-400">CPU</span>
                        <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                          {c.cpu_percent !== null && c.cpu_percent !== undefined ? `${c.cpu_percent.toFixed(1)}%` : "—"}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            cpuPct >= 80 ? "bg-pf-danger" : cpuPct >= 50 ? "bg-pf-warning" : "bg-pf-blue"
                          }`}
                          style={{ width: `${cpuPct}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-500 dark:text-slate-400">Mémoire</span>
                        <span className="font-mono font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {formatBytes(c.mem_used_bytes, 0)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            memRatio >= 85 ? "bg-pf-danger" : memRatio >= 65 ? "bg-pf-warning" : "bg-sky-500"
                          }`}
                          style={{ width: `${memRatio}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Traefik URLs (clickable links) */}
                  {(c.traefik_urls || []).length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      {(c.traefik_urls || [])
                        .filter((u) => /^https?:\/\//i.test(u))
                        .map((url) => (
                          <a
                            key={url}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Ouvrir ${url} (Traefik)`}
                            className="inline-flex items-center gap-1 rounded border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/80 dark:bg-indigo-950/40 px-2 py-0.5 font-mono text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-600 hover:text-white hover:border-indigo-600 transition max-w-full"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{url.replace(/^https?:\/\//i, "")}</span>
                          </a>
                        ))}
                    </div>
                  )}

                  {/* Ports & Tags */}
                  <div className="mt-3 space-y-2">
                    {c.ports.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Globe className="h-3 w-3 text-slate-400 shrink-0" />
                        {c.ports.slice(0, 4).map((p, idx) => (
                          <span
                            key={idx}
                            className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                          >
                            {p.public_port ? `${p.public_port}→` : ""}
                            {p.private_port}/{p.protocol}
                          </span>
                        ))}
                      </div>
                    )}

                    {c.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <Tag className="h-3 w-3 text-slate-400 shrink-0" />
                        {c.tags.slice(0, 5).map((t) => (
                          <span
                            key={t}
                            className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-700/70 pt-3">
                  <button
                    onClick={() => onOpenLogs(c)}
                    className="inline-flex items-center gap-1.5 rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Logs
                  </button>

                  <div className="inline-flex items-center gap-1.5">
                    {c.status !== "UP" ? (
                      <button
                        onClick={() => runAction(c, "start")}
                        disabled={!canOperate || isBusy}
                        className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5" />
                        Démarrer
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => runAction(c, "restart")}
                          disabled={!canOperate || isBusy}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
                        >
                          <RotateCw className="h-3.5 w-3.5" />
                          Redémarrer
                        </button>
                        <button
                          onClick={() => runAction(c, "stop")}
                          disabled={!canOperate || isBusy}
                          className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40"
                        >
                          <Square className="h-3.5 w-3.5" />
                          Arrêter
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {items.length === 0 && (
            <div className="col-span-full rounded border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-xs text-slate-500">
              Aucun conteneur Docker trouvé.
            </div>
          )}
        </div>
      ) : (
        /* Table View */
        <div className="overflow-x-auto rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-3">Conteneur</th>
                <th className="px-4 py-3">État</th>
                <th className="px-4 py-3">Image</th>
                <th className="px-4 py-3">URLs Traefik / Ports</th>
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
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">{c.image}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                      {(c.traefik_urls || [])
                        .filter((u) => /^https?:\/\//i.test(u))
                        .map((url) => (
                          <div key={url}>
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Ouvrir ${url} (Traefik)`}
                              className="inline-flex items-center gap-1 rounded border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/80 dark:bg-indigo-950/40 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-600 hover:text-white transition"
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" />
                              <span>{url.replace(/^https?:\/\//i, "")}</span>
                            </a>
                          </div>
                        ))}
                      {c.ports.length > 0 ? (
                        c.ports.map((p, idx) => (
                          <div key={idx}>
                            {p.public_port ? `${p.host_ip || "0.0.0.0"}:${p.public_port}→` : ""}
                            {p.private_port}/{p.protocol}
                          </div>
                        ))
                      ) : (c.traefik_urls || []).length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-200">
                      <div>
                        {c.cpu_percent !== null && c.cpu_percent !== undefined ? `${c.cpu_percent.toFixed(1)}% CPU` : "—"}
                      </div>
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
      )}
    </div>
  );
};
