import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  Trash2,
  Workflow,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import type {
  NtfyNotificationState,
  NtfyTopicNotificationSample,
  WorkflowActionType,
  WorkflowDefinition,
  WorkflowListResponse,
  WorkflowStep,
  WorkflowTriggerType,
} from "../types";

interface WorkflowsPageProps {
  onOpenSettings: () => void;
}

const ACTION_LABELS: Record<WorkflowActionType, string> = {
  container_action: "Action conteneur Docker (start / stop / restart)",
  vm_action: "Action Machine Virtuelle (start / shutdown / reboot)",
  vm_snapshot: "Créer un snapshot VM",
  smart_refresh: "Rafraîchir les sondes SMART",
  telemetry_flush: "Sauvegarder la télémétrie RAM → Disque",
  check_container_updates: "Vérifier les mises à jour d'images Docker",
  ntfy_notify: "Envoyer une notification push NTFY",
};

function defaultStep(actionType: WorkflowActionType): WorkflowStep {
  if (actionType === "container_action") return { action_type: actionType, target: "", params: { action: "restart" } };
  if (actionType === "vm_action") return { action_type: actionType, target: "", params: { action: "reboot" } };
  if (actionType === "vm_snapshot")
    return { action_type: actionType, target: "", params: { name_prefix: "wf-snap", disk_only: false } };
  if (actionType === "check_container_updates")
    return { action_type: actionType, target: "", params: { notify_ntfy: true } };
  if (actionType === "ntfy_notify")
    return {
      action_type: actionType,
      target: "",
      params: { title: "IronDock Workflow", message: "Traitement exécuté avec succès.", priority: "default" },
    };
  return { action_type: actionType, target: "", params: {} };
}

