import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import { applyThemeAndShapeToDocument, DEFAULT_UI_SETTINGS } from "../themes/registry";
import { hasThemeSound, playThemeConfirmSound } from "../themes/soundEffects";
import type {
  CustomThemeDefinition,
  DashboardSectionId,
  LayoutPreset,
  NavSectionId,
  ShapeStyle,
  UiSettings,
} from "../types";
import { useAuth } from "./AuthContext";

const LOCAL_PREFS_KEY = "irondock_ui_local_prefs_v1";
const SOUND_PREF_KEY = "irondock_theme_sound_enabled_v1";

interface LocalUiOverrides {
  dashboard_order?: DashboardSectionId[];
  nav_order?: NavSectionId[];
  theme_id?: string;
  layout_preset?: LayoutPreset;
  shape_style?: ShapeStyle;
  matrix_rain_enabled?: boolean;
}

interface UiConfigContextValue {
  serverConfig: UiSettings;
  effectiveConfig: UiSettings;
  activeTheme: CustomThemeDefinition | null;
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  showMatrixRain: boolean;
  hasLocalOverrides: boolean;
  loading: boolean;
  updateLocalPrefs: (patch: LocalUiOverrides) => void;
  clearLocalPrefs: () => void;
  saveServerConfig: (next: UiSettings) => Promise<UiSettings>;
  syncServerConfig: (saved: UiSettings) => void;
}

const UiConfigContext = createContext<UiConfigContextValue | null>(null);

