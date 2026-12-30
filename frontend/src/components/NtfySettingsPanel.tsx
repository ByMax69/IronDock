import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Plus,
  Radio,
  Save,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import type { NtfyAuthMode, NtfyPriority, NtfySettings, NtfyTopicRoutes } from "../types";

const ALERT_MODULE_ROWS: {
  routeKey: keyof NtfyTopicRoutes;
  flagKey:
    | "notify_on_host_alerts"
    | "notify_on_smart_alerts"
    | "notify_on_fstab_alerts"
    | "notify_on_connector_alerts"
    | "notify_on_container_updates"
    | "notify_on_workflow_runs";
  label: string;
  description: string;
}[] = [
  {
    routeKey: "host",
    flagKey: "notify_on_host_alerts",
    label: "Alertes Hôte (CPU & RAM)",
    description: "Saturation CPU ou mémoire vive ≥ 90 % (anti-spam 15 min)",
  },
  {
    routeKey: "smart",
    flagKey: "notify_on_smart_alerts",
    label: "Alertes disques SMART",
    description: "Température élevée, usure SSD/NVMe ou statut FAILED",
  },
  {
    routeKey: "fstab",
    flagKey: "notify_on_fstab_alerts",
    label: "Alertes points de montage (fstab)",
    description: "Disque démonté, lecture seule (RO) ou saturation partition",
  },
  {
    routeKey: "connectors",
    flagKey: "notify_on_connector_alerts",
    label: "Alertes connecteurs (Docker & KVM)",
    description: "Indisponibilité du socket Docker ou libvirt",
  },
  {
    routeKey: "container_updates",
    flagKey: "notify_on_container_updates",
    label: "Mises à jour d'images Docker",
    description: "Nouvelles images détectées sur registres OCI / Docker Hub / GHCR",
  },
  {
    routeKey: "workflows",
    flagKey: "notify_on_workflow_runs",
    label: "Exécutions des Workflows",
    description: "Compte-rendu de fin d'exécution des traitements automatisés",
  },
];

