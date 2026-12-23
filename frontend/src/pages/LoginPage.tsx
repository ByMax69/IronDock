import React, { useState } from "react";
import { AlertCircle, Lock, Server, Shield } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password);
    } catch (err: any) {
      setError(err?.message || "Échec de l'authentification.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#151515] px-4">
      <div className="w-full max-w-md rounded-md border border-slate-700 bg-[#212427] p-8 shadow-2xl text-slate-100">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded bg-pf-blue text-white">
            <Server className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-white">IronDock - Unified Linux Host Control Plane</h1>
            <p className="text-xs text-slate-400">Linux Host • KVM / libvirt • Docker</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded border border-red-800 bg-red-950/60 px-3 py-2.5 text-xs text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="username" className="block text-xs font-medium text-slate-300 mb-1">
              Nom d&apos;utilisateur
            </label>
            <input
              id="username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded border border-slate-600 bg-[#15181c] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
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
              className="w-full rounded border border-slate-600 bg-[#15181c] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 rounded bg-pf-blue px-4 py-2.5 text-sm font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-60 transition"
          >
            <Lock className="h-4 w-4" />
            {submitting ? "Connexion en cours..." : "Se connecter"}
          </button>
        </form>

        <div className="mt-6 border-t border-slate-700 pt-4 text-[11px] text-slate-400 flex items-center gap-2">
          <Shield className="h-4 w-4 text-slate-500 shrink-0" />
          <span>Session JWT sécurisée • Contrôle d&apos;accès par rôles (admin / operator / viewer)</span>
        </div>
      </div>
    </div>
  );
};
