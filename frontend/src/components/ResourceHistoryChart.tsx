import React, { useEffect, useMemo, useState } from "react";
import { Activity, Check, Clock, Cpu, MemoryStick } from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { HostSummary, NetworkWindow, ResourceHistoryPoint, ResourceHistoryResponse } from "../types";
import { formatBytes } from "../utils/format";

interface ResourceHistoryChartProps {
  host: HostSummary | null;
  defaultWindow?: NetworkWindow;
  compact?: boolean;
  title?: string;
  headerExtra?: React.ReactNode;
  className?: string;
}

const WINDOW_LABELS: { id: NetworkWindow; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "48h", label: "48h" },
  { id: "7d", label: "7j" },
  { id: "14d", label: "14j" },
  { id: "30d", label: "30j" },
];

function buildSmoothPath(coords: [number, number][]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
  let d = `M ${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i];
    const [x1, y1] = coords[i + 1];
    const mx = (x0 + x1) / 2;
    d += ` C ${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

export const ResourceHistoryChart: React.FC<ResourceHistoryChartProps> = ({
  host,
  defaultWindow = "24h",
  compact = false,
  title = "Host Performance (CPU & RAM)",
  headerExtra,
  className = "",
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [windowRange, setWindowRange] = useState<NetworkWindow>(defaultWindow);
  const [showCpu, setShowCpu] = useState(true);
  const [showRam, setShowRam] = useState(true);
  const [historyData, setHistoryData] = useState<ResourceHistoryResponse | null>(null);
  const [liveBuffer, setLiveBuffer] = useState<ResourceHistoryPoint[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [retentionDaysInput, setRetentionDaysInput] = useState<number>(1);
  const [savingRetention, setSavingRetention] = useState(false);
  const [retentionSaved, setRetentionSaved] = useState(false);

  useEffect(() => {
    if (historyData) {
      const days = historyData.retention_days ?? Math.max(1, Math.round((historyData.retention_hours || 24) / 24));
      setRetentionDaysInput(days);
    }
  }, [historyData?.retention_hours, historyData?.retention_days]);

  const handleSaveRetentionDays = async () => {
    if (!isAdmin) return;
    const days = Math.max(1, Math.min(30, Math.round(retentionDaysInput) || 1));
    setSavingRetention(true);
    try {
      const cur = await api.getTelemetrySettings();
      const updated = await api.updateTelemetrySettings({
        retention_hours: days * 24,
        retention_days: days,
        ram_only: cur.ram_only,
        flush_interval_minutes: cur.flush_interval_minutes,
        flush_on_shutdown: cur.flush_on_shutdown,
        upnp_enabled: cur.upnp_enabled,
        upnp_location_url: cur.upnp_location_url,
        sfr_box_enabled: cur.sfr_box_enabled,
        sfr_box_host: cur.sfr_box_host,
        sfr_box_username: cur.sfr_box_username,
      });
      setRetentionDaysInput(updated.retention_days ?? days);
      setHistoryData((prev) =>
        prev ? { ...prev, retention_hours: updated.retention_hours, retention_days: updated.retention_days ?? days } : prev
      );
      setRetentionSaved(true);
      window.setTimeout(() => setRetentionSaved(false), 1800);
    } catch {
      // ignore
    } finally {
      setSavingRetention(false);
    }
  };

  // Append incoming live host telemetry points into local live buffer
  useEffect(() => {
    if (!host) return;
    setLiveBuffer((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].timestamp === host.collected_at) {
        return prev;
      }
      const next = [
        ...prev,
        {
          timestamp: host.collected_at,
          cpu_percent: host.cpu_percent,
          cpu_peak_percent: host.cpu_percent,
          ram_percent: host.mem_percent,
          ram_peak_percent: host.mem_percent,
          ram_used_bytes: host.mem_used_bytes,
          ram_total_bytes: host.mem_total_bytes,
        },
      ];
      return next.slice(-60);
    });
  }, [host?.collected_at]);

  // Fetch backend history (live bootstrap or historical window 1h..7d)
  useEffect(() => {
    let cancelled = false;
    const fetchHistory = async () => {
      try {
        const res = await api.getResourcesHistory(windowRange);
        if (cancelled) return;
        setHistoryData(res);
        if (windowRange === "live" && res.points.length > 0) {
          setLiveBuffer((prev) => (prev.length >= res.points.length ? prev : res.points.slice(-60)));
        }
      } catch {
        // keep last snapshot
      }
    };
    fetchHistory();
    const timer = window.setInterval(fetchHistory, windowRange === "live" ? 15000 : 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [windowRange]);

  const points: ResourceHistoryPoint[] = useMemo(() => {
    if (windowRange === "live") {
      return liveBuffer.length > 0 ? liveBuffer : historyData?.points || [];
    }
    return historyData?.points || [];
  }, [windowRange, liveBuffer, historyData]);

  const summary = useMemo(() => {
    if (windowRange !== "live" && historyData?.summary) {
      return historyData.summary;
    }
    if (points.length === 0) {
      return {
        avg_cpu_percent: host?.cpu_percent ?? 0,
        peak_cpu_percent: host?.cpu_percent ?? 0,
        avg_ram_percent: host?.mem_percent ?? 0,
        peak_ram_percent: host?.mem_percent ?? 0,
        ram_total_bytes: host?.mem_total_bytes ?? 0,
      };
    }
    const n = points.length;
    return {
      avg_cpu_percent: Math.round((points.reduce((a, p) => a + p.cpu_percent, 0) / n) * 10) / 10,
      peak_cpu_percent: Math.round(Math.max(...points.map((p) => p.cpu_peak_percent ?? p.cpu_percent)) * 10) / 10,
      avg_ram_percent: Math.round((points.reduce((a, p) => a + p.ram_percent, 0) / n) * 10) / 10,
      peak_ram_percent: Math.round(Math.max(...points.map((p) => p.ram_peak_percent ?? p.ram_percent)) * 10) / 10,
      ram_total_bytes: points[points.length - 1]?.ram_total_bytes || host?.mem_total_bytes || 0,
    };
  }, [windowRange, historyData, points, host]);

  const width = 680;
  const height = compact ? 185 : 220;
  const padL = 36;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const { cpuCoords, ramCoords } = useMemo(() => {
    if (points.length === 0) return { cpuCoords: [] as [number, number][], ramCoords: [] as [number, number][] };
    const denom = Math.max(1, points.length - 1);
    const c: [number, number][] = [];
    const r: [number, number][] = [];
    points.forEach((p, idx) => {
      const x = padL + (idx / denom) * plotW;
      const yCpu = padT + plotH - (Math.max(0, Math.min(100, p.cpu_percent)) / 100) * plotH;
      const yRam = padT + plotH - (Math.max(0, Math.min(100, p.ram_percent)) / 100) * plotH;
      c.push([x, yCpu]);
      r.push([x, yRam]);
    });
    return { cpuCoords: c, ramCoords: r };
  }, [points, plotW, plotH]);

  const cpuPath = useMemo(() => buildSmoothPath(cpuCoords), [cpuCoords]);
  const ramPath = useMemo(() => buildSmoothPath(ramCoords), [ramCoords]);

  const cpuArea = useMemo(() => {
    if (cpuCoords.length < 2) return "";
    const first = cpuCoords[0];
    const last = cpuCoords[cpuCoords.length - 1];
    return `${cpuPath} L ${last[0].toFixed(1)},${(padT + plotH).toFixed(1)} L ${first[0].toFixed(1)},${(
      padT + plotH
    ).toFixed(1)} Z`;
  }, [cpuPath, cpuCoords, plotH]);

  const ramArea = useMemo(() => {
    if (ramCoords.length < 2) return "";
    const first = ramCoords[0];
    const last = ramCoords[ramCoords.length - 1];
    return `${ramPath} L ${last[0].toFixed(1)},${(padT + plotH).toFixed(1)} L ${first[0].toFixed(1)},${(
      padT + plotH
    ).toFixed(1)} Z`;
  }, [ramPath, ramCoords, plotH]);

  const updateIndexFromClientX = (clientX: number, rect: DOMRect) => {
    if (points.length < 2 || rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * width;
    const clamped = Math.max(padL, Math.min(width - padR, relX));
    const idx = Math.round(((clamped - padL) / plotW) * (points.length - 1));
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
  };

  const formatTs = (iso: string) => {
    try {
      const d = new Date(iso);
      if (windowRange === "48h" || windowRange === "7d" || windowRange === "14d" || windowRange === "30d") {
        return d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      }
      return d.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        second: windowRange === "live" ? "2-digit" : undefined,
      });
    } catch {
      return iso;
    }
  };

  const xTicks = useMemo(() => {
    if (points.length < 2) return [];
    const count = 5;
    const indices: number[] = [];
    for (let i = 0; i < count; i++) {
      indices.push(Math.round((i / (count - 1)) * (points.length - 1)));
    }
    const denom = Math.max(1, points.length - 1);
    return Array.from(new Set(indices)).map((idx) => ({
      x: padL + (idx / denom) * plotW,
      label: formatTs(points[idx].timestamp),
    }));
  }, [points, plotW, windowRange]);

  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const activeX =
    hoverIdx !== null && points.length > 1 ? padL + (hoverIdx / (points.length - 1)) * plotW : null;

  return (
    <div
      className={`rounded-xl border border-pf-border dark:border-slate-700/70 bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm flex flex-col justify-between gap-3 ${className}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="h-4 w-4 text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{title}</h3>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              {isAdmin ? (
                <span className="inline-flex items-center gap-1">
                  <span>Rétention :</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={retentionDaysInput}
                    onChange={(e) => setRetentionDaysInput(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSaveRetentionDays();
                      }
                    }}
                    aria-label="Durée de rétention en jours"
                    className="w-12 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:text-slate-100"
                  />
                  <span>j</span>
                  <button
                    type="button"
                    onClick={handleSaveRetentionDays}
                    disabled={savingRetention}
                    title="Appliquer la durée de rétention (en jours)"
                    className="inline-flex items-center gap-0.5 rounded border border-pf-blue/60 bg-pf-blue/10 px-1.5 py-0.5 text-[10px] font-semibold text-pf-blue dark:text-sky-300 hover:bg-pf-blue hover:text-white disabled:opacity-40 transition"
                  >
                    {retentionSaved ? <Check className="h-3 w-3 text-emerald-400" /> : "OK"}
                  </button>
                </span>
              ) : (
                <span>
                  Rétention : {historyData?.retention_days ?? Math.max(1, Math.round((historyData?.retention_hours ?? 24) / 24))} j
                </span>
              )}
              <span className="hidden sm:inline">• Glissez le doigt sur le graphe</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {headerExtra}

          {/* Series toggle pills */}
          <div className="inline-flex items-center gap-1 text-[11px]">
            <button
              type="button"
              onClick={() => setShowCpu((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition ${
                showCpu
                  ? "border-sky-500/60 bg-sky-500/15 text-sky-600 dark:text-sky-300"
                  : "border-slate-300 dark:border-slate-700 text-slate-400 opacity-60"
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-sky-400" />
              CPU
            </button>
            <button
              type="button"
              onClick={() => setShowRam((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold transition ${
                showRam
                  ? "border-violet-500/60 bg-violet-500/15 text-violet-600 dark:text-violet-300"
                  : "border-slate-300 dark:border-slate-700 text-slate-400 opacity-60"
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-violet-400" />
              RAM
            </button>
          </div>

          {/* Time window switcher */}
          <div className="inline-flex items-center rounded-lg border border-pf-border dark:border-slate-700/80 bg-slate-100/80 dark:bg-slate-900/70 p-0.5 text-[11px]">
            {WINDOW_LABELS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWindowRange(w.id)}
                className={`rounded-md px-2 py-0.5 font-semibold transition ${
                  windowRange === w.id
                    ? "bg-pf-blue text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive SVG Dual-Curve Chart (Desktop Hover + Smooth Mobile Finger Scrubbing) */}
      <div className="relative w-full">
        {points.length < 2 ? (
          <div className="flex h-44 items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500">
            Collecte des points CPU &amp; RAM en cours...
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto overflow-visible select-none touch-pan-y cursor-crosshair"
            onMouseMove={(e) => updateIndexFromClientX(e.clientX, e.currentTarget.getBoundingClientRect())}
            onMouseLeave={() => setHoverIdx(null)}
            onTouchStart={(e) => {
              if (e.touches.length > 0) {
                updateIndexFromClientX(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
              }
            }}
            onTouchMove={(e) => {
              if (e.touches.length > 0) {
                updateIndexFromClientX(e.touches[0].clientX, e.currentTarget.getBoundingClientRect());
              }
            }}
            onTouchEnd={() => setHoverIdx(null)}
            onTouchCancel={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="irondockCpuArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.30" />
                <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id="irondockRamArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#a855f7" stopOpacity="0.26" />
                <stop offset="100%" stopColor="#a855f7" stopOpacity="0.01" />
              </linearGradient>
              <filter id="irondockLineGlow" x="-10%" y="-20%" width="120%" height="140%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Horizontal grid lines (0%, 25%, 50%, 75%, 100%) */}
            {[0, 25, 50, 75, 100].map((pct) => {
              const y = padT + plotH - (pct / 100) * plotH;
              return (
                <g key={pct}>
                  <line
                    x1={padL}
                    x2={width - padR}
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    className="text-slate-200 dark:text-slate-800/90"
                    strokeDasharray={pct === 0 ? undefined : "3 3"}
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="10"
                    className="fill-slate-400 font-mono"
                  >
                    {pct}%
                  </text>
                </g>
              );
            })}

            {/* X-axis timestamps */}
            {xTicks.map((t, idx) => (
              <text
                key={idx}
                x={t.x}
                y={height - 6}
                textAnchor={idx === 0 ? "start" : idx === xTicks.length - 1 ? "end" : "middle"}
                fontSize="10"
                className="fill-slate-400 font-mono"
              >
                {t.label}
              </text>
            ))}

            {/* RAM Area & Glowing Line */}
            {showRam && (
              <>
                <path d={ramArea} fill="url(#irondockRamArea)" />
                <path
                  d={ramPath}
                  fill="none"
                  stroke="#a855f7"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter="url(#irondockLineGlow)"
                />
              </>
            )}

            {/* CPU Area & Glowing Line */}
            {showCpu && (
              <>
                <path d={cpuArea} fill="url(#irondockCpuArea)" />
                <path
                  d={cpuPath}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  filter="url(#irondockLineGlow)"
                />
              </>
            )}

            {/* Hover / Touch-Scrub Crosshair & Dots */}
            {activePoint && activeX !== null && hoverIdx !== null && (
              <g>
                <line
                  x1={activeX}
                  x2={activeX}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="#94a3b8"
                  strokeDasharray="3 3"
                  strokeWidth="1.2"
                />
                {showCpu && cpuCoords[hoverIdx] && (
                  <>
                    <circle cx={cpuCoords[hoverIdx][0]} cy={cpuCoords[hoverIdx][1]} r="8" fill="#38bdf8" opacity="0.22" />
                    <circle
                      cx={cpuCoords[hoverIdx][0]}
                      cy={cpuCoords[hoverIdx][1]}
                      r="4.5"
                      fill="#38bdf8"
                      stroke="#0f172a"
                      strokeWidth="2"
                    />
                  </>
                )}
                {showRam && ramCoords[hoverIdx] && (
                  <>
                    <circle cx={ramCoords[hoverIdx][0]} cy={ramCoords[hoverIdx][1]} r="8" fill="#a855f7" opacity="0.22" />
                    <circle
                      cx={ramCoords[hoverIdx][0]}
                      cy={ramCoords[hoverIdx][1]}
                      r="4.5"
                      fill="#a855f7"
                      stroke="#0f172a"
                      strokeWidth="2"
                    />
                  </>
                )}
              </g>
            )}
          </svg>
        )}

        {/* Floating Glass Callout Tooltip (Desktop Hover & Mobile Finger Scrubbing) */}
        {activePoint && activeX !== null && (
          <div
            className="pointer-events-none absolute top-1 z-20 rounded-lg border border-slate-600/80 bg-slate-900/95 px-3 py-2 text-[11px] text-slate-100 shadow-2xl backdrop-blur-md"
            style={{
              left: activeX > width * 0.55 ? undefined : `${Math.min(62, (activeX / width) * 100 + 2)}%`,
              right: activeX > width * 0.55 ? `${Math.min(62, ((width - activeX) / width) * 100 + 2)}%` : undefined,
            }}
          >
            <div className="mb-1 flex items-center gap-1 font-mono text-[10px] text-slate-400">
              <Clock className="h-3 w-3" />
              {formatTs(activePoint.timestamp)}
            </div>
            {showCpu && (
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5 text-sky-300 font-semibold">
                  <span className="h-2 w-2 rounded-full bg-sky-400" />
                  CPU
                </span>
                <span className="font-mono font-bold">
                  {activePoint.cpu_percent.toFixed(1)}%
                  {activePoint.cpu_peak_percent && activePoint.cpu_peak_percent > activePoint.cpu_percent + 0.5
                    ? ` (pic ${activePoint.cpu_peak_percent.toFixed(1)}%)`
                    : ""}
                </span>
              </div>
            )}
            {showRam && (
              <div className="flex items-center justify-between gap-4 mt-0.5">
                <span className="flex items-center gap-1.5 text-violet-300 font-semibold">
                  <span className="h-2 w-2 rounded-full bg-violet-400" />
                  RAM
                </span>
                <span className="font-mono font-bold">
                  {activePoint.ram_percent.toFixed(1)}%
                  {activePoint.ram_total_bytes > 0
                    ? ` • ${formatBytes(activePoint.ram_used_bytes, 1)}`
                    : ""}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-t border-slate-200 dark:border-slate-700/70 pt-2.5 text-[11px]">
        <div className="flex items-center gap-1.5">
          <Cpu className="h-3.5 w-3.5 text-sky-400 shrink-0" />
          <span className="text-slate-500">Moy CPU :</span>
          <span className="font-mono font-semibold text-slate-900 dark:text-white">
            {summary.avg_cpu_percent.toFixed(1)}%
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500">Pic CPU :</span>
          <span className="font-mono font-semibold text-sky-500 dark:text-sky-300">
            {summary.peak_cpu_percent.toFixed(1)}%
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <MemoryStick className="h-3.5 w-3.5 text-violet-400 shrink-0" />
          <span className="text-slate-500">Moy RAM :</span>
          <span className="font-mono font-semibold text-slate-900 dark:text-white">
            {summary.avg_ram_percent.toFixed(1)}%
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500">Pic RAM :</span>
          <span className="font-mono font-semibold text-violet-500 dark:text-violet-300">
            {summary.peak_ram_percent.toFixed(1)}%
          </span>
        </div>
      </div>
    </div>
  );
};
