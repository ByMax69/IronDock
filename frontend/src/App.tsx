import React, { useEffect, useState } from "react";
import {
  Box,
  Download,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PackageCheck,
  Palette,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Wifi,
  WifiOff,
  Workflow,
  X,
} from "lucide-react";
import { api } from "./api/client";
import { ContainerLogsDrawer } from "./components/ContainerLogsDrawer";
import { GlobalSearchModal } from "./components/GlobalSearchModal";
import { ThemeBackdrop, ThemeEmblem } from "./components/ThemeBackdropAndEmblem";
import { VmConsoleDrawer, type ConsoleTab } from "./components/VmConsoleDrawer";
import { VmSnapshotsDrawer } from "./components/VmSnapshotsDrawer";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { RealtimeProvider, useRealtime } from "./context/RealtimeContext";
import { UiConfigProvider, useUiConfig } from "./context/UiConfigContext";
import { useAppUpdate } from "./hooks/useAppUpdate";
import { ContainersPage } from "./pages/ContainersPage";
import { ContainerUpdatesPage } from "./pages/ContainerUpdatesPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StoragePage } from "./pages/StoragePage";
import { VmsPage } from "./pages/VmsPage";
import { WorkflowsPage } from "./pages/WorkflowsPage";
import type { ContainerInfo, NavSectionId, VmInfo } from "./types";

