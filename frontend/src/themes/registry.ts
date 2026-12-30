import type {
  CustomThemeDefinition,
  DashboardSectionId,
  LayoutPreset,
  NavSectionId,
  ShapeStyle,
  UiSettings,
} from "../types";

export interface LayoutPresetMeta {
  id: LayoutPreset;
  name: string;
  subtitle: string;
  description: string;
}

export const LAYOUT_PRESETS: LayoutPresetMeta[] = [
  {
    id: "classic",
    name: "Classique (OpenShift)",
    subtitle: "Blocs modulaires empilés & réordonnables",
    description:
      "L'organisation IronDock d'origine : jauges CPU/RAM, historique CPU/RAM, bande passante, points de montage fstab et cartes SMART réordonnables.",
  },
  {
    id: "control_plane",
    name: "Control Plane (Vue Unifiée)",
    subtitle: "5 KPI + Courbe CPU/RAM + Anneaux + Instances en direct",
    description:
      "Organisation cockpit haute densité inspirée de votre maquette : bandeau 5 KPI sparklines, courbe duale CPU & RAM, distribution en anneaux, tableau unifié VMs & Conteneurs avec actions rapides et flux d'alertes.",
  },
];

export interface BuiltinThemeMeta {
  id: "default";
  name: string;
  description: string;
  preview: {
    bg: string;
    card: string;
    primary: string;
    accent: string;
    border: string;
  };
}

/**
 * Only the core base IronDock (OpenShift) theme is permanently built-in.
 * All other themes live in Git (Theme/) and are imported/deleted via the Theme Store.
 */
export const BUILTIN_THEMES: BuiltinThemeMeta[] = [
  {
    id: "default",
    name: "IronDock (Base OpenShift)",
    description: "Thème de base permanent inspiré Red Hat OpenShift / PatternFly 5, compatible mode clair et mode sombre.",
    preview: {
      bg: "#1b1d21",
      card: "#23262b",
      primary: "#0066cc",
      accent: "#2b9af3",
      border: "#383d45",
    },
  },
];

export interface ShapeStyleMeta {
  id: ShapeStyle;
  name: string;
  description: string;
  previewClass: string;
}

export const SHAPE_STYLES: ShapeStyleMeta[] = [
  {
    id: "rectangle",
    name: "Rectangle (Base)",
    description: "Coins légèrement adoucis style OpenShift classique (4px).",
    previewClass: "rounded",
  },
  {
    id: "rounded",
    name: "Arrondi doux",
    description: "Cartes et boutons modernes avec angles arrondis (12–14px).",
    previewClass: "rounded-xl",
  },
  {
    id: "pill",
    name: "Rond / Pill",
    description: "Cartes très arrondies et boutons/badges entièrement ronds.",
    previewClass: "rounded-full",
  },
  {
    id: "sharp",
    name: "Strict (90°)",
    description: "Angles droits industriels (0px), esprit terminal / cockpit.",
    previewClass: "rounded-none",
  },
  {
    id: "glass",
    name: "Verre (Glass)",
    description: "Cartes translucides avec effet flou glassmorphism.",
    previewClass: "rounded-2xl bg-opacity-60 backdrop-blur",
  },
];

export const DEFAULT_UI_SETTINGS: UiSettings = {
  modules: {
    vms: true,
    docker: true,
    network: true,
    storage_mounts: true,
    smart: true,
    tmpfs: true,
    workflows: true,
    container_updates: true,
  },
  dashboard_order: ["resources", "network", "mounts", "smart"],
  nav_order: ["dashboard", "vms", "containers", "updates", "workflows", "storage"],
  theme_id: "default",
  layout_preset: "classic",
  shape_style: "rectangle",
  matrix_rain_enabled: true,
  theme_store_repo_url: "https://github.com/ByMax69/IronDock",
  theme_store_branch: "main",
  custom_themes: [],
};

export const DASHBOARD_SECTION_LABELS: Record<DashboardSectionId, { title: string; subtitle: string }> = {
  resources: { title: "Ressources & Compteurs", subtitle: "CPU, RAM, compteurs rapides VMs et Conteneurs" },
  network: { title: "Bande passante réseau", subtitle: "Graphiques temps réel, 24h–7j, comparaison, Box UPnP & SFR NB6VAC" },
  mounts: { title: "Points de montage (fstab & HDD)", subtitle: "Occupation des partitions montées sur le Dashboard" },
  smart: { title: "Santé matérielle SMART", subtitle: "Cartes disques HDD / SSD / NVMe, température et alertes" },
};

