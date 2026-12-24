import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  GitBranch,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import type { VmInfo, VmSnapshotInfo } from "../types";
import { StatusBadge } from "./StatusBadge";

interface VmSnapshotsDrawerProps {
  vm: VmInfo | null;
  onClose: () => void;
}

function defaultSnapshotName(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `snap-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

export const VmSnapshotsDrawer: React.FC<VmSnapshotsDrawerProps> = ({ vm, onClose }) => {
  const { canOperate } = useAuth();
  const { triggerRefresh } = useRealtime();

  const [snapshots, setSnapshots] = useState<VmSnapshotInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Create form
  const [name, setName] = useState(defaultSnapshotName);
  const [description, setDescription] = useState("");
  const [diskOnly, setDiskOnly] = useState(false);

  // Confirmation dialogs
  const [confirmRevert, setConfirmRevert] = useState<VmSnapshotInfo | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<VmSnapshotInfo | null>(null);
  const [deleteChildren, setDeleteChildren] = useState(false);

  const loadSnapshots = useCallback(async () => {
    if (!vm) return;
    setLoading(true);
    try {
      const res = await api.listVmSnapshots(vm.id);
      setSnapshots(res.items);
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Impossible de charger les snapshots." });
    } finally {
      setLoading(false);
    }
  }, [vm?.id]);

  useEffect(() => {
    if (!vm) {
      setSnapshots([]);
      setFeedback(null);
      setConfirmRevert(null);
      setConfirmDelete(null);
      return;
    }
    setName(defaultSnapshotName());
    setDescription("");
    setFeedback(null);
    loadSnapshots();
  }, [vm?.id, loadSnapshots]);

  if (!vm) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusyAction("create");
    setFeedback(null);
    try {
      const created = await api.createVmSnapshot(vm.id, {
        name: name.trim(),
        description: description.trim(),
        disk_only: diskOnly,
      });
      setFeedback({ type: "ok", msg: `Snapshot '${created.name}' créé avec succès.` });
      setName(defaultSnapshotName());
      setDescription("");
      await loadSnapshots();
      triggerRefresh();
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Échec de la création du snapshot." });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevert = async (snap: VmSnapshotInfo) => {
    setBusyAction(`revert:${snap.name}`);
    setFeedback(null);
    try {
      const res = await api.revertVmSnapshot(vm.id, snap.name);
      setFeedback({ type: "ok", msg: res.message });
      setConfirmRevert(null);
      await loadSnapshots();
      triggerRefresh();
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Échec de la restauration du snapshot." });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (snap: VmSnapshotInfo) => {
    setBusyAction(`delete:${snap.name}`);
    setFeedback(null);
    try {
      const res = await api.deleteVmSnapshot(vm.id, snap.name, deleteChildren);
      setFeedback({ type: "ok", msg: res.message });
      setConfirmDelete(null);
      setDeleteChildren(false);
      await loadSnapshots();
      triggerRefresh();
    } catch (err: any) {
      setFeedback({ type: "err", msg: err?.message || "Échec de la suppression du snapshot." });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm">
      <div className="flex w-full max-w-2xl flex-col bg-pf-surface dark:bg-[#15181c] text-slate-900 dark:text-slate-100 border-l border-slate-200 dark:border-slate-700 shadow-2xl">
        {/* Header (iOS safe-area aware) */}
        <div
          className="flex items-center justify-between gap-3 border-b border-slate-700 bg-pf-masthead px-4 pb-3 text-white"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Camera className="h-5 w-5 text-pf-blue-light shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold truncate">Snapshots — {vm.name}</h2>
                <StatusBadge status={vm.status} />
              </div>
              <p className="text-[11px] text-slate-400">
                {snapshots.length} snapshot{snapshots.length > 1 ? "s" : ""} disponible{snapshots.length > 1 ? "s" : ""} (libvirt / QEMU)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={loadSnapshots}
              disabled={loading}
              className="rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              title="Rafraîchir la liste"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={onClose}
              className="rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-red-700 hover:border-red-600"
              title="Fermer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {feedback && (
            <div
              className={`rounded border px-3 py-2 text-xs font-medium ${
                feedback.type === "ok"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                  : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
              }`}
            >
              {feedback.msg}
            </div>
          )}

          {/* Create Snapshot Form */}
          {canOperate && (
            <form
              onSubmit={handleCreate}
              className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 space-y-3 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Plus className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
                  Nouveau snapshot
                </h3>
                <span className="text-[11px] text-slate-400">Disques qcow2 ou externe (disk-only)</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Nom</label>
                  <input
                    type="text"
                    required
                    pattern="^[a-zA-Z0-9][a-zA-Z0-9._-]*$"
                    maxLength={64}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="snap-avant-maj"
                    className="w-full rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-white focus:border-pf-blue focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Description</label>
                  <input
                    type="text"
                    maxLength={256}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Optionnel : raison du point de restauration"
                    className="w-full rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:border-pf-blue focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={diskOnly}
                    onChange={(e) => setDiskOnly(e.target.checked)}
                    className="rounded border-slate-400 text-pf-blue focus:ring-pf-blue"
                  />
                  <span>
                    Disque uniquement (<span className="font-mono">--disk-only</span> — utile pour UEFI / HAOS)
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={busyAction !== null || !name.trim()}
                  className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-40 transition"
                >
                  <Camera className="h-3.5 w-3.5" />
                  {busyAction === "create" ? "Création en cours..." : "Créer le snapshot"}
                </button>
              </div>
            </form>
          )}

          {/* Snapshots List */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Points de restauration existants
            </h3>

            {loading && snapshots.length === 0 ? (
              <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-6 text-center text-xs text-slate-500">
                Chargement des snapshots libvirt...
              </div>
            ) : snapshots.length === 0 ? (
              <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun snapshot enregistré pour <span className="font-mono font-semibold">{vm.name}</span>.
              </div>
            ) : (
              snapshots.map((snap) => (
                <div
                  key={snap.name}
                  className={`rounded border p-3.5 shadow-sm transition ${
                    snap.is_current
                      ? "border-emerald-400/70 bg-emerald-50/40 dark:border-emerald-700/70 dark:bg-emerald-950/20"
                      : "border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                          {snap.name}
                        </span>
                        {snap.is_current && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-900/60 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Actuel
                          </span>
                        )}
                        <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                          {snap.state}
                        </span>
                      </div>

                      {snap.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-300">{snap.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {new Date(snap.created_at).toLocaleString("fr-FR")}
                        </span>
                        {snap.parent && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <GitBranch className="h-3 w-3" />
                            parent: {snap.parent}
                          </span>
                        )}
                      </div>
                    </div>

                    {canOperate && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => setConfirmRevert(snap)}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 rounded border border-pf-blue px-2.5 py-1 text-xs font-medium text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white disabled:opacity-40 transition"
                          title="Restaurer la VM à cet instantané"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restaurer
                        </button>
                        <button
                          onClick={() => {
                            setDeleteChildren(false);
                            setConfirmDelete(snap);
                          }}
                          disabled={busyAction !== null}
                          className="inline-flex items-center gap-1 rounded border border-red-400 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 disabled:opacity-40 transition"
                          title="Supprimer ce snapshot"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Supprimer
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Confirm Revert Modal */}
      {confirmRevert && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 px-4">
          <div className="w-full max-w-md rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-pf-card-dark p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Restaurer le snapshot « {confirmRevert.name} » ?
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  La machine virtuelle <span className="font-mono font-semibold">{vm.name}</span> va revenir à l&apos;état exact du{" "}
                  {new Date(confirmRevert.created_at).toLocaleString("fr-FR")}. Toutes les modifications disque/RAM postérieures non sauvegardées dans un autre snapshot seront perdues.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setConfirmRevert(null)}
                className="rounded border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                onClick={() => handleRevert(confirmRevert)}
                disabled={busyAction !== null}
                className="rounded bg-pf-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-40"
              >
                {busyAction === `revert:${confirmRevert.name}` ? "Restauration..." : "Confirmer la restauration"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 px-4">
          <div className="w-full max-w-md rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-pf-card-dark p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-pf-danger shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Supprimer le snapshot « {confirmDelete.name} » ?
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Cette action est irréversible et libère les métadonnées/blocs associés sur{" "}
                  <span className="font-mono font-semibold">{vm.name}</span>.
                </p>
                <label className="mt-3 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteChildren}
                    onChange={(e) => setDeleteChildren(e.target.checked)}
                    className="rounded border-slate-400 text-red-600 focus:ring-red-500"
                  />
                  Supprimer également les snapshots enfants dépendants
                </label>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="rounded border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                onClick={() => handleDelete(confirmDelete)}
                disabled={busyAction !== null}
                className="rounded bg-pf-danger px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40"
              >
                {busyAction === `delete:${confirmDelete.name}` ? "Suppression..." : "Supprimer"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
