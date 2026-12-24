import React, { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Pause, Play, Search, Terminal, X } from "lucide-react";
import { api } from "../api/client";
import type { ContainerInfo } from "../types";
import { StatusBadge } from "./StatusBadge";

interface ContainerLogsDrawerProps {
  container: ContainerInfo | null;
  onClose: () => void;
}

export const ContainerLogsDrawer: React.FC<ContainerLogsDrawerProps> = ({ container, onClose }) => {
  const [lines, setLines] = useState<string[]>([]);
  const [streaming, setStreaming] = useState(true);
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!container) return;
    setLines([]);
    setError(null);
    let eventSource: EventSource | null = null;
    let cancelled = false;

    const start = async () => {
      try {
        if (!streaming) {
          const snapshot = await api.getContainerLogs(container.id, 300);
          if (!cancelled) setLines(snapshot.lines);
          return;
        }
        const { ticket } = await api.createWsTicket();
        if (cancelled) return;
        const url = `/api/v1/containers/${encodeURIComponent(container.id)}/logs/stream?tail=150&ticket=${encodeURIComponent(ticket)}`;
        eventSource = new EventSource(url, { withCredentials: true });
        eventSource.onmessage = (ev) => {
          try {
            const parsed = JSON.parse(ev.data);
            if (typeof parsed.line === "string") {
              setLines((prev) => [...prev.slice(-1000), parsed.line]);
            }
          } catch {
            // ignore
          }
        };
        eventSource.onerror = () => {
          eventSource?.close();
          if (!cancelled) {
            api
              .getContainerLogs(container.id, 200)
              .then((snap) => setLines(snap.lines))
              .catch((e) => setError(e.message));
          }
        };
      } catch (e: any) {
        if (!cancelled) setError(e?.message || "Impossible de charger les logs.");
      }
    };

    start();
    return () => {
      cancelled = true;
      eventSource?.close();
    };
  }, [container?.id, streaming]);

  useEffect(() => {
    if (streaming) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [lines, streaming]);

  const filteredLines = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return lines;
    return lines.filter((l) => l.toLowerCase().includes(q));
  }, [lines, filter]);

  if (!container) return null;

  const handleCopy = () => {
    navigator.clipboard?.writeText(filteredLines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-4xl flex-col bg-[#15181c] text-slate-100 border-l border-slate-700 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 bg-pf-masthead px-4 pb-3"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Terminal className="h-5 w-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">Logs — {container.name}</h2>
                <StatusBadge status={container.status} />
              </div>
              <p className="text-xs font-mono text-slate-400 truncate">
                {container.short_id} • {container.image}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filtrer les logs..."
                className="rounded border border-slate-600 bg-slate-900 pl-8 pr-2.5 py-1 text-xs text-slate-100 placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
              />
            </div>

            <button
              onClick={() => setStreaming((s) => !s)}
              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium ${
                streaming
                  ? "border-emerald-600 bg-emerald-950/60 text-emerald-300"
                  : "border-slate-600 bg-slate-800 text-slate-300"
              }`}
            >
              {streaming ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {streaming ? "Suivi actif" : "En pause"}
            </button>

            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Copy className="h-3.5 w-3.5" />
              {copied ? "Copié !" : "Copier"}
            </button>

            <button
              onClick={onClose}
              className="rounded border border-slate-600 bg-slate-800 p-1 text-slate-200 hover:bg-red-700"
              aria-label="Fermer les logs"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-[#0f1115] p-4 font-mono text-xs leading-5 text-slate-200">
          {error && <div className="mb-3 rounded bg-red-950/70 border border-red-800 px-3 py-2 text-red-300">{error}</div>}
          {filteredLines.length === 0 ? (
            <div className="text-slate-500">Aucune ligne de log à afficher.</div>
          ) : (
            filteredLines.map((line, i) => (
              <div key={i} className="whitespace-pre-wrap break-all hover:bg-slate-800/40 px-1 rounded">
                <span className="select-none text-slate-600 mr-3">{String(i + 1).padStart(4, " ")}</span>
                {line}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </div>
    </div>
  );
};
