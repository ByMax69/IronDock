import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  GitBranch,
  GripVertical,
  HardDrive,
  LayoutGrid,
  MemoryStick,
  Monitor,
  Network,
  PackageCheck,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Workflow,
} from "lucide-react";
import { api } from "../api/client";
import { ThemeEmblem } from "./ThemeBackdropAndEmblem";
import { useAuth } from "../context/AuthContext";
import { useUiConfig } from "../context/UiConfigContext";
import {
  BUILTIN_THEMES,
  DASHBOARD_SECTION_LABELS,
  DEFAULT_UI_SETTINGS,
  isValidHexColor,
  LAYOUT_PRESETS,
  NAV_SECTION_LABELS,
  SHAPE_STYLES,
} from "../themes/registry";
import { hasThemeSound, playThemeConfirmSound } from "../themes/soundEffects";
import type {
  CustomThemeDefinition,
  DashboardSectionId,
  LayoutPreset,
  ModulesConfig,
  NavSectionId,
  ShapeStyle,
  ThemeEffectType,
  ThemeSoundPack,
  ThemeStoreCatalogResponse,
  UiSettings,
} from "../types";

const MODULE_META: {
  key: keyof ModulesConfig;
  label: string;
  description: string;
  icon: React.ReactNode;
}[] = [
  {
    key: "vms",
    label: "Machines Virtuelles (KVM / libvirt)",
    description: "Inventaire VMs, cycle de vie, console VNC/SPICE/Série et snapshots.",
    icon: <Monitor className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />,
  },
  {
    key: "docker",
    label: "Conteneurs Docker",
    description: "Inventaire conteneurs, actions, logs SSE en direct et URLs Traefik cliquables.",
    icon: <Box className="h-4 w-4 text-sky-600 dark:text-sky-400" />,
  },
  {
    key: "network",
    label: "Réseau & Bande passante",
    description: "Graphiques RX/TX temps réel & 24h–7j, comparaison, Box UPnP & SFR NB6VAC.",
    icon: <Network className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />,
  },
  {
    key: "storage_mounts",
    label: "Points de montage (fstab & HDD)",
    description: "Surveillance /etc/fstab, alertes disque plein/démonté et inhibition de FS.",
    icon: <HardDrive className="h-4 w-4 text-amber-600 dark:text-amber-400" />,
  },
  {
    key: "smart",
    label: "Vérification disques SMART",
    description: "Santé matérielle HDD/SSD/NVMe, température, usure et planificateur SMART.",
    icon: <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />,
  },
  {
    key: "tmpfs",
    label: "Disques RAM (tmpfs)",
    description: "Création et démontage encadrés de volumes tmpfs en mémoire vive.",
    icon: <MemoryStick className="h-4 w-4 text-fuchsia-600 dark:text-fuchsia-400" />,
  },
  {
    key: "container_updates",
    label: "Mises à jour d'images Docker",
    description: "Compare les digests locaux aux registres OCI/Docker pour détecter les images plus récentes.",
    icon: <PackageCheck className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />,
  },
  {
    key: "workflows",
    label: "Workflows & Déclencheurs NTFY",
    description: "Traitements automatisés (Docker, VMs, SMART, mises à jour) déclenchés par alertes NTFY ou manuellement.",
    icon: <Workflow className="h-4 w-4 text-violet-600 dark:text-violet-400" />,
  },
];

function moveItem<T>(arr: T[], fromIdx: number, toIdx: number): T[] {
  if (toIdx < 0 || toIdx >= arr.length || fromIdx === toIdx) return arr;
  const copy = [...arr];
  const [picked] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, picked);
  return copy;
}

