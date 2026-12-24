import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Save,
  Shield,
  Terminal,
  User,
} from "lucide-react";
import { api } from "../api/client";
import type { AuthSettings } from "../types";

export const SettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<AuthSettings | null>(null);
  const [newSecret, setNewSecret] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedCb, setCopiedCb] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const callbackUrl = `${window.location.origin}/api/v1/auth/keycloak/callback`;

  useEffect(() => {
    api
      .getAuthSettings()
      .then((res) => setSettings(res))
      .catch((err: any) => setToast({ type: "err", msg: err?.message || "Impossible de charger les paramètres." }));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setToast(null);

    if (!settings.local_enabled && !settings.linux_enabled && !settings.keycloak_enabled) {
      setToast({
        type: "err",
        msg: "Au moins un fournisseur d'authentification (Local, Linux OS ou Keycloak) doit rester actif.",
      });
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updateAuthSettings({
        local_enabled: settings.local_enabled,
        linux_enabled: settings.linux_enabled,
        linux_min_uid: settings.linux_min_uid,
        linux_allow_root: settings.linux_allow_root,
        linux_admin_groups: settings.linux_admin_groups,
        linux_operator_groups: settings.linux_operator_groups,
        linux_viewer_groups: settings.linux_viewer_groups,
        keycloak_enabled: settings.keycloak_enabled,
        keycloak_url: settings.keycloak_url,
        keycloak_realm: settings.keycloak_realm,
        keycloak_client_id: settings.keycloak_client_id,
        keycloak_redirect_uri: settings.keycloak_redirect_uri || "",
        keycloak_client_secret: newSecret.trim() ? newSecret.trim() : undefined,
        clear_keycloak_secret: clearSecret,
        keycloak_display_name: settings.keycloak_display_name,
        keycloak_admin_role: settings.keycloak_admin_role,
        keycloak_operator_role: settings.keycloak_operator_role,
        keycloak_viewer_role: settings.keycloak_viewer_role,
        keycloak_default_role: settings.keycloak_default_role,
        keycloak_verify_ssl: settings.keycloak_verify_ssl,
      });
      setSettings(updated);
      setNewSecret("");
      setClearSecret(false);
      setToast({
        type: "ok",
        msg: "Paramètres d'authentification enregistrés et appliqués immédiatement.",
      });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'enregistrement." });
    } finally {
      setSaving(false);
    }
  };

  if (!settings) {
    return (
      <div className="p-6 text-xs text-slate-500">
        {toast?.type === "err" ? toast.msg : "Chargement des paramètres d'authentification..."}
      </div>
    );
  }

  const activeCount = [settings.local_enabled, settings.linux_enabled, settings.keycloak_enabled].filter(Boolean).length;

  return (
    <form onSubmit={handleSave} className="space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Shield className="h-5 w-5 text-pf-blue dark:text-pf-blue-light" />
            Paramètres d&apos;authentification
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Activez un ou plusieurs fournisseurs (Compte Local, Utilisateurs Linux OS, Keycloak SSO). Vous pouvez désactiver le compte local dès qu&apos;un autre fournisseur est actif.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving || activeCount === 0}
          className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-2 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? "Enregistrement..." : "Enregistrer"}
        </button>
      </div>

      {toast && (
        <div
          className={`flex items-center gap-2 rounded border px-3 py-2 text-xs font-medium ${
            toast.type === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
              : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
          }`}
        >
          {toast.type === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* 1. Local Account Card */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded bg-slate-100 dark:bg-slate-800 p-2 text-pf-blue dark:text-pf-blue-light">
              <User className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Compte local IronDock</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Authentification intégrée via mot de passe haché PBKDF2-SHA256 (`IRONDOCK_ADMIN_USER`). Désactivable si Linux OS ou Keycloak est actif.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={settings.local_enabled}
              onChange={(e) => setSettings({ ...settings, local_enabled: e.target.checked })}
              className="h-4 w-4 accent-pf-blue"
            />
            <span>{settings.local_enabled ? "Activé" : "Désactivé"}</span>
          </label>
        </div>

        {!settings.local_enabled && (
          <div className="mt-3 flex items-start gap-2 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Le compte local est désactivé. Vérifiez que votre compte administrateur <strong>Linux OS</strong> ou{" "}
              <strong>Keycloak</strong> fonctionne avant de vous déconnecter.
            </span>
          </div>
        )}
      </div>

      {/* 2. Native Linux OS Auth Card */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded bg-slate-100 dark:bg-slate-800 p-2 text-pf-blue dark:text-pf-blue-light">
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Utilisateurs natifs Linux (OS)</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Vérifie les comptes système de l&apos;hôte (`/host/etc/shadow` en `:ro` / PAM) et associe les groupes Linux aux rôles IronDock.
              </p>
              <div className="mt-1 text-[11px] font-mono">
                Statut `/host/etc/shadow` :{" "}
                <span className={settings.linux_shadow_readable ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-amber-600 dark:text-amber-400 font-semibold"}>
                  {settings.linux_shadow_readable ? "accessible (prêt)" : "non monté — décommentez /etc/passwd,group,shadow:ro dans docker-compose.yml"}
                </span>
              </div>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={settings.linux_enabled}
              onChange={(e) => setSettings({ ...settings, linux_enabled: e.target.checked })}
              className="h-4 w-4 accent-pf-blue"
            />
            <span>{settings.linux_enabled ? "Activé" : "Désactivé"}</span>
          </label>
        </div>

        {settings.linux_enabled && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-slate-200 dark:border-slate-700 pt-3 text-xs">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Groupes Admin</label>
              <input
                type="text"
                value={settings.linux_admin_groups}
                onChange={(e) => setSettings({ ...settings, linux_admin_groups: e.target.value })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Groupes Operator</label>
              <input
                type="text"
                value={settings.linux_operator_groups}
                onChange={(e) => setSettings({ ...settings, linux_operator_groups: e.target.value })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Groupes Viewer</label>
              <input
                type="text"
                value={settings.linux_viewer_groups}
                onChange={(e) => setSettings({ ...settings, linux_viewer_groups: e.target.value })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">UID minimum</label>
              <input
                type="number"
                min={0}
                max={65534}
                value={settings.linux_min_uid}
                onChange={(e) => setSettings({ ...settings, linux_min_uid: Number(e.target.value) })}
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div className="md:col-span-2 flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.linux_allow_root}
                  onChange={(e) => setSettings({ ...settings, linux_allow_root: e.target.checked })}
                />
                <span>Autoriser la connexion directe du compte `root` (déconseillé)</span>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* 3. Keycloak OIDC Card */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded bg-slate-100 dark:bg-slate-800 p-2 text-pf-blue dark:text-pf-blue-light">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">Keycloak SSO (OpenID Connect + PKCE)</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Flux OAuth2 Authorization Code + PKCE S256 avec vérification cryptographique JWKS (RS256/ES256).
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={settings.keycloak_enabled}
              onChange={(e) => setSettings({ ...settings, keycloak_enabled: e.target.checked })}
              className="h-4 w-4 accent-pf-blue"
            />
            <span>{settings.keycloak_enabled ? "Activé" : "Désactivé"}</span>
          </label>
        </div>

        {settings.keycloak_enabled && (
          <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3 py-2">
              <div className="font-mono text-[11px] truncate">
                <span className="text-slate-500">Redirect URI à déclarer dans Keycloak : </span>
                <span className="font-semibold text-slate-900 dark:text-white">{callbackUrl}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(callbackUrl);
                  setCopiedCb(true);
                  setTimeout(() => setCopiedCb(false), 1800);
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2 py-0.5 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-700"
              >
                <Copy className="h-3 w-3" />
                {copiedCb ? "Copié" : "Copier"}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">URL Keycloak</label>
                <input
                  type="url"
                  required={settings.keycloak_enabled}
                  placeholder="https://auth.example.local"
                  value={settings.keycloak_url}
                  onChange={(e) => setSettings({ ...settings, keycloak_url: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Realm</label>
                <input
                  type="text"
                  required={settings.keycloak_enabled}
                  placeholder="infra"
                  value={settings.keycloak_realm}
                  onChange={(e) => setSettings({ ...settings, keycloak_realm: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Client ID</label>
                <input
                  type="text"
                  required={settings.keycloak_enabled}
                  value={settings.keycloak_client_id}
                  onChange={(e) => setSettings({ ...settings, keycloak_client_id: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Client Secret {settings.keycloak_client_secret_set ? "(défini)" : "(optionnel en PKCE public)"}
                </label>
                <input
                  type="password"
                  placeholder={settings.keycloak_client_secret_set ? "•••••••• (laisser vide pour conserver)" : "Optionnel"}
                  value={newSecret}
                  onChange={(e) => {
                    setNewSecret(e.target.value);
                    setClearSecret(false);
                  }}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Libellé du bouton</label>
                <input
                  type="text"
                  value={settings.keycloak_display_name}
                  onChange={(e) => setSettings({ ...settings, keycloak_display_name: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Redirect URI personnalisée (optionnel — par défaut déduite en HTTPS via `X-Forwarded-Proto`)
                </label>
                <input
                  type="url"
                  placeholder={callbackUrl}
                  value={settings.keycloak_redirect_uri || ""}
                  onChange={(e) => setSettings({ ...settings, keycloak_redirect_uri: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Rôle Keycloak Admin</label>
                <input
                  type="text"
                  value={settings.keycloak_admin_role}
                  onChange={(e) => setSettings({ ...settings, keycloak_admin_role: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Rôle Keycloak Operator</label>
                <input
                  type="text"
                  value={settings.keycloak_operator_role}
                  onChange={(e) => setSettings({ ...settings, keycloak_operator_role: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Rôle Keycloak Viewer</label>
                <input
                  type="text"
                  value={settings.keycloak_viewer_role}
                  onChange={(e) => setSettings({ ...settings, keycloak_viewer_role: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.keycloak_verify_ssl}
                  onChange={(e) => setSettings({ ...settings, keycloak_verify_ssl: e.target.checked })}
                />
                <span>Vérifier le certificat TLS de Keycloak</span>
              </label>
              {settings.keycloak_client_secret_set && (
                <label className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearSecret}
                    onChange={(e) => setClearSecret(e.target.checked)}
                  />
                  <span>Supprimer le Client Secret enregistré</span>
                </label>
              )}
            </div>
          </div>
        )}
      </div>
    </form>
  );
};
