import type { CustomThemeDefinition, DashboardSectionId, NavSectionId, ShapeStyle, UiSettings } from "../types";

export interface BuiltinThemeMeta {
  id:
    | "default"
    | "matrix"
    | "ocean"
    | "apple"
    | "debian"
    | "suse"
    | "fma"
    | "dmc"
    | "ff7_cloud"
    | "ff7_sephiroth"
    | "star_wars";
  name: string;
  description: string;
  forcedMode?: "dark" | "light";
  preview: {
    bg: string;
    card: string;
    primary: string;
    accent: string;
    border: string;
  };
  matrixRainDefault?: boolean;
}

export const BUILTIN_THEMES: BuiltinThemeMeta[] = [
  {
    id: "default",
    name: "IronDock (Base OpenShift)",
    description: "Thème d'origine inspiré Red Hat OpenShift / PatternFly 5, compatible mode clair et mode sombre.",
    preview: {
      bg: "#1b1d21",
      card: "#23262b",
      primary: "#0066cc",
      accent: "#2b9af3",
      border: "#383d45",
    },
  },
  {
    id: "matrix",
    name: "Matrix Terminal",
    description: "Esthétique hacker phosphore vert, typographie monospace, lueur subtile et pluie numérique Matrix activable.",
    forcedMode: "dark",
    matrixRainDefault: true,
    preview: {
      bg: "#020803",
      card: "#061409",
      primary: "#00b84c",
      accent: "#00ff41",
      border: "#166534",
    },
  },
  {
    id: "apple",
    name: "Apple Liquid Glass",
    description: "Design Liquid Glass (macOS / iOS) : surfaces verre translucide flouté, reflets spéculaires, menu clair et orbes pastel flottants.",
    forcedMode: "light",
    preview: {
      bg: "#e0f2fe",
      card: "#ffffff",
      primary: "#0071e3",
      accent: "#a78bfa",
      border: "#fbcfe8",
    },
  },
  {
    id: "debian",
    name: "Debian Linux",
    description: "Vrai logo officiel Debian (#d70a53) en emblème & filigrane sur fond sombre charbon sobre et lisible.",
    forcedMode: "dark",
    preview: {
      bg: "#141013",
      card: "#1e171c",
      primary: "#d70a53",
      accent: "#fb7185",
      border: "#5c1d38",
    },
  },
  {
    id: "suse",
    name: "SUSE Linux (Chameleon)",
    description: "Vrai logo officiel caméléon SUSE (#30ba78 & #73ba25) en emblème & filigrane sur fond forêt sombre.",
    forcedMode: "dark",
    preview: {
      bg: "#0c1b17",
      card: "#122620",
      primary: "#30ba78",
      accent: "#73ba25",
      border: "#1f5141",
    },
  },
  {
    id: "fma",
    name: "Fullmetal Alchemist: Brotherhood",
    description: "Croix de Flamel + véritable cercle de transmutation humaine vectorisé en rotation animée, rouge carmin et or d'Amestris.",
    forcedMode: "dark",
    preview: {
      bg: "#14100d",
      card: "#1f1813",
      primary: "#b91c1c",
      accent: "#eab308",
      border: "#78350f",
    },
  },
  {
    id: "dmc",
    name: "Devil May Cry",
    description: "Épées Rebellion & Yamato, braises cramoisies, éclairs/entailles bleu électrique animés et filigrane rang SSS.",
    forcedMode: "dark",
    preview: {
      bg: "#0b090e",
      card: "#16111c",
      primary: "#dc2626",
      accent: "#38bdf8",
      border: "#5b1a36",
    },
  },
  {
    id: "ff7_cloud",
    name: "Final Fantasy VII — Cloud",
    description: "Option Cloud Strife : visuel Midgar & Buster Sword, particules Mako et son de validation Final Fantasy VII.",
    forcedMode: "dark",
    preview: {
      bg: "#061110",
      card: "#0c1e1c",
      primary: "#0d9488",
      accent: "#2dd4bf",
      border: "#115e59",
    },
  },
  {
    id: "ff7_sephiroth",
    name: "Final Fantasy VII — Sephiroth",
    description: "Option Sephiroth de face animé avec sa Masamune (reflet lame, braises, plumes noires) et son de validation FF7.",
    forcedMode: "dark",
    preview: {
      bg: "#120807",
      card: "#1d0e0c",
      primary: "#ea580c",
      accent: "#fb923c",
      border: "#7c2d12",
    },
  },
  {
    id: "star_wars",
    name: "Star Wars (Sabre Laser & Force)",
    description: "Sabre laser animé capturant des éclairs de Force dans l'espace profond + bruitage sabre laser / Force à chaque validation.",
    forcedMode: "dark",
    preview: {
      bg: "#050811",
      card: "#0b1222",
      primary: "#0ea5e9",
      accent: "#a855f7",
      border: "#1e3a5f",
    },
  },
  {
    id: "ocean",
    name: "Ocean Deep",
    description: "Palette bleu nuit / cyan à fort contraste pour les salles serveurs et supervision 24/7.",
    forcedMode: "dark",
    preview: {
      bg: "#0a1222",
      card: "#101c34",
      primary: "#0284c7",
      accent: "#38bdf8",
      border: "#1e3a5f",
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
  },
  dashboard_order: ["resources", "network", "mounts", "smart"],
  nav_order: ["dashboard", "vms", "containers", "storage"],
  theme_id: "default",
  shape_style: "rectangle",
  matrix_rain_enabled: true,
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
}): { showMatrixRain: boolean; effectiveDark: boolean } {
  const root = document.documentElement;
  clearCustomThemeVars(root);

  const custom = opts.customThemes.find((t) => t.id === opts.themeId);
  const builtin = BUILTIN_THEMES.find((t) => t.id === opts.themeId);

  let effectiveDark = opts.darkMode;
  let showMatrixRain = false;

  if (custom) {
    root.dataset.theme = "custom";
    root.dataset.themeMono = custom.monospace ? "true" : "false";
    effectiveDark = custom.base_mode === "dark";
    showMatrixRain = custom.matrix_rain;

    const p = hexToRgbTriplet(custom.primary);
    const a = hexToRgbTriplet(custom.accent);
    const s = hexToRgbTriplet(custom.surface);
    const c = hexToRgbTriplet(custom.card);
    const m = hexToRgbTriplet(custom.masthead);
    const sb = hexToRgbTriplet(custom.sidebar);
    const br = hexToRgbTriplet(custom.border);

    if (p) {
      root.style.setProperty("--pf-blue", p);
      root.style.setProperty("--pf-blue-hover", darkenHex(custom.primary, 0.78));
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
      root.style.setProperty("--pf-sidebar-hover", darkenHex(custom.sidebar, 1.25));
    }
    if (br) {
      root.style.setProperty("--pf-border", br);
      root.style.setProperty("--pf-border-dark", br);
    }
  } else if (builtin) {
    root.dataset.theme = builtin.id;
    root.dataset.themeMono = builtin.id === "matrix" ? "true" : "false";
    if (builtin.forcedMode) {
      effectiveDark = builtin.forcedMode === "dark";
    }
    showMatrixRain = Boolean(builtin.matrixRainDefault);
  } else {
    root.dataset.theme = "default";
    root.dataset.themeMono = "false";
  }

  root.dataset.shape = opts.shapeStyle || "rectangle";
  root.classList.toggle("dark", effectiveDark);

  return { showMatrixRain, effectiveDark };
}
