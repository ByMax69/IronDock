import React, { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Eye,
  EyeOff,
  HardDrive,
  MemoryStick,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { SmartDiskCard } from "../components/SmartDiskCard";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { useUiConfig } from "../context/UiConfigContext";
import type {
  SmartFrequency,
  SmartSchedule,
  SmartScheduleListResponse,
  SmartTestType,
  TmpfsListResponse,
} from "../types";
import { formatBytes } from "../utils/format";

const DAYS_FR = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

export const StoragePage: React.FC = () => {
  const { smart, host, mounts, triggerRefresh } = useRealtime();
  const { user, canOperate } = useAuth();
  const { effectiveConfig } = useUiConfig();
  const mods = effectiveConfig.modules;
  const isAdmin = user?.role === "admin";
  const [mountFilter, setMountFilter] = useState<"ACTIVE" | "FSTAB" | "ALERTS" | "IGNORED" | "ALL">("ACTIVE");
  const [busyMount, setBusyMount] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // SMART Schedules state
  const [schedData, setSchedData] = useState<SmartScheduleListResponse | null>(null);
  const [schedName, setSchedName] = useState("Vérification SMART quotidienne");
  const [schedDevice, setSchedDevice] = useState("all");
  const [schedType, setSchedType] = useState<SmartTestType>("short");
  const [schedFreq, setSchedFreq] = useState<SmartFrequency>("daily");
  const [schedHour, setSchedHour] = useState(3);
  const [schedMinute, setSchedMinute] = useState(0);
  const [schedDow, setSchedDow] = useState(6);
  const [schedInterval, setSchedInterval] = useState(120);
  const [busySched, setBusySched] = useState<string | null>(null);

  // RAM tmpfs state
  const [tmpfsData, setTmpfsData] = useState<TmpfsListResponse | null>(null);
  const [tmpfsName, setTmpfsName] = useState("ramcache");
  const [tmpfsSizeMb, setTmpfsSizeMb] = useState(512);
  const [tmpfsMode, setTmpfsMode] = useState<"0755" | "1777" | "0750" | "0700">("0755");
  const [tmpfsNoexec, setTmpfsNoexec] = useState(true);
  const [tmpfsBusy, setTmpfsBusy] = useState(false);

  const loadSchedules = useCallback(async () => {
    try {
      setSchedData(await api.listSmartSchedules());
    } catch {
      // ignore
    }
  }, []);

  const loadTmpfs = useCallback(async () => {
    try {
      setTmpfsData(await api.listTmpfs());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadSchedules();
    loadTmpfs();
  }, [loadSchedules, loadTmpfs]);

  const handleRefreshSmart = async () => {
    setRefreshing(true);
    try {
      await api.refreshSmart();
      triggerRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);
    setBusySched("create");
    try {
      await api.createSmartSchedule({
        name: schedName.trim(),
        device: schedDevice,
        test_type: schedType,
        frequency: schedFreq,
        interval_minutes: schedFreq === "custom" ? schedInterval : null,
        run_hour: schedHour,
        run_minute: schedMinute,
        day_of_week: schedFreq === "weekly" ? schedDow : null,
        enabled: true,
      });
      setToast({ type: "ok", msg: `Planification SMART « ${schedName} » créée.` });
      await loadSchedules();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de créer la planification SMART." });
    } finally {
      setBusySched(null);
    }
  };

  const handleToggleSchedule = async (s: SmartSchedule) => {
    setBusySched(s.id);
    try {
      await api.updateSmartSchedule(s.id, { enabled: !s.enabled });
      await loadSchedules();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de la mise à jour." });
    } finally {
      setBusySched(null);
    }
  };

  const handleRunSchedule = async (s: SmartSchedule) => {
    setBusySched(s.id);
    setToast(null);
    try {
      const rec = await api.runSmartSchedule(s.id);
      setToast({ type: rec.status === "error" ? "err" : "ok", msg: rec.summary });
      await loadSchedules();
      triggerRefresh();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec du déclenchement SMART." });
    } finally {
      setBusySched(null);
    }
  };

  const handleDeleteSchedule = async (s: SmartSchedule) => {
    setBusySched(s.id);
    try {
      await api.deleteSmartSchedule(s.id);
      await loadSchedules();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de la suppression." });
    } finally {
      setBusySched(null);
    }
  };

  const handleCreateTmpfs = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);
    setTmpfsBusy(true);
    try {
      const created = await api.createTmpfs({
        name: tmpfsName.trim(),
        size_mb: tmpfsSizeMb,
        mode: tmpfsMode,
        noexec: tmpfsNoexec,
        nosuid: true,
        nodev: true,
      });
      setToast({ type: "ok", msg: `Disque RAM tmpfs monté sur ${created.mountpoint} (${tmpfsSizeMb} Mo).` });
      await loadTmpfs();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de créer le tmpfs." });
    } finally {
      setTmpfsBusy(false);
    }
  };

  const handleDeleteTmpfs = async (name: string) => {
    setToast(null);
    setTmpfsBusy(true);
    try {
      const res = await api.deleteTmpfs(name);
      setToast({ type: "ok", msg: `Disque RAM démonté (${res.mountpoint}).` });
      await loadTmpfs();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de démonter le tmpfs." });
    } finally {
      setTmpfsBusy(false);
    }
  };

  const handleToggleIgnoreMount = async (mountpoint: string, currentlyIgnored: boolean) => {
    setToast(null);
    setBusyMount(mountpoint);
    try {
      if (currentlyIgnored) {
        await api.unignoreMount(mountpoint);
        setToast({ type: "ok", msg: `Point de montage ${mountpoint} réactivé dans la surveillance.` });
      } else {
        await api.ignoreMount(mountpoint);
        setToast({ type: "ok", msg: `Point de montage ${mountpoint} inhibé (masqué du Dashboard et sans alerte).` });
      }
      triggerRefresh();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de modifier l'état d'inhibition du FS." });
    } finally {
      setBusyMount(null);
    }
  };

  const formatDate = (iso?: string | null) => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("fr-FR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-pf-blue dark:text-pf-blue-light" />
            Stockage, Santé SMART & Disques RAM (tmpfs)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Supervision SMART, planification des tests disques, partitions hôtes et création de volumes RAM tmpfs
          </p>
        </div>
        {canOperate && mods.smart && (
          <button
            onClick={handleRefreshSmart}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Forcer la relecture SMART
          </button>
        )}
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

      {/* 1. SMART Health Disks */}
      {mods.smart && (smart && smart.disks.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {smart.disks.map((disk) => (
            <SmartDiskCard key={disk.device} disk={disk} />
          ))}
        </div>
      ) : (
        <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500">
          {smart?.message || "Aucun disque SMART détecté."}
        </div>
      ))}

      {/* 2. SMART Check Scheduler */}
      {mods.smart && (
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-700 pb-3">
          <CalendarClock className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Planification des vérifications SMART
          </h2>
        </div>

        {canOperate && (
          <form onSubmit={handleCreateSchedule} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs">
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Nom</label>
              <input
                type="text"
                required
                value={schedName}
                onChange={(e) => setSchedName(e.target.value)}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-slate-900 dark:text-white focus:border-pf-blue focus:outline-none"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Disque</label>
              <select
                value={schedDevice}
                onChange={(e) => setSchedDevice(e.target.value)}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="all">Tous les disques</option>
                {(smart?.disks || []).map((d) => (
                  <option key={d.device} value={d.device}>
                    {d.device}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Type de test</label>
              <select
                value={schedType}
                onChange={(e) => setSchedType(e.target.value as SmartTestType)}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="health_scan">Scan santé (lecture)</option>
                <option value="short">Self-test court</option>
                <option value="long">Self-test étendu (long)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Fréquence</label>
              <select
                value={schedFreq}
                onChange={(e) => setSchedFreq(e.target.value as SmartFrequency)}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="hourly">Toutes les heures</option>
                <option value="daily">Quotidienne</option>
                <option value="weekly">Hebdomadaire</option>
                <option value="custom">Intervalle (min)</option>
              </select>
            </div>

            <div>
              {schedFreq === "custom" ? (
                <>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Minutes</label>
                  <input
                    type="number"
                    min={15}
                    max={43200}
                    value={schedInterval}
                    onChange={(e) => setSchedInterval(Number(e.target.value))}
                    className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                  />
                </>
              ) : (
                <>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Heure UTC {schedFreq === "weekly" ? "/ Jour" : ""}
                  </label>
                  <div className="flex gap-1">
                    {schedFreq === "weekly" && (
                      <select
                        value={schedDow}
                        onChange={(e) => setSchedDow(Number(e.target.value))}
                        className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-1.5 text-slate-900 dark:text-white"
                      >
                        {DAYS_FR.map((d, i) => (
                          <option key={d} value={i}>
                            {d.slice(0, 3)}
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="number"
                      min={0}
                      max={23}
                      value={schedHour}
                      onChange={(e) => setSchedHour(Number(e.target.value))}
                      className="w-14 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                      title="Heure (0-23 UTC)"
                    />
                    <input
                      type="number"
                      min={0}
                      max={59}
                      value={schedMinute}
                      onChange={(e) => setSchedMinute(Number(e.target.value))}
                      className="w-14 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                      title="Minute (0-59)"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="md:col-span-6 flex justify-end">
              <button
                type="submit"
                disabled={busySched === "create"}
                className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Planifier la vérification SMART
              </button>
            </div>
          </form>
        )}

        {/* Active Schedules Table */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Planification</th>
                <th className="px-3 py-2">Cible & Type</th>
                <th className="px-3 py-2">Prochaine exécution</th>
                <th className="px-3 py-2">Dernier résultat</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(schedData?.schedules || []).map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <span>{s.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          s.enabled
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                        }`}
                      >
                        {s.enabled ? "Actif" : "En pause"}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s.frequency === "custom"
                        ? `Toutes les ${s.interval_minutes} min`
                        : `${s.frequency} à ${String(s.run_hour).padStart(2, "0")}:${String(s.run_minute).padStart(2, "0")} UTC`}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-700 dark:text-slate-300">
                    <div>{s.device}</div>
                    <div className="text-[11px] text-slate-500">{s.test_type}</div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                    {formatDate(s.next_run_at)}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="text-[11px] text-slate-700 dark:text-slate-200">
                      {s.last_summary || "Jamais exécuté"}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">{formatDate(s.last_run_at)}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {canOperate && (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => handleRunSchedule(s)}
                          disabled={busySched === s.id}
                          title="Exécuter maintenant"
                          className="inline-flex items-center gap-1 rounded border border-pf-blue px-2 py-1 font-medium text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white disabled:opacity-40"
                        >
                          <Play className="h-3 w-3" />
                          Lancer
                        </button>
                        <button
                          onClick={() => handleToggleSchedule(s)}
                          disabled={busySched === s.id}
                          className="rounded border border-slate-300 dark:border-slate-600 px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                        >
                          {s.enabled ? "Pause" : "Activer"}
                        </button>
                        <button
                          onClick={() => handleDeleteSchedule(s)}
                          disabled={busySched === s.id}
                          title="Supprimer"
                          className="rounded border border-red-300 dark:border-red-800 p-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {(schedData?.schedules || []).length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    Aucune vérification SMART planifiée pour le moment.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Recent Runs */}
        {(schedData?.recent_runs || []).length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-700 pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Historique récent des vérifications
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
              {schedData!.recent_runs.slice(0, 8).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {r.status === "error" ? (
                      <XCircle className="h-3.5 w-3.5 text-pf-danger shrink-0" />
                    ) : (
                      <CheckCircle2
                        className={`h-3.5 w-3.5 shrink-0 ${
                          r.status === "warning" ? "text-pf-warning" : "text-pf-success"
                        }`}
                      />
                    )}
                    <span className="font-semibold text-slate-800 dark:text-slate-100 shrink-0">
                      {r.schedule_name}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300 truncate">{r.summary}</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0">
                    {formatDate(r.finished_at)} ({r.triggered_by})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      )}

      {/* 3. RAM Disks (tmpfs) */}
      {mods.tmpfs && (
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-3">
          <div className="flex items-center gap-2">
            <MemoryStick className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Disques RAM (tmpfs)
            </h2>
          </div>
          {tmpfsData && (
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
              RAM disponible :{" "}
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {formatBytes(tmpfsData.host_ram_available_bytes)}
              </span>{" "}
              • Plafond sécurité : {tmpfsData.max_recommended_mb} Mo • Base : {tmpfsData.base_dir}
            </div>
          )}
        </div>

        {isAdmin ? (
          <form onSubmit={handleCreateTmpfs} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end text-xs">
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Nom du volume RAM
              </label>
              <input
                type="text"
                required
                pattern="[a-zA-Z0-9][a-zA-Z0-9_-]*"
                value={tmpfsName}
                onChange={(e) => setTmpfsName(e.target.value)}
                placeholder="ex: build-cache"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-slate-900 dark:text-white focus:border-pf-blue focus:outline-none"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Taille (Mo)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={16}
                  max={tmpfsData?.max_recommended_mb || 32768}
                  value={tmpfsSizeMb}
                  onChange={(e) => setTmpfsSizeMb(Number(e.target.value))}
                  className="w-24 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
                />
                {[256, 512, 1024, 2048].map((sz) => (
                  <button
                    type="button"
                    key={sz}
                    onClick={() => setTmpfsSizeMb(sz)}
                    className={`rounded border px-2 py-1 font-mono text-[11px] ${
                      tmpfsSizeMb === sz
                        ? "border-pf-blue bg-pf-blue/10 text-pf-blue dark:text-pf-blue-light font-semibold"
                        : "border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {sz >= 1024 ? `${sz / 1024}G` : `${sz}M`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Permissions</label>
              <select
                value={tmpfsMode}
                onChange={(e) => setTmpfsMode(e.target.value as any)}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono text-slate-900 dark:text-white"
              >
                <option value="0755">0755 (standard)</option>
                <option value="1777">1777 (partagé sticky)</option>
                <option value="0750">0750 (groupe)</option>
                <option value="0700">0700 (privé root)</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tmpfsNoexec}
                  onChange={(e) => setTmpfsNoexec(e.target.checked)}
                />
                <span>noexec</span>
              </label>
              <button
                type="submit"
                disabled={tmpfsBusy}
                className="inline-flex items-center gap-1 rounded bg-pf-blue px-3 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Créer tmpfs
              </button>
            </div>
          </form>
        ) : (
          <div className="text-xs text-slate-500">
            Rôle <span className="font-mono font-semibold">admin</span> requis pour créer ou démonter un disque RAM tmpfs.
          </div>
        )}

        {/* Active tmpfs Table */}
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Point de montage</th>
                <th className="px-3 py-2">Options</th>
                <th className="px-3 py-2">Utilisé / Taille max</th>
                <th className="px-3 py-2 w-40">Occupation</th>
                <th className="px-3 py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {(tmpfsData?.items || []).map((m) => (
                <tr key={m.mountpoint}>
                  <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">
                    {m.mountpoint}
                    {m.managed && (
                      <span className="ml-2 rounded bg-pf-blue/10 px-1.5 py-0.5 font-sans text-[10px] text-pf-blue dark:text-pf-blue-light">
                        géré
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-500">{m.options}</td>
                  <td className="px-3 py-2.5 text-slate-700 dark:text-slate-200">
                    {formatBytes(m.used_bytes)} / {formatBytes(m.size_bytes)}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            m.percent >= 85 ? "bg-pf-danger" : "bg-sky-500"
                          }`}
                          style={{ width: `${Math.min(100, m.percent)}%` }}
                        />
                      </div>
                      <span className="w-10 text-right">{m.percent}%</span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans">
                    {m.managed && isAdmin ? (
                      <button
                        onClick={() => handleDeleteTmpfs(m.name)}
                        disabled={tmpfsBusy}
                        className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                        Démonter
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-400">système</span>
                    )}
                  </td>
                </tr>
              ))}
              {(tmpfsData?.items || []).length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center font-sans text-slate-500">
                    Aucun disque RAM tmpfs géré actif.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* 4. Host /etc/fstab & HDD Mount Points Surveillance */}
      {mods.storage_mounts && (
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 px-4 py-3">
          <div>
            <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
              Surveillance des points de montage (fstab & disques /dev/sd*, nvme*)
            </div>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Source : {mounts?.fstab_path || "/host/etc/fstab"} •{" "}
              {mounts ? `${mounts.mounted}/${mounts.total} actif(s) monté(s)` : "Chargement..."}
              {mounts && mounts.unmounted > 0 ? ` • ${mounts.unmounted} NON MONTÉ(S)` : ""}
              {mounts && (mounts.ignored_count || 0) > 0 ? ` • ${mounts.ignored_count} inhibé(s)` : ""}
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded border border-slate-300 dark:border-slate-600 p-0.5 text-[11px]">
            {(
              [
                ["ACTIVE", "Actifs"],
                ["FSTAB", "fstab"],
                ["ALERTS", "Alertes"],
                ["IGNORED", `Inhibés (${mounts?.ignored_count || 0})`],
                ["ALL", "Tous"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setMountFilter(id)}
                className={`rounded px-2.5 py-1 font-semibold transition ${
                  mountFilter === id
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Point de montage</th>
                <th className="px-4 py-2.5">Périphérique (sda/sdb/nvme)</th>
                <th className="px-4 py-2.5">État</th>
                <th className="px-4 py-2.5">Utilisé / Total</th>
                <th className="px-4 py-2.5 w-48">Occupation</th>
                {canOperate && <th className="px-4 py-2.5 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {(mounts?.items || [])
                .filter((m) => {
                  const isIgnored = Boolean(m.ignored);
                  if (mountFilter === "ACTIVE") return !isIgnored;
                  if (mountFilter === "IGNORED") return isIgnored;
                  if (mountFilter === "FSTAB") return m.in_fstab && !isIgnored;
                  if (mountFilter === "ALERTS") return m.status !== "OK" && !isIgnored;
                  return true;
                })
                .map((m) => {
                  const isIgnored = Boolean(m.ignored);
                  const badgeStyle = isIgnored
                    ? "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                    : m.status === "OK"
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : m.status === "WARNING"
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300";
                  return (
                    <tr key={`${m.mountpoint}-${m.device}`} className={isIgnored ? "opacity-60 bg-slate-50/50 dark:bg-slate-900/40" : ""}>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span className={isIgnored ? "line-through text-slate-500 dark:text-slate-400" : ""}>{m.mountpoint}</span>
                          {m.in_fstab && (
                            <span className="rounded bg-pf-blue/10 px-1.5 py-0.5 font-sans text-[10px] text-pf-blue dark:text-pf-blue-light">
                              fstab
                            </span>
                          )}
                          {isIgnored && (
                            <span className="rounded bg-slate-200 dark:bg-slate-700 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                              INHIBÉ
                            </span>
                          )}
                        </div>
                        {!isIgnored && m.alerts.length > 0 && (
                          <div className="mt-1 font-sans text-[11px] text-amber-700 dark:text-amber-300">
                            {m.alerts.join(" • ")}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                        <div>{m.device}</div>
                        <div className="text-[10px] text-slate-400">
                          {m.fstype}
                          {m.fstab_spec && m.fstab_spec !== m.device ? ` • ${m.fstab_spec}` : ""}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-sans">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeStyle}`}>
                          {isIgnored ? "INHIBÉ" : m.is_mounted ? (m.read_only ? "MONTÉ (RO)" : m.status) : "NON MONTÉ"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                        {m.total_bytes ? (
                          `${formatBytes(m.used_bytes)} / ${formatBytes(m.total_bytes)}`
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        {m.percent !== null && m.percent !== undefined ? (
                          <div className="flex items-center gap-2">
                            <div className="h-2 flex-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  isIgnored
                                    ? "bg-slate-400"
                                    : m.percent >= 90
                                    ? "bg-pf-danger"
                                    : m.percent >= 80
                                    ? "bg-pf-warning"
                                    : "bg-pf-blue"
                                }`}
                                style={{ width: `${Math.min(100, m.percent)}%` }}
                              />
                            </div>
                            <span className="w-10 text-right">{m.percent}%</span>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[11px]">N/A</span>
                        )}
                      </td>
                      {canOperate && (
                        <td className="px-4 py-2.5 text-right font-sans">
                          <button
                            onClick={() => handleToggleIgnoreMount(m.mountpoint, isIgnored)}
                            disabled={busyMount === m.mountpoint}
                            title={
                              isIgnored
                                ? "Réactiver la surveillance et les alertes pour ce point de montage"
                                : "Inhiber ce point de montage (masquer du Dashboard et couper ses alertes)"
                            }
                            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
                              isIgnored
                                ? "border-emerald-500 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                                : "border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                            }`}
                          >
                            {isIgnored ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                            {isIgnored ? "Réactiver" : "Inhiber"}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              {(mounts?.items || []).length === 0 &&
                (host?.filesystems || []).map((fs) => (
                  <tr key={fs.mountpoint}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{fs.mountpoint}</td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      {fs.device} ({fs.fstype})
                    </td>
                    <td className="px-4 py-2.5 font-sans">
                      <span className="inline-flex rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold">
                        OK
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                      {formatBytes(fs.used_bytes)} / {formatBytes(fs.total_bytes)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <div className="h-full rounded-full bg-pf-blue" style={{ width: `${Math.min(100, fs.percent)}%` }} />
                        </div>
                        <span className="w-10 text-right">{fs.percent}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
};
