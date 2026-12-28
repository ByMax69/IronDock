import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  GripVertical,
  HardDrive,
  LayoutGrid,
  MemoryStick,
  Monitor,
  Network,
  Palette,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ThemeEmblem } from "./ThemeBackdropAndEmblem";
import { useAuth } from "../context/AuthContext";
import { useUiConfig } from "../context/UiConfigContext";
import { hasThemeSound, playThemeConfirmSound } from "../themes/soundEffects";
import {
  BUILTIN_THEMES,
  DASHBOARD_SECTION_LABELS,
  DEFAULT_UI_SETTINGS,
  isValidHexColor,
  NAV_SECTION_LABELS,
  SHAPE_STYLES,
} from "../themes/registry";
import type {
  CustomThemeDefinition,
  DashboardSectionId,
  ModulesConfig,
  NavSectionId,
  ShapeStyle,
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
    soundEnabled,
    setSoundEnabled,
    hasLocalOverrides,
    updateLocalPrefs,
    clearLocalPrefs,
    saveServerConfig,
  } = useUiConfig();

  const [draft, setDraft] = useState<UiSettings>(effectiveConfig);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [draggingDashId, setDraggingDashId] = useState<DashboardSectionId | null>(null);
  const [draggingNavId, setDraggingNavId] = useState<NavSectionId | null>(null);

  // Custom Theme Builder state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [newTheme, setNewTheme] = useState<CustomThemeDefinition>({
    id: "cyber-amber",
    name: "Cyber Amber",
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
  });

  useEffect(() => {
    setDraft(effectiveConfig);
  }, [effectiveConfig]);

  const applyImmediate = (next: UiSettings) => {
    setDraft(next);
    // Live preview for theme, shape, order, matrix rain immediately
    updateLocalPrefs({
      dashboard_order: next.dashboard_order,
      nav_order: next.nav_order,
      theme_id: next.theme_id,
      shape_style: next.shape_style,
      matrix_rain_enabled: next.matrix_rain_enabled,
    });
  };

  const selectTheme = (themeId: string) => {
    applyImmediate({ ...draft, theme_id: themeId });
    if (soundEnabled && hasThemeSound(themeId)) {
      playThemeConfirmSound(themeId);
    }
  };

  const handleSaveServer = async () => {
    if (!isAdmin) return;
    setSaving(true);
    setToast(null);
    try {
      await saveServerConfig(draft);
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

  const handleResetAll = async () => {
    setToast(null);
    clearLocalPrefs();
    if (isAdmin) {
      setSaving(true);
      try {
        await saveServerConfig({
          ...DEFAULT_UI_SETTINGS,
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

    if (slug.length < 2 || BUILTIN_THEMES.some((t) => t.id === slug)) {
      setToast({
        type: "err",
        msg: "Identifiant de thème invalide ou réservé (choisissez ex. 'mon-theme').",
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
    };
    const nextCustom = [...draft.custom_themes.filter((t) => t.id !== slug), cleanTheme];
    const nextDraft: UiSettings = {
      ...draft,
      custom_themes: nextCustom,
      theme_id: slug,
    };
    setSaving(true);
    try {
      await saveServerConfig(nextDraft);
      setBuilderOpen(false);
      setToast({ type: "ok", msg: `Thème personnalisé « ${cleanTheme.name} » créé et activé.` });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible d'enregistrer le thème personnalisé." });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCustomTheme = async (themeId: string) => {
    if (!isAdmin) return;
    const nextCustom = draft.custom_themes.filter((t) => t.id !== themeId);
    const nextDraft: UiSettings = {
      ...draft,
      custom_themes: nextCustom,
      theme_id: draft.theme_id === themeId ? "default" : draft.theme_id,
    };
    setSaving(true);
    try {
      await saveServerConfig(nextDraft);
      setToast({ type: "ok", msg: "Thème personnalisé supprimé." });
    } catch (err: any) {
      setToast({ type: "err", msg: err?.message || "Impossible de supprimer le thème." });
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
    draft.shape_style !== serverConfig.shape_style ||
    draft.matrix_rain_enabled !== serverConfig.matrix_rain_enabled;

  return (
    <div className="space-y-5">
      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isAdmin
            ? "Activez uniquement les modules utiles, réorganisez l'ordre d'affichage et choisissez votre thème et style de formes."
            : "Personnalisez localement l'ordre d'affichage, votre thème (Base, Matrix…) et le style de formes sur cet appareil."}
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
        {/* Dashboard Sections Order */}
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

        {/* Navigation Menu Order */}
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
          3. THÈMES (BASE, MATRIX, OCEAN & CRÉATEUR PERSONNALISÉ)
         ================================================================ */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2.5">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Thèmes visuels (Base OpenShift, Matrix &amp; Personnalisés)
            </h2>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setBuilderOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-pf-blue px-2.5 py-1 text-xs font-semibold text-pf-blue dark:text-pf-blue-light hover:bg-pf-blue hover:text-white transition"
            >
              <Plus className="h-3.5 w-3.5" />
              {builderOpen ? "Masquer le créateur" : "Créer un thème personnalisé"}
            </button>
          )}
        </div>

        {/* Built-in Themes (non-FF7) + Unified Final Fantasy VII card with Cloud / Sephiroth options */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          {BUILTIN_THEMES.filter((t) => t.id !== "ff7_cloud" && t.id !== "ff7_sephiroth").map((t) => {
            const active = draft.theme_id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                data-no-theme-sfx={hasThemeSound(t.id) ? "true" : undefined}
                onClick={() => selectTheme(t.id)}
                className={`text-left rounded border p-3.5 transition space-y-2 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ThemeEmblem themeId={t.id} className="h-6 w-6 shrink-0" />
                    <span className="font-bold text-slate-900 dark:text-white truncate">{t.name}</span>
                  </div>
                  {active && (
                    <span className="rounded-full bg-pf-blue px-2 py-0.5 text-[10px] font-bold text-white shrink-0">
                      Actif
                    </span>
                  )}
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

          {/* Dedicated Final Fantasy VII Theme Card with Cloud & Sephiroth Options */}
          {(() => {
            const isCloud = draft.theme_id === "ff7_cloud";
            const isSephiroth = draft.theme_id === "ff7_sephiroth";
            const isFf7Active = isCloud || isSephiroth;
            const previewBg = isSephiroth ? "/themes/ff7-sephiroth-bg.webp" : "/themes/ff7-cloud-bg.webp";
            const activeMeta = BUILTIN_THEMES.find(
              (t) => t.id === (isSephiroth ? "ff7_sephiroth" : "ff7_cloud")
            )!;
            return (
              <div
                onClick={() => {
                  if (!isFf7Active) selectTheme("ff7_cloud");
                }}
                className={`cursor-pointer rounded border p-3.5 transition space-y-2.5 flex flex-col justify-between ${
                  isFf7Active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ThemeEmblem
                        themeId={isSephiroth ? "ff7_sephiroth" : "ff7_cloud"}
                        className="h-6 w-6 shrink-0"
                      />
                      <span className="font-bold text-slate-900 dark:text-white truncate">
                        Final Fantasy VII
                      </span>
                    </div>
                    {isFf7Active && (
                      <span className="rounded-full bg-pf-blue px-2 py-0.5 text-[10px] font-bold text-white shrink-0">
                        {isSephiroth ? "Sephiroth" : "Cloud"}
                      </span>
                    )}
                  </div>

                  {/* Real artwork mini preview */}
                  <div className="relative h-16 w-full overflow-hidden rounded border border-slate-500/30">
                    <img
                      src={previewBg}
                      alt={isSephiroth ? "Aperçu FF7 Sephiroth" : "Aperçu FF7 Cloud"}
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                    <span className="absolute bottom-1 left-2 text-[10px] font-semibold text-white drop-shadow">
                      {isSephiroth ? "Nibelheim • Masamune" : "Midgar • Buster Sword & Mako"}
                    </span>
                  </div>

                  {/* Option switcher: Cloud vs Sephiroth */}
                  <div className="grid grid-cols-2 gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      data-no-theme-sfx="true"
                      onClick={() => selectTheme("ff7_cloud")}
                      className={`inline-flex items-center justify-center gap-1.5 rounded border px-2 py-1.5 text-[11px] font-semibold transition ${
                        isCloud
                          ? "border-teal-400 bg-teal-600 text-white shadow-sm"
                          : "border-slate-300 dark:border-slate-600 bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-teal-400"
                      }`}
                    >
                      <ThemeEmblem themeId="ff7_cloud" className="h-4 w-4 shrink-0" />
                      <span>Cloud</span>
                    </button>
                    <button
                      type="button"
                      data-no-theme-sfx="true"
                      onClick={() => selectTheme("ff7_sephiroth")}
                      className={`inline-flex items-center justify-center gap-1.5 rounded border px-2 py-1.5 text-[11px] font-semibold transition ${
                        isSephiroth
                          ? "border-orange-400 bg-orange-600 text-white shadow-sm"
                          : "border-slate-300 dark:border-slate-600 bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-orange-400"
                      }`}
                    >
                      <ThemeEmblem themeId="ff7_sephiroth" className="h-4 w-4 shrink-0" />
                      <span>Sephiroth</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 pt-0.5">
                  {[
                    activeMeta.preview.bg,
                    activeMeta.preview.card,
                    activeMeta.preview.primary,
                    activeMeta.preview.accent,
                    activeMeta.preview.border,
                  ].map((col, i) => (
                    <span
                      key={i}
                      className="h-4 w-6 rounded border border-slate-500/40"
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Custom Themes */}
          {draft.custom_themes.map((ct) => {
            const active = draft.theme_id === ct.id;
            return (
              <div
                key={ct.id}
                onClick={() => applyImmediate({ ...draft, theme_id: ct.id })}
                className={`cursor-pointer rounded border p-3.5 transition space-y-2 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white truncate">{ct.name}</span>
                  <div className="flex items-center gap-1.5">
                    {active && (
                      <span className="rounded-full bg-pf-blue px-2 py-0.5 text-[10px] font-bold text-white">
                        Actif
                      </span>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteCustomTheme(ct.id);
                        }}
                        title="Supprimer ce thème"
                        className="rounded p-1 text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  Personnalisé ({ct.base_mode}) {ct.monospace ? "• Mono" : ""} {ct.matrix_rain ? "• Matrix" : ""}
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  {[ct.surface, ct.card, ct.primary, ct.accent, ct.border].map((col, i) => (
                    <span
                      key={i}
                      className="h-4 w-6 rounded border border-slate-500/40"
                      style={{ backgroundColor: col }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* Background Animations & Theme Validation Sound Effects Toggles */}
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
              Activer les <strong>animations d&apos;arrière-plan des thèmes</strong> (Matrix, FMA, DMC, FF7 Sephiroth/Cloud, Star Wars sabre laser &amp; éclairs, Apple Liquid Glass)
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
            {hasThemeSound(draft.theme_id) && (
              <button
                type="button"
                data-no-theme-sfx="true"
                onClick={() => playThemeConfirmSound(draft.theme_id)}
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
              Nouveau thème personnalisé (palette hexadécimale validée)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Nom affiché</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={40}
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
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTheme.monospace}
                    onChange={(e) => setNewTheme({ ...newTheme, monospace: e.target.checked })}
                  />
                  <span>Police Monospace</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTheme.matrix_rain}
                    onChange={(e) => setNewTheme({ ...newTheme, matrix_rain: e.target.checked })}
                  />
                  <span>Pluie numérique Matrix</span>
                </label>
              </div>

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
          4. STYLES DE FORMES (RECTANGLE, ARRONDI, ROND/PILL, STRICT, VERRE)
         ================================================================ */}
      <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm space-y-3">
        <div className="border-b border-slate-200 dark:border-slate-700 pb-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Style et géométrie des éléments (Rond, Rectangle, Strict, Verre…)
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Modifie instantanément la forme des cartes, boutons, champs de saisie et badges sur toute l&apos;interface.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {SHAPE_STYLES.map((sh) => {
            const active = draft.shape_style === sh.id;
            return (
              <button
                key={sh.id}
                type="button"
                onClick={() => applyImmediate({ ...draft, shape_style: sh.id as ShapeStyle })}
                className={`text-left rounded border p-3 transition space-y-2 ${
                  active
                    ? "border-pf-blue ring-2 ring-pf-blue/30 bg-pf-blue/5"
                    : "border-pf-border dark:border-pf-border-dark hover:border-pf-blue"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-bold text-slate-900 dark:text-white">{sh.name}</span>
                  {active && <CheckCircle2 className="h-4 w-4 text-pf-blue shrink-0" />}
                </div>
                <div className="py-1 flex items-center gap-2">
                  <div
                    className={`h-7 w-14 border-2 border-pf-blue bg-pf-blue/20 ${sh.previewClass}`}
                    style={{
                      borderRadius:
                        sh.id === "sharp"
                          ? "0px"
                          : sh.id === "rectangle"
                          ? "4px"
                          : sh.id === "rounded"
                          ? "12px"
                          : sh.id === "pill"
                          ? "9999px"
                          : "14px",
                    }}
                  />
                  <div
                    className="h-5 w-10 bg-pf-blue"
                    style={{
                      borderRadius:
                        sh.id === "sharp"
                          ? "0px"
                          : sh.id === "rectangle"
                          ? "4px"
                          : sh.id === "rounded"
                          ? "8px"
                          : sh.id === "pill"
                          ? "9999px"
                          : "10px",
                    }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{sh.description}</p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
