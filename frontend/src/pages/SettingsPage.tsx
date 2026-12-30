import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Copy,
  Database,
  HardDriveDownload,
  KeyRound,
  Palette,
  RefreshCw,
  Router,
  Save,
  Shield,
  Terminal,
  User,
} from "lucide-react";
import { api } from "../api/client";
import { AppearanceSettingsPanel } from "../components/AppearanceSettingsPanel";
import { NtfySettingsPanel } from "../components/NtfySettingsPanel";
import { useAuth } from "../context/AuthContext";
import type { AuthSettings, TelemetrySettings } from "../types";

type SettingsSection = "appearance" | "ntfy" | "telemetry" | "auth";

interface SettingsPageProps {
  initialSection?: SettingsSection;
}

const RETENTION_DAY_PRESETS = [
  { days: 1, label: "1 jour" },
  { days: 2, label: "2 jours" },
  { days: 3, label: "3 jours" },
  { days: 7, label: "7 jours" },
  { days: 14, label: "14 jours" },
  { days: 30, label: "30 jours" },
];

const FLUSH_PRESETS = [
  { minutes: 60, label: "1 fois / heure" },
  { minutes: 360, label: "Toutes les 6h" },
  { minutes: 720, label: "Toutes les 12h" },
  { minutes: 1440, label: "1 fois / jour" },
  { minutes: 10080, label: "1 fois / semaine" },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({ initialSection = "appearance" }) => {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [section, setSection] = useState<SettingsSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // --- Telemetry / RAM / UPnP / SFR Box State ---
  const [telemetry, setTelemetry] = useState<TelemetrySettings | null>(null);
  const [sfrPassword, setSfrPassword] = useState("");
  const [clearSfrPassword, setClearSfrPassword] = useState(false);
  const [savingTelemetry, setSavingTelemetry] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [discoveringUpnp, setDiscoveringUpnp] = useState(false);
  const [testingSfr, setTestingSfr] = useState(false);
  const [telemetryToast, setTelemetryToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  // --- Auth Settings State ---
  const [settings, setSettings] = useState<AuthSettings | null>(null);
  const [newSecret, setNewSecret] = useState("");
  const [clearSecret, setClearSecret] = useState(false);
  const [savingAuth, setSavingAuth] = useState(false);
  const [copiedCb, setCopiedCb] = useState(false);
  const [authToast, setAuthToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const callbackUrl = `${window.location.origin}/api/v1/auth/keycloak/callback`;

  useEffect(() => {
    if (!isAdmin) return;
    api
      .getTelemetrySettings()
      .then((res) => setTelemetry(res))
      .catch((err: any) =>
        setTelemetryToast({ type: "err", msg: err?.message || "Impossible de charger les réglages télémétrie." })
      );
    api
      .getAuthSettings()
      .then((res) => setSettings(res))
      .catch((err: any) =>
        setAuthToast({ type: "err", msg: err?.message || "Impossible de charger les paramètres d'authentification." })
      );
  }, [isAdmin]);

  const handleSaveTelemetry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!telemetry) return;
    setSavingTelemetry(true);
    setTelemetryToast(null);
    try {
      const days = Math.max(1, Math.min(30, telemetry.retention_days ?? Math.round(telemetry.retention_hours / 24) ?? 1));
      const updated = await api.updateTelemetrySettings({
        retention_hours: days * 24,
        retention_days: days,
        ram_only: telemetry.ram_only,
        flush_interval_minutes: telemetry.ram_only ? 0 : Math.max(1, telemetry.flush_interval_minutes || 60),
        flush_on_shutdown: telemetry.flush_on_shutdown,
        upnp_enabled: telemetry.upnp_enabled,
        upnp_location_url: telemetry.upnp_location_url.trim(),
        sfr_box_enabled: telemetry.sfr_box_enabled,
        sfr_box_host: telemetry.sfr_box_host.trim() || "192.168.1.1",
        sfr_box_username: telemetry.sfr_box_username.trim() || "admin",
        sfr_box_password: sfrPassword.trim() ? sfrPassword.trim() : undefined,
        clear_sfr_box_password: clearSfrPassword,
      });
      setTelemetry(updated);
      setSfrPassword("");
      setClearSfrPassword(false);
      const savedDays = updated.retention_days ?? Math.max(1, Math.round(updated.retention_hours / 24));
      setTelemetryToast({
        type: "ok",
        msg: updated.ram_only
          ? `Enregistré : rétention ${savedDays} jour(s) en RAM uniquement (aucune écriture disque automatique).`
          : `Enregistré : rétention ${savedDays} jour(s), sauvegarde disque toutes les ${updated.flush_interval_minutes} min.`,
      });
    } catch (err: any) {
      setTelemetryToast({ type: "err", msg: err?.message || "Échec de l'enregistrement." });
    } finally {
      setSavingTelemetry(false);
    }
  };

  const handleFlushNow = async () => {
    setFlushing(true);
    setTelemetryToast(null);
    try {
      const updated = await api.flushTelemetryNow();
      setTelemetry(updated);
      setTelemetryToast({ type: "ok", msg: "Historique en RAM sauvegardé sur le disque maintenant." });
    } catch (err: any) {
      setTelemetryToast({ type: "err", msg: err?.message || "Échec de l'écriture sur disque." });
    } finally {
      setFlushing(false);
    }
  };

  const handleDiscoverUpnp = async () => {
    setDiscoveringUpnp(true);
    setTelemetryToast(null);
    try {
      const st = await api.discoverUpnpBox();
      setTelemetry((prev) => (prev ? { ...prev, upnp_status: st } : prev));
      setTelemetryToast({
        type: st.available ? "ok" : "err",
        msg: st.available
          ? `Box UPnP détectée : ${st.friendly_name || "IGD"} (${st.location_url || "SSDP"}).`
          : st.message || "Aucune box UPnP détectée sur le réseau local.",
      });
    } catch (err: any) {
      setTelemetryToast({ type: "err", msg: err?.message || "Erreur lors de la découverte UPnP." });
    } finally {
      setDiscoveringUpnp(false);
    }
  };

  const handleTestSfrBox = async () => {
    setTestingSfr(true);
    setTelemetryToast(null);
    try {
      // Save current SFR host/enabled first if user just edited the field
      if (telemetry) {
        const saved = await api.updateTelemetrySettings({
          retention_hours: telemetry.retention_hours,
          ram_only: telemetry.ram_only,
          flush_interval_minutes: telemetry.ram_only ? 0 : Math.max(1, telemetry.flush_interval_minutes || 60),
          flush_on_shutdown: telemetry.flush_on_shutdown,
          upnp_enabled: telemetry.upnp_enabled,
          upnp_location_url: telemetry.upnp_location_url.trim(),
          sfr_box_enabled: telemetry.sfr_box_enabled,
          sfr_box_host: telemetry.sfr_box_host.trim() || "192.168.1.1",
          sfr_box_username: telemetry.sfr_box_username.trim() || "admin",
          sfr_box_password: sfrPassword.trim() ? sfrPassword.trim() : undefined,
          clear_sfr_box_password: clearSfrPassword,
        });
        setTelemetry(saved);
        setSfrPassword("");
        setClearSfrPassword(false);
      }
      const st = await api.testSfrBox();
      setTelemetry((prev) => (prev ? { ...prev, sfr_box_status: st } : prev));
      setTelemetryToast({
        type: st.available ? "ok" : "err",
        msg: st.available
          ? `SFR Box détectée : ${st.product_id || "NB6VAC"} (${st.net_infra?.toUpperCase() || "WAN"} ${
              st.wan_status || "up"
            }${st.throughput_source === "upnp_igd" ? " — débits temps réel UPnP actifs" : ""}).`
          : st.message || "SFR Box NB6VAC injoignable.",
      });
    } catch (err: any) {
      setTelemetryToast({ type: "err", msg: err?.message || "Erreur lors du test SFR Box NB6VAC." });
    } finally {
      setTestingSfr(false);
    }
  };

  const handleSaveAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setAuthToast(null);

    if (!settings.local_enabled && !settings.linux_enabled && !settings.keycloak_enabled) {
      setAuthToast({
        type: "err",
        msg: "Au moins un fournisseur d'authentification (Local, Linux OS ou Keycloak) doit rester actif.",
      });
      return;
    }

    setSavingAuth(true);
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
      setAuthToast({
        type: "ok",
        msg: "Paramètres d'authentification enregistrés et appliqués immédiatement.",
      });
    } catch (err: any) {
      setAuthToast({ type: "err", msg: err?.message || "Échec de l'enregistrement." });
    } finally {
      setSavingAuth(false);
    }
  };

  const activeAuthCount = settings
    ? [settings.local_enabled, settings.linux_enabled, settings.keycloak_enabled].filter(Boolean).length
    : 0;

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Top Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">Paramètres IronDock</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configurez la rétention réseau, le mode RAM anti-usure disque, la box UPnP et les fournisseurs d&apos;authentification.
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded border border-pf-border dark:border-pf-border-dark bg-white dark:bg-pf-card-dark p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSection("appearance")}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-semibold transition ${
              section === "appearance"
                ? "bg-pf-blue text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            Modules, Affichage &amp; Thèmes
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setSection("ntfy")}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-semibold transition ${
                  section === "ntfy"
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Bell className="h-3.5 w-3.5" />
                Notifications NTFY
              </button>
              <button
                type="button"
                onClick={() => setSection("telemetry")}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-semibold transition ${
                  section === "telemetry"
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Activity className="h-3.5 w-3.5" />
                Télémétrie, RAM &amp; Box
              </button>
              <button
                type="button"
                onClick={() => setSection("auth")}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 font-semibold transition ${
                  section === "auth"
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                Authentification &amp; SSO
              </button>
            </>
          )}
        </div>
      </div>

      {/* ============================================================
          SECTION 0 : MODULES, LAYOUT ORDER, THEMES & SHAPES
         ============================================================ */}
      {section === "appearance" && <AppearanceSettingsPanel />}

      {/* ============================================================
          SECTION 0b : NTFY PUSH NOTIFICATIONS & INCOMING WORKFLOW LISTENER
         ============================================================ */}
      {isAdmin && section === "ntfy" && <NtfySettingsPanel />}

      {/* ============================================================
          SECTION 1 : TELEMETRY RETENTION, RAM-ONLY / DELAYED FLUSH & UPNP
         ============================================================ */}
      {isAdmin && section === "telemetry" && (
        <>
          {!telemetry ? (
            <div className="p-6 text-xs text-slate-500">
              {telemetryToast?.type === "err" ? telemetryToast.msg : "Chargement des réglages télémétrie..."}
            </div>
          ) : (
            <form onSubmit={handleSaveTelemetry} className="space-y-5">
              {telemetryToast && (
                <div
                  className={`flex items-center gap-2 rounded border px-3 py-2 text-xs font-medium ${
                    telemetryToast.type === "ok"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
                  }`}
                >
                  {telemetryToast.type === "ok" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{telemetryToast.msg}</span>
                </div>
              )}

              {/* Retention & Anti-wear RAM Storage Card */}
              <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="rounded bg-blue-50 dark:bg-blue-950/50 p-2 text-pf-blue dark:text-pf-blue-light">
                      <Database className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        Rétention Réseau, CPU &amp; RAM — Mode RAM (Anti-usure SSD/Disque)
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Les historiques bande passante, CPU et RAM sont tous agrégés en RAM et sauvegardés sur disque ensemble au même intervalle (ou jamais en mode RAM pur).
                      </p>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={savingTelemetry}
                    className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-2 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {savingTelemetry ? "Enregistrement..." : "Enregistrer"}
                  </button>
                </div>

                {/* Retention Period (in Days) */}
                <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-2 text-xs">
                  <label className="block font-semibold text-slate-700 dark:text-slate-200">
                    Durée de rétention de l&apos;historique des graphiques (1 à 30 jours)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {RETENTION_DAY_PRESETS.map((p) => {
                      const currentDays = telemetry.retention_days ?? Math.max(1, Math.round(telemetry.retention_hours / 24));
                      return (
                        <button
                          key={p.days}
                          type="button"
                          onClick={() =>
                            setTelemetry({ ...telemetry, retention_days: p.days, retention_hours: p.days * 24 })
                          }
                          className={`rounded border px-2.5 py-1 font-semibold transition ${
                            currentDays === p.days
                              ? "border-pf-blue bg-pf-blue text-white"
                              : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                    <div className="flex items-center gap-1.5 ml-1">
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={telemetry.retention_days ?? Math.max(1, Math.round(telemetry.retention_hours / 24))}
                        onChange={(e) => {
                          const d = Math.max(1, Math.min(30, Number(e.target.value) || 1));
                          setTelemetry({
                            ...telemetry,
                            retention_days: d,
                            retention_hours: d * 24,
                          });
                        }}
                        className="w-20 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-xs"
                      />
                      <span className="text-slate-500">jours</span>
                    </div>
                  </div>
                </div>

                {/* RAM-only / Delayed Disk Flush Policy */}
                <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="font-semibold text-slate-700 dark:text-slate-200">
                        Mode RAM uniquement (zéro écriture disque périodique)
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">
                        Idéal sur carte SD / SSD grand public pour éviter toute usure. L&apos;historique reste fluide en mémoire vive tant que le conteneur tourne.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 font-semibold cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={telemetry.ram_only}
                        onChange={(e) =>
                          setTelemetry({
                            ...telemetry,
                            ram_only: e.target.checked,
                            flush_interval_minutes: e.target.checked
                              ? 0
                              : telemetry.flush_interval_minutes || 60,
                          })
                        }
                        className="h-4 w-4 accent-pf-blue"
                      />
                      <span>{telemetry.ram_only ? "RAM uniquement" : "Sauvegarde différée"}</span>
                    </label>
                  </div>

                  {!telemetry.ram_only && (
                    <div className="space-y-2.5 rounded bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3">
                      <label className="block font-semibold text-slate-700 dark:text-slate-200">
                        Fréquence d&apos;écriture sur le disque (depuis la RAM)
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        {FLUSH_PRESETS.map((p) => (
                          <button
                            key={p.minutes}
                            type="button"
                            onClick={() => setTelemetry({ ...telemetry, flush_interval_minutes: p.minutes })}
                            className={`rounded border px-2.5 py-1 font-medium transition ${
                              telemetry.flush_interval_minutes === p.minutes
                                ? "border-pf-blue bg-pf-blue text-white"
                                : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            max={10080}
                            value={telemetry.flush_interval_minutes || 60}
                            onChange={(e) =>
                              setTelemetry({
                                ...telemetry,
                                flush_interval_minutes: Math.max(1, Math.min(10080, Number(e.target.value) || 60)),
                              })
                            }
                            className="w-24 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-xs"
                          />
                          <span className="text-slate-500">minutes</span>
                        </div>
                      </div>

                      <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={telemetry.flush_on_shutdown}
                          onChange={(e) => setTelemetry({ ...telemetry, flush_on_shutdown: e.target.checked })}
                        />
                        <span>Sauvegarder automatiquement la RAM vers le disque lors d&apos;un arrêt propre du conteneur</span>
                      </label>
                    </div>
                  )}

                  {/* Live RAM/Disk Flush Status & Manual Flush */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3 py-2.5">
                    <div className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      <div>
                        Points en mémoire RAM :{" "}
                        <strong className="font-mono text-slate-900 dark:text-white">
                          {telemetry.ram_points_count.toLocaleString("fr-FR")}
                        </strong>{" "}
                        •{" "}
                        <span
                          className={
                            telemetry.dirty
                              ? "text-amber-600 dark:text-amber-400 font-semibold"
                              : "text-emerald-600 dark:text-emerald-400 font-semibold"
                          }
                        >
                          {telemetry.dirty ? "Données récentes en RAM (en attente de flush)" : "Synchronisé"}
                        </span>
                      </div>
                      <div>
                        Dernière écriture disque :{" "}
                        <span className="font-mono">
                          {telemetry.last_disk_flush_at
                            ? new Date(telemetry.last_disk_flush_at).toLocaleString("fr-FR")
                            : "Jamais (en RAM)"}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleFlushNow}
                      disabled={flushing}
                      className="inline-flex items-center gap-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                    >
                      <HardDriveDownload className="h-3.5 w-3.5 text-pf-blue dark:text-pf-blue-light" />
                      {flushing ? "Écriture..." : "Sauvegarder sur disque maintenant"}
                    </button>
                  </div>
                </div>
              </div>

              {/* UPnP IGD ISP Box Card */}
              <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="rounded bg-indigo-50 dark:bg-indigo-950/50 p-2 text-indigo-600 dark:text-indigo-400">
                      <Router className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        Box Internet / Routeur (UPnP IGD — style Home Assistant)
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Interroge les compteurs WAN (<span className="font-mono">WANCommonInterfaceConfig:1</span>) de votre box (Freebox, Livebox, Bbox, SFR, Fritz!Box, OpenWrt...) et conserve l&apos;historique pour le comparer au serveur.
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={telemetry.upnp_enabled}
                      onChange={(e) => setTelemetry({ ...telemetry, upnp_enabled: e.target.checked })}
                      className="h-4 w-4 accent-pf-blue"
                    />
                    <span>{telemetry.upnp_enabled ? "Activé" : "Désactivé"}</span>
                  </label>
                </div>

                {telemetry.upnp_enabled && (
                  <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3 py-2">
                      <div>
                        <span className="text-slate-500">Statut Box UPnP : </span>
                        {telemetry.upnp_status?.available ? (
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            Connectée — {telemetry.upnp_status.friendly_name || "IGD"}
                            {telemetry.upnp_status.max_downstream_mbps
                              ? ` (${telemetry.upnp_status.max_downstream_mbps}/${telemetry.upnp_status.max_upstream_mbps || "?"} Mbps)`
                              : ""}
                          </span>
                        ) : (
                          <span className="font-semibold text-amber-600 dark:text-amber-400">
                            {telemetry.upnp_status?.message || "Non détectée"}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleDiscoverUpnp}
                        disabled={discoveringUpnp}
                        className="inline-flex items-center gap-1.5 rounded border border-indigo-400 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/50 px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${discoveringUpnp ? "animate-spin" : ""}`} />
                        {discoveringUpnp ? "Recherche SSDP..." : "Détecter la box (SSDP)"}
                      </button>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                        URL XML du descripteur UPnP (optionnel — laissez vide pour la découverte automatique SSDP)
                      </label>
                      <input
                        type="url"
                        placeholder="http://192.168.1.1:49152/gatedesc.xml"
                        value={telemetry.upnp_location_url}
                        onChange={(e) => setTelemetry({ ...telemetry, upnp_location_url: e.target.value })}
                        className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                      />
                      <p className="mt-1 text-[11px] text-slate-400">
                        Note : la découverte multicast SSDP nécessite <span className="font-mono">network_mode: host</span>. En mode bridge Docker, renseignez simplement l&apos;URL XML locale de votre box (seules les IP/hôtes LAN privés sont autorisés, protection anti-SSRF).
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* SFR Box NB6VAC Dedicated Card (Home Assistant sfr_box + miniupnpd style) */}
              <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="rounded bg-rose-50 dark:bg-rose-950/50 p-2 text-rose-600 dark:text-rose-400">
                      <Router className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        Box SFR NB6VAC / Neufbox (API locale <span className="font-mono">/api/1.0/</span> + débits Upload/Download)
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Intégration dédiée façon Home Assistant (<span className="font-mono">sfr_box</span>) : lit modèle, firmware, température, état FTTH/DSL (<span className="font-mono">system.getInfo</span>, <span className="font-mono">wan.getInfo</span>, <span className="font-mono">dsl.getInfo</span>, <span className="font-mono">ftth.getInfo</span>) et interroge directement <span className="font-mono">miniupnpd</span> sur la box avec protection anti-pic/rollover 32 bits.
                      </p>
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={telemetry.sfr_box_enabled}
                      onChange={(e) => setTelemetry({ ...telemetry, sfr_box_enabled: e.target.checked })}
                      className="h-4 w-4 accent-pf-blue"
                    />
                    <span>{telemetry.sfr_box_enabled ? "Activé" : "Désactivé"}</span>
                  </label>
                </div>

                {telemetry.sfr_box_enabled && (
                  <div className="space-y-3 border-t border-slate-200 dark:border-slate-700 pt-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-3 py-2">
                      <div className="space-y-0.5">
                        <div>
                          <span className="text-slate-500">Statut NB6VAC : </span>
                          {telemetry.sfr_box_status?.available ? (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              Connectée — {telemetry.sfr_box_status.product_id || "NB6VAC"}
                              {telemetry.sfr_box_status.net_infra
                                ? ` (${telemetry.sfr_box_status.net_infra.toUpperCase()})`
                                : ""}
                              {telemetry.sfr_box_status.firmware ? ` • ${telemetry.sfr_box_status.firmware}` : ""}
                            </span>
                          ) : (
                            <span className="font-semibold text-amber-600 dark:text-amber-400">
                              {telemetry.sfr_box_status?.message || "Non testée / injoignable"}
                            </span>
                          )}
                        </div>
                        {telemetry.sfr_box_status?.available && (
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                            {telemetry.sfr_box_status.wan_ip && <span>IP WAN : {telemetry.sfr_box_status.wan_ip}</span>}
                            {telemetry.sfr_box_status.temperature_c != null && (
                              <span>Temp : {telemetry.sfr_box_status.temperature_c}°C</span>
                            )}
                            <span>
                              Source débit :{" "}
                              {telemetry.sfr_box_status.throughput_source === "upnp_igd"
                                ? "UPnP IGD (temps réel)"
                                : telemetry.sfr_box_status.throughput_source === "dsl_sync"
                                ? "Synchro DSL (/api/1.0/)"
                                : "API seule (activez UPnP sur la NB6VAC)"}
                            </span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleTestSfrBox}
                        disabled={testingSfr}
                        className="inline-flex items-center gap-1.5 rounded border border-rose-400 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${testingSfr ? "animate-spin" : ""}`} />
                        {testingSfr ? "Test en cours..." : "Tester la box SFR"}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                          IP / Hôte LAN de la box SFR
                        </label>
                        <input
                          type="text"
                          required={telemetry.sfr_box_enabled}
                          placeholder="192.168.1.1"
                          value={telemetry.sfr_box_host}
                          onChange={(e) => setTelemetry({ ...telemetry, sfr_box_host: e.target.value })}
                          className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Identifiant box (optionnel)
                        </label>
                        <input
                          type="text"
                          placeholder="admin"
                          value={telemetry.sfr_box_username}
                          onChange={(e) => setTelemetry({ ...telemetry, sfr_box_username: e.target.value })}
                          className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                          Mot de passe / Clé Wi-Fi {telemetry.sfr_box_password_set ? "(défini)" : "(optionnel)"}
                        </label>
                        <input
                          type="password"
                          placeholder={
                            telemetry.sfr_box_password_set ? "•••••••• (laisser vide pour conserver)" : "Non requis pour les métriques publiques"
                          }
                          value={sfrPassword}
                          onChange={(e) => {
                            setSfrPassword(e.target.value);
                            setClearSfrPassword(false);
                          }}
                          className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs"
                        />
                      </div>
                    </div>

                    {telemetry.sfr_box_password_set && (
                      <label className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clearSfrPassword}
                          onChange={(e) => setClearSfrPassword(e.target.checked)}
                        />
                        <span>Supprimer le mot de passe SFR Box enregistré</span>
                      </label>
                    )}

                    <p className="text-[11px] text-slate-400">
                      Astuce NB6VAC : l&apos;API publique (<span className="font-mono">/api/1.0/</span>) ne nécessite pas de mot de passe. Pour obtenir les débits temps réel Upload/Download sur Fibre (FTTH) ou DSL, vérifiez dans l&apos;interface de la box (<span className="font-mono">http://{telemetry.sfr_box_host || "192.168.1.1"}</span> → <em>Réseau V4 → NAT</em>) que <strong>UPnP est activé (ON)</strong>.
                    </p>
                  </div>
                )}
              </div>
            </form>
          )}
        </>
      )}

      {/* ============================================================
          SECTION 2 : AUTHENTICATION & SSO SETTINGS
         ============================================================ */}
      {isAdmin && section === "auth" && (
        <>
          {!settings ? (
            <div className="p-6 text-xs text-slate-500">
              {authToast?.type === "err" ? authToast.msg : "Chargement des paramètres d'authentification..."}
            </div>
          ) : (
            <form onSubmit={handleSaveAuth} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Activez un ou plusieurs fournisseurs (Compte Local, Utilisateurs Linux OS, Keycloak SSO). Vous pouvez désactiver le compte local dès qu&apos;un autre fournisseur est actif.
                </p>

                <button
                  type="submit"
                  disabled={savingAuth || activeAuthCount === 0}
                  className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-2 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {savingAuth ? "Enregistrement..." : "Enregistrer"}
                </button>
              </div>

              {authToast && (
                <div
                  className={`flex items-center gap-2 rounded border px-3 py-2 text-xs font-medium ${
                    authToast.type === "ok"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
                  }`}
                >
                  {authToast.type === "ok" ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{authToast.msg}</span>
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
                        <span
                          className={
                            settings.linux_shadow_readable
                              ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                              : "text-amber-600 dark:text-amber-400 font-semibold"
                          }
                        >
                          {settings.linux_shadow_readable
                            ? "accessible (prêt)"
                            : "non monté — décommentez /etc/passwd,group,shadow:ro dans docker-compose.yml"}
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
                      <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                        Keycloak SSO (OpenID Connect + PKCE)
                      </h2>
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
                          placeholder={
                            settings.keycloak_client_secret_set ? "•••••••• (laisser vide pour conserver)" : "Optionnel"
                          }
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
          )}
        </>
      )}
    </div>
  );
};