export const AppearanceSettingsPanel: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const {
    serverConfig,
    effectiveConfig,
    activeTheme,
    soundEnabled,
    setSoundEnabled,
    hasLocalOverrides,
    updateLocalPrefs,
    clearLocalPrefs,
    saveServerConfig,
    syncServerConfig,
  } = useUiConfig();

  const [draft, setDraft] = useState<UiSettings>(effectiveConfig);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [draggingDashId, setDraggingDashId] = useState<DashboardSectionId | null>(null);
  const [draggingNavId, setDraggingNavId] = useState<NavSectionId | null>(null);

  // Git Theme Store state
  const [storeOpen, setStoreOpen] = useState(true);
  const [storeRepoUrl, setStoreRepoUrl] = useState(effectiveConfig.theme_store_repo_url);
  const [storeBranch, setStoreBranch] = useState(effectiveConfig.theme_store_branch);
  const [storeCatalog, setStoreCatalog] = useState<ThemeStoreCatalogResponse | null>(null);
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeBusyId, setStoreBusyId] = useState<string | null>(null);
  const [storeFilter, setStoreFilter] = useState("");

  // Custom Theme Builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);
  const [newTheme, setNewTheme] = useState<CustomThemeDefinition>({
    id: "cyber-amber",
    name: "Cyber Amber",
    description: "Palette personnalisée ambre haute lisibilité.",
    base_mode: "dark",
    primary: "#d97706",
    accent: "#fbbf24",
    surface: "#120d06",
    card: "#1f160a",
    masthead: "#0d0904",
    sidebar: "#171007",
    border: "#78350f",
    monospace: true,
    matrix_rain: false,
    style_preset: "none",
    effect: "none",
    sound_pack: "none",
    emblem_preset: "none",
    emblem_asset: "",
    background_asset: "",
    watermark_asset: "",
    source: "custom",
  });

  useEffect(() => {
    setDraft(effectiveConfig);
    setStoreRepoUrl(effectiveConfig.theme_store_repo_url);
    setStoreBranch(effectiveConfig.theme_store_branch);
  }, [effectiveConfig]);

  const loadThemeStore = async (opts?: { repoUrl?: string; branch?: string; source?: "auto" | "git" | "local" }) => {
    setStoreLoading(true);
    try {
      const cat = await api.getThemeStore({
        repo_url: opts?.repoUrl ?? storeRepoUrl,
        branch: opts?.branch ?? storeBranch,
        source: opts?.source ?? "auto",
      });
      setStoreCatalog(cat);
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de charger le Store de thèmes Git." });
    } finally {
      setStoreLoading(false);
    }
  };

  useEffect(() => {
    if (storeOpen && !storeCatalog && !storeLoading) {
      loadThemeStore();
    }
  }, [storeOpen]);

  const applyImmediate = (next: UiSettings) => {
    setDraft(next);
    updateLocalPrefs({
      dashboard_order: next.dashboard_order,
      nav_order: next.nav_order,
      theme_id: next.theme_id,
      layout_preset: next.layout_preset,
      shape_style: next.shape_style,
      matrix_rain_enabled: next.matrix_rain_enabled,
    });
  };

  const selectTheme = (themeId: string, soundPack?: string) => {
    applyImmediate({ ...draft, theme_id: themeId });
    if (soundEnabled && hasThemeSound(themeId, soundPack)) {
      playThemeConfirmSound(themeId, soundPack);
    }
  };

  const handleSaveServer = async () => {
    if (!isAdmin) return;
    setSaving(true);
    setToast(null);
    try {
      await saveServerConfig({
        ...draft,
        theme_store_repo_url: storeRepoUrl,
        theme_store_branch: storeBranch,
      });
      setToast({
        type: "ok",
        msg: "Configuration des modules, de l'ordre d'affichage, du thème et des formes enregistrée sur le serveur.",
      });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'enregistrement sur le serveur." });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStoreRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    setToast(null);
    try {
      const updated = await api.updateThemeStoreConfig({
        repo_url: storeRepoUrl.trim() || "local",
        branch: storeBranch.trim() || "main",
      });
      syncServerConfig(updated);
      await loadThemeStore({ repoUrl: updated.theme_store_repo_url, branch: updated.theme_store_branch, source: "auto" });
      setToast({
        type: "ok",
        msg: `Lien Git du Store enregistré (${updated.theme_store_repo_url} • branche ${updated.theme_store_branch}).`,
      });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "URL Git invalide ou refusée." });
    } finally {
      setSaving(false);
    }
  };

  const handleImportFromStore = async (themeId: string, activate = true) => {
    if (!isAdmin) return;
    setStoreBusyId(themeId);
    setToast(null);
    try {
      const updated = await api.importTheme({
        store_theme_id: themeId,
        repo_url: storeRepoUrl,
        branch: storeBranch,
        source: storeCatalog?.source_used || "auto",
        activate,
      });
      syncServerConfig(updated);
      const imported = updated.custom_themes.find((t) => t.id === themeId);
      if (activate && soundEnabled && imported && hasThemeSound(imported.id, imported.sound_pack)) {
        playThemeConfirmSound(imported.id, imported.sound_pack);
      }
      setStoreCatalog((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => (it.id === themeId ? { ...it, installed: true } : it)),
            }
          : prev
      );
      setToast({
        type: "ok",
        msg: `Thème « ${imported?.name || themeId} » importé${activate ? " et activé" : ""} avec succès.`,
      });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Échec de l'importation du thème." });
    } finally {
      setStoreBusyId(null);
    }
  };

  const handleDeleteTheme = async (themeId: string, themeName: string) => {
    if (!isAdmin) return;
    setStoreBusyId(themeId);
    setToast(null);
    try {
      const updated = await api.deleteTheme(themeId);
      syncServerConfig(updated);
      setStoreCatalog((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((it) => (it.id === themeId ? { ...it, installed: false } : it)),
            }
          : prev
      );
      setToast({ type: "ok", msg: `Thème « ${themeName} » supprimé.` });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de supprimer ce thème." });
    } finally {
      setStoreBusyId(null);
    }
  };

  const handleJsonFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !isAdmin) return;
    setSaving(true);
    setToast(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as CustomThemeDefinition;
      const updated = await api.importTheme({
        theme_definition: {
          ...parsed,
          source: "json",
        },
        activate: true,
      });
      syncServerConfig(updated);
      setToast({ type: "ok", msg: `Thème JSON « ${parsed.name || parsed.id} » importé et activé.` });
    } catch (err: any) {
      setToast({
        type: "err",
        msg: err?.message || "Fichier JSON de thème invalide (vérifiez id, name et couleurs #RRGGBB).",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetAll = async () => {
    setToast(null);
    clearLocalPrefs();
    if (isAdmin) {
      setSaving(true);
      try {
        await saveServerConfig({
          ...DEFAULT_UI_SETTINGS,
          theme_store_repo_url: storeRepoUrl,
          theme_store_branch: storeBranch,
          custom_themes: draft.custom_themes,
        });
        setToast({ type: "ok", msg: "Affichage réinitialisé aux valeurs par défaut (thème de base + rectangle)." });
      } catch (err: any) {
        setToast({ type: "err", msg: err?.message || "Erreur lors de la réinitialisation." });
      } finally {
        setSaving(false);
      }
    } else {
      setToast({ type: "ok", msg: "Préférences locales réinitialisées sur les réglages serveur." });
    }
  };

  const handleAddCustomTheme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setToast(null);

    const slug = newTheme.id
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");

    if (slug.length < 2 || slug === "default") {
      setToast({
        type: "err",
        msg: "Identifiant de thème invalide ou réservé ('default' est protégé).",
      });
      return;
    }
    const colors = [
      newTheme.primary,
      newTheme.accent,
      newTheme.surface,
      newTheme.card,
      newTheme.masthead,
      newTheme.sidebar,
      newTheme.border,
    ];
    if (!colors.every(isValidHexColor)) {
      setToast({ type: "err", msg: "Toutes les couleurs doivent être au format hexadécimal #RRGGBB." });
      return;
    }

    const cleanTheme: CustomThemeDefinition = {
      ...newTheme,
      id: slug,
      name: newTheme.name.trim() || slug,
      source: "custom",
    };
    setSaving(true);
    try {
      const updated = await api.importTheme({
        theme_definition: cleanTheme,
        activate: true,
      });
      syncServerConfig(updated);
      setBuilderOpen(false);
      setToast({ type: "ok", msg: `Thème personnalisé « ${cleanTheme.name} » ajouté et activé.` });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible d'enregistrer le thème personnalisé." });
    } finally {
      setSaving(false);
    }
  };

  const toggleModule = (key: keyof ModulesConfig) => {
    if (!isAdmin) return;
    setDraft((prev) => ({
      ...prev,
      modules: { ...prev.modules, [key]: !prev.modules[key] },
    }));
  };

  const modulesDirty =
    JSON.stringify(draft.modules) !== JSON.stringify(serverConfig.modules) ||
    JSON.stringify(draft.dashboard_order) !== JSON.stringify(serverConfig.dashboard_order) ||
    JSON.stringify(draft.nav_order) !== JSON.stringify(serverConfig.nav_order) ||
    draft.theme_id !== serverConfig.theme_id ||
    draft.layout_preset !== serverConfig.layout_preset ||
    draft.shape_style !== serverConfig.shape_style ||
    draft.matrix_rain_enabled !== serverConfig.matrix_rain_enabled;

  const filteredStoreItems = (storeCatalog?.items || []).filter((it) => {
    const q = storeFilter.trim().toLowerCase();
    if (!q) return true;
    return `${it.name} ${it.id} ${it.category} ${it.description}`.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-5">
      {/* Hidden JSON file picker for local theme import */}
      <input
        ref={jsonFileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleJsonFileImport}
        className="hidden"
      />

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isAdmin
            ? "Activez uniquement les modules utiles, réorganisez l'ordre par glisser-déposer et importez ou supprimez vos thèmes depuis le Store Git."
            : "Personnalisez localement l'ordre d'affichage, le thème actif parmi ceux installés et le style de formes sur cet appareil."}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetAll}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Réinitialiser
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={handleSaveServer}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-4 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Enregistrement..." : modulesDirty ? "Enregistrer sur le serveur *" : "Enregistrer sur le serveur"}
            </button>
          )}
        </div>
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

      {!isAdmin && hasLocalOverrides && (
        <div className="rounded border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 px-3 py-2 text-xs text-blue-800 dark:text-blue-200">
          Vos préférences d&apos;ordre, de thème et de formes sont appliquées et mémorisées sur cet appareil.
        </div>
      )}

      {/* ================================================================
          0. ORGANISATION DE L'INTERFACE (CLASSIQUE vs CONTROL PLANE)
         ================================================================ */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2.5">
          <div className="flex items-center gap-2">
            <LayoutGrid className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Organisation de l&apos;interface (Disposition du Dashboard)
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">
            Indépendant du thème : combinez n&apos;importe quelle organisation avec n&apos;importe quel thème et style de formes.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {LAYOUT_PRESETS.map((preset) => {
            const active = draft.layout_preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyImmediate({ ...draft, layout_preset: preset.id as LayoutPreset })}
                className={`text-left rounded border p-3.5 transition space-y-2.5 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{preset.name}</div>
                    <div className="text-[11px] font-medium text-pf-blue dark:text-pf-blue-light">
                      {preset.subtitle}
                    </div>
                  </div>
                  {active && (
                    <span className="rounded-full bg-pf-blue px-2.5 py-0.5 text-[10px] font-bold text-white shrink-0">
                      Actif
                    </span>
                  )}
                </div>

                {/* Miniature wireframe preview */}
                {preset.id === "classic" ? (
                  <div className="rounded border border-slate-300/60 dark:border-slate-700 bg-slate-900/5 dark:bg-slate-950/60 p-2 space-y-1.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      <div className="h-5 rounded bg-pf-blue/25" />
                      <div className="h-5 rounded bg-pf-blue/25" />
                      <div className="h-5 rounded bg-emerald-500/25" />
                      <div className="h-5 rounded bg-sky-500/25" />
                    </div>
                    <div className="h-7 rounded bg-sky-500/15 border border-sky-500/30" />
                    <div className="h-6 rounded bg-emerald-500/15 border border-emerald-500/30" />
                  </div>
                ) : (
                  <div className="rounded border border-slate-300/60 dark:border-slate-700 bg-slate-900/5 dark:bg-slate-950/60 p-2 space-y-1.5">
                    <div className="grid grid-cols-5 gap-1">
                      <div className="h-4 rounded bg-emerald-500/25" />
                      <div className="h-4 rounded bg-violet-500/25" />
                      <div className="h-4 rounded bg-sky-500/25" />
                      <div className="h-4 rounded bg-indigo-500/25" />
                      <div className="h-4 rounded bg-teal-500/25" />
                    </div>
                    <div className="grid grid-cols-12 gap-1.5">
                      <div className="col-span-7 h-7 rounded bg-gradient-to-r from-sky-500/25 to-violet-500/25 border border-sky-500/30" />
                      <div className="col-span-5 h-7 rounded bg-slate-500/20 flex items-center justify-around px-1">
                        <span className="h-4 w-4 rounded-full border-2 border-sky-400" />
                        <span className="h-4 w-4 rounded-full border-2 border-violet-400" />
                        <span className="h-4 w-4 rounded-full border-2 border-emerald-400" />
                      </div>
                    </div>
                    <div className="grid grid-cols-12 gap-1.5">
                      <div className="col-span-9 h-6 rounded bg-slate-500/20" />
                      <div className="col-span-3 h-6 rounded bg-amber-500/20" />
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-slate-500 dark:text-slate-400">{preset.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* ================================================================
          1. MODULES ACTIVABLES / DÉSACTIVABLES
         ================================================================ */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2.5">
          <div className="flex items-center gap-2">
            <LayoutGrid className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Modules de l&apos;application (Architecture modulaire)
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">
            {isAdmin
              ? "Un module désactivé est masqué de l'UI et son polling backend est stoppé."
              : "Géré par l'administrateur"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {MODULE_META.map((mod) => {
            const enabled = draft.modules[mod.key];
            return (
              <label
                key={mod.key}
                className={`flex items-start justify-between gap-3 rounded border p-3 transition ${
                  isAdmin ? "cursor-pointer hover:border-pf-blue" : "opacity-80"
                } ${
                  enabled
                    ? "border-pf-border dark:border-pf-border-dark bg-slate-50/60 dark:bg-slate-800/40"
                    : "border-dashed border-slate-300 dark:border-slate-700 opacity-60"
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="mt-0.5 shrink-0">{mod.icon}</div>
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">{mod.label}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{mod.description}</div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={enabled}
                  onChange={() => toggleModule(mod.key)}
                  className="mt-1 h-4 w-4 accent-pf-blue shrink-0"
                />
              </label>
            );
          })}
        </div>
      </div>

      {/* ================================================================
          2. ORDRE D'AFFICHAGE PERSONNALISABLE (GLISSER-DÉPOSER FLUIDE)
         ================================================================ */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
          <div className="border-b border-slate-200 dark:border-slate-700 pb-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Ordre des blocs du Dashboard</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Maintenez et glissez un bloc avec la souris (ou le doigt) pour le déplacer en direct.
            </p>
          </div>
          <div className="space-y-2 select-none">
            {draft.dashboard_order.map((secId: DashboardSectionId, idx: number) => {
              const meta = DASHBOARD_SECTION_LABELS[secId];
              const isDragging = draggingDashId === secId;
              const isOff =
                (secId === "network" && !draft.modules.network) ||
                (secId === "mounts" && !draft.modules.storage_mounts) ||
                (secId === "smart" && !draft.modules.smart);
              return (
                <div
                  key={secId}
                  data-drag-dash={secId}
                  draggable
                  onDragStart={(e) => {
                    setDraggingDashId(secId);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", secId);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (draggingDashId && draggingDashId !== secId) {
                      const from = draft.dashboard_order.indexOf(draggingDashId);
                      if (from !== -1 && from !== idx) {
                        applyImmediate({
                          ...draft,
                          dashboard_order: moveItem(draft.dashboard_order, from, idx),
                        });
                      }
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDraggingDashId(null);
                  }}
                  onDragEnd={() => setDraggingDashId(null)}
                  onTouchStart={() => setDraggingDashId(secId)}
                  onTouchMove={(e) => {
                    if (!draggingDashId) return;
                    const touch = e.touches[0];
                    const el = document.elementFromPoint(touch.clientX, touch.clientY)?.closest("[data-drag-dash]");
                    const overId = el?.getAttribute("data-drag-dash") as DashboardSectionId | null;
                    if (overId && overId !== draggingDashId) {
                      const from = draft.dashboard_order.indexOf(draggingDashId);
                      const to = draft.dashboard_order.indexOf(overId);
                      if (from !== -1 && to !== -1 && from !== to) {
                        applyImmediate({
                          ...draft,
                          dashboard_order: moveItem(draft.dashboard_order, from, to),
                        });
                      }
                    }
                  }}
                  onTouchEnd={() => setDraggingDashId(null)}
                  className={`flex items-center justify-between gap-2 rounded border px-3 py-2.5 text-xs transition-all cursor-grab active:cursor-grabbing ${
                    isDragging
                      ? "border-pf-blue ring-2 ring-pf-blue/40 bg-pf-blue/10 shadow-md scale-[1.01]"
                      : "border-pf-border dark:border-pf-border-dark bg-slate-50/70 dark:bg-slate-800/50 hover:border-pf-blue"
                  } ${isOff ? "opacity-50" : ""}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <GripVertical className="h-4 w-4 text-pf-blue dark:text-pf-blue-light shrink-0" />
                    <span className="font-mono text-[11px] font-bold text-pf-blue dark:text-pf-blue-light w-4">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {meta.title} {isOff ? "(module désactivé)" : ""}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">{meta.subtitle}</div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0 hidden sm:inline">glisser</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
          <div className="border-b border-slate-200 dark:border-slate-700 pb-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Ordre du menu de navigation</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Glissez les onglets à la souris pour réorganiser le menu latéral et la barre mobile.
            </p>
          </div>
          <div className="space-y-2 select-none">
            {draft.nav_order.map((navId: NavSectionId, idx: number) => {
              const isDragging = draggingNavId === navId;
              const isOff =
                (navId === "vms" && !draft.modules.vms) ||
                (navId === "containers" && !draft.modules.docker) ||
                (navId === "updates" && !draft.modules.container_updates) ||
                (navId === "workflows" && !draft.modules.workflows) ||
                (navId === "storage" && !draft.modules.smart && !draft.modules.storage_mounts && !draft.modules.tmpfs);
              return (
                <div
                  key={navId}
                  data-drag-nav={navId}
                  draggable
                  onDragStart={(e) => {
                    setDraggingNavId(navId);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", navId);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (draggingNavId && draggingNavId !== navId) {
                      const from = draft.nav_order.indexOf(draggingNavId);
                      if (from !== -1 && from !== idx) {
                        applyImmediate({
                          ...draft,
                          nav_order: moveItem(draft.nav_order, from, idx),
                        });
                      }
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDraggingNavId(null);
                  }}
                  onDragEnd={() => setDraggingNavId(null)}
                  onTouchStart={() => setDraggingNavId(navId)}
                  onTouchMove={(e) => {
                    if (!draggingNavId) return;
                    const touch = e.touches[0];
                    const el = document.elementFromPoint(touch.clientX, touch.clientY)?.closest("[data-drag-nav]");
                    const overId = el?.getAttribute("data-drag-nav") as NavSectionId | null;
                    if (overId && overId !== draggingNavId) {
                      const from = draft.nav_order.indexOf(draggingNavId);
                      const to = draft.nav_order.indexOf(overId);
                      if (from !== -1 && to !== -1 && from !== to) {
                        applyImmediate({
                          ...draft,
                          nav_order: moveItem(draft.nav_order, from, to),
                        });
                      }
                    }
                  }}
                  onTouchEnd={() => setDraggingNavId(null)}
                  className={`flex items-center justify-between gap-2 rounded border px-3 py-3 text-xs transition-all cursor-grab active:cursor-grabbing ${
                    isDragging
                      ? "border-pf-blue ring-2 ring-pf-blue/40 bg-pf-blue/10 shadow-md scale-[1.01]"
                      : "border-pf-border dark:border-pf-border-dark bg-slate-50/70 dark:bg-slate-800/50 hover:border-pf-blue"
                  } ${isOff ? "opacity-50" : ""}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <GripVertical className="h-4 w-4 text-pf-blue dark:text-pf-blue-light shrink-0" />
                    <span className="font-mono text-[11px] font-bold text-pf-blue dark:text-pf-blue-light w-4">
                      {idx + 1}.
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      {NAV_SECTION_LABELS[navId]} {isOff ? "(désactivé)" : ""}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0 hidden sm:inline">glisser</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ================================================================
          3. THÈMES INSTALLÉS (ACTIVER, AJOUTER, IMPORTER OU SUPPRIMER)
         ================================================================ */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2.5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Thèmes installés ({1 + draft.custom_themes.length})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setStoreOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition ${
                storeOpen
                  ? "border-pf-blue bg-pf-blue text-white"
                  : "border-pf-blue text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white"
              }`}
            >
              <Store className="h-3.5 w-3.5" />
              {storeOpen ? "Masquer le Store Git" : "Ouvrir le Store de thèmes Git"}
            </button>

            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => jsonFileInputRef.current?.click()}
                  disabled={saving}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-pf-blue"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importer JSON
                </button>
                <button
                  type="button"
                  onClick={() => setBuilderOpen((v) => !v)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-pf-blue"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {builderOpen ? "Fermer le créateur" : "Créer un thème"}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Installed Themes Grid: Protected Base Theme + Imported / Custom Themes */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {BUILTIN_THEMES.map((t) => {
            const active = draft.theme_id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => selectTheme(t.id)}
                className={`text-left rounded border p-3.5 transition space-y-2 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white truncate">{t.name}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="rounded bg-slate-200/80 dark:bg-slate-700 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                      Base
                    </span>
                    {active && (
                      <span className="rounded-full bg-pf-blue px-2 py-0.5 text-[10px] font-bold text-white">
                        Actif
                      </span>
                    )}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.description}</p>
                <div className="flex items-center gap-1.5 pt-1">
                  {[t.preview.bg, t.preview.card, t.preview.primary, t.preview.accent, t.preview.border].map(
                    (col, i) => (
                      <span
                        key={i}
                        className="h-4 w-6 rounded border border-slate-500/40"
                        style={{ backgroundColor: col }}
                      />
                    )
                  )}
                </div>
              </button>
            );
          })}

          {draft.custom_themes.map((ct) => {
            const active = draft.theme_id === ct.id;
            const busy = storeBusyId === ct.id;
            return (
              <div
                key={ct.id}
                data-no-theme-sfx={hasThemeSound(ct.id, ct.sound_pack) ? "true" : undefined}
                onClick={() => selectTheme(ct.id, ct.sound_pack)}
                className={`cursor-pointer rounded border p-3.5 transition space-y-2 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ThemeEmblem theme={ct} className="h-6 w-6 shrink-0" />
                    <span className="font-bold text-slate-900 dark:text-white truncate">{ct.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {active && (
                      <span className="rounded-full bg-pf-blue px-2 py-0.5 text-[10px] font-bold text-white">
                        Actif
                      </span>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTheme(ct.id, ct.name);
                        }}
                        title="Supprimer ce thème"
                        className="rounded p-1 text-red-500 hover:bg-red-500/15 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                  {ct.description || `Thème ${ct.source === "store" ? "importé du Store Git" : "personnalisé"} (${ct.base_mode}).`}
                </p>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="flex items-center gap-1.5">
                    {[ct.surface, ct.card, ct.primary, ct.accent, ct.border].map((col, i) => (
                      <span
                        key={i}
                        className="h-4 w-5 rounded border border-slate-500/40"
                        style={{ backgroundColor: col }}
                      />
                    ))}
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">
                    {ct.source === "store" ? "Git Store" : ct.source === "json" ? "JSON" : "Perso"}
                    {ct.sound_pack && ct.sound_pack !== "none" ? " • Son" : ""}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {draft.custom_themes.length === 0 && (
          <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 p-3 text-xs text-slate-500 dark:text-slate-400">
            Aucun thème supplémentaire installé pour le moment. Importez Matrix, Apple Liquid Glass, Debian, SUSE, FMA, Devil May Cry, Final Fantasy VII (Cloud / Sephiroth) ou Star Wars directement depuis le <strong>Store de thèmes Git</strong> ci-dessous.
          </div>
        )}

        {/* Background Animations & Validation Sound Toggles */}
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2.5 rounded border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.matrix_rain_enabled}
              onChange={(e) => applyImmediate({ ...draft, matrix_rain_enabled: e.target.checked })}
              className="h-4 w-4 accent-pf-blue"
            />
            <Sparkles className="h-4 w-4 text-emerald-500 shrink-0" />
            <span>
              Activer les <strong>animations d&apos;arrière-plan</strong> des thèmes importés
            </span>
          </label>

          <div className="inline-flex flex-wrap items-center gap-2 rounded border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => setSoundEnabled(e.target.checked)}
                className="h-4 w-4 accent-pf-blue"
              />
              {soundEnabled ? (
                <Volume2 className="h-4 w-4 text-sky-500 shrink-0" />
              ) : (
                <VolumeX className="h-4 w-4 text-slate-400 shrink-0" />
              )}
              <span>
                <strong>Effets sonores de validation</strong> (FF7 &amp; Star Wars)
              </span>
            </label>
            {activeTheme && hasThemeSound(activeTheme.id, activeTheme.sound_pack) && (
              <button
                type="button"
                data-no-theme-sfx="true"
                onClick={() => playThemeConfirmSound(activeTheme.id, activeTheme.sound_pack)}
                className="rounded border border-sky-500/50 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/25"
              >
                Tester le son
              </button>
            )}
          </div>
        </div>

        {/* Custom Theme Builder Form (Admin) */}
        {isAdmin && builderOpen && (
          <form
            onSubmit={handleAddCustomTheme}
            className="rounded border border-pf-blue/40 bg-slate-50 dark:bg-slate-900/60 p-4 space-y-3 text-xs"
          >
            <h3 className="font-bold text-slate-900 dark:text-white">
              Créer un thème personnalisé (palette hexadécimale validée)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Nom affiché</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={newTheme.name}
                  onChange={(e) => setNewTheme({ ...newTheme, name: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Identifiant (slug)</label>
                <input
                  type="text"
                  required
                  pattern="^[a-z0-9][a-z0-9_-]{1,31}$"
                  value={newTheme.id}
                  onChange={(e) => setNewTheme({ ...newTheme, id: e.target.value })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Base contraste</label>
                <select
                  value={newTheme.base_mode}
                  onChange={(e) => setNewTheme({ ...newTheme, base_mode: e.target.value as "dark" | "light" })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                >
                  <option value="dark">Sombre (Dark)</option>
                  <option value="light">Clair (Light)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Animation d&apos;arrière-plan</label>
                <select
                  value={newTheme.effect || "none"}
                  onChange={(e) =>
                    setNewTheme({
                      ...newTheme,
                      effect: e.target.value as ThemeEffectType,
                      matrix_rain: e.target.value === "matrix_rain",
                    })
                  }
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                >
                  <option value="none">Aucune</option>
                  <option value="matrix_rain">Pluie numérique Matrix</option>
                  <option value="star_wars">Sabre laser &amp; éclairs Star Wars</option>
                  <option value="dmc_embers">Braises &amp; entailles</option>
                  <option value="apple_glass">Orbes pastel flottants</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Son de validation</label>
                <select
                  value={newTheme.sound_pack || "none"}
                  onChange={(e) => setNewTheme({ ...newTheme, sound_pack: e.target.value as ThemeSoundPack })}
                  className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5"
                >
                  <option value="none">Aucun</option>
                  <option value="ff7">Final Fantasy VII</option>
                  <option value="star_wars">Star Wars (Sabre laser)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
              {(
                [
                  ["primary", "Primaire"],
                  ["accent", "Accent"],
                  ["surface", "Fond"],
                  ["card", "Cartes"],
                  ["masthead", "En-tête"],
                  ["sidebar", "Menu"],
                  ["border", "Bordures"],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="block">
                  <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">{label}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={newTheme[field]}
                      onChange={(e) => setNewTheme({ ...newTheme, [field]: e.target.value })}
                      className="h-7 w-8 cursor-pointer rounded border border-slate-400 bg-transparent"
                    />
                    <span className="font-mono text-[10px] text-slate-500">{newTheme[field]}</span>
                  </div>
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newTheme.monospace}
                  onChange={(e) => setNewTheme({ ...newTheme, monospace: e.target.checked })}
                />
                <span>Police Monospace</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="rounded bg-pf-blue px-3.5 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
              >
                Ajouter et activer ce thème
              </button>
            </div>
          </form>
        )}
      </div>

      {/* ================================================================
          4. STORE DE THÈMES GIT (URL GIT CONFIGURABLE + IMPORT EN 1 CLIC)
         ================================================================ */}
      {storeOpen && (
        <div className="rounded border border-pf-blue/40 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2.5">
            <div className="flex items-center gap-2">
              <Store className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Store de thèmes Git (dossier <code className="font-mono text-xs">Theme/</code>)
              </h2>
            </div>
            {storeCatalog && (
              <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                Source : {storeCatalog.source_used === "git" ? "Dépôt Git distant" : "Catalogue local Theme/"}
              </span>
            )}
          </div>

          {/* Git Repository Link Configuration */}
          <form onSubmit={handleSaveStoreRepo} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end text-xs">
            <div className="md:col-span-6">
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Lien du dépôt Git du Store (GitHub, GitLab, URL brute ou <code className="font-mono">local</code>)
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={storeRepoUrl}
                onChange={(e) => setStoreRepoUrl(e.target.value)}
                placeholder="https://github.com/ByMax69/IronDock"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs disabled:opacity-60"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1 flex items-center gap-1">
                <GitBranch className="h-3 w-3" />
                Branche
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={storeBranch}
                onChange={(e) => setStoreBranch(e.target.value)}
                placeholder="main"
                className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs disabled:opacity-60"
              />
            </div>
            <div className="md:col-span-4 flex flex-wrap gap-1.5">
              {isAdmin && (
                <button
                  type="submit"
                  disabled={saving || storeLoading}
                  className="inline-flex items-center gap-1 rounded bg-pf-blue px-3 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  Enregistrer
                </button>
              )}
              <button
                type="button"
                disabled={storeLoading}
                onClick={() => loadThemeStore({ source: "auto" })}
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${storeLoading ? "animate-spin" : ""}`} />
                Actualiser
              </button>
              <button
                type="button"
                disabled={storeLoading}
                onClick={() => loadThemeStore({ source: "local" })}
                className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:border-pf-blue disabled:opacity-50"
                title="Charger le catalogue local Theme/ embarqué (mode hors-ligne)"
              >
                Local
              </button>
            </div>
          </form>

          {storeCatalog?.warning && (
            <div className="rounded border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              {storeCatalog.warning}
            </div>
          )}

          {/* Store Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <input
              type="text"
              value={storeFilter}
              onChange={(e) => setStoreFilter(e.target.value)}
              placeholder="Filtrer le Store (ex. FF7, Star Wars, Debian, Apple, Matrix...)"
              className="w-full sm:w-80 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs"
            />
            {storeCatalog && (
              <span className="text-[11px] text-slate-500">
                {filteredStoreItems.length} thème(s) disponible(s) dans le Store
              </span>
            )}
          </div>

          {/* Store Themes Grid */}
          {storeLoading && !storeCatalog ? (
            <div className="py-8 text-center text-xs text-slate-500">Chargement du catalogue Git...</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {filteredStoreItems.map((item) => {
                const busy = storeBusyId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`rounded border p-3.5 flex flex-col justify-between gap-3 ${
                      item.installed
                        ? "border-emerald-500/50 bg-emerald-500/5"
                        : "border-pf-border dark:border-pf-border-dark bg-slate-50/50 dark:bg-slate-900/30"
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 dark:text-white truncate">{item.name}</div>
                          <div className="text-[10px] text-slate-500">
                            {item.category} • v{item.version} {item.author ? `• ${item.author}` : ""}
                          </div>
                        </div>
                        {item.installed ? (
                          <span className="rounded-full bg-emerald-600/20 text-emerald-600 dark:text-emerald-300 px-2 py-0.5 text-[10px] font-bold shrink-0">
                            Installé
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 text-[10px] font-medium shrink-0">
                            Disponible
                          </span>
                        )}
                      </div>

                      <p className="text-[11px] text-slate-600 dark:text-slate-400">{item.description}</p>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-1">
                          {[
                            item.preview.bg,
                            item.preview.card,
                            item.preview.primary,
                            item.preview.accent,
                            item.preview.border,
                          ].map((col, idx) => (
                            <span
                              key={idx}
                              className="h-4 w-5 rounded border border-slate-500/40"
                              style={{ backgroundColor: col }}
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-1 text-[10px] font-mono text-slate-500">
                          {item.has_animation && (
                            <span className="rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 px-1.5 py-0.5">
                              Animé
                            </span>
                          )}
                          {item.has_sound && (
                            <span className="rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 px-1.5 py-0.5">
                              Son
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleImportFromStore(item.id, true)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded bg-pf-blue px-2.5 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {busy ? "Import..." : item.installed ? "Réimporter & Activer" : "Importer & Activer"}
                        </button>
                        {item.installed && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteTheme(item.id, item.name)}
                            className="inline-flex items-center justify-center rounded border border-red-400/70 px-2.5 py-1.5 text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                            title="Supprimer ce thème"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================
          5. STYLES DE FORMES (RECTANGLE, ARRONDI, ROND/PILL, STRICT, VERRE)
         ================================================================ */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
        <div className="border-b border-slate-200 dark:border-slate-700 pb-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Style et géométrie des éléments (Rond, Rectangle, Strict, Verre…)
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Modifie instantanément l&apos;arrondi et la finition des cartes, boutons, champs et badges sur toute l&apos;application.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {SHAPE_STYLES.map((st) => {
            const active = draft.shape_style === st.id;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => applyImmediate({ ...draft, shape_style: st.id as ShapeStyle })}
                className={`text-left rounded border p-3 transition space-y-2 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-bold text-slate-900 dark:text-white">{st.name}</span>
                  {active && <CheckCircle2 className="h-3.5 w-3.5 text-pf-blue shrink-0" />}
                </div>
                <div className="py-1">
                  <div
                    className={`h-7 w-full border border-pf-blue/60 bg-pf-blue/20 flex items-center justify-center text-[10px] font-semibold text-pf-blue dark:text-pf-blue-light ${st.previewClass}`}
                  >
                    Aperçu
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{st.description}</p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
