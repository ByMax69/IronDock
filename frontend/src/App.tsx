import React, { useEffect, useState } from "react";
import {
  Box,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Search,
  Server,
  Sun,
  Wifi,
  WifiOff,
} from "lucide-react";
import { ContainerLogsDrawer } from "./components/ContainerLogsDrawer";
import { GlobalSearchModal } from "./components/GlobalSearchModal";
import { VmConsoleDrawer } from "./components/VmConsoleDrawer";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { RealtimeProvider, useRealtime } from "./context/RealtimeContext";
import { ContainersPage } from "./pages/ContainersPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { StoragePage } from "./pages/StoragePage";
import { VmsPage } from "./pages/VmsPage";
import type { ContainerInfo, VmInfo } from "./types";

type NavTab = "dashboard" | "vms" | "containers" | "storage";

const Shell: React.FC = () => {
  const { user, loading, canOperate, logout } = useAuth();
  const { connected, host, vms, containers } = useRealtime();

  const [tab, setTab] = useState<NavTab>("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem("irondock_theme") === "dark");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeConsoleVm, setActiveConsoleVm] = useState<VmInfo | null>(null);
  const [activeLogsContainer, setActiveLogsContainer] = useState<ContainerInfo | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    localStorage.setItem("irondock_theme", darkMode ? "dark" : "light");
  }, [darkMode]);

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

  const navItems: { id: NavTab; label: string; icon: React.ReactNode; badge?: string }[] = [
    { id: "dashboard", label: "Vue d'ensemble", icon: <LayoutDashboard className="h-4 w-4" /> },
    {
      id: "vms",
      label: "Machines Virtuelles",
      icon: <Monitor className="h-4 w-4" />,
      badge: host ? `${host.counters.vms_up}/${host.counters.vms_total}` : undefined,
    },
    {
      id: "containers",
      label: "Conteneurs Docker",
      icon: <Box className="h-4 w-4" />,
      badge: host ? `${host.counters.containers_up}/${host.counters.containers_total}` : undefined,
    },
    { id: "storage", label: "Stockage & SMART", icon: <HardDrive className="h-4 w-4" /> },
  ];

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-pf-surface dark:bg-pf-surface-dark">
      {/* OpenShift-style Masthead */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 bg-pf-masthead px-4 text-white border-b border-slate-800">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setSidebarOpen((s) => !s)}
            className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Afficher ou masquer le menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded bg-pf-blue text-white">
              <Server className="h-4 w-4" />
            </div>
            <div className="leading-tight flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight">IronDock</span>
              <span className="hidden lg:inline text-xs font-medium text-slate-300">
                - Unified Linux Host Control Plane
              </span>
            </div>
          </div>
        </div>

        {/* Global Search Trigger */}
        <button
          onClick={() => setSearchOpen(true)}
          className="flex w-full max-w-md items-center justify-between gap-2 rounded border border-slate-700 bg-[#212427] px-3 py-1.5 text-xs text-slate-400 hover:border-slate-500 hover:text-slate-200 transition"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" />
            Rechercher VM, conteneur, image, tag, UP/DOWN...
          </span>
          <kbd className="hidden sm:inline rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            Ctrl+K
          </kbd>
        </button>

        {/* Right Controls */}
        <div className="flex items-center gap-3">
          <div
            title={connected ? "Flux temps réel WebSocket actif" : "Reconnexion WebSocket..."}
            className={`hidden md:inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
              connected ? "bg-emerald-950/80 text-emerald-300" : "bg-amber-950/80 text-amber-300"
            }`}
          >
            {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {connected ? "Temps réel" : "Hors ligne"}
          </div>

          <button
            onClick={() => setDarkMode((d) => !d)}
            className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            title={darkMode ? "Mode clair" : "Mode sombre"}
          >
            {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <div className="hidden sm:flex flex-col text-right leading-tight">
            <span className="text-xs font-semibold text-white">{user.display_name}</span>
            <span className="text-[10px] uppercase tracking-wider text-pf-blue-light">{user.role}</span>
          </div>

          <button
            onClick={logout}
            className="rounded p-1.5 text-slate-300 hover:bg-slate-800 hover:text-red-400"
            title="Se déconnecter"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Body: Left Sidebar + Main Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {sidebarOpen && (
          <aside className="w-60 shrink-0 bg-pf-sidebar text-slate-200 border-r border-slate-800 flex flex-col justify-between overflow-y-auto">
            <nav className="py-3 space-y-0.5">
              <div className="px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
                Infrastructure
              </div>
              {navItems.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setTab(item.id)}
                    className={`w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium transition border-l-4 ${
                      active
                        ? "border-pf-blue-light bg-[#2b2f33] text-white"
                        : "border-transparent text-slate-300 hover:bg-pf-sidebar-hover hover:text-white"
                    }`}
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

            <div className="border-t border-slate-800 p-4 text-[11px] text-slate-400 space-y-1">
              <div className="font-semibold text-slate-300 truncate">{host?.hostname || "Hôte local"}</div>
              <div>IronDock v1.0.0</div>
            </div>
          </aside>
        )}

        <main className="flex-1 overflow-y-auto p-5">
          {tab === "dashboard" && <DashboardPage onNavigate={setTab} />}
          {tab === "vms" && <VmsPage onOpenConsole={(vm) => setActiveConsoleVm(vm)} />}
          {tab === "containers" && <ContainersPage onOpenLogs={(c) => setActiveLogsContainer(c)} />}
          {tab === "storage" && <StoragePage />}
        </main>
      </div>

      {/* Overlays: Unified Global Search, Integrated VM Console, Docker Live Logs */}
      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        vms={vms?.items || []}
        containers={containers?.items || []}
        canOperate={canOperate}
        onSelectVm={() => setTab("vms")}
        onOpenVmConsole={(vm) => setActiveConsoleVm(vm)}
        onSelectContainer={() => setTab("containers")}
        onOpenContainerLogs={(c) => setActiveLogsContainer(c)}
      />

      <VmConsoleDrawer vm={activeConsoleVm} onClose={() => setActiveConsoleVm(null)} />
      <ContainerLogsDrawer container={activeLogsContainer} onClose={() => setActiveLogsContainer(null)} />
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <RealtimeProvider>
        <Shell />
      </RealtimeProvider>
    </AuthProvider>
  );
};

export default App;