export const WorkflowsPage: React.FC<WorkflowsPageProps> = ({ onOpenSettings }) => {
  const { canOperate } = useAuth();
  const { vms, containers, triggerRefresh } = useRealtime();

  const [data, setData] = useState<WorkflowListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // Builder state (used for both Create and Edit)
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [wfName, setWfName] = useState("");
  const [wfDesc, setWfDesc] = useState("");
  const [wfEnabled, setWfEnabled] = useState(true);
  const [triggerType, setTriggerType] = useState<WorkflowTriggerType>("ntfy");
  const [ntfyTopic, setNtfyTopic] = useState("");
  const [ntfyState, setNtfyState] = useState<NtfyNotificationState>("any");
  const [matchText, setMatchText] = useState("");
  const [matchTag, setMatchTag] = useState("");
  const [alertSource, setAlertSource] = useState<"any" | "smart" | "host" | "fstab" | "libvirt" | "docker">("any");
  const [alertSeverity, setAlertSeverity] = useState<"any" | "warning" | "critical">("critical");
  const [retryCount, setRetryCount] = useState(0);
  const [retryDelaySeconds, setRetryDelaySeconds] = useState(30);
  const [steps, setSteps] = useState<WorkflowStep[]>([defaultStep("container_action")]);

  // Distinct NTFY notifications picker for the keyword field
  const [topicSamples, setTopicSamples] = useState<NtfyTopicNotificationSample[]>([]);
  const [samplesTopicLoaded, setSamplesTopicLoaded] = useState<string>("");
  const [samplesLimit, setSamplesLimit] = useState<number>(150);
  const [samplesTotalAvailable, setSamplesTotalAvailable] = useState<number>(0);
  const [samplesHasMore, setSamplesHasMore] = useState<boolean>(false);
  const [sampleSearch, setSampleSearch] = useState<string>("");
  const [sampleStateFilter, setSampleStateFilter] = useState<"all" | "down" | "up" | "unknown">("all");
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [samplesWarning, setSamplesWarning] = useState<string | null>(null);
  const [showKeywordPicker, setShowKeywordPicker] = useState(false);
  const keywordPickerRef = useRef<HTMLDivElement | null>(null);

  // Simulate incoming NTFY alert state
  const [showSim, setShowSim] = useState(false);
  const [simTopic, setSimTopic] = useState("");
  const [simTitle, setSimTitle] = useState("[DOWN] Alerte NTFY");
  const [simMessage, setSimMessage] = useState("restart-traefik");
  const [simTags, setSimTags] = useState("ops");
  const [simBusy, setSimBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.listWorkflows();
      setData(res);
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de charger les workflows." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const effectiveSampleTopic = (ntfyTopic.trim() || data?.ntfy_listener.topics?.[0] || data?.ntfy_listener.topic || "").trim();

  const fetchTopicSamples = useCallback(async (topic: string, limitOverride?: number) => {
    const clean = topic.trim();
    if (!clean) {
      setTopicSamples([]);
      setSamplesTopicLoaded("");
      setSamplesTotalAvailable(0);
      setSamplesHasMore(false);
      setSamplesWarning(null);
      return;
    }
    const targetLimit = limitOverride ?? samplesLimit;
    setLoadingSamples(true);
    setSamplesWarning(null);
    try {
      const res = await api.getNtfyTopicSamples(clean, { limit: targetLimit, since: "all" });
      const items = res.items || [];
      setTopicSamples(items);
      setSamplesTopicLoaded(res.topic);
      setSamplesTotalAvailable(res.total_available ?? items.length);
      setSamplesHasMore(Boolean(res.has_more));
      setSamplesWarning(res.warning || null);
    } catch (err: any) {
      setTopicSamples([]);
      setSamplesTopicLoaded(clean);
      setSamplesTotalAvailable(0);
      setSamplesHasMore(false);
      setSamplesWarning(err?.message || "Impossible de récupérer les notifications de ce topic.");
    } finally {
      setLoadingSamples(false);
    }
  }, [samplesLimit]);

  // Auto-load distinct notifications when topic is entered/changed in the Workflow Builder
  useEffect(() => {
    if (!showBuilder || triggerType !== "ntfy" || !effectiveSampleTopic) {
      return;
    }
    const timer = window.setTimeout(() => {
      fetchTopicSamples(effectiveSampleTopic);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [showBuilder, triggerType, effectiveSampleTopic, fetchTopicSamples]);

  // Close keyword notification picker on outside click
  useEffect(() => {
    if (!showKeywordPicker) return;
    const onMouseDown = (ev: MouseEvent) => {
      if (keywordPickerRef.current && !keywordPickerRef.current.contains(ev.target as Node)) {
        setShowKeywordPicker(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [showKeywordPicker]);

  const resetBuilder = () => {
    setEditingId(null);
    setWfName("");
    setWfDesc("");
    setWfEnabled(true);
    setTriggerType("ntfy");
    setNtfyTopic("");
    setNtfyState("any");
    setMatchText("");
    setMatchTag("");
    setAlertSource("any");
    setAlertSeverity("critical");
    setRetryCount(0);
    setRetryDelaySeconds(30);
    setSteps([defaultStep("container_action")]);
  };

  const openCreateBuilder = () => {
    resetBuilder();
    setShowBuilder(true);
  };

  const openEditBuilder = (wf: WorkflowDefinition) => {
    setEditingId(wf.id);
    setWfName(wf.name);
    setWfDesc(wf.description || "");
    setWfEnabled(wf.enabled);
    setTriggerType(wf.trigger.type);
    setNtfyTopic(wf.trigger.ntfy_topic || "");
    setNtfyState(wf.trigger.ntfy_state || "any");
    setMatchText(wf.trigger.match_text || "");
    setMatchTag(wf.trigger.match_tag || "");
    setAlertSource(wf.trigger.alert_source || "any");
    setAlertSeverity(wf.trigger.alert_severity || "critical");
    setRetryCount(wf.retry_count ?? 0);
    setRetryDelaySeconds(wf.retry_delay_seconds ?? 30);
    setSteps(wf.steps.map((s) => ({ action_type: s.action_type, target: s.target || "", params: { ...(s.params || {}) } })));
    setShowBuilder(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSaveWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    setToast(null);
    setBusyId(editingId || "create");
    const payload = {
      name: wfName.trim(),
      description: wfDesc.trim(),
      enabled: wfEnabled,
      trigger: {
        type: triggerType,
        ntfy_topic: ntfyTopic.trim(),
        ntfy_state: ntfyState,
        match_text: matchText.trim(),
        match_tag: matchTag.trim(),
        alert_source: alertSource,
        alert_severity: alertSeverity,
      },
      steps,
      retry_count: Math.max(0, Math.min(10, Number(retryCount) || 0)),
      retry_delay_seconds: Math.max(0, Math.min(3600, Number(retryDelaySeconds) || 0)),
    };
    try {
      if (editingId) {
        await api.replaceWorkflow(editingId, payload);
        setToast({ type: "ok", msg: `Workflow « ${payload.name} » mis à jour.` });
      } else {
        await api.createWorkflow(payload);
        setToast({ type: "ok", msg: `Workflow « ${payload.name} » créé.` });
      }
      resetBuilder();
      setShowBuilder(false);
      await load();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible d'enregistrer le workflow." });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (wf: WorkflowDefinition) => {
    setBusyId(wf.id);
    try {
      await api.updateWorkflow(wf.id, { enabled: !wf.enabled });
      await load();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de modifier le workflow." });
    } finally {
      setBusyId(null);
    }
  };

  const handleRun = async (wf: WorkflowDefinition) => {
    setBusyId(wf.id);
    setToast(null);
    try {
      const rec = await api.runWorkflow(wf.id);
      setToast({
        type: rec.status === "success" ? "ok" : "err",
        msg: `${wf.name} : ${rec.summary}`,
      });
      triggerRefresh();
      await load();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'exécution du workflow." });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (wf: WorkflowDefinition) => {
    setBusyId(wf.id);
    setToast(null);
    try {
      await api.deleteWorkflow(wf.id);
      setToast({ type: "ok", msg: `Workflow « ${wf.name} » supprimé.` });
      await load();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de la suppression." });
    } finally {
      setBusyId(null);
    }
  };

  const openSimForWorkflow = (wf: WorkflowDefinition) => {
    setSimTopic(wf.trigger.ntfy_topic || data?.ntfy_listener.topics?.[0] || "");
    const prefix =
      wf.trigger.ntfy_state === "down" ? "[DOWN] " : wf.trigger.ntfy_state === "up" ? "[UP] " : "";
    const kw = wf.trigger.match_text || wf.name;
    setSimTitle(`${prefix}${kw}`.slice(0, 120));
    setSimMessage(kw);
    setSimTags(wf.trigger.match_tag ? wf.trigger.match_tag.replace(/^#+/, "") : "");
    setShowSim(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSimulateNtfy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimBusy(true);
    setToast(null);
    try {
      const res = await api.ingestNtfyAlert({
        topic: simTopic.trim(),
        title: simTitle.trim(),
        message: simMessage.trim(),
        tags: simTags
          .split(",")
          .map((t) => t.trim().replace(/^#+/, ""))
          .filter(Boolean),
      });
      setToast({
        type: res.matched_workflows > 0 ? "ok" : "err",
        msg: res.message,
      });
      if (res.matched_workflows > 0) {
        triggerRefresh();
      }
      await load();
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Erreur lors de la simulation NTFY." });
    } finally {
      setSimBusy(false);
    }
  };

  const updateStep = (idx: number, patch: Partial<WorkflowStep>) => {
    setSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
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

  const listener = data?.ntfy_listener;
  const activeNtfyWorkflowsCount = (data?.workflows || []).filter(
    (w) => w.enabled && w.trigger.type === "ntfy"
  ).length;

  return (
    <div className="space-y-5">
      <datalist id="wf-ntfy-topics">
        {(listener?.topics || []).map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Workflow className="h-5 w-5 text-pf-blue dark:text-pf-blue-light" />
            Workflows &amp; Déclencheurs NTFY
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Automatisez vos traitements Docker, KVM, SMART et mises à jour à la réception d&apos;alertes NTFY, d&apos;alertes hôte ou manuellement.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue"
          >
            <Settings className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
            Paramètres NTFY
          </button>
          {canOperate && (
            <>
              <button
                type="button"
                onClick={() => setShowSim((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded border border-violet-400 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/50 px-3 py-1.5 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-900/60"
              >
                <Send className="h-3.5 w-3.5" />
                Simuler alerte NTFY
              </button>
              <button
                type="button"
                onClick={() => (showBuilder && !editingId ? setShowBuilder(false) : openCreateBuilder())}
                className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover"
              >
                <Plus className="h-3.5 w-3.5" />
                Nouveau Workflow
              </button>
            </>
          )}
        </div>
      </div>

      {/* NTFY Listener Status Strip */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark px-4 py-2.5 text-xs shadow-sm space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Radio
              className={`h-4 w-4 ${
                listener?.connected ? "text-emerald-500" : listener?.enabled ? "text-amber-500" : "text-slate-400"
              }`}
            />
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Réception NTFY entrante :
            </span>
            {listener?.connected ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                Connecté aux topics{" "}
                <span className="font-mono">
                  {listener.topics?.length ? listener.topics.join(", ") : listener.topic}
                </span>{" "}
                ({listener.events_received} événement(s))
              </span>
            ) : listener?.enabled ? (
              <span className="text-amber-600 dark:text-amber-400">
                En reconnexion ({listener.topics?.length ? listener.topics.join(", ") : listener.topic}){" "}
                {listener.last_error ? `— ${listener.last_error}` : ""}
              </span>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                Désactivée (activez-la dans <em>Paramètres → Notifications NTFY</em> pour écouter les topics en direct)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-pf-blue dark:text-pf-blue-light hover:underline"
          >
            <RefreshCw className="h-3 w-3" />
            Actualiser
          </button>
        </div>

        {(listener?.last_event_summary || listener?.last_match_result) && (
          <div className="border-t border-slate-200/70 dark:border-slate-700/70 pt-2 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              {listener.last_event_summary && (
                <div className="truncate">
                  <span className="text-slate-400">Dernière notif reçue : </span>
                  <span className="font-mono text-slate-800 dark:text-slate-100">{listener.last_event_summary}</span>
                </div>
              )}
              {listener.last_match_result && (
                <div className="text-slate-500 dark:text-slate-400">
                  <span className="text-slate-400">Diagnostic : </span>
                  <span>{listener.last_match_result}</span>
                </div>
              )}
            </div>
            {listener.last_event_at && (
              <span className="font-mono text-[10px] text-slate-400 shrink-0">
                {formatDate(listener.last_event_at)}
              </span>
            )}
          </div>
        )}
      </div>

      {!loading && activeNtfyWorkflowsCount > 0 && !listener?.enabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>{activeNtfyWorkflowsCount} workflow(s) NTFY actif(s)</strong>, mais la réception d&apos;alertes NTFY entrantes est désactivée : les vraies notifications NTFY ne déclencheront aucun workflow tant qu&apos;elle reste éteinte.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 shrink-0"
          >
            <Settings className="h-3.5 w-3.5" />
            Activer dans Paramètres NTFY
          </button>
        </div>
      )}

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

      {/* Simulate Incoming NTFY Alert Drawer */}
      {showSim && canOperate && (
        <form
          onSubmit={handleSimulateNtfy}
          className="rounded border border-violet-300 dark:border-violet-800 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Bell className="h-4 w-4 text-violet-500" />
              Tester le déclenchement par alerte NTFY
            </h2>
            <button type="button" onClick={() => setShowSim(false)} className="text-slate-400 hover:text-slate-200">
              ✕
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Topic (optionnel)</label>
              <input
                type="text"
                list="wf-ntfy-topics"
                value={simTopic}
                onChange={(e) => setSimTopic(e.target.value)}
                placeholder="Topic global par défaut"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Titre</label>
              <input
                type="text"
                value={simTitle}
                onChange={(e) => setSimTitle(e.target.value)}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Message</label>
              <input
                type="text"
                required
                value={simMessage}
                onChange={(e) => setSimMessage(e.target.value)}
                placeholder="ex: restart-traefik"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Tags (virgules)</label>
              <input
                type="text"
                value={simTags}
                onChange={(e) => setSimTags(e.target.value)}
                placeholder="ops,alert"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={simBusy}
              className="inline-flex items-center gap-1.5 rounded bg-violet-600 px-3.5 py-1.5 font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {simBusy ? "Dispatch..." : "Injecter l'alerte NTFY"}
            </button>
          </div>
        </form>
      )}

      {/* Visual Workflow Builder (Create & Edit) */}
      {showBuilder && canOperate && (
        <form
          onSubmit={handleSaveWorkflow}
          className="rounded border border-pf-blue/50 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {editingId ? "Modifier le Workflow" : "Créer un Workflow automatisé"}
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowBuilder(false);
                resetBuilder();
              }}
              className="text-slate-400 hover:text-slate-200"
            >
              ✕
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Nom du workflow</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={wfName}
                onChange={(e) => setWfName(e.target.value)}
                placeholder="ex: Redémarrer Nginx sur alerte NTFY"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Description</label>
              <input
                type="text"
                maxLength={240}
                value={wfDesc}
                onChange={(e) => setWfDesc(e.target.value)}
                placeholder="Optionnel — objectif du traitement"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
              />
            </div>
          </div>

          {/* Trigger Section */}
          <div className="rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-3">
            <div className="font-semibold text-slate-800 dark:text-slate-100">1. Déclencheur</div>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Type</label>
                <select
                  value={triggerType}
                  onChange={(e) => setTriggerType(e.target.value as WorkflowTriggerType)}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                >
                  <option value="ntfy">Alerte NTFY entrante</option>
                  <option value="alert">Alerte système IronDock</option>
                  <option value="manual">Exécution manuelle uniquement</option>
                </select>
              </div>

              {triggerType === "ntfy" && (
                <>
                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Topic NTFY (requis pour lister les alertes)
                    </label>
                    <input
                      type="text"
                      list="wf-ntfy-topics"
                      value={ntfyTopic}
                      onChange={(e) => setNtfyTopic(e.target.value)}
                      placeholder={
                        listener?.topics?.[0] ? `Par défaut : ${listener.topics[0]}` : "ex: uptime-kuma"
                      }
                      className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                      État notification (UP / DOWN)
                    </label>
                    <select
                      value={ntfyState}
                      onChange={(e) => setNtfyState(e.target.value as NtfyNotificationState)}
                      className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                    >
                      <option value="any">Toute notification</option>
                      <option value="down">Alerte DOWN uniquement</option>
                      <option value="up">Retour UP uniquement</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Tag NTFY requis (optionnel)
                    </label>
                    <input
                      type="text"
                      value={matchTag}
                      onChange={(e) => setMatchTag(e.target.value)}
                      placeholder="ex: ops"
                      className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                    />
                  </div>

                  <div className="md:col-span-4 relative" ref={keywordPickerRef}>
                    <div className="flex items-center justify-between mb-1 gap-2">
                      <label className="block font-medium text-slate-600 dark:text-slate-300">
                        Mot-clé dans message/titre
                        {effectiveSampleTopic && (
                          <span className="ml-1.5 font-normal text-[11px] text-slate-400">
                            (cliquez pour choisir parmi les notifications distinctes de{" "}
                            <span className="font-mono text-pf-blue dark:text-pf-blue-light">{effectiveSampleTopic}</span>)
                          </span>
                        )}
                      </label>
                      {effectiveSampleTopic && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowKeywordPicker(true);
                            fetchTopicSamples(effectiveSampleTopic);
                          }}
                          disabled={loadingSamples}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-pf-blue dark:text-pf-blue-light hover:underline disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3 w-3 ${loadingSamples ? "animate-spin" : ""}`} />
                          Recharger ({topicSamples.length})
                        </button>
                      )}
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        value={matchText}
                        onFocus={() => {
                          if (effectiveSampleTopic) {
                            setShowKeywordPicker(true);
                            if (samplesTopicLoaded !== effectiveSampleTopic && !loadingSamples) {
                              fetchTopicSamples(effectiveSampleTopic);
                            }
                          }
                        }}
                        onChange={(e) => {
                          setMatchText(e.target.value);
                          if (effectiveSampleTopic) setShowKeywordPicker(true);
                        }}
                        placeholder={
                          effectiveSampleTopic
                            ? "Sélectionnez une notification ci-dessous ou saisissez un mot-clé..."
                            : "Renseignez d'abord un topic NTFY pour afficher ses notifications..."
                        }
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 pl-2.5 pr-8 py-1.5 font-mono"
                      />
                      {effectiveSampleTopic && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = !showKeywordPicker;
                            setShowKeywordPicker(next);
                            if (next && samplesTopicLoaded !== effectiveSampleTopic) {
                              fetchTopicSamples(effectiveSampleTopic);
                            }
                          }}
                          aria-label="Afficher les notifications du topic"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showKeywordPicker ? "rotate-180" : ""}`} />
                        </button>
                      )}
                    </div>

                    {showKeywordPicker && effectiveSampleTopic && (
                      <div className="mt-1.5 rounded-lg border border-pf-blue/40 bg-white dark:bg-slate-900 shadow-lg overflow-hidden z-20">
                        {/* Sticky Picker Header + Depth Controls + Search/State Filter */}
                        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            <span>
                              Notifications distinctes sur « {effectiveSampleTopic} » ({topicSamples.length}
                              {samplesTotalAvailable > topicSamples.length ? ` / ${samplesTotalAvailable}` : ""})
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] normal-case font-normal text-slate-400">Profondeur :</span>
                              {[50, 150, 300, 500].map((lim) => (
                                <button
                                  key={lim}
                                  type="button"
                                  disabled={loadingSamples}
                                  onClick={() => {
                                    setSamplesLimit(lim);
                                    fetchTopicSamples(effectiveSampleTopic, lim);
                                  }}
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition ${
                                    samplesLimit === lim
                                      ? "border-pf-blue bg-pf-blue text-white font-bold"
                                      : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-pf-blue"
                                  }`}
                                >
                                  {lim}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setShowKeywordPicker(false)}
                                className="ml-1 text-slate-400 hover:text-slate-200"
                              >
                                Fermer ✕
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <div className="relative flex-1 min-w-[180px]">
                              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                type="text"
                                value={sampleSearch}
                                onChange={(e) => setSampleSearch(e.target.value)}
                                placeholder="Filtrer dans l'historique (titre, message, tag)..."
                                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 pl-7 pr-2 py-1 text-[11px]"
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              {(
                                [
                                  { id: "all", label: "Tous" },
                                  { id: "down", label: "DOWN" },
                                  { id: "up", label: "UP" },
                                  { id: "unknown", label: "INFO" },
                                ] as const
                              ).map((stOpt) => (
                                <button
                                  key={stOpt.id}
                                  type="button"
                                  onClick={() => setSampleStateFilter(stOpt.id)}
                                  className={`rounded px-2 py-1 text-[10px] font-semibold border transition ${
                                    sampleStateFilter === stOpt.id
                                      ? "border-pf-blue bg-pf-blue text-white"
                                      : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                                  }`}
                                >
                                  {stOpt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {loadingSamples ? (
                            <div className="px-3 py-5 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                              <RefreshCw className="h-3.5 w-3.5 animate-spin text-pf-blue-light" />
                              Récupération des notifications du topic {effectiveSampleTopic} (jusqu&apos;à {samplesLimit})...
                            </div>
                          ) : (
                            <>
                              {samplesWarning && (
                                <div className="px-3 py-1.5 text-[11px] text-amber-600 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40">
                                  {samplesWarning}
                                </div>
                              )}
                              {(() => {
                                const searchNeedle = (sampleSearch.trim() || matchText.trim()).toLowerCase();
                                const stateFiltered =
                                  sampleStateFilter === "all"
                                    ? topicSamples
                                    : topicSamples.filter((s) => s.state === sampleStateFilter);
                                const textFiltered = searchNeedle
                                  ? stateFiltered.filter((s) =>
                                      `${s.title} ${s.message} ${s.tags.join(" ")}`.toLowerCase().includes(searchNeedle)
                                    )
                                  : stateFiltered;
                                const displayed =
                                  sampleSearch.trim() || sampleStateFilter !== "all"
                                    ? textFiltered
                                    : textFiltered.length > 0
                                    ? textFiltered
                                    : stateFiltered;

                                if (displayed.length === 0) {
                                  return (
                                    <div className="px-3 py-5 text-center text-xs text-slate-500">
                                      {topicSamples.length > 0
                                        ? "Aucune notification ne correspond à ce filtre. Effacez la recherche ou augmentez la profondeur ci-dessus."
                                        : "Aucune notification récente trouvée sur ce topic. Vous pouvez saisir un mot-clé manuellement."}
                                    </div>
                                  );
                                }

                                return (
                                  <>
                                    {displayed.map((sample, sIdx) => {
                                      const firstLine = sample.message.split("\n").find((l) => l.trim())?.trim() || "";
                                      const hasDistinctMessage =
                                        Boolean(sample.title) && Boolean(firstLine) && firstLine !== sample.title;
                                      return (
                                        <div
                                          key={`${sample.title}-${firstLine}-${sIdx}`}
                                          onClick={() => {
                                            setMatchText(sample.suggested_keyword);
                                            setShowKeywordPicker(false);
                                          }}
                                          role="button"
                                          tabIndex={0}
                                          onKeyDown={(e) => {
                                            if (e.key === "Enter" || e.key === " ") {
                                              e.preventDefault();
                                              setMatchText(sample.suggested_keyword);
                                              setShowKeywordPicker(false);
                                            }
                                          }}
                                          className="px-3 py-2 hover:bg-pf-blue/10 cursor-pointer transition space-y-1"
                                        >
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5 min-w-0">
                                              <span
                                                className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold shrink-0 ${
                                                  sample.state === "down"
                                                    ? "bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300"
                                                    : sample.state === "up"
                                                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                                                    : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                                }`}
                                              >
                                                {sample.state === "down" ? "DOWN" : sample.state === "up" ? "UP" : "INFO"}
                                              </span>
                                              <span className="font-semibold text-slate-900 dark:text-white truncate">
                                                {sample.title || firstLine}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-1.5 shrink-0">
                                              {hasDistinctMessage && (
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setMatchText(firstLine.slice(0, 128));
                                                    setShowKeywordPicker(false);
                                                  }}
                                                  title="Utiliser le message comme mot-clé plutôt que le titre"
                                                  className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:border-pf-blue hover:text-pf-blue"
                                                >
                                                  Prendre message
                                                </button>
                                              )}
                                              {sample.timestamp && (
                                                <span className="font-mono text-[10px] text-slate-400">
                                                  {formatDate(sample.timestamp)}
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                          {sample.message && sample.message !== sample.title && (
                                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                                              {sample.message}
                                            </p>
                                          )}
                                          {sample.tags.length > 0 && (
                                            <div className="flex flex-wrap gap-1">
                                              {sample.tags.map((t) => (
                                                <span
                                                  key={t}
                                                  className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-500 dark:text-slate-400"
                                                >
                                                  #{t}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}

                                    {(samplesHasMore || samplesLimit < 500) && (
                                      <div className="px-3 py-2 bg-slate-50/80 dark:bg-slate-800/50 text-center">
                                        <button
                                          type="button"
                                          disabled={loadingSamples}
                                          onClick={() => {
                                            const nextLimit = samplesLimit < 150 ? 150 : samplesLimit < 300 ? 300 : 500;
                                            setSamplesLimit(nextLimit);
                                            fetchTopicSamples(effectiveSampleTopic, nextLimit);
                                          }}
                                          className="inline-flex items-center gap-1.5 rounded border border-pf-blue/50 bg-pf-blue/10 px-3 py-1 text-[11px] font-semibold text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white transition"
                                        >
                                          <RefreshCw className={`h-3 w-3 ${loadingSamples ? "animate-spin" : ""}`} />
                                          Remonter plus loin (charger jusqu&apos;à{" "}
                                          {samplesLimit < 150 ? 150 : samplesLimit < 300 ? 300 : 500} notifications)
                                        </button>
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {triggerType === "alert" && (
                <>
                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Source alerte</label>
                    <select
                      value={alertSource}
                      onChange={(e) => setAlertSource(e.target.value as any)}
                      className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                    >
                      <option value="any">Toutes sources</option>
                      <option value="host">Hôte (CPU &amp; RAM)</option>
                      <option value="smart">SMART disques</option>
                      <option value="fstab">Points de montage (fstab)</option>
                      <option value="docker">Docker</option>
                      <option value="libvirt">KVM / libvirt</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Sévérité</label>
                    <select
                      value={alertSeverity}
                      onChange={(e) => setAlertSeverity(e.target.value as any)}
                      className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                    >
                      <option value="critical">Critique uniquement</option>
                      <option value="warning">Avertissement</option>
                      <option value="any">Toutes</option>
                    </select>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Retry & Timing Policy */}
          <div className="rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-2.5">
            <div className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <RotateCcw className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
              2. Politique de répétition (Retry en cas d&apos;échec)
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Nombre de retry (0 = aucun, max 10)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={retryCount}
                    onChange={(e) => setRetryCount(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                    className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono"
                  />
                  {[0, 1, 2, 3, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setRetryCount(n)}
                      className={`rounded border px-2 py-1 font-mono text-[11px] ${
                        retryCount === n
                          ? "border-pf-blue bg-pf-blue text-white font-semibold"
                          : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {n === 0 ? "Aucun" : `×${n}`}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Délai avant répétition (secondes)
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={3600}
                    disabled={retryCount === 0}
                    value={retryDelaySeconds}
                    onChange={(e) => setRetryDelaySeconds(Math.max(0, Math.min(3600, Number(e.target.value) || 0)))}
                    className="w-24 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 font-mono disabled:opacity-50"
                  />
                  {[10, 30, 60, 300].map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      disabled={retryCount === 0}
                      onClick={() => setRetryDelaySeconds(sec)}
                      className={`rounded border px-2 py-1 font-mono text-[11px] disabled:opacity-40 ${
                        retryDelaySeconds === sec && retryCount > 0
                          ? "border-pf-blue bg-pf-blue text-white font-semibold"
                          : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Steps Section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                3. Étapes du traitement ({steps.length}/10)
              </div>
              {steps.length < 10 && (
                <button
                  type="button"
                  onClick={() => setSteps((prev) => [...prev, defaultStep("ntfy_notify")])}
                  className="inline-flex items-center gap-1 rounded border border-pf-blue px-2 py-1 font-medium text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white"
                >
                  <Plus className="h-3 w-3" />
                  Ajouter une étape
                </button>
              )}
            </div>

            {steps.map((step, idx) => (
              <div
                key={idx}
                className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                    <span className="font-mono font-bold text-pf-blue dark:text-pf-blue-light">#{idx + 1}</span>
                    <select
                      value={step.action_type}
                      onChange={(e) => {
                        const nextType = e.target.value as WorkflowActionType;
                        setSteps((prev) => prev.map((s, i) => (i === idx ? defaultStep(nextType) : s)));
                      }}
                      className="flex-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                    >
                      {(Object.keys(ACTION_LABELS) as WorkflowActionType[]).map((k) => (
                        <option key={k} value={k}>
                          {ACTION_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  {steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded border border-red-300 dark:border-red-800 p-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50"
                      title="Retirer cette étape"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {step.action_type === "container_action" && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Conteneur cible</label>
                      <input
                        type="text"
                        required
                        list="wf-containers-list"
                        value={step.target}
                        onChange={(e) => updateStep(idx, { target: e.target.value })}
                        placeholder="Nom ou ID du conteneur"
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                      <datalist id="wf-containers-list">
                        {(containers?.items || []).map((c) => (
                          <option key={c.id} value={c.name} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Action</label>
                      <select
                        value={String(step.params.action || "restart")}
                        onChange={(e) => updateStep(idx, { params: { ...step.params, action: e.target.value } })}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                      >
                        <option value="restart">Redémarrer (restart)</option>
                        <option value="start">Démarrer (start)</option>
                        <option value="stop">Arrêter (stop)</option>
                      </select>
                    </div>
                  </div>
                )}

                {step.action_type === "vm_action" && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Machine Virtuelle cible</label>
                      <input
                        type="text"
                        required
                        list="wf-vms-list"
                        value={step.target}
                        onChange={(e) => updateStep(idx, { target: e.target.value })}
                        placeholder="Nom ou UUID de la VM"
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                      <datalist id="wf-vms-list">
                        {(vms?.items || []).map((v) => (
                          <option key={v.id} value={v.name} />
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Action</label>
                      <select
                        value={String(step.params.action || "reboot")}
                        onChange={(e) => updateStep(idx, { params: { ...step.params, action: e.target.value } })}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                      >
                        <option value="reboot">Redémarrer (reboot)</option>
                        <option value="start">Démarrer (start)</option>
                        <option value="shutdown">Arrêter ACPI (shutdown)</option>
                        <option value="destroy">Forcer l&apos;arrêt (destroy)</option>
                        <option value="reset">Réinitialiser à froid (reset)</option>
                      </select>
                    </div>
                  </div>
                )}

                {step.action_type === "vm_snapshot" && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 items-end">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">VM cible</label>
                      <input
                        type="text"
                        required
                        list="wf-vms-list"
                        value={step.target}
                        onChange={(e) => updateStep(idx, { target: e.target.value })}
                        placeholder="Nom de la VM"
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Préfixe snapshot</label>
                      <input
                        type="text"
                        value={String(step.params.name_prefix || "wf-snap")}
                        onChange={(e) => updateStep(idx, { params: { ...step.params, name_prefix: e.target.value } })}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer pb-1.5">
                      <input
                        type="checkbox"
                        checked={Boolean(step.params.disk_only)}
                        onChange={(e) => updateStep(idx, { params: { ...step.params, disk_only: e.target.checked } })}
                      />
                      <span>Disque uniquement (--disk-only)</span>
                    </label>
                  </div>
                )}

                {step.action_type === "ntfy_notify" && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Titre</label>
                      <input
                        type="text"
                        value={String(step.params.title || "")}
                        onChange={(e) => updateStep(idx, { params: { ...step.params, title: e.target.value } })}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Message</label>
                      <input
                        type="text"
                        required
                        value={String(step.params.message || "")}
                        onChange={(e) => updateStep(idx, { params: { ...step.params, message: e.target.value } })}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Topic alternatif (optionnel)</label>
                      <input
                        type="text"
                        value={step.target}
                        onChange={(e) => updateStep(idx, { target: e.target.value })}
                        placeholder="Topic NTFY global par défaut"
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  </div>
                )}

                {step.action_type === "check_container_updates" && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[11px]">
                    <input
                      type="checkbox"
                      checked={Boolean(step.params.notify_ntfy ?? true)}
                      onChange={(e) => updateStep(idx, { params: { ...step.params, notify_ntfy: e.target.checked } })}
                    />
                    <span>Envoyer une notification NTFY si des mises à jour sont disponibles</span>
                  </label>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowBuilder(false);
                resetBuilder();
              }}
              className="rounded border border-slate-300 dark:border-slate-600 px-3 py-1.5 text-slate-600 dark:text-slate-300"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={busyId === (editingId || "create")}
              className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
            >
              {editingId ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {editingId ? "Enregistrer les modifications" : "Enregistrer le Workflow"}
            </button>
          </div>
        </form>
      )}

      {/* Workflows List */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-700 px-4 py-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Workflows configurés ({data?.workflows.length ?? 0})
          </h2>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Chargement des workflows...</div>
        ) : (data?.workflows.length ?? 0) === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Aucun workflow configuré. Cliquez sur « Nouveau Workflow » pour automatiser vos opérations.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {data!.workflows.map((wf) => (
              <div key={wf.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white">{wf.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        wf.enabled
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
                      }`}
                    >
                      {wf.enabled ? "Actif" : "En pause"}
                    </span>
                    <span className="rounded bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 px-2 py-0.5 font-mono text-[10px] font-semibold">
                      {wf.trigger.type === "ntfy"
                        ? `NTFY${wf.trigger.ntfy_topic ? ` (${wf.trigger.ntfy_topic})` : ""}${
                            wf.trigger.ntfy_state && wf.trigger.ntfy_state !== "any"
                              ? ` [${wf.trigger.ntfy_state.toUpperCase()}]`
                              : ""
                          }${wf.trigger.match_text ? ` : "${wf.trigger.match_text}"` : ""}${
                            wf.trigger.match_tag ? ` #${wf.trigger.match_tag.replace(/^#+/, "")}` : ""
                          }`
                        : wf.trigger.type === "alert"
                        ? `ALERTE (${wf.trigger.alert_source}/${wf.trigger.alert_severity})`
                        : "MANUEL"}
                    </span>
                    {(wf.retry_count ?? 0) > 0 && (
                      <span className="rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 px-2 py-0.5 font-mono text-[10px] font-semibold">
                        Retry ×{wf.retry_count} / {wf.retry_delay_seconds}s
                      </span>
                    )}
                  </div>

                  {wf.description && <p className="text-slate-500 dark:text-slate-400">{wf.description}</p>}

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {wf.steps.map((s, i) => (
                      <span
                        key={i}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                      >
                        {i + 1}. {s.action_type}
                        {s.target ? `(${s.target})` : ""}
                      </span>
                    ))}
                  </div>

                  <div className="text-[11px] text-slate-400">
                    Exécutions : <strong className="font-mono text-slate-600 dark:text-slate-300">{wf.run_count}</strong> • Dernière :{" "}
                    <span className="font-mono">{formatDate(wf.last_run_at)}</span>
                    {wf.last_summary ? ` — ${wf.last_summary}` : ""}
                  </div>
                </div>

                {canOperate && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {wf.trigger.type === "ntfy" && (
                      <button
                        type="button"
                        onClick={() => openSimForWorkflow(wf)}
                        disabled={busyId === wf.id}
                        title="Pré-remplir la simulation NTFY pour ce workflow"
                        className="inline-flex items-center gap-1 rounded border border-violet-400 dark:border-violet-700 px-2.5 py-1.5 font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-600 hover:text-white disabled:opacity-40"
                      >
                        <Send className="h-3 w-3" />
                        Tester notif
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleRun(wf)}
                      disabled={busyId === wf.id}
                      className="inline-flex items-center gap-1 rounded border border-pf-blue px-2.5 py-1.5 font-semibold text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white disabled:opacity-40"
                    >
                      <Play className="h-3 w-3" />
                      Exécuter
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditBuilder(wf)}
                      disabled={busyId === wf.id}
                      title="Modifier ce workflow"
                      className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 text-slate-700 dark:text-slate-200 hover:border-pf-blue hover:text-pf-blue dark:hover:text-pf-blue-light"
                    >
                      <Pencil className="h-3 w-3" />
                      Éditer
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggle(wf)}
                      disabled={busyId === wf.id}
                      className="rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {wf.enabled ? "Pause" : "Activer"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(wf)}
                      disabled={busyId === wf.id}
                      title="Supprimer"
                      className="rounded border border-red-300 dark:border-red-800 p-1.5 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Workflow Runs */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          Historique récent des traitements ({data?.recent_runs.length ?? 0})
        </h2>
        {(data?.recent_runs.length ?? 0) === 0 ? (
          <div className="text-xs text-slate-500">Aucune exécution enregistrée pour le moment.</div>
        ) : (
          <div className="space-y-2">
            {data!.recent_runs.slice(0, 15).map((run) => (
              <div
                key={run.id}
                className="rounded border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 p-3 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {run.status === "success" ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-red-500 shrink-0" />
                    )}
                    <span className="font-bold text-slate-900 dark:text-white">{run.workflow_name}</span>
                    <span className="rounded bg-slate-200 dark:bg-slate-700 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-200">
                      {run.triggered_by}
                    </span>
                    {(run.attempts ?? 1) > 1 && (
                      <span className="rounded bg-sky-100 dark:bg-sky-950/60 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                        {run.attempts} tentatives
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">{formatDate(run.finished_at)}</span>
                </div>
                <div className="text-slate-600 dark:text-slate-300">{run.summary}</div>
                {run.step_results.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                    {run.step_results.map((sr) => (
                      <div key={sr.step_index} className="flex items-center gap-2 text-[11px] font-mono">
                        <span className={sr.status === "success" ? "text-emerald-500" : "text-red-500"}>
                          {sr.status === "success" ? "✓" : "✗"}
                        </span>
                        <span className="text-slate-500">[{sr.action_type}]</span>
                        <span className="font-sans text-slate-700 dark:text-slate-300">{sr.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