type NavTab = "dashboard" | "vms" | "containers" | "updates" | "workflows" | "storage" | "settings";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function parseStandaloneConsoleRoute(): { vmId: string; proto: ConsoleTab | null } | null {
  if (typeof window === "undefined") return null;
  const m = window.location.pathname.match(/^\/console\/([^/]+)\/?$/);
  if (!m) return null;
  const vmId = decodeURIComponent(m[1]);
  const protoParam = new URLSearchParams(window.location.search).get("proto");
  const proto: ConsoleTab | null =
    protoParam === "vnc" || protoParam === "spice" || protoParam === "serial" ? protoParam : null;
  return { vmId, proto };
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || "Erreur inattendue d'affichage." };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-[100dvh] flex-col items-center justify-center bg-[#151515] p-6 text-center text-slate-200 gap-4">
          <img src="/icon-192.png" alt="IronDock" className="h-12 w-12 rounded-xl" />
          <div className="space-y-1 max-w-md">
            <h1 className="text-base font-bold text-white">Une erreur d&apos;affichage est survenue</h1>
            <p className="text-xs text-slate-400 font-mono break-all">{this.state.message}</p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-pf-blue px-4 py-2 text-xs font-semibold text-white hover:bg-pf-blue-hover"
          >
            Recharger IronDock
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const Shell: React.FC = () => {
  const { user, loading, canOperate, logout } = useAuth();
  const { connected, host, vms, containers, alerts } = useRealtime();
  const { effectiveConfig, activeTheme, darkMode, setDarkMode, showMatrixRain } = useUiConfig();
  const {
    updateAvailable,
    currentBuildId,
    latestBuildId,
    checking: checkingUpdate,
    applying: applyingUpdate,
    checkFeedback,
    checkForUpdate,
    applyUpdate,
    dismissUpdate,
  } = useAppUpdate();

  const [tab, setTab] = useState<NavTab>("dashboard");
  const [settingsSection, setSettingsSection] = useState<"appearance" | "ntfy" | "telemetry" | "auth">("appearance");
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeConsoleVm, setActiveConsoleVm] = useState<VmInfo | null>(null);
  const [activeSnapshotsVm, setActiveSnapshotsVm] = useState<VmInfo | null>(null);
  const [activeLogsContainer, setActiveLogsContainer] = useState<ContainerInfo | null>(null);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  // Dedicated standalone per-VM Console WebApp route (/console/<vm_id>?proto=vnc|spice|serial)
  const [standaloneRoute, setStandaloneRoute] = useState<{ vmId: string; proto: ConsoleTab | null } | null>(() =>
    parseStandaloneConsoleRoute()
  );
  const [standaloneVm, setStandaloneVm] = useState<VmInfo | null>(null);
  const [standaloneVmError, setStandaloneVmError] = useState<string | null>(null);

  const mods = effectiveConfig.modules;
  const storageModuleEnabled = mods.smart || mods.storage_mounts || mods.tmpfs;

  // Listen for browser back/forward navigation on /console/<vm_id>
  useEffect(() => {
    const onPopState = () => setStandaloneRoute(parseStandaloneConsoleRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Load target VM in standalone console WebApp mode & bind dynamic per-VM PWA manifest + iOS title
  useEffect(() => {
    if (!standaloneRoute || !user) {
      setStandaloneVm(null);
      setStandaloneVmError(null);
      return;
    }

    const fromRealtime = vms?.items.find((v) => v.id === standaloneRoute.vmId || v.name === standaloneRoute.vmId);
    if (fromRealtime) {
      setStandaloneVm(fromRealtime);
      setStandaloneVmError(null);
    } else {
      let cancelled = false;
      api
        .getVm(standaloneRoute.vmId)
        .then((vm) => {
          if (!cancelled) {
            setStandaloneVm(vm);
            setStandaloneVmError(null);
          }
        })
        .catch((err: any) => {
          if (!cancelled) {
            setStandaloneVmError(err?.message || "Machine virtuelle introuvable.");
          }
        });
      return () => {
        cancelled = true;
      };
    }
  }, [standaloneRoute, user, vms]);

  useEffect(() => {
    const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const iosTitleMeta = document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-title"]');

    if (standaloneRoute) {
      const vmTitle = standaloneVm?.name || standaloneRoute.vmId;
      const proto = standaloneRoute.proto || (standaloneVm?.console.vnc_available ? "vnc" : standaloneVm?.console.spice_available ? "spice" : "serial");
      document.title = `${vmTitle} — IronDock Console`;
      if (iosTitleMeta) iosTitleMeta.content = vmTitle;
      if (manifestLink) {
        manifestLink.crossOrigin = "use-credentials";
        manifestLink.href = `/api/v1/vms/${encodeURIComponent(standaloneRoute.vmId)}/manifest.webmanifest?proto=${proto}`;
      }
    } else {
      document.title = "IronDock - Unified Linux Host Control Plane";
      if (iosTitleMeta) iosTitleMeta.content = "IronDock";
      if (manifestLink) {
        manifestLink.removeAttribute("crossorigin");
        manifestLink.href = "/manifest.webmanifest";
      }
    }
  }, [standaloneRoute, standaloneVm]);

  const exitStandaloneConsole = () => {
    window.history.pushState({}, "", "/");
    setStandaloneRoute(null);
    setStandaloneVm(null);
    setTab("vms");
  };

  // Redirect back to dashboard if currently viewed module was disabled
  useEffect(() => {
    if (tab === "vms" && !mods.vms) setTab("dashboard");
    else if (tab === "containers" && !mods.docker) setTab("dashboard");
    else if (tab === "updates" && !mods.container_updates) setTab("dashboard");
    else if (tab === "workflows" && !mods.workflows) setTab("dashboard");
    else if (tab === "storage" && !storageModuleEnabled) setTab("dashboard");
  }, [tab, mods.vms, mods.docker, mods.container_updates, mods.workflows, storageModuleEnabled]);

  // Capture PWA install prompt (Android Chrome / Desktop Chrome / Edge)
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  // Global keyboard shortcut Ctrl+K / Cmd+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") {
      setInstallPrompt(null);
    }
  };

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#151515] text-sm text-slate-300">
        Initialisation de IronDock...
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  // Standalone full-screen VM Console WebApp (/console/<vm_id>?proto=vnc|spice|serial)
  if (standaloneRoute) {
    if (standaloneVmError) {
      return (
        <div className="flex h-[100dvh] flex-col items-center justify-center bg-[#111418] p-6 text-center text-slate-200 space-y-4">
          <Monitor className="h-10 w-10 text-amber-400" />
          <div className="space-y-1">
            <h1 className="text-base font-bold text-white">Console VM introuvable</h1>
            <p className="text-xs text-slate-400">{standaloneVmError}</p>
          </div>
          <button
            onClick={exitStandaloneConsole}
            className="rounded bg-pf-blue px-4 py-2 text-xs font-semibold text-white hover:bg-pf-blue-hover"
          >
            Retourner sur IronDock
          </button>
        </div>
      );
    }

    if (!standaloneVm) {
      return (
        <div className="flex h-[100dvh] flex-col items-center justify-center bg-[#111418] text-xs text-slate-300 gap-3">
          <RefreshCw className="h-6 w-6 animate-spin text-pf-blue-light" />
          <span>Chargement de la console dédiée...</span>
        </div>
      );
    }

    return (
      <VmConsoleDrawer
        vm={standaloneVm}
        standalone={true}
        initialProtocol={standaloneRoute.proto}
        installPrompt={installPrompt}
        onInstallPwa={handleInstallPwa}
        onClose={exitStandaloneConsole}
      />
    );
  }

  const navDefs: Record<
    NavSectionId,
    { id: NavTab; label: string; shortLabel: string; icon: React.ReactNode; badge?: string; enabled: boolean }
  > = {
    dashboard: {
      id: "dashboard",
      label: "Vue d'ensemble",
      shortLabel: "Accueil",
      icon: <LayoutDashboard className="h-4 w-4" />,
      enabled: true,
    },
    vms: {
      id: "vms",
      label: "Machines Virtuelles",
      shortLabel: "VMs",
      icon: <Monitor className="h-4 w-4" />,
      badge: host ? `${host.counters.vms_up}/${host.counters.vms_total}` : undefined,
      enabled: mods.vms,
    },
    containers: {
      id: "containers",
      label: "Conteneurs Docker",
      shortLabel: "Docker",
      icon: <Box className="h-4 w-4" />,
      badge: host ? `${host.counters.containers_up}/${host.counters.containers_total}` : undefined,
      enabled: mods.docker,
    },
    updates: {
      id: "updates",
      label: "Mises à jour Docker",
      shortLabel: "MàJ",
      icon: <PackageCheck className="h-4 w-4" />,
      enabled: mods.container_updates,
    },
    workflows: {
      id: "workflows",
      label: "Workflows & NTFY",
      shortLabel: "Flows",
      icon: <Workflow className="h-4 w-4" />,
      enabled: mods.workflows,
    },
    storage: {
      id: "storage",
      label: "Stockage & SMART",
      shortLabel: "Disques",
      icon: <HardDrive className="h-4 w-4" />,
      enabled: storageModuleEnabled,
    },
  };

  const navItems: { id: NavTab; label: string; shortLabel: string; icon: React.ReactNode; badge?: string }[] = [
    ...effectiveConfig.nav_order
      .map((id) => navDefs[id])
      .filter((item) => item && item.enabled),
    {
      id: "settings" as NavTab,
      label: user.role === "admin" ? "Paramètres" : "Affichage & Thèmes",
      shortLabel: "Réglages",
      icon: <Settings className="h-4 w-4" />,
    },
  ];

  const selectTab = (next: NavTab, targetSettingsSection: "appearance" | "ntfy" | "telemetry" | "auth" = "appearance") => {
    if (next === "settings") {
      setSettingsSection(targetSettingsSection);
    }
    setTab(next);
    setMobileMenuOpen(false);
  };

  return (
    <div className="relative flex h-[100dvh] flex-col overflow-hidden bg-pf-surface dark:bg-pf-surface-dark">
      <ThemeBackdrop
        theme={activeTheme}
        showMatrixRain={showMatrixRain}
        animationsEnabled={effectiveConfig.matrix_rain_enabled}
      />
      {/* OpenShift-style Responsive Masthead (iOS safe-area aware) */}
      <header
        className="relative z-10 shrink-0 bg-pf-masthead text-white border-b border-slate-800"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="flex h-14 items-center justify-between gap-2 sm:gap-4 px-3 sm:px-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={() => {
              if (window.innerWidth < 1024) {
                setMobileMenuOpen((v) => !v);
              } else {
                setDesktopSidebarOpen((s) => !s);
              }
            }}
            className="rounded p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Afficher ou masquer le menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            {activeTheme && (activeTheme.emblem_asset || (activeTheme.emblem_preset && activeTheme.emblem_preset !== "none")) ? (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-white/10 ring-1 ring-white/15 overflow-hidden p-0.5">
                <ThemeEmblem theme={activeTheme} className="h-6 w-6" />
              </div>
            ) : (
              <img
                src="/icon-192.png"
                alt="IronDock"
                className="h-8 w-8 shrink-0 rounded-lg object-cover shadow-sm"
                draggable={false}
              />
            )}
            <div className="leading-tight flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold tracking-tight truncate">IronDock</span>
              <span className="hidden lg:inline text-xs font-medium text-slate-300 truncate">
                - Unified Linux Host Control Plane
              </span>
            </div>
          </div>
        </div>

        {/* Global Search Trigger (full bar on md+, compact button on mobile) */}
        <button
          onClick={() => setSearchOpen(true)}
          className="hidden md:flex w-full max-w-md items-center justify-between gap-2 rounded border border-slate-700 bg-[#212427] px-3 py-1.5 text-xs text-slate-400 hover:border-slate-500 hover:text-slate-200 transition"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" />
            Rechercher VM, conteneur, image, tag, UP/DOWN...
          </span>
          <kbd className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            Ctrl+K
          </kbd>
        </button>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <button
            onClick={() => setSearchOpen(true)}
            className="md:hidden rounded p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Rechercher"
          >
            <Search className="h-4 w-4" />
          </button>

          {installPrompt && (
            <button
              onClick={handleInstallPwa}
              className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover transition"
              title="Installer IronDock comme application web (PWA)"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Installer l&apos;app</span>
            </button>
          )}

          <div
            title={connected ? "Flux temps réel WebSocket actif" : "Reconnexion WebSocket..."}
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ${
              connected ? "bg-emerald-950/80 text-emerald-300" : "bg-amber-950/80 text-amber-300"
            }`}
          >
            {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span className="hidden xl:inline">{connected ? "Temps réel" : "Hors ligne"}</span>
          </div>

          <button
            onClick={() => selectTab("settings")}
            className="rounded p-2 text-slate-300 hover:bg-slate-800 hover:text-pf-blue-light"
            title="Thèmes, formes, ordre d'affichage et modules"
          >
            <Palette className="h-4 w-4" />
          </button>

          {effectiveConfig.theme_id === "default" && (
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="rounded p-2 text-slate-300 hover:bg-slate-800 hover:text-white"
              title={darkMode ? "Mode clair" : "Mode sombre"}
            >
              {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          )}

          <div className="hidden sm:flex flex-col text-right leading-tight">
            <span className="text-xs font-semibold text-white max-w-[140px] truncate">{user.display_name}</span>
            <span className="text-[10px] uppercase tracking-wider text-pf-blue-light">{user.role}</span>
          </div>

          <button
            onClick={logout}
            className="rounded p-2 text-slate-300 hover:bg-slate-800 hover:text-red-400"
            title="Se déconnecter"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
        </div>
      </header>

      {/* PWA / WebApp New Version Update Banner */}
      {updateAvailable && (
        <div
          role="status"
          className="shrink-0 bg-pf-blue text-white px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm"
        >
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className={`h-4 w-4 shrink-0 ${applyingUpdate ? "animate-spin" : ""}`} />
            <span className="font-medium">
              Une nouvelle version d&apos;IronDock est disponible
              {latestBuildId ? ` (${latestBuildId})` : ""}.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={applyUpdate}
              disabled={applyingUpdate}
              className="rounded bg-white px-2.5 py-1 text-xs font-bold text-pf-blue hover:bg-blue-50 disabled:opacity-60 transition"
            >
              {applyingUpdate ? "Mise à jour..." : "Mettre à jour maintenant"}
            </button>
            <button
              onClick={dismissUpdate}
              aria-label="Fermer la notification de mise à jour"
              className="rounded p-1 text-blue-100 hover:bg-white/15 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Body: Desktop Sidebar + Mobile Slide-over Drawer + Main Workspace */}
      <div className="relative z-10 flex flex-1 overflow-hidden">
        {/* Desktop Sidebar */}
        {desktopSidebarOpen && (
          <aside className="hidden lg:flex w-60 shrink-0 bg-pf-sidebar text-slate-200 border-r border-slate-800 flex-col justify-between overflow-y-auto">
            <nav className="py-3 space-y-0.5">
              <div className="px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Infrastructure
              </div>
              {navItems.map((item) => {
                const active = tab === item.id;
                const isControlPlane = effectiveConfig.layout_preset === "control_plane";
                return (
                  <button
                    key={item.id}
                    onClick={() => selectTab(item.id)}
                    className={
                      isControlPlane
                        ? `mx-2 w-[calc(100%-1rem)] flex items-center justify-between rounded-lg px-3 py-2.5 text-xs font-medium transition ${
                            active
                              ? "bg-slate-800/90 text-white shadow-sm ring-1 ring-slate-700/80"
                              : "text-slate-300 hover:bg-pf-sidebar-hover hover:text-white"
                          }`
                        : `w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium transition border-l-4 ${
                            active
                              ? "border-pf-blue-light bg-[#2b2f33] text-white"
                              : "border-transparent text-slate-300 hover:bg-pf-sidebar-hover hover:text-white"
                          }`
                    }
                  >
                    <span className="flex items-center gap-2.5">
                      {item.icon}
                      {item.label}
                    </span>
                    {item.badge && (
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="border-t border-slate-800 p-4 text-[11px] text-slate-400 space-y-2">
              {(() => {
                const crit = alerts.filter((a) => a.severity === "critical").length;
                const warn = alerts.filter((a) => a.severity === "warning").length;
                const healthPct = Math.max(40, 100 - crit * 20 - warn * 6);
                return (
                  <div className="flex items-center justify-between gap-2 rounded bg-slate-800/70 px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-slate-300">System Health</span>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                        healthPct >= 90
                          ? "bg-emerald-500/20 text-emerald-300"
                          : healthPct >= 70
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-red-500/20 text-red-300"
                      }`}
                    >
                      {healthPct}%
                    </span>
                  </div>
                );
              })()}
              <div className="font-semibold text-slate-300 truncate">{host?.hostname || "Hôte local"}</div>
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[10px]">
                  {currentBuildId ? `v${currentBuildId}` : "IronDock • PWA"}
                </span>
                <button
                  onClick={() => checkForUpdate(false)}
                  disabled={checkingUpdate}
                  title="Vérifier si une nouvelle version de la WebApp est disponible"
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${checkingUpdate ? "animate-spin" : ""}`} />
                  {checkFeedback || "MàJ"}
                </button>
              </div>
            </div>
          </aside>
        )}

        {/* Mobile Slide-Over Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
            <aside className="relative z-10 flex w-72 max-w-[82vw] flex-col justify-between bg-pf-sidebar text-slate-200 shadow-2xl">
              <div style={{ paddingTop: "env(safe-area-inset-top)" }}>
                <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
                  <div className="flex items-center gap-2 font-bold text-white text-sm">
                    <img src="/icon-192.png" alt="IronDock" className="h-6 w-6 rounded object-cover" draggable={false} />
                    IronDock
                  </div>
                  <button
                    onClick={() => setMobileMenuOpen(false)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <nav className="py-3 space-y-1">
                  {navItems.map((item) => {
                    const active = tab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => selectTab(item.id)}
                        className={`w-full flex items-center justify-between px-4 py-3 text-sm font-medium border-l-4 ${
                          active
                            ? "border-pf-blue-light bg-[#2b2f33] text-white"
                            : "border-transparent text-slate-300 hover:bg-pf-sidebar-hover"
                        }`}
                      >
                        <span className="flex items-center gap-3">
                          {item.icon}
                          {item.label}
                        </span>
                        {item.badge && (
                          <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </nav>
              </div>
              <div className="border-t border-slate-800 p-4 text-xs text-slate-400 space-y-1.5">
                <div className="font-semibold text-white">{user.display_name}</div>
                <div className="uppercase text-[10px] text-pf-blue-light">{user.role}</div>
                <div className="text-[11px] pt-1 truncate">{host?.hostname || "Hôte local"}</div>
                <button
                  onClick={() => checkForUpdate(false)}
                  disabled={checkingUpdate}
                  className="mt-1 inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                  {checkFeedback || "Vérifier les mises à jour"}
                </button>
              </div>
            </aside>
          </div>
        )}

        <main className="flex-1 overflow-y-auto p-3 sm:p-5 pb-20 lg:pb-5">
          {tab === "dashboard" && (
            <DashboardPage
              onNavigate={selectTab}
              onOpenVmConsole={(vm) => setActiveConsoleVm(vm)}
              onOpenVmSnapshots={(vm) => setActiveSnapshotsVm(vm)}
              onOpenContainerLogs={(c) => setActiveLogsContainer(c)}
            />
          )}
          {tab === "vms" && mods.vms && (
            <VmsPage
              onOpenConsole={(vm) => setActiveConsoleVm(vm)}
              onOpenSnapshots={(vm) => setActiveSnapshotsVm(vm)}
            />
          )}
          {tab === "containers" && mods.docker && <ContainersPage onOpenLogs={(c) => setActiveLogsContainer(c)} />}
          {tab === "updates" && mods.container_updates && <ContainerUpdatesPage />}
          {tab === "workflows" && mods.workflows && <WorkflowsPage onOpenSettings={() => selectTab("settings", "ntfy")} />}
          {tab === "storage" && storageModuleEnabled && <StoragePage />}
          {tab === "settings" && <SettingsPage initialSection={settingsSection} />}
        </main>
      </div>

      {/* Smartphone Bottom Navigation Bar (< lg) */}
      <nav
        aria-label="Navigation mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 flex items-center justify-around border-t border-slate-700 bg-pf-masthead/95 backdrop-blur-sm px-1 py-1.5 text-slate-300"
        style={{ paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))" }}
      >
        {navItems.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => selectTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 rounded px-2.5 py-1 text-[10px] font-medium min-w-[60px] transition ${
                active ? "text-pf-blue-light font-semibold" : "text-slate-400 hover:text-white"
              }`}
            >
              {item.icon}
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          onClick={() => setSearchOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 rounded px-2.5 py-1 text-[10px] font-medium min-w-[60px] text-slate-400 hover:text-white"
        >
          <Search className="h-4 w-4" />
          <span>Chercher</span>
        </button>
      </nav>

      {/* Overlays */}
      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        vms={mods.vms ? vms?.items || [] : []}
        containers={mods.docker ? containers?.items || [] : []}
        canOperate={canOperate}
        onSelectVm={() => selectTab("vms")}
        onOpenVmConsole={(vm) => setActiveConsoleVm(vm)}
        onSelectContainer={() => selectTab("containers")}
        onOpenContainerLogs={(c) => setActiveLogsContainer(c)}
      />

      <VmConsoleDrawer
        vm={activeConsoleVm}
        installPrompt={installPrompt}
        onInstallPwa={handleInstallPwa}
        onClose={() => setActiveConsoleVm(null)}
      />
      <VmSnapshotsDrawer vm={activeSnapshotsVm} onClose={() => setActiveSnapshotsVm(null)} />
      <ContainerLogsDrawer container={activeLogsContainer} onClose={() => setActiveLogsContainer(null)} />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AppErrorBoundary>
      <AuthProvider>
        <UiConfigProvider>
          <RealtimeProvider>
            <Shell />
          </RealtimeProvider>
        </UiConfigProvider>
      </AuthProvider>
    </AppErrorBoundary>
  );
};

export default App;
