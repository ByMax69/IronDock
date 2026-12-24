import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Clock, Network } from "lucide-react";
import { api } from "../api/client";
import type { NetworkHistoryResponse, NetworkSample, NetworkSnapshot, NetworkWindow } from "../types";
import { formatBitrate, formatBytes, formatRateBytes } from "../utils/format";

interface NetworkChartProps {
  network: NetworkSnapshot | null;
}

const WINDOW_LABELS: { id: NetworkWindow; label: string }[] = [
  { id: "live", label: "Temps réel" },
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
];

export const NetworkChart: React.FC<NetworkChartProps> = ({ network }) => {
  const [selectedIface, setSelectedIface] = useState<string>("all");
  const [windowRange, setWindowRange] = useState<NetworkWindow>("live");
  const [historyData, setHistoryData] = useState<NetworkHistoryResponse | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (windowRange === "live") {
      setHistoryData(null);
      return;
    }
    let cancelled = false;
    const fetchHistory = async () => {
      try {
        const res = await api.getNetworkHistory(windowRange, selectedIface);
        if (!cancelled) setHistoryData(res);
      } catch {
        // keep last snapshot on transient error
      }
    };
    fetchHistory();
    const timer = window.setInterval(fetchHistory, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [windowRange, selectedIface]);

  const { samples, currentRx, currentTx, totalRx, totalTx } = useMemo(() => {
    if (!network) {
      return { samples: [] as NetworkSample[], currentRx: 0, currentTx: 0, totalRx: 0, totalTx: 0 };
    }
    const ifaceObj =
      selectedIface === "all" ? null : network.interfaces.find((i) => i.name === selectedIface) || null;
    const liveRx = ifaceObj ? ifaceObj.rx_bytes_per_sec : network.total_rx_bytes_per_sec;
    const liveTx = ifaceObj ? ifaceObj.tx_bytes_per_sec : network.total_tx_bytes_per_sec;
    const cumRx = ifaceObj
      ? ifaceObj.rx_total_bytes
      : network.interfaces.reduce((acc, i) => acc + i.rx_total_bytes, 0);
    const cumTx = ifaceObj
      ? ifaceObj.tx_total_bytes
      : network.interfaces.reduce((acc, i) => acc + i.tx_total_bytes, 0);

    if (windowRange !== "live" && historyData) {
      return {
        samples: historyData.points.map((p) => ({
          timestamp: p.timestamp,
          rx_bytes_per_sec: p.rx_bytes_per_sec,
          tx_bytes_per_sec: p.tx_bytes_per_sec,
        })),
        currentRx: liveRx,
        currentTx: liveTx,
        totalRx: historyData.summary.total_rx_bytes,
        totalTx: historyData.summary.total_tx_bytes,
      };
    }

    return {
      samples: ifaceObj ? ifaceObj.history : network.total_history,
      currentRx: liveRx,
      currentTx: liveTx,
      totalRx: cumRx,
      totalTx: cumTx,
    };
  }, [network, selectedIface, windowRange, historyData]);

  const width = 640;
  const height = 190;
  const padX = 10;
  const padY = 14;

  const maxRate = useMemo(() => {
    const peak = samples.reduce(
      (m, s) => Math.max(m, s.rx_bytes_per_sec, s.tx_bytes_per_sec),
      1024 * 128
    );
    return peak * 1.15;
  }, [samples]);

  const buildPath = (key: "rx_bytes_per_sec" | "tx_bytes_per_sec", area: boolean) => {
    if (samples.length === 0) return "";
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;
    const stepX = samples.length > 1 ? usableW / (samples.length - 1) : usableW;

    const coords = samples.map((s, idx) => {
      const x = padX + idx * stepX;
      const y = padY + usableH - (Math.max(0, s[key]) / maxRate) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    if (!area) return `M ${coords.join(" L ")}`;
    const firstX = padX.toFixed(1);
    const lastX = (padX + (samples.length - 1) * stepX).toFixed(1);
    const baseY = (padY + usableH).toFixed(1);
    return `M ${firstX},${baseY} L ${coords.join(" L ")} L ${lastX},${baseY} Z`;
  };

  const hoveredSample = hoverIdx !== null && samples[hoverIdx] ? samples[hoverIdx] : null;
  const hoveredX =
    hoverIdx !== null && samples.length > 1
      ? padX + (hoverIdx / (samples.length - 1)) * (width - padX * 2)
      : null;

  const formatTimeLabel = (iso: string) => {
    try {
      const d = new Date(iso);
      return windowRange === "live"
        ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
        : d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  return (
    <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Bande passante réseau {windowRange === "live" ? "(Temps réel)" : `(Historique ${windowRange})`}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Time Window Selector (Live / 1h / 6h / 24h) */}
          <div className="inline-flex rounded border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-800 p-0.5 text-[11px]">
            {WINDOW_LABELS.map((w) => (
              <button
                key={w.id}
                onClick={() => {
                  setWindowRange(w.id);
                  setHoverIdx(null);
                }}
                className={`rounded px-2 py-0.5 font-semibold transition ${
                  windowRange === w.id
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <select
            value={selectedIface}
            onChange={(e) => setSelectedIface(e.target.value)}
            aria-label="Sélectionner une interface réseau"
            className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-pf-blue focus:outline-none"
          >
            <option value="all">Global (Hôte + Bridges + Conteneurs)</option>
            {(network?.interfaces || []).map((iface) => {
              const label =
                iface.name === "containers"
                  ? "Conteneurs Docker (Total veth + bridges)"
                  : `${iface.name}${iface.kind && iface.kind !== "other" ? ` [${iface.kind}]` : ""}${
                      iface.master ? ` → ${iface.master}` : ""
                    }${iface.speed_mbps ? ` (${iface.speed_mbps} Mbps)` : ""}`;
              return (
                <option key={iface.name} value={iface.name}>
                  {label}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {/* Live RX / TX KPIs */}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 px-3 py-2">
          <div className="flex items-center justify-between text-xs font-medium text-blue-700 dark:text-blue-300">
            <span className="flex items-center gap-1.5">
              <ArrowDown className="h-3.5 w-3.5" />
              Download (RX)
            </span>
            {windowRange !== "live" && historyData && (
              <span className="font-mono text-[10px] opacity-80">
                Pic : {formatBitrate(historyData.summary.peak_rx_bytes_per_sec)}
              </span>
            )}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
              {formatBitrate(
                windowRange !== "live" && historyData
                  ? historyData.summary.avg_rx_bytes_per_sec
                  : currentRx
              )}
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {windowRange !== "live" && historyData
                ? `moy. ${windowRange}`
                : formatRateBytes(currentRx)}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {windowRange === "live" ? `Cumulé : ${formatBytes(totalRx)}` : `Volume (${windowRange}) : ${formatBytes(totalRx)}`}
          </div>
        </div>

        <div className="rounded bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 px-3 py-2">
          <div className="flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <span className="flex items-center gap-1.5">
              <ArrowUp className="h-3.5 w-3.5" />
              Upload (TX)
            </span>
            {windowRange !== "live" && historyData && (
              <span className="font-mono text-[10px] opacity-80">
                Pic : {formatBitrate(historyData.summary.peak_tx_bytes_per_sec)}
              </span>
            )}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
              {formatBitrate(
                windowRange !== "live" && historyData
                  ? historyData.summary.avg_tx_bytes_per_sec
                  : currentTx
              )}
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {windowRange !== "live" && historyData
                ? `moy. ${windowRange}`
                : formatRateBytes(currentTx)}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {windowRange === "live" ? `Cumulé : ${formatBytes(totalTx)}` : `Volume (${windowRange}) : ${formatBytes(totalTx)}`}
          </div>
        </div>
      </div>

      {/* Live Container Traffic Sub-bar when viewing Global */}
      {selectedIface === "all" &&
        network &&
        ((network.containers_rx_bytes_per_sec || 0) > 0 || (network.containers_tx_bytes_per_sec || 0) > 0) && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-[11px]">
            <span className="text-slate-600 dark:text-slate-300">
              Dont trafic <strong>Conteneurs Docker</strong> (veth + bridges) :{" "}
              <span className="font-mono text-blue-600 dark:text-blue-400">
                ↓ {formatBitrate(network.containers_rx_bytes_per_sec || 0)}
              </span>{" "}
              /{" "}
              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                ↑ {formatBitrate(network.containers_tx_bytes_per_sec || 0)}
              </span>
            </span>
            <button
              onClick={() => setSelectedIface("containers")}
              className="font-semibold text-pf-blue dark:text-pf-blue-light hover:underline"
            >
              Isoler les conteneurs →
            </button>
          </div>
        )}

      {/* SVG Rolling Time Series with Interactive Hover */}
      <div className="mt-3 relative">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 mb-1">
          <span>Pic échelle : {formatBitrate(maxRate)}</span>
          {hoveredSample ? (
            <span className="inline-flex items-center gap-2 rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-700 dark:text-slate-200">
              <Clock className="h-3 w-3" />
              {formatTimeLabel(hoveredSample.timestamp)} — RX {formatBitrate(hoveredSample.rx_bytes_per_sec)} / TX{" "}
              {formatBitrate(hoveredSample.tx_bytes_per_sec)}
            </span>
          ) : (
            <span>
              {samples.length} points {windowRange === "24h" ? "• Rétention 24h persistée" : ""}
            </span>
          )}
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-44 overflow-visible cursor-crosshair"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            if (samples.length < 2) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setHoverIdx(Math.round(relX * (samples.length - 1)));
          }}
        >
          <defs>
            <linearGradient id="rxGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0066cc" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#0066cc" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id="txGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#3e8635" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#3e8635" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {[0.25, 0.5, 0.75, 1].map((f) => {
            const y = padY + (height - padY * 2) * f;
            return (
              <line
                key={f}
                x1={padX}
                x2={width - padX}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeDasharray="3 3"
                className="text-slate-200 dark:text-slate-700/70"
              />
            );
          })}

          {samples.length > 1 && (
            <>
              <path d={buildPath("rx_bytes_per_sec", true)} fill="url(#rxGrad)" />
              <path d={buildPath("tx_bytes_per_sec", true)} fill="url(#txGrad)" />
              <path
                d={buildPath("rx_bytes_per_sec", false)}
                fill="none"
                stroke="#0066cc"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <path
                d={buildPath("tx_bytes_per_sec", false)}
                fill="none"
                stroke="#3e8635"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
            </>
          )}

          {hoveredX !== null && (
            <line
              x1={hoveredX}
              x2={hoveredX}
              y1={padY}
              y2={height - padY}
              stroke="#94a3b8"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}
        </svg>

        {samples.length >= 2 && (
          <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
            <span>{formatTimeLabel(samples[0].timestamp)}</span>
            <span>{formatTimeLabel(samples[Math.floor(samples.length / 2)].timestamp)}</span>
            <span>{formatTimeLabel(samples[samples.length - 1].timestamp)}</span>
          </div>
        )}
      </div>
    </div>
  );
};
