import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Network } from "lucide-react";
import type { NetworkSample, NetworkSnapshot } from "../types";
import { formatBitrate, formatBytes, formatRateBytes } from "../utils/format";

interface NetworkChartProps {
  network: NetworkSnapshot | null;
}

export const NetworkChart: React.FC<NetworkChartProps> = ({ network }) => {
  const [selectedIface, setSelectedIface] = useState<string>("all");

  const { samples, currentRx, currentTx, totalRx, totalTx } = useMemo(() => {
    if (!network) {
      return { samples: [] as NetworkSample[], currentRx: 0, currentTx: 0, totalRx: 0, totalTx: 0 };
    }
    if (selectedIface === "all") {
      return {
        samples: network.total_history,
        currentRx: network.total_rx_bytes_per_sec,
        currentTx: network.total_tx_bytes_per_sec,
        totalRx: network.interfaces.reduce((acc, i) => acc + i.rx_total_bytes, 0),
        totalTx: network.interfaces.reduce((acc, i) => acc + i.tx_total_bytes, 0),
      };
    }
    const found = network.interfaces.find((i) => i.name === selectedIface);
    if (!found) {
      return {
        samples: network.total_history,
        currentRx: network.total_rx_bytes_per_sec,
        currentTx: network.total_tx_bytes_per_sec,
        totalRx: 0,
        totalTx: 0,
      };
    }
    return {
      samples: found.history,
      currentRx: found.rx_bytes_per_sec,
      currentTx: found.tx_bytes_per_sec,
      totalRx: found.rx_total_bytes,
      totalTx: found.tx_total_bytes,
    };
  }, [network, selectedIface]);

  const width = 640;
  const height = 185;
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

  return (
    <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Bande passante réseau (Temps réel)
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedIface}
            onChange={(e) => setSelectedIface(e.target.value)}
            aria-label="Sélectionner une interface réseau"
            className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-pf-blue focus:outline-none"
          >
            <option value="all">Global (toutes interfaces)</option>
            {(network?.interfaces || []).map((iface) => (
              <option key={iface.name} value={iface.name}>
                {iface.name} {iface.speed_mbps ? `(${iface.speed_mbps} Mbps)` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Live RX / TX KPIs */}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-300">
            <ArrowDown className="h-3.5 w-3.5" />
            Download (RX)
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
              {formatBitrate(currentRx)}
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {formatRateBytes(currentRx)}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Cumulé : {formatBytes(totalRx)}
          </div>
        </div>

        <div className="rounded bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <ArrowUp className="h-3.5 w-3.5" />
            Upload (TX)
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
              {formatBitrate(currentTx)}
            </span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {formatRateBytes(currentTx)}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Cumulé : {formatBytes(totalTx)}
          </div>
        </div>
      </div>

      {/* SVG Rolling Time Series */}
      <div className="mt-3 relative">
        <div className="flex justify-between text-[10px] font-mono text-slate-400 mb-1">
          <span>Pic échelle : {formatBitrate(maxRate)}</span>
          <span>Historique glissant ({samples.length} pts)</span>
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44 overflow-visible">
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
        </svg>
      </div>
    </div>
  );
};