export const NAV_SECTION_LABELS: Record<NavSectionId, string> = {
  dashboard: "Vue d'ensemble",
  vms: "Machines Virtuelles",
  containers: "Conteneurs Docker",
  updates: "Mises à jour Docker",
  workflows: "Workflows & NTFY",
  storage: "Stockage & SMART",
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(val: string): boolean {
  return HEX_COLOR_RE.test(val.trim());
}

export function hexToRgbTriplet(hex: string): string | null {
  const clean = hex.trim();
  if (!HEX_COLOR_RE.test(clean)) return null;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `${r} ${g} ${b}`;
}

function darkenHex(hex: string, factor = 0.78): string {
  const clean = hex.trim();
  if (!HEX_COLOR_RE.test(clean)) return "0 64 128";
  const r = Math.max(0, Math.round(parseInt(clean.slice(1, 3), 16) * factor));
  const g = Math.max(0, Math.round(parseInt(clean.slice(3, 5), 16) * factor));
  const b = Math.max(0, Math.round(parseInt(clean.slice(5, 7), 16) * factor));
  return `${r} ${g} ${b}`;
}

export function getThemeAssetUrl(themeId: string, filename?: string): string | null {
  if (!themeId || !filename) return null;
  return `/api/v1/ui/themes/${encodeURIComponent(themeId)}/assets/${encodeURIComponent(filename)}`;
}

const CUSTOM_CSS_VAR_KEYS = [
  "--pf-blue",
  "--pf-blue-hover",
  "--pf-blue-light",
  "--pf-masthead",
  "--pf-sidebar",
  "--pf-sidebar-hover",
  "--pf-surface",
  "--pf-surface-dark",
  "--pf-card",
  "--pf-card-dark",
  "--pf-border",
  "--pf-border-dark",
];

export function clearCustomThemeVars(root: HTMLElement): void {
  for (const key of CUSTOM_CSS_VAR_KEYS) {
    root.style.removeProperty(key);
  }
}

export function applyThemeAndShapeToDocument(opts: {
  themeId: string;
  shapeStyle: ShapeStyle;
  darkMode: boolean;
  customThemes: CustomThemeDefinition[];
}): { showMatrixRain: boolean; effectiveDark: boolean; activeTheme: CustomThemeDefinition | null } {
  const root = document.documentElement;
  clearCustomThemeVars(root);

  const installed = opts.customThemes.find((t) => t.id === opts.themeId) || null;

  let effectiveDark = opts.darkMode;
  let showMatrixRain = false;

  if (installed) {
    const preset = installed.style_preset && installed.style_preset !== "none" ? installed.style_preset : "custom";
    root.dataset.theme = preset;
    root.dataset.themeMono = installed.monospace ? "true" : "false";
    effectiveDark = installed.base_mode === "dark";
    showMatrixRain = Boolean(installed.matrix_rain || installed.effect === "matrix_rain");

    // Apply validated #RRGGBB CSS palette variables (allows any community Git theme or preset override)
    if (preset === "custom") {
      const p = hexToRgbTriplet(installed.primary);
      const a = hexToRgbTriplet(installed.accent);
      const s = hexToRgbTriplet(installed.surface);
      const c = hexToRgbTriplet(installed.card);
      const m = hexToRgbTriplet(installed.masthead);
      const sb = hexToRgbTriplet(installed.sidebar);
      const br = hexToRgbTriplet(installed.border);

      if (p) {
        root.style.setProperty("--pf-blue", p);
        root.style.setProperty("--pf-blue-hover", darkenHex(installed.primary, 0.78));
      }
      if (a) root.style.setProperty("--pf-blue-light", a);
      if (s) {
        root.style.setProperty("--pf-surface", s);
        root.style.setProperty("--pf-surface-dark", s);
      }
      if (c) {
        root.style.setProperty("--pf-card", c);
        root.style.setProperty("--pf-card-dark", c);
      }
      if (m) root.style.setProperty("--pf-masthead", m);
      if (sb) {
        root.style.setProperty("--pf-sidebar", sb);
        root.style.setProperty("--pf-sidebar-hover", darkenHex(installed.sidebar, 1.25));
      }
      if (br) {
        root.style.setProperty("--pf-border", br);
        root.style.setProperty("--pf-border-dark", br);
      }
    }
  } else {
    root.dataset.theme = "default";
    root.dataset.themeMono = "false";
  }

  root.dataset.shape = opts.shapeStyle || "rectangle";
  root.classList.toggle("dark", effectiveDark);

  return { showMatrixRain, effectiveDark, activeTheme: installed };
}
