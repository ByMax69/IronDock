import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  PackageCheck,
  RefreshCw,
  Search,
  Server,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { ContainerUpdateStatus, ContainerUpdatesResponse } from "../types";

type UpdateFilter = "ALL" | "UPDATE" | "OK" | "OTHER";

function shortDigest(digest?: string | null): string {
  if (!digest) return "—";
  return digest.startsWith("sha256:") ? `sha256:${digest.slice(7, 19)}` : digest.slice(0, 18);
}

export const ContainerUpdatesPage: React.FC = () => {
  const { canOperate } = useAuth();
  const [data, setData] = useState<ContainerUpdatesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [notifyNtfy, setNotifyNtfy] = useState(true);
  const [filter, setFilter] = useState<UpdateFilter>("ALL");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const loadCached = useCallback(async () => {
    try {
      const res = await api.getContainerUpdates();
      setData(res);
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de charger l'état des mises à jour Docker." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCached();
  }, [loadCached]);

  const handleCheckAll = async () => {
    setChecking(true);
    setToast(null);
    try {
      const res = await api.checkContainerUpdates({ notify_ntfy: notifyNtfy });
      setData(res);
      setToast({
        type: "ok",
        msg:
          res.updates_available > 0
            ? `${res.total} conteneur(s) analysé(s) : ${res.updates_available} image(s) plus récente(s) disponible(s).`
            : `${res.total} conteneur(s) analysé(s) : toutes les images vérifiées sont à jour.`,
      });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Erreur lors de la vérification des registres." });
    } finally {
      setChecking(false);
    }
  };

  const handleCheckOne = async (containerId: string, name: string) => {
    setCheckingId(containerId);
    setToast(null);
    try {
      const res = await api.checkContainerUpdates({ container_id: containerId, notify_ntfy: false });
      setData(res);
      setToast({ type: "ok", msg: `Vérification du registre terminée pour ${name}.` });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || `Échec vérification pour ${name}.` });
    } finally {
      setCheckingId(null);
    }
  };

  const items = (data?.items || []).filter((item) => {
    if (filter === "UPDATE" && item.status !== "update_available") return false;
    if (filter === "OK" && item.status !== "up_to_date") return false;
    if (filter === "OTHER" && item.status !== "local_only" && item.status !== "error") return false;
    const q = query.trim().toLowerCase();
    if (q && !`${item.container_name} ${item.image} ${item.registry} ${item.repository} ${item.tag}`.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const renderBadge = (status: ContainerUpdateStatus) => {
    if (status === "update_available") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 px-2.5 py-0.5 text-[11px] font-bold">
          <ArrowUpCircle className="h-3.5 w-3.5" />
          Mise à jour dispo
        </span>
      );
    }
    if (status === "up_to_date") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 px-2.5 py-0.5 text-[11px] font-semibold">
          <CheckCircle2 className="h-3.5 w-3.5" />
          À jour
        </span>
      );
    }
    if (status === "local_only") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 px-2.5 py-0.5 text-[11px] font-semibold">
          <Server className="h-3.5 w-3.5" />
          Local / Digest fixe
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 px-2.5 py-0.5 text-[11px] font-semibold">
        <AlertTriangle className="h-3.5 w-3.5" />
        Erreur registre
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <PackageCheck className="h-5 w-5 text-pf-blue dark:text-pf-blue-light" />
            Mises à jour des Images Docker
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Compare les digests locaux (<span className="font-mono">RepoDigests</span>) aux manifestes distants OCI / Docker Hub / GHCR / registres privés.
          </p>
        </div>

        {canOperate && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyNtfy}
                onChange={(e) => setNotifyNtfy(e.target.checked)}
                className="accent-pf-blue"
              />
              <span>Notifier NTFY si MàJ</span>
            </label>
            <button
              type="button"
              onClick={handleCheckAll}
              disabled={checking}
              className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Interrogation des registres..." : "Vérifier toutes les images"}
            </button>
          </div>
        )}
      </div>

      {toast && (
        <div
          className={`flex items-center gap-2 rounded border px-3 py-2 text-xs font-medium ${
            toast.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
          }`}
        >
          {toast.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Conteneurs analysés</div>
          <div className="mt-2 text-2xl font-bold font-mono text-slate-900 dark:text-white">{data?.total ?? 0}</div>
          <div className="mt-1 text-[11px] text-slate-400">
            {data?.checked_at ? `Dernier scan : ${new Date(data.checked_at).toLocaleString("fr-FR")}` : "Jamais analysé"}
          </div>
        </div>
        <div className="rounded border border-amber-300/70 dark:border-amber-800/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
            Mises à jour disponibles
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-amber-600 dark:text-amber-400">
            {data?.updates_available ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">Digest distant différent du local</div>
        </div>
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
            Images à jour
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
            {data?.up_to_date ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">Digest conforme au registre</div>
        </div>
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Locaux / Erreurs</div>
          <div className="mt-2 text-2xl font-bold font-mono text-slate-700 dark:text-slate-200">
            {(data?.local_only ?? 0) + (data?.errors ?? 0)}
          </div>
          <div className="mt-1 text-[11px] text-slate-400">
            {data?.local_only ?? 0} local • {data?.errors ?? 0} erreur(s)
          </div>
        </div>
      </div>

      {/* Filters + Table */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 px-4 py-3">
          <div className="inline-flex flex-wrap rounded border border-slate-300 dark:border-slate-600 p-0.5 text-[11px]">
            {(
              [
                ["ALL", `Tous (${data?.total ?? 0})`],
                ["UPDATE", `MàJ dispo (${data?.updates_available ?? 0})`],
                ["OK", `À jour (${data?.up_to_date ?? 0})`],
                ["OTHER", `Locaux / Erreurs (${(data?.local_only ?? 0) + (data?.errors ?? 0)})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded px-2.5 py-1 font-semibold transition ${
                  filter === id
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrer par conteneur, image, registre..."
              className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Conteneur</th>
                <th className="px-4 py-2.5">Image &amp; Registre</th>
                <th className="px-4 py-2.5">Digest local → distant</th>
                <th className="px-4 py-2.5">Statut</th>
                <th className="px-4 py-2.5">Détail</th>
                {canOperate && <th className="px-4 py-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Chargement...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    {data?.total === 0
                      ? "Aucune analyse effectuée. Cliquez sur « Vérifier toutes les images » pour lancer la détection."
                      : "Aucun conteneur ne correspond à ce filtre."}
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.container_id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            item.container_status === "UP" ? "bg-emerald-500" : "bg-slate-400"
                          }`}
                        />
                        <span>{item.container_name}</span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">{item.short_id}</div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{item.image}</div>
                      <div className="text-[10px] text-slate-400">
                        {item.registry} • tag <span className="text-pf-blue dark:text-pf-blue-light">{item.tag}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                      <div>Local : {shortDigest(item.local_digest)}</div>
                      <div
                        className={
                          item.status === "update_available"
                            ? "text-amber-600 dark:text-amber-400 font-semibold"
                            : "text-slate-400"
                        }
                      >
                        Distant : {shortDigest(item.remote_digest)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">{renderBadge(item.status)}</td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
                      {item.message}
                    </td>
                    {canOperate && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleCheckOne(item.container_id, item.container_name)}
                          disabled={checking || checkingId === item.container_id}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue disabled:opacity-40"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${checkingId === item.container_id ? "animate-spin" : ""}`}
                          />
                          Vérifier
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