const TOPIC_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function mergeTopicList(existing: string[], pendingInput: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...existing, ...pendingInput.split(",")]) {
    const clean = raw.trim().replace(/^\/+|\/+$/g, "");
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export const NtfySettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<NtfySettings | null>(null);
  const [newOutTopic, setNewOutTopic] = useState("");
  const [newInTopic, setNewInTopic] = useState("");
  const [token, setToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [incomingSecret, setIncomingSecret] = useState("");
  const [clearIncomingSecret, setClearIncomingSecret] = useState(false);
  const [topicSecrets, setTopicSecrets] = useState<Record<string, string>>({});
  const [clearTopicSecrets, setClearTopicSecrets] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  useEffect(() => {
    api
      .getNtfySettings()
      .then((res) => setSettings(res))
      .catch((err: any) =>
        setToast({ type: "err", msg: err?.message || "Impossible de charger les paramètres NTFY." })
      );
  }, []);

  const addOutTopic = () => {
    if (!settings) return;
    const candidates = newOutTopic
      .split(",")
      .map((t) => t.trim().replace(/^\/+|\/+$/g, ""))
      .filter(Boolean);
    if (candidates.length === 0) return;
    for (const c of candidates) {
      if (!TOPIC_RE.test(c)) {
        setToast({
          type: "err",
          msg: `Topic sortant invalide : « ${c} » (lettres, chiffres, '.', '_', '-', 1 à 64 car.).`,
        });
        return;
      }
    }
    const merged = mergeTopicList(settings.topics, newOutTopic);
    if (merged.length > 20) {
      setToast({ type: "err", msg: "Maximum 20 topics NTFY sortants autorisés." });
      return;
    }
    setSettings({ ...settings, topics: merged, topic: merged[0] || "" });
    setNewOutTopic("");
    setToast(null);
  };

  const removeOutTopic = (topicToRemove: string) => {
    if (!settings) return;
    const next = settings.topics.filter((t) => t !== topicToRemove);
    const cleanedRoutes: NtfyTopicRoutes = { ...settings.topic_routes };
    (Object.keys(cleanedRoutes) as (keyof NtfyTopicRoutes)[]).forEach((k) => {
      if (cleanedRoutes[k] === topicToRemove) cleanedRoutes[k] = "";
    });
    setSettings({ ...settings, topics: next, topic: next[0] || "", topic_routes: cleanedRoutes });
  };

  const addInTopic = () => {
    if (!settings) return;
    const candidates = newInTopic
      .split(",")
      .map((t) => t.trim().replace(/^\/+|\/+$/g, ""))
      .filter(Boolean);
    if (candidates.length === 0) return;
    for (const c of candidates) {
      if (!TOPIC_RE.test(c)) {
        setToast({
          type: "err",
          msg: `Topic entrant invalide : « ${c} » (lettres, chiffres, '.', '_', '-', 1 à 64 car.).`,
        });
        return;
      }
    }
    const merged = mergeTopicList(settings.incoming_topics, newInTopic);
    if (merged.length > 20) {
      setToast({ type: "err", msg: "Maximum 20 topics NTFY entrants autorisés." });
      return;
    }
    setSettings({ ...settings, incoming_topics: merged, incoming_topic: merged[0] || "" });
    setNewInTopic("");
    setToast(null);
  };

  const removeInTopic = (topicToRemove: string) => {
    if (!settings) return;
    const next = settings.incoming_topics.filter((t) => t !== topicToRemove);
    setSettings({ ...settings, incoming_topics: next, incoming_topic: next[0] || "" });
    setTopicSecrets((prev) => {
      const copy = { ...prev };
      delete copy[topicToRemove];
      return copy;
    });
    setClearTopicSecrets((prev) => ({ ...prev, [topicToRemove]: true }));
  };

  const persistCurrentSettings = async (): Promise<NtfySettings> => {
    if (!settings) throw new Error("Paramètres non chargés.");
    const nextOutTopics = mergeTopicList(settings.topics, newOutTopic);
    const nextInTopics = mergeTopicList(settings.incoming_topics, newInTopic);
    const nonEmptyTopicSecrets: Record<string, string> = {};
    for (const [k, v] of Object.entries(topicSecrets)) {
      const cleanK = k.trim();
      const cleanV = v.trim();
      if (cleanK && cleanV) {
        nonEmptyTopicSecrets[cleanK] = cleanV;
      }
    }
    const topicsToClear = Object.entries(clearTopicSecrets)
      .filter(([, flagged]) => flagged)
      .map(([k]) => k);
    const updated = await api.updateNtfySettings({
      enabled: settings.enabled,
      server_url: settings.server_url.trim() || "https://ntfy.sh",
      topic: nextOutTopics[0] || "",
      topics: nextOutTopics,
      auth_mode: settings.auth_mode,
      username: settings.username.trim(),
      token: token.trim() ? token.trim() : undefined,
      clear_token: clearToken,
      password: password.trim() ? password.trim() : undefined,
      clear_password: clearPassword,
      priority: settings.priority,
      verify_ssl: settings.verify_ssl,
      notify_on_alerts:
        settings.notify_on_host_alerts ||
        settings.notify_on_smart_alerts ||
        settings.notify_on_fstab_alerts ||
        settings.notify_on_connector_alerts,
      notify_on_host_alerts: settings.notify_on_host_alerts,
      notify_on_smart_alerts: settings.notify_on_smart_alerts,
      notify_on_fstab_alerts: settings.notify_on_fstab_alerts,
      notify_on_connector_alerts: settings.notify_on_connector_alerts,
      notify_on_container_updates: settings.notify_on_container_updates,
      notify_on_workflow_runs: settings.notify_on_workflow_runs,
      topic_routes: settings.topic_routes,
      incoming_enabled: settings.incoming_enabled,
      incoming_topic: nextInTopics[0] || "",
      incoming_topics: nextInTopics,
      incoming_secret: incomingSecret.trim() ? incomingSecret.trim() : undefined,
      clear_incoming_secret: clearIncomingSecret,
      incoming_topic_secrets: Object.keys(nonEmptyTopicSecrets).length > 0 ? nonEmptyTopicSecrets : undefined,
      clear_incoming_topic_secrets: topicsToClear,
    });
    setSettings(updated);
    setNewOutTopic("");
    setNewInTopic("");
    setToken("");
    setClearToken(false);
    setPassword("");
    setClearPassword(false);
    setIncomingSecret("");
    setClearIncomingSecret(false);
    setTopicSecrets({});
    setClearTopicSecrets({});
    return updated;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setToast(null);
    try {
      await persistCurrentSettings();
      setToast({
        type: "ok",
        msg: "Configuration NTFY enregistrée et écouteur entrant mis à jour.",
      });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'enregistrement NTFY." });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async (singleTopic?: string) => {
    if (!settings) return;
    setTesting(true);
    setToast(null);
    try {
      const saved = await persistCurrentSettings();
      const res = await api.testNtfyNotification({
        title: "IronDock — Test NTFY",
        message: "Notification push de test envoyée depuis les paramètres IronDock.",
        priority: saved.priority,
        topic: singleTopic,
      });
      setToast({ type: res.status === "ok" ? "ok" : "err", msg: res.message });
      if (res.status === "ok") {
        // Refresh listener status shortly after the test push so incoming reception & workflow match diagnostics appear live
        window.setTimeout(() => {
          api
            .getNtfySettings()
            .then((fresh) => setSettings((prev) => (prev ? { ...prev, listener_status: fresh.listener_status } : fresh)))
            .catch(() => undefined);
        }, 1200);
      }
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'envoi de test NTFY." });
    } finally {
      setTesting(false);
    }
  };

  if (!settings) {
    return (
      <div className="p-6 text-xs text-slate-500">
        {toast?.type === "err" ? toast.msg : "Chargement de la configuration NTFY..."}
      </div>
    );
  }

  const webhookUrl = `${window.location.origin}/api/v1/workflows/ntfy-ingest`;
  const hasAnyOutTopic = settings.topics.length > 0 || newOutTopic.trim().length > 0;
  const activeListenerTopics =
    settings.listener_status.topics?.length > 0
      ? settings.listener_status.topics.join(", ")
      : settings.listener_status.topic;

  return (
    <form onSubmit={handleSave} className="space-y-5">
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

      {/* Outgoing NTFY Push Configuration */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded bg-emerald-50 dark:bg-emerald-950/50 p-2 text-emerald-600 dark:text-emerald-400">
              <Bell className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Notifications Push NTFY (Sortantes)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Envoyez automatiquement les alertes critiques, les mises à jour Docker détectées et les résultats de workflows vers un ou plusieurs topics sur{" "}
                <span className="font-mono">ntfy.sh</span> ou votre serveur NTFY auto-hébergé.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSendTest()}
              disabled={testing || !hasAnyOutTopic}
              className="inline-flex items-center gap-1.5 rounded border border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {testing ? "Envoi..." : "Tester NTFY"}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Enregistrement..." : "Enregistrer"}
            </button>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-4 text-xs">
          <label className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
              className="h-4 w-4 accent-pf-blue"
            />
            <span>Activer l&apos;envoi de notifications push NTFY</span>
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                URL du serveur NTFY
              </label>
              <input
                type="url"
                required
                placeholder="https://ntfy.sh"
                value={settings.server_url}
                onChange={(e) => setSettings({ ...settings, server_url: e.target.value })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Priorité par défaut
              </label>
              <select
                value={settings.priority}
                onChange={(e) => setSettings({ ...settings, priority: e.target.value as NtfyPriority })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="min">Min (1)</option>
                <option value="low">Basse (2)</option>
                <option value="default">Normale (3)</option>
                <option value="high">Haute (4)</option>
                <option value="urgent">Urgente (5)</option>
              </select>
            </div>
          </div>

          {/* Multi-Topic Outgoing Manager */}
          <div className="space-y-2 rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3">
            <label className="block font-semibold text-slate-700 dark:text-slate-200">
              Topics de publication sortants ({settings.topics.length}/20)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="ex: irondock-alerts-prod (ou plusieurs séparés par des virgules)"
                value={newOutTopic}
                onChange={(e) => setNewOutTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addOutTopic();
                  }
                }}
                className="flex-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={addOutTopic}
                disabled={!newOutTopic.trim()}
                className="inline-flex items-center gap-1 rounded border border-pf-blue bg-pf-blue/10 px-3 py-1.5 font-semibold text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white disabled:opacity-40 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                Ajouter
              </button>
            </div>

            {settings.topics.length > 0 ? (
              <div className="flex flex-wrap gap-2 pt-1">
                {settings.topics.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/50 pl-2.5 pr-1.5 py-1 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-200"
                  >
                    <span>{t}</span>
                    <button
                      type="button"
                      onClick={() => handleSendTest(t)}
                      disabled={testing}
                      title={`Envoyer un test sur ${t}`}
                      className="rounded-full p-0.5 text-emerald-600 dark:text-emerald-300 hover:bg-emerald-200/70 dark:hover:bg-emerald-900"
                    >
                      <Send className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeOutTopic(t)}
                      title={`Supprimer le topic ${t}`}
                      className="rounded-full p-0.5 text-red-500 hover:bg-red-100 dark:hover:bg-red-950/70"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                Aucun topic sortant configuré. Ajoutez au moins un topic pour recevoir les notifications push.
              </p>
            )}
          </div>

          {/* Auth mode */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Authentification serveur NTFY
              </label>
              <select
                value={settings.auth_mode}
                onChange={(e) => setSettings({ ...settings, auth_mode: e.target.value as NtfyAuthMode })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="none">Aucune (topic public / privé LAN)</option>
                <option value="token">Bearer Token (tk_...)</option>
                <option value="basic">Identifiant / Mot de passe (Basic)</option>
              </select>
            </div>

            {settings.auth_mode === "token" && (
              <div className="md:col-span-2 space-y-1">
                <label className="block font-medium text-slate-600 dark:text-slate-300">
                  Access Token NTFY {settings.token_set ? "(défini)" : ""}
                </label>
                <input
                  type="password"
                  placeholder={settings.token_set ? "•••••••• (laisser vide pour conserver)" : "tk_..."}
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                    setClearToken(false);
                  }}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                />
                {settings.token_set && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 cursor-pointer">
                    <input type="checkbox" checked={clearToken} onChange={(e) => setClearToken(e.target.checked)} />
                    <span>Effacer le token enregistré</span>
                  </label>
                )}
              </div>
            )}

            {settings.auth_mode === "basic" && (
              <>
                <div>
                  <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Utilisateur NTFY
                  </label>
                  <input
                    type="text"
                    value={settings.username}
                    onChange={(e) => setSettings({ ...settings, username: e.target.value })}
                    className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-medium text-slate-600 dark:text-slate-300">
                    Mot de passe {settings.password_set ? "(défini)" : ""}
                  </label>
                  <input
                    type="password"
                    placeholder={settings.password_set ? "•••••••• (laisser vide pour conserver)" : ""}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setClearPassword(false);
                    }}
                    className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                  />
                  {settings.password_set && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(e) => setClearPassword(e.target.checked)}
                      />
                      <span>Effacer le mot de passe enregistré</span>
                    </label>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Per-Module Alert Toggles & Topic Routing */}
          <div className="rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-100">
                  Alertes &amp; Routage NTFY séparés par module
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Activez chaque catégorie indépendamment et assignez-lui un topic dédié (ou laissez sur tous les topics sortants).
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.verify_ssl}
                  onChange={(e) => setSettings({ ...settings, verify_ssl: e.target.checked })}
                  className="accent-pf-blue"
                />
                <span>Vérifier TLS/SSL</span>
              </label>
            </div>

            <div className="divide-y divide-slate-200/80 dark:divide-slate-700/70 rounded border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/40">
              {ALERT_MODULE_ROWS.map((row) => {
                const enabled = settings[row.flagKey];
                const currentRoute = settings.topic_routes[row.routeKey] || "";
                const routeChoices =
                  currentRoute && !settings.topics.includes(currentRoute)
                    ? [currentRoute, ...settings.topics]
                    : settings.topics;
                return (
                  <div
                    key={row.routeKey}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 ${
                      enabled ? "" : "opacity-60"
                    }`}
                  >
                    <label className="inline-flex items-start gap-2.5 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            [row.flagKey]: e.target.checked,
                          })
                        }
                        className="mt-0.5 h-4 w-4 accent-pf-blue shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{row.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{row.description}</div>
                      </div>
                    </label>

                    <div className="sm:w-56 shrink-0">
                      <select
                        disabled={!enabled}
                        value={currentRoute}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            topic_routes: {
                              ...settings.topic_routes,
                              [row.routeKey]: e.target.value,
                            },
                          })
                        }
                        aria-label={`Topic NTFY pour ${row.label}`}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-[11px] disabled:opacity-50"
                      >
                        <option value="">Tous les topics sortants (défaut)</option>
                        {routeChoices.map((t) => (
                          <option key={t} value={t}>
                            Topic : {t}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Incoming NTFY Listener for Workflow Triggers */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded bg-violet-50 dark:bg-violet-950/50 p-2 text-violet-600 dark:text-violet-400">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Réception d&apos;alertes NTFY entrantes (Déclencheur de Workflows)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Écoute un ou plusieurs topics NTFY (<span className="font-mono">/topic1,topic2/json</span>) ou accepte un webhook signé pour lancer automatiquement vos traitements du module <strong>Workflows</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                settings.listener_status.connected
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                  : settings.incoming_enabled
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  settings.listener_status.connected
                    ? "bg-emerald-500"
                    : settings.incoming_enabled
                    ? "bg-amber-500"
                    : "bg-slate-400"
                }`}
              />
              {settings.listener_status.connected
                ? `Écoute active (${activeListenerTopics})`
                : settings.incoming_enabled
                ? "En attente de connexion"
                : "Écouteur inactif"}
            </span>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Enregistrement..." : "Enregistrer"}
            </button>
          </div>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-3 text-xs">
          <label className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.incoming_enabled}
              onChange={(e) => setSettings({ ...settings, incoming_enabled: e.target.checked })}
              className="h-4 w-4 accent-pf-blue"
            />
            <span>Activer la réception d&apos;alertes NTFY pour déclencher les Workflows</span>
          </label>

          {/* Multi-Topic Incoming Manager */}
          <div className="space-y-2 rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3">
            <label className="block font-semibold text-slate-700 dark:text-slate-200">
              Topics NTFY écoutés (entrants — {settings.incoming_topics.length}/20)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="ex: irondock-cmd-ops, irondock-alerts-in"
                value={newInTopic}
                onChange={(e) => setNewInTopic(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addInTopic();
                  }
                }}
                className="flex-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={addInTopic}
                disabled={!newInTopic.trim()}
                className="inline-flex items-center gap-1 rounded border border-violet-500 bg-violet-500/10 px-3 py-1.5 font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-600 hover:text-white disabled:opacity-40 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                Ajouter
              </button>
            </div>

            {(() => {
              const workflowOnlyTopics = (settings.listener_status.topics || []).filter(
                (t) => !settings.incoming_topics.includes(t)
              );
              const rows: { topic: string; fromWorkflow: boolean }[] = [
                ...settings.incoming_topics.map((t) => ({ topic: t, fromWorkflow: false })),
                ...workflowOnlyTopics.map((t) => ({ topic: t, fromWorkflow: true })),
              ];
              if (rows.length === 0) {
                return (
                  <p className="text-[11px] text-slate-400">
                    Aucun topic entrant configuré. Ajoutez un ou plusieurs topics à écouter puis cliquez sur « Enregistrer ».
                  </p>
                );
              }
              return (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-700/70 rounded border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/40">
                  {rows.map(({ topic: t, fromWorkflow }) => {
                    const hasDedicated =
                      (settings.incoming_topic_secrets_set || []).includes(t) && !clearTopicSecrets[t];
                    return (
                      <div
                        key={t}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="inline-flex items-center rounded-full border border-violet-300/80 dark:border-violet-800 bg-violet-50/80 dark:bg-violet-950/50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-violet-800 dark:text-violet-200 truncate">
                            {t}
                          </span>
                          {fromWorkflow && (
                            <span
                              title="Topic ajouté automatiquement par un workflow actif"
                              className="rounded bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300 shrink-0"
                            >
                              workflow
                            </span>
                          )}
                          {hasDedicated && (
                            <span className="rounded bg-emerald-100 dark:bg-emerald-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                              Secret dédié
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 sm:w-80 shrink-0">
                          <input
                            type="password"
                            aria-label={`Secret dédié pour le topic ${t}`}
                            placeholder={
                              hasDedicated
                                ? "•••••••• (secret dédié — vide pour conserver)"
                                : "Secret dédié à ce topic (optionnel)"
                            }
                            value={topicSecrets[t] || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTopicSecrets((prev) => ({ ...prev, [t]: val }));
                              if (val) {
                                setClearTopicSecrets((prev) => ({ ...prev, [t]: false }));
                              }
                            }}
                            className="flex-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-[11px]"
                          />
                          {hasDedicated && (
                            <button
                              type="button"
                              onClick={() => {
                                setClearTopicSecrets((prev) => ({ ...prev, [t]: true }));
                                setTopicSecrets((prev) => ({ ...prev, [t]: "" }));
                              }}
                              title={`Effacer le secret dédié du topic ${t}`}
                              className="rounded border border-amber-300 dark:border-amber-700 px-1.5 py-1 text-[10px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/50 shrink-0"
                            >
                              Effacer
                            </button>
                          )}
                          {!fromWorkflow && (
                            <button
                              type="button"
                              onClick={() => removeInTopic(t)}
                              title={`Supprimer le topic écouté ${t}`}
                              className="rounded p-1 text-red-500 hover:bg-red-100 dark:hover:bg-red-950/70 shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          <div className="space-y-1">
            <label className="block font-medium text-slate-600 dark:text-slate-300">
              Secret partagé global par défaut {settings.incoming_secret_set ? "(défini)" : "(optionnel)"}
            </label>
            <input
              type="password"
              placeholder={
                settings.incoming_secret_set
                  ? "•••••••• (laisser vide pour conserver)"
                  : "Utilisé uniquement pour les topics sans secret dédié ci-dessus"
              }
              value={incomingSecret}
              onChange={(e) => {
                setIncomingSecret(e.target.value);
                setClearIncomingSecret(false);
              }}
              className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
            />
            <p className="text-[11px] text-slate-400">
              Si un topic possède son propre secret dédié ci-dessus, seul ce secret est accepté pour ce topic (le secret global ou celui d&apos;un autre topic est refusé).
            </p>
            {settings.incoming_secret_set && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearIncomingSecret}
                  onChange={(e) => setClearIncomingSecret(e.target.checked)}
                />
                <span>Supprimer le secret partagé global</span>
              </label>
            )}
          </div>

          {settings.listener_status.last_error && (
            <div className="rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              Dernière erreur écouteur : <span className="font-mono">{settings.listener_status.last_error}</span>
            </div>
          )}

          {(settings.listener_status.last_event_summary || settings.listener_status.last_match_result) && (
            <div className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
              {settings.listener_status.last_event_summary && (
                <div>
                  <span className="text-slate-400">Dernier événement NTFY : </span>
                  <span className="font-mono text-slate-800 dark:text-slate-100">
                    {settings.listener_status.last_event_summary}
                  </span>
                </div>
              )}
              {settings.listener_status.last_match_result && (
                <div>
                  <span className="text-slate-400">Diagnostic déclenchement : </span>
                  <span>{settings.listener_status.last_match_result}</span>
                </div>
              )}
            </div>
          )}

          <div className="rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              Sécurité &amp; Utilisation
            </div>
            <p>
              • Via <strong>flux NTFY</strong> : si un secret partagé est configuré, incluez{" "}
              <span className="font-mono">secret:VOTRE_SECRET</span> dans le corps du message ou les tags NTFY.
            </p>
            <p>
              • Via <strong>webhook direct</strong> : appelez{" "}
              <span className="font-mono">{webhookUrl}</span> en <span className="font-mono">POST</span> avec l&apos;en-tête{" "}
              <span className="font-mono">X-IronDock-Secret: VOTRE_SECRET</span> et un corps JSON{" "}
              <span className="font-mono">{"{\"topic\":\"...\",\"title\":\"...\",\"message\":\"...\",\"tags\":[]}"}</span>.
            </p>
          </div>
        </div>
      </div>
    </form>
  );
};
