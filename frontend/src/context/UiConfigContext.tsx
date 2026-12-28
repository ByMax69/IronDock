import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { applyThemeAndShapeToDocument, DEFAULT_UI_SETTINGS } from "../themes/registry";
import type { DashboardSectionId, NavSectionId, ShapeStyle, UiSettings } from "../types";
import { useAuth } from "./AuthContext";

const LOCAL_PREFS_KEY = "irondock_ui_local_prefs_v1";

interface LocalUiOverrides {
  dashboard_order?: DashboardSectionId[];
  nav_order?: NavSectionId[];
  theme_id?: string;
  shape_style?: ShapeStyle;
  matrix_rain_enabled?: boolean;
}

interface UiConfigContextValue {
  serverConfig: UiSettings;
  effectiveConfig: UiSettings;
  darkMode: boolean;
  setDarkMode: (dark: boolean) => void;
  showMatrixRain: boolean;
  hasLocalOverrides: boolean;
  loading: boolean;
  updateLocalPrefs: (patch: LocalUiOverrides) => void;
  clearLocalPrefs: () => void;
  saveServerConfig: (next: UiSettings) => Promise<UiSettings>;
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
  const [loading, setLoading] = useState(false);

  const setDarkMode = useCallback((next: boolean) => {
    setDarkModeState(next);
    localStorage.setItem("irondock_theme", next ? "dark" : "light");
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
    return {
      modules: serverConfig.modules,
      custom_themes: serverConfig.custom_themes,
      dashboard_order: localOverrides.dashboard_order ?? serverConfig.dashboard_order,
      nav_order: localOverrides.nav_order ?? serverConfig.nav_order,
      theme_id: localOverrides.theme_id ?? serverConfig.theme_id,
      shape_style: localOverrides.shape_style ?? serverConfig.shape_style,
      matrix_rain_enabled:
        localOverrides.matrix_rain_enabled !== undefined
          ? localOverrides.matrix_rain_enabled
          : serverConfig.matrix_rain_enabled,
    };
  }, [serverConfig, localOverrides]);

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

  const saveServerConfig = useCallback(async (next: UiSettings): Promise<UiSettings> => {
    const saved = await api.updateUiSettings(next);
    setServerConfig(saved);
    // Align local overrides with freshly saved server defaults so admin immediately sees exact server state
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
        darkMode,
        setDarkMode,
        showMatrixRain: themeRainEligible && effectiveConfig.matrix_rain_enabled,
        hasLocalOverrides: Object.keys(localOverrides).length > 0,
        loading,
        updateLocalPrefs,
        clearLocalPrefs,
        saveServerConfig,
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
