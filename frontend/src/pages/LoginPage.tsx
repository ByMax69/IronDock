import React, { useEffect, useState } from "react";
import { AlertCircle, KeyRound, Lock, Server, Shield, Terminal, User } from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { AuthMethod, AuthProviders } from "../types";

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const [providers, setProviders] = useState<AuthProviders>({
    local_enabled: true,
    linux_enabled: false,
    keycloak_enabled: false,
    keycloak_display_name: "Keycloak SSO",
    default_method: "local",
    mock_mode: false,
  });
  const [authMethod, setAuthMethod] = useState<AuthMethod>("local");
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authErr = params.get("auth_error");
    if (authErr) {
      setError(authErr);
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    api
      .getAuthProviders()
      .then((p) => {
        setProviders(p);
        setAuthMethod(p.default_method);
        if (!p.local_enabled && p.linux_enabled) {
          setUsername("");
        }
      })
      .catch(() => {
        // fallback to default local auth
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password, authMethod);
    } catch (err: any) {
      setError(err?.message || "Échec de l'authentification.");
    } finally {
      setSubmitting(false);
    }
  };

  const showPasswordForm = providers.local_enabled || providers.linux_enabled;
  const showMethodTabs = providers.local_enabled && providers.linux_enabled;

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#151515] px-4 py-8">
      <div className="w-full max-w-md rounded-md border border-slate-700 bg-[#212427] p-6 sm:p-8 shadow-2xl text-slate-100">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded bg-pf-blue text-white">
            <Server className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white">
              IronDock - Unified Linux Host Control Plane
            </h1>
            <p className="text-xs text-slate-400">Linux Host • KVM / libvirt • Docker</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded border border-red-800 bg-red-950/60 px-3 py-2.5 text-xs text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Auth Method Selector (Local vs Native Linux OS) */}
        {showMethodTabs && (
          <div className="mb-4 grid grid-cols-2 gap-1.5 rounded bg-[#15181c] p-1 border border-slate-700 text-xs">
            <button
              type="button"
              onClick={() => {
                setAuthMethod("local");
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded py-2 font-semibold transition ${
                authMethod === "local"
                  ? "bg-pf-blue text-white"
                  : "text-slate-300 hover:text-white hover:bg-slate-800"
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Compte Local
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMethod("linux");
                setError(null);
                if (username === "admin") setUsername("");
              }}
              className={`flex items-center justify-center gap-1.5 rounded py-2 font-semibold transition ${
                authMethod === "linux"
                  ? "bg-pf-blue text-white"
                  : "text-slate-300 hover:text-white hover:bg-slate-800"
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              Utilisateur Linux (OS)
            </button>
          </div>
        )}

        {showPasswordForm && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="username" className="block text-xs font-medium text-slate-300 mb-1">
                {authMethod === "linux" ? "Compte système Linux (PAM / shadow)" : "Nom d'utilisateur"}
              </label>
              <input
                id="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={authMethod === "linux" ? "ex: maximilien" : "admin"}
                className="w-full rounded border border-slate-600 bg-[#15181c] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="password" className="block text-xs font-medium text-slate-300 mb-1">
                Mot de passe
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded border border-slate-600 bg-[#15181c] px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded bg-pf-blue px-4 py-2.5 text-sm font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-60 transition"
            >
              <Lock className="h-4 w-4" />
              {submitting
                ? "Connexion en cours..."
                : authMethod === "linux"
                ? "Se connecter avec le compte Linux"
                : "Se connecter"}
            </button>
          </form>
        )}

        {!showPasswordForm && !providers.keycloak_enabled && (
          <div className="rounded border border-amber-700 bg-amber-950/50 p-3 text-xs text-amber-200">
            Aucun fournisseur d&apos;authentification actif. Vérifiez `AUTH_METHODS` dans la configuration.
          </div>
        )}

        {/* Keycloak SSO (OIDC + PKCE) */}
        {providers.keycloak_enabled && (
          <div className={showPasswordForm ? "mt-5 pt-5 border-t border-slate-700" : ""}>
            <a
              href="/api/v1/auth/keycloak/login"
              className="w-full inline-flex items-center justify-center gap-2 rounded border border-pf-blue-light/60 bg-pf-blue/15 px-4 py-2.5 text-sm font-semibold text-blue-200 hover:bg-pf-blue hover:text-white transition"
            >
              <KeyRound className="h-4 w-4" />
              Se connecter avec {providers.keycloak_display_name}
            </a>
          </div>
        )}

        <div className="mt-6 border-t border-slate-700 pt-4 text-[11px] text-slate-400 flex items-center gap-2">
          <Shield className="h-4 w-4 text-slate-500 shrink-0" />
          <span>
            JWT HttpOnly + CSRF + RBAC (admin / operator / viewer)
            {providers.linux_enabled ? " • Linux OS" : ""}
            {providers.keycloak_enabled ? " • OIDC PKCE" : ""}
          </span>
        </div>
      </div>
    </div>
  );
};