function readLocalOverrides(): LocalUiOverrides {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export const UiConfigProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [serverConfig, setServerConfig] = useState<UiSettings>(DEFAULT_UI_SETTINGS);
  const [localOverrides, setLocalOverrides] = useState<LocalUiOverrides>(readLocalOverrides);
  const [darkMode, setDarkModeState] = useState<boolean>(() => localStorage.getItem("irondock_theme") === "dark");
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => {
    const raw = localStorage.getItem(SOUND_PREF_KEY);
    return raw === null ? true : raw === "true";
  });
  const [loading, setLoading] = useState(false);

  const setDarkMode = useCallback((next: boolean) => {
    setDarkModeState(next);
    localStorage.setItem("irondock_theme", next ? "dark" : "light");
  }, []);

  const setSoundEnabled = useCallback((next: boolean) => {
    setSoundEnabledState(next);
    try {
      localStorage.setItem(SOUND_PREF_KEY, next ? "true" : "false");
    } catch {
      // ignore
    }
  }, []);

  // Load server modular/theme configuration once authenticated
  useEffect(() => {
    if (!user) return;
    let active = true;
    setLoading(true);
    api
      .getUiSettings()
      .then((cfg) => {
        if (active) setServerConfig(cfg);
      })
      .catch(() => {
        // fallback to defaults
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.username]);

  const effectiveConfig: UiSettings = useMemo(() => {
    const candidateThemeId = localOverrides.theme_id ?? serverConfig.theme_id;
    const validThemeId =
      candidateThemeId === "default" || serverConfig.custom_themes.some((t) => t.id === candidateThemeId)
        ? candidateThemeId
        : serverConfig.theme_id;

    return {
      modules: serverConfig.modules,
      custom_themes: serverConfig.custom_themes,
      theme_store_repo_url: serverConfig.theme_store_repo_url,
      theme_store_branch: serverConfig.theme_store_branch,
      dashboard_order: localOverrides.dashboard_order ?? serverConfig.dashboard_order,
      nav_order: localOverrides.nav_order ?? serverConfig.nav_order,
      theme_id: validThemeId,
      layout_preset: localOverrides.layout_preset ?? serverConfig.layout_preset ?? "classic",
      shape_style: localOverrides.shape_style ?? serverConfig.shape_style,
      matrix_rain_enabled:
        localOverrides.matrix_rain_enabled !== undefined
          ? localOverrides.matrix_rain_enabled
          : serverConfig.matrix_rain_enabled,
    };
  }, [serverConfig, localOverrides]);

  const activeTheme: CustomThemeDefinition | null = useMemo(() => {
    return effectiveConfig.custom_themes.find((t) => t.id === effectiveConfig.theme_id) || null;
  }, [effectiveConfig.custom_themes, effectiveConfig.theme_id]);

  const [themeRainEligible, setThemeRainEligible] = useState(false);

  useEffect(() => {
    const { showMatrixRain } = applyThemeAndShapeToDocument({
      themeId: effectiveConfig.theme_id,
      shapeStyle: effectiveConfig.shape_style,
      darkMode,
      customThemes: effectiveConfig.custom_themes,
    });
    setThemeRainEligible(showMatrixRain);
  }, [effectiveConfig.theme_id, effectiveConfig.shape_style, effectiveConfig.custom_themes, darkMode]);

  // Global validation sound listener for themed sound packs (FF7 & Star Wars)
  const lastSoundAtRef = useRef(0);
  useEffect(() => {
    const pack = activeTheme?.sound_pack;
    if (!soundEnabled || !hasThemeSound(effectiveConfig.theme_id, pack)) return;

    const triggerSound = () => {
      const now = Date.now();
      if (now - lastSoundAtRef.current < 90) return;
      lastSoundAtRef.current = now;
      playThemeConfirmSound(effectiveConfig.theme_id, pack);
    };

    const onClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const interactive = target.closest(
        'button:not(:disabled), input[type="checkbox"]:not(:disabled), input[type="radio"]:not(:disabled), input[type="submit"]:not(:disabled), [role="button"]'
      );
      if (!interactive) return;
      if (interactive.hasAttribute("data-no-theme-sfx")) return;
      triggerSound();
    };

    const onChange = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (target.tagName === "SELECT") {
        triggerSound();
      }
    };

    const onSubmit = () => {
      triggerSound();
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("change", onChange, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("change", onChange, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [soundEnabled, effectiveConfig.theme_id, activeTheme?.sound_pack]);

  const updateLocalPrefs = useCallback((patch: LocalUiOverrides) => {
    setLocalOverrides((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore quota errors
      }
      return next;
    });
  }, []);

  const clearLocalPrefs = useCallback(() => {
    setLocalOverrides({});
    try {
      localStorage.removeItem(LOCAL_PREFS_KEY);
    } catch {
      // ignore
    }
  }, []);

  const syncServerConfig = useCallback((saved: UiSettings) => {
    setServerConfig(saved);
    setLocalOverrides((prev) => {
      // Clear local theme override so freshly imported/deleted theme reflects immediately
      const next = { ...prev };
      delete next.theme_id;
      try {
        if (Object.keys(next).length === 0) {
          localStorage.removeItem(LOCAL_PREFS_KEY);
        } else {
          localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(next));
        }
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const saveServerConfig = useCallback(async (next: UiSettings): Promise<UiSettings> => {
    const saved = await api.updateUiSettings(next);
    setServerConfig(saved);
    setLocalOverrides({});
    try {
      localStorage.removeItem(LOCAL_PREFS_KEY);
    } catch {
      // ignore
    }
    return saved;
  }, []);

  return (
    <UiConfigContext.Provider
      value={{
        serverConfig,
        effectiveConfig,
        activeTheme,
        darkMode,
        setDarkMode,
        soundEnabled,
        setSoundEnabled,
        showMatrixRain: themeRainEligible && effectiveConfig.matrix_rain_enabled,
        hasLocalOverrides: Object.keys(localOverrides).length > 0,
        loading,
        updateLocalPrefs,
        clearLocalPrefs,
        saveServerConfig,
        syncServerConfig,
      }}
    >
      {children}
    </UiConfigContext.Provider>
  );
};

export function useUiConfig(): UiConfigContextValue {
  const ctx = useContext(UiConfigContext);
  if (!ctx) throw new Error("useUiConfig must be used inside UiConfigProvider");
  return ctx;
}
