import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Radio,
  Save,
  Send,
  ShieldCheck,
} from "lucide-react";
import { api } from "../api/client";
import type { NtfyAuthMode, NtfyPriority, NtfySettings } from "../types";

export const NtfySettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<NtfySettings | null>(null);
  const [token, setToken] = useState("");
  const [clearToken, setClearToken] = useState(false);
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [incomingSecret, setIncomingSecret] = useState("");
  const [clearIncomingSecret, setClearIncomingSecret] = useState(false);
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setToast(null);
    try {
      const updated = await api.updateNtfySettings({
        enabled: settings.enabled,
        server_url: settings.server_url.trim() || "https://ntfy.sh",
        topic: settings.topic.trim(),
        auth_mode: settings.auth_mode,
        username: settings.username.trim(),
        token: token.trim() ? token.trim() : undefined,
        clear_token: clearToken,
        password: password.trim() ? password.trim() : undefined,
        clear_password: clearPassword,
        priority: settings.priority,
        verify_ssl: settings.verify_ssl,
        notify_on_alerts: settings.notify_on_alerts,
        notify_on_container_updates: settings.notify_on_container_updates,
        notify_on_workflow_runs: settings.notify_on_workflow_runs,
        incoming_enabled: settings.incoming_enabled,
        incoming_topic: settings.incoming_topic.trim(),
        incoming_secret: incomingSecret.trim() ? incomingSecret.trim() : undefined,
        clear_incoming_secret: clearIncomingSecret,
      });
      setSettings(updated);
      setToken("");
      setClearToken(false);
      setPassword("");
      setClearPassword(false);
      setIncomingSecret("");
      setClearIncomingSecret(false);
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

  const handleSendTest = async () => {
    if (!settings) return;
    setTesting(true);
    setToast(null);
    try {
      // Save unsaved changes first so test uses current form values
      const saved = await api.updateNtfySettings({
        enabled: settings.enabled,
        server_url: settings.server_url.trim() || "https://ntfy.sh",
        topic: settings.topic.trim(),
        auth_mode: settings.auth_mode,
        username: settings.username.trim(),
        token: token.trim() ? token.trim() : undefined,
        clear_token: clearToken,
        password: password.trim() ? password.trim() : undefined,
        clear_password: clearPassword,
        priority: settings.priority,
        verify_ssl: settings.verify_ssl,
        notify_on_alerts: settings.notify_on_alerts,
        notify_on_container_updates: settings.notify_on_container_updates,
        notify_on_workflow_runs: settings.notify_on_workflow_runs,
        incoming_enabled: settings.incoming_enabled,
        incoming_topic: settings.incoming_topic.trim(),
        incoming_secret: incomingSecret.trim() ? incomingSecret.trim() : undefined,
        clear_incoming_secret: clearIncomingSecret,
      });
      setSettings(saved);
      setToken("");
      setPassword("");
      setIncomingSecret("");

      const res = await api.testNtfyNotification({
        title: "IronDock — Test NTFY",
        message: "Notification push de test envoyée depuis les paramètres IronDock.",
        priority: saved.priority,
      });
      setToast({ type: res.status === "ok" ? "ok" : "err", msg: res.message });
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
                Envoyez automatiquement les alertes critiques, les mises à jour Docker détectées et les résultats de workflows vers{" "}
                <span className="font-mono">ntfy.sh</span> ou votre serveur NTFY auto-hébergé.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSendTest}
              disabled={testing || !settings.topic.trim()}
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

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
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
                Topic de publication (sortant)
              </label>
              <input
                type="text"
                required={settings.enabled}
                placeholder="irondock-alerts-prod"
                value={settings.topic}
                onChange={(e) => setSettings({ ...settings, topic: e.target.value })}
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

          {/* Notification routing checkboxes */}
          <div className="rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 space-y-2">
            <div className="font-semibold text-slate-700 dark:text-slate-200">
              Événements déclenchant une notification push
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.notify_on_alerts}
                  onChange={(e) => setSettings({ ...settings, notify_on_alerts: e.target.checked })}
                  className="accent-pf-blue"
                />
                <span>Alertes hôte, SMART, fstab &amp; connecteurs (anti-spam 15 min)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.notify_on_container_updates}
                  onChange={(e) => setSettings({ ...settings, notify_on_container_updates: e.target.checked })}
                  className="accent-pf-blue"
                />
                <span>Nouvelles images Docker détectées</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.notify_on_workflow_runs}
                  onChange={(e) => setSettings({ ...settings, notify_on_workflow_runs: e.target.checked })}
                  className="accent-pf-blue"
                />
                <span>Compte-rendu d&apos;exécution des Workflows</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.verify_ssl}
                  onChange={(e) => setSettings({ ...settings, verify_ssl: e.target.checked })}
                  className="accent-pf-blue"
                />
                <span>Vérifier le certificat TLS/SSL du serveur NTFY</span>
              </label>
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
                Écoute un flux NTFY (<span className="font-mono">/&lt;topic&gt;/json</span>) ou accepte un webhook signé pour lancer automatiquement vos traitements du module <strong>Workflows</strong>.
              </p>
            </div>
          </div>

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
              ? `Écoute active (${settings.listener_status.topic})`
              : settings.incoming_enabled
              ? "En attente de connexion"
              : "Écouteur inactif"}
          </span>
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Topic NTFY écouté (entrant)
              </label>
              <input
                type="text"
                required={settings.incoming_enabled}
                placeholder="irondock-commands-secret"
                value={settings.incoming_topic}
                onChange={(e) => setSettings({ ...settings, incoming_topic: e.target.value })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="block font-medium text-slate-600 dark:text-slate-300">
                Secret partagé de sécurité {settings.incoming_secret_set ? "(défini)" : "(fortement recommandé)"}
              </label>
              <input
                type="password"
                placeholder={
                  settings.incoming_secret_set
                    ? "•••••••• (laisser vide pour conserver)"
                    : "Mot de passe partagé anti-déclenchement non autorisé"
                }
                value={incomingSecret}
                onChange={(e) => {
                  setIncomingSecret(e.target.value);
                  setClearIncomingSecret(false);
                }}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
              />
              {settings.incoming_secret_set && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearIncomingSecret}
                    onChange={(e) => setClearIncomingSecret(e.target.checked)}
                  />
                  <span>Supprimer le secret partagé</span>
                </label>
              )}
            </div>
          </div>

          {settings.listener_status.last_error && (
            <div className="rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              Dernière erreur écouteur : <span className="font-mono">{settings.listener_status.last_error}</span>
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
