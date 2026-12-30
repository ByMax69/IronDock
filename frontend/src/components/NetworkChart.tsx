import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Clock, GitCompare, Network, Router } from "lucide-react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import type { NetworkHistoryResponse, NetworkSample, NetworkSnapshot, NetworkWindow } from "../types";
import { formatBitrate, formatBytes, formatRateBytes } from "../utils/format";

interface NetworkChartProps {
  network: NetworkSnapshot | null;
}

type CompareMetric = "total" | "rx" | "tx";

const WINDOW_LABELS: { id: NetworkWindow; label: string }[] = [
  { id: "live", label: "Temps réel" },
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "48h", label: "48h" },
  { id: "7d", label: "7j" },
  { id: "14d", label: "14j" },
  { id: "30d", label: "30j" },
];

export const NetworkChart: React.FC<NetworkChartProps> = ({ network }) => {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [selectedIface, setSelectedIface] = useState<string>("all");
  const [compareMode, setCompareMode] = useState<boolean>(false);
  const [compareIface, setCompareIface] = useState<string>("containers");
  const [compareMetric, setCompareMetric] = useState<CompareMetric>("total");
  const [windowRange, setWindowRange] = useState<NetworkWindow>("live");
  const [historyData, setHistoryData] = useState<NetworkHistoryResponse | null>(null);
  const [compareHistoryData, setCompareHistoryData] = useState<NetworkHistoryResponse | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [retentionDays, setRetentionDays] = useState<number>(1);
  const [savingRetention, setSavingRetention] = useState(false);
  const [retentionSaved, setRetentionSaved] = useState(false);

  useEffect(() => {
    api
      .getTelemetrySettings()
      .then((res) => setRetentionDays(res.retention_days ?? Math.max(1, Math.round(res.retention_hours / 24))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (historyData?.retention_days) {
      setRetentionDays(historyData.retention_days);
    } else if (historyData?.retention_hours) {
      setRetentionDays(Math.max(1, Math.round(historyData.retention_hours / 24)));
    }
  }, [historyData?.retention_days, historyData?.retention_hours]);

  const handleSaveRetentionDays = async () => {
    if (!isAdmin) return;
    const days = Math.max(1, Math.min(30, Math.round(retentionDays) || 1));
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
      setRetentionDays(updated.retention_days ?? days);
      setRetentionSaved(true);
      window.setTimeout(() => setRetentionSaved(false), 1800);
    } catch {
      // ignore
    } finally {
      setSavingRetention(false);
    }
  };

  const getInterfaceLabel = (name: string): string => {
    if (name === "all") {
      const counted = network?.total_interfaces || [];
      return counted.length > 0
        ? `Serveur Global (${counted.join(" + ")})`
        : "Serveur Global (sans doublons)";
    }
    if (name === "containers") return "Conteneurs Docker (veth + bridges)";
    if (name === "upnp_box") {
      return `Box Internet UPnP${network?.upnp_box?.friendly_name ? ` — ${network.upnp_box.friendly_name}` : ""}`;
    }
    if (name === "sfr_box") {
      const model = network?.sfr_box?.product_id || "NB6VAC";
      const infra = network?.sfr_box?.net_infra ? ` (${network.sfr_box.net_infra.toUpperCase()})` : "";
      return `SFR Box ${model}${infra}`;
    }
    const found = network?.interfaces.find((i) => i.name === name);
    if (!found) return name;
    if (found.display_name) return found.display_name;
    return `${found.name}${found.kind && found.kind !== "other" ? ` [${found.kind}]` : ""}${
      found.master ? ` → ${found.master}` : ""
    }${found.speed_mbps ? ` (${found.speed_mbps} Mbps)` : ""}`;
  };

  const getShortLabel = (name: string): string => {
    if (name === "all") return "Serveur Global";
    if (name === "containers") return "Conteneurs";
    if (name === "upnp_box") return network?.upnp_box?.friendly_name || "Box UPnP";
    if (name === "sfr_box") return `SFR ${network?.sfr_box?.product_id || "NB6VAC"}`;
    return name;
  };

  // Fetch primary history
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
        // keep last snapshot
      }
    };
    fetchHistory();
    const timer = window.setInterval(fetchHistory, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [windowRange, selectedIface]);

  // Fetch secondary history when comparing
  useEffect(() => {
    if (!compareMode || windowRange === "live") {
      setCompareHistoryData(null);
      return;
    }
    let cancelled = false;
    const fetchHistory = async () => {
      try {
        const res = await api.getNetworkHistory(windowRange, compareIface);
        if (!cancelled) setCompareHistoryData(res);
      } catch {
        // keep last snapshot
      }
    };
    fetchHistory();
    const timer = window.setInterval(fetchHistory, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [compareMode, windowRange, compareIface]);

  const extractSeries = (iface: string, hist: NetworkHistoryResponse | null) => {
    if (!network) {
      return { samples: [] as NetworkSample[], currentRx: 0, currentTx: 0, totalRx: 0, totalTx: 0, avgRx: 0, avgTx: 0, peakRx: 0, peakTx: 0 };
    }
    const ifaceObj = iface === "all" ? null : network.interfaces.find((i) => i.name === iface) || null;
    const liveRx = ifaceObj ? ifaceObj.rx_bytes_per_sec : network.total_rx_bytes_per_sec;
    const liveTx = ifaceObj ? ifaceObj.tx_bytes_per_sec : network.total_tx_bytes_per_sec;
    const cumRx = ifaceObj
      ? ifaceObj.rx_total_bytes
      : network.total_rx_bytes ??
        network.interfaces.filter((i) => i.kind !== "wan").reduce((acc, i) => acc + i.rx_total_bytes, 0);
    const cumTx = ifaceObj
      ? ifaceObj.tx_total_bytes
      : network.total_tx_bytes ??
        network.interfaces.filter((i) => i.kind !== "wan").reduce((acc, i) => acc + i.tx_total_bytes, 0);

    if (windowRange !== "live" && hist) {
      return {
        samples: hist.points.map((p) => ({
          timestamp: p.timestamp,
          rx_bytes_per_sec: p.rx_bytes_per_sec,
          tx_bytes_per_sec: p.tx_bytes_per_sec,
        })),
        currentRx: liveRx,
        currentTx: liveTx,
        totalRx: hist.summary.total_rx_bytes,
        totalTx: hist.summary.total_tx_bytes,
        avgRx: hist.summary.avg_rx_bytes_per_sec,
        avgTx: hist.summary.avg_tx_bytes_per_sec,
        peakRx: hist.summary.peak_rx_bytes_per_sec,
        peakTx: hist.summary.peak_tx_bytes_per_sec,
      };
    }

    const liveSamples = ifaceObj ? ifaceObj.history : network.total_history;
    const n = Math.max(1, liveSamples.length);
    return {
      samples: liveSamples,
      currentRx: liveRx,
      currentTx: liveTx,
      totalRx: cumRx,
      totalTx: cumTx,
      avgRx: liveSamples.reduce((a, s) => a + s.rx_bytes_per_sec, 0) / n,
      avgTx: liveSamples.reduce((a, s) => a + s.tx_bytes_per_sec, 0) / n,
      peakRx: liveSamples.reduce((m, s) => Math.max(m, s.rx_bytes_per_sec), 0),
      peakTx: liveSamples.reduce((m, s) => Math.max(m, s.tx_bytes_per_sec), 0),
    };
  };

  const primary = useMemo(
    () => extractSeries(selectedIface, historyData),
    [network, selectedIface, windowRange, historyData]
  );

  const secondary = useMemo(
    () => (compareMode ? extractSeries(compareIface, compareHistoryData) : null),
    [network, compareMode, compareIface, windowRange, compareHistoryData]
  );

  const pickMetricVal = (s: NetworkSample): number => {
    if (compareMetric === "rx") return s.rx_bytes_per_sec;
    if (compareMetric === "tx") return s.tx_bytes_per_sec;
    return s.rx_bytes_per_sec + s.tx_bytes_per_sec;
  };

  const width = 640;
  const height = 195;
  const padX = 10;
  const padY = 14;

  // Aligned comparison points (right-aligned so latest timestamps match even if lengths differ)
  const compareAligned = useMemo(() => {
    if (!compareMode || !secondary) return { len: 0, valsA: [] as number[], valsB: [] as number[], times: [] as string[] };
    const a = primary.samples;
    const b = secondary.samples;
    const len = Math.max(a.length, b.length);
    const padA = len - a.length;
    const padB = len - b.length;
    const valsA: number[] = [];
    const valsB: number[] = [];
    const times: string[] = [];
    for (let i = 0; i < len; i++) {
      const sa = i >= padA ? a[i - padA] : null;
      const sb = i >= padB ? b[i - padB] : null;
      valsA.push(sa ? pickMetricVal(sa) : 0);
      valsB.push(sb ? pickMetricVal(sb) : 0);
      times.push(sa?.timestamp || sb?.timestamp || "");
    }
    return { len, valsA, valsB, times };
  }, [compareMode, primary.samples, secondary, compareMetric]);

  const maxRate = useMemo(() => {
    if (compareMode) {
      const peakA = compareAligned.valsA.reduce((m, v) => Math.max(m, v), 1024 * 128);
      const peakB = compareAligned.valsB.reduce((m, v) => Math.max(m, v), 1024 * 128);
      return Math.max(peakA, peakB) * 1.15;
    }
    const peak = primary.samples.reduce(
      (m, s) => Math.max(m, s.rx_bytes_per_sec, s.tx_bytes_per_sec),
      1024 * 128
    );
    return peak * 1.15;
  }, [compareMode, compareAligned, primary.samples]);

  const buildValuesPath = (vals: number[], area: boolean) => {
    if (vals.length === 0) return "";
    const usableW = width - padX * 2;
    const usableH = height - padY * 2;
    const stepX = vals.length > 1 ? usableW / (vals.length - 1) : usableW;

    const coords = vals.map((v, idx) => {
      const x = padX + idx * stepX;
      const y = padY + usableH - (Math.max(0, v) / maxRate) * usableH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    if (!area) return `M ${coords.join(" L ")}`;
    const firstX = padX.toFixed(1);
    const lastX = (padX + (vals.length - 1) * stepX).toFixed(1);
    const baseY = (padY + usableH).toFixed(1);
    return `M ${firstX},${baseY} L ${coords.join(" L ")} L ${lastX},${baseY} Z`;
  };

  const activePointCount = compareMode ? compareAligned.len : primary.samples.length;
  const hoveredX =
    hoverIdx !== null && activePointCount > 1
      ? padX + (hoverIdx / (activePointCount - 1)) * (width - padX * 2)
      : null;

  const formatTimeLabel = (iso: string) => {
    if (!iso) return "";
    try {
      const d = new Date(iso);
      if (windowRange === "live") {
        return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      }
      if (windowRange === "48h" || windowRange === "7d" || windowRange === "14d" || windowRange === "30d") {
        return d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      }
      return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  const toggleCompareWithBox = (target: "upnp_box" | "sfr_box" = "upnp_box") => {
    setSelectedIface(target);
    setCompareIface("all");
    setCompareMode(true);
    setHoverIdx(null);
  };

  const handleToggleCompare = () => {
    setCompareMode((prev) => {
      const next = !prev;
      if (next && compareIface === selectedIface) {
        if (network?.upnp_box?.available && selectedIface !== "upnp_box") {
          setCompareIface("upnp_box");
        } else {
          setCompareIface(selectedIface === "all" ? "containers" : "all");
        }
      }
      setHoverIdx(null);
      return next;
    });
  };

  // Summary helpers for Compare mode
  const compareSummary = useMemo(() => {
    if (!compareMode || !secondary) return null;
    const sumVal = (src: typeof primary) => {
      if (compareMetric === "rx") return { live: src.currentRx, avg: src.avgRx, peak: src.peakRx, vol: src.totalRx };
      if (compareMetric === "tx") return { live: src.currentTx, avg: src.avgTx, peak: src.peakTx, vol: src.totalTx };
      return {
        live: src.currentRx + src.currentTx,
        avg: src.avgRx + src.avgTx,
        peak: src.peakRx + src.peakTx,
        vol: src.totalRx + src.totalTx,
      };
    };
    const a = sumVal(primary);
    const b = sumVal(secondary);
    const refA = windowRange === "live" ? a.live : a.avg;
    const refB = windowRange === "live" ? b.live : b.avg;
    const ratioPct = refA > 0 ? Math.round((refB / refA) * 1000) / 10 : null;
    return { a, b, ratioPct };
  }, [compareMode, primary, secondary, compareMetric, windowRange]);

  const interfaceOptions = useMemo(() => {
    const opts: { value: string; label: string }[] = [
      { value: "all", label: getInterfaceLabel("all") },
    ];
    for (const iface of network?.interfaces || []) {
      opts.push({ value: iface.name, label: getInterfaceLabel(iface.name) });
    }
    return opts;
  }, [network]);

  return (
    <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-slate-700 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Network className="h-4 w-4 text-pf-blue dark:text-pf-blue-light" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Bande passante réseau {windowRange === "live" ? "(Temps réel)" : `(Historique ${windowRange})`}
          </h3>
          {isAdmin ? (
            <span className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300">
              <span>Rétention :</span>
              <input
                type="number"
                min={1}
                max={30}
                value={retentionDays}
                onChange={(e) => setRetentionDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSaveRetentionDays();
                  }
                }}
                aria-label="Durée de rétention en jours"
                className="w-12 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:text-slate-100"
              />
              <span>j</span>
              <button
                type="button"
                onClick={handleSaveRetentionDays}
                disabled={savingRetention}
                title="Appliquer la durée de rétention (en jours)"
                className="inline-flex items-center rounded border border-pf-blue/60 bg-pf-blue/10 px-1.5 py-0.5 text-[10px] font-semibold text-pf-blue dark:text-sky-300 hover:bg-pf-blue hover:text-white disabled:opacity-40 transition"
              >
                {retentionSaved ? <Check className="h-3 w-3 text-emerald-400" /> : "OK"}
              </button>
            </span>
          ) : (
            <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
              Rétention : {retentionDays} j
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Time Window Selector */}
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

          <button
            onClick={handleToggleCompare}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition ${
              compareMode
                ? "border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                : "border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
            }`}
            title="Superposer et comparer deux interfaces ou la Box Internet UPnP vs le serveur"
          >
            <GitCompare className="h-3.5 w-3.5" />
            Comparer
          </button>

          {!compareMode && (
            <select
              value={selectedIface}
              onChange={(e) => setSelectedIface(e.target.value)}
              aria-label="Sélectionner une interface réseau"
              className="max-w-[260px] rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-pf-blue focus:outline-none"
            >
              {interfaceOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Compare Controls Bar */}
      {compareMode && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300/60 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/20 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#0066cc]" />
              <span className="font-semibold text-slate-700 dark:text-slate-200">A :</span>
              <select
                value={selectedIface}
                onChange={(e) => setSelectedIface(e.target.value)}
                className="max-w-[200px] rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
              >
                {interfaceOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <span className="text-slate-400 font-bold">vs</span>

            <label className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#f59e0b]" />
              <span className="font-semibold text-slate-700 dark:text-slate-200">B :</span>
              <select
                value={compareIface}
                onChange={(e) => setCompareIface(e.target.value)}
                className="max-w-[200px] rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
              >
                {interfaceOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="inline-flex rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 p-0.5 text-[11px]">
            {(
              [
                { id: "total", label: "Total (RX+TX)" },
                { id: "rx", label: "Download (RX)" },
                { id: "tx", label: "Upload (TX)" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                onClick={() => setCompareMetric(m.id)}
                className={`rounded px-2 py-0.5 font-semibold transition ${
                  compareMetric === m.id
                    ? "bg-pf-blue text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* KPIs Row: Single Mode (RX / TX) OR Compare Mode (Series A vs Series B) */}
      {!compareMode ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div className="rounded bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 px-3 py-2">
            <div className="flex items-center justify-between text-xs font-medium text-blue-700 dark:text-blue-300">
              <span className="flex items-center gap-1.5">
                <ArrowDown className="h-3.5 w-3.5" />
                Download (RX)
              </span>
              {windowRange !== "live" && historyData && (
                <span className="font-mono text-[10px] opacity-80">
                  Pic : {formatBitrate(primary.peakRx)}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                {formatBitrate(windowRange !== "live" && historyData ? primary.avgRx : primary.currentRx)}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {windowRange !== "live" && historyData ? `moy. ${windowRange}` : formatRateBytes(primary.currentRx)}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {windowRange === "live"
                ? `Cumulé : ${formatBytes(primary.totalRx)}`
                : `Volume (${windowRange}) : ${formatBytes(primary.totalRx)}`}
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
                  Pic : {formatBitrate(primary.peakTx)}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                {formatBitrate(windowRange !== "live" && historyData ? primary.avgTx : primary.currentTx)}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                {windowRange !== "live" && historyData ? `moy. ${windowRange}` : formatRateBytes(primary.currentTx)}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              {windowRange === "live"
                ? `Cumulé : ${formatBytes(primary.totalTx)}`
                : `Volume (${windowRange}) : ${formatBytes(primary.totalTx)}`}
            </div>
          </div>
        </div>
      ) : (
        compareSummary && (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 px-3 py-2">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-700 dark:text-blue-300">
                <span className="flex items-center gap-1.5 truncate">
                  <span className="h-2 w-2 rounded-full bg-[#0066cc] shrink-0" />
                  A : {getShortLabel(selectedIface)}
                </span>
                <span className="font-mono text-[10px] opacity-80">Pic : {formatBitrate(compareSummary.a.peak)}</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {formatBitrate(windowRange === "live" ? compareSummary.a.live : compareSummary.a.avg)}
                </span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {windowRange === "live" ? formatRateBytes(compareSummary.a.live) : `moy. ${windowRange}`}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Volume : {formatBytes(compareSummary.a.vol)}
              </div>
            </div>

            <div className="rounded bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900/50 px-3 py-2">
              <div className="flex items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300">
                <span className="flex items-center gap-1.5 truncate">
                  <span className="h-2 w-2 rounded-full bg-[#f59e0b] shrink-0" />
                  B : {getShortLabel(compareIface)}
                </span>
                <span className="font-mono text-[10px] opacity-80">
                  {compareSummary.ratioPct !== null ? `Ratio B/A : ${compareSummary.ratioPct}%` : `Pic : ${formatBitrate(compareSummary.b.peak)}`}
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {formatBitrate(windowRange === "live" ? compareSummary.b.live : compareSummary.b.avg)}
                </span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {windowRange === "live" ? formatRateBytes(compareSummary.b.live) : `moy. ${windowRange}`}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Volume : {formatBytes(compareSummary.b.vol)}</span>
                <span className="font-mono text-[10px]">Pic : {formatBitrate(compareSummary.b.peak)}</span>
              </div>
            </div>
          </div>
        )
      )}

      {/* SFR Box NB6VAC Live Strip (Home Assistant sfr_box + miniupnpd style) */}
      {network?.sfr_box?.available && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-rose-50/75 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/70 px-3 py-1.5 text-[11px]">
          <span className="flex flex-wrap items-center gap-1.5 text-rose-950 dark:text-rose-100">
            <Router className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
            <strong>SFR Box {network.sfr_box.product_id || "NB6VAC"}</strong>
            {network.sfr_box.net_infra && (
              <span className="rounded bg-rose-100 dark:bg-rose-900/60 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                {network.sfr_box.dsl_linemode || network.sfr_box.net_infra}
              </span>
            )}
            {network.sfr_box.temperature_c !== null && network.sfr_box.temperature_c !== undefined && (
              <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300">
                {network.sfr_box.temperature_c}°C
              </span>
            )}
            <span>:</span>
            {network.sfr_box.throughput_source === "upnp_igd" ? (
              <>
                <span className="font-mono text-blue-700 dark:text-blue-300">
                  ↓ {formatBitrate(network.sfr_box.rx_bytes_per_sec)}
                </span>
                <span>/</span>
                <span className="font-mono text-emerald-700 dark:text-emerald-300">
                  ↑ {formatBitrate(network.sfr_box.tx_bytes_per_sec)}
                </span>
              </>
            ) : network.sfr_box.dsl_rate_down_kbps ? (
              <span className="font-mono text-slate-700 dark:text-slate-200">
                Synchro ↓ {(network.sfr_box.dsl_rate_down_kbps / 1000).toFixed(1)} Mbps / ↑{" "}
                {((network.sfr_box.dsl_rate_up_kbps || 0) / 1000).toFixed(1)} Mbps
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-300">
                WAN {network.sfr_box.wan_status || "up"} (activez UPnP sur la NB6VAC pour le débit live)
              </span>
            )}
          </span>
          <div className="flex items-center gap-3">
            {selectedIface !== "sfr_box" && !compareMode && (
              <button
                onClick={() => setSelectedIface("sfr_box")}
                className="font-semibold text-rose-700 dark:text-rose-300 hover:underline"
              >
                Voir 24h SFR
              </button>
            )}
            <button
              onClick={() => toggleCompareWithBox("sfr_box")}
              className="font-semibold text-pf-blue dark:text-pf-blue-light hover:underline"
            >
              Comparer SFR vs Serveur →
            </button>
          </div>
        </div>
      )}

      {/* UPnP ISP Box WAN Live Strip */}
      {network?.upnp_box?.available && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/70 px-3 py-1.5 text-[11px]">
          <span className="flex flex-wrap items-center gap-1.5 text-indigo-900 dark:text-indigo-200">
            <Router className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <strong>{network.upnp_box.friendly_name || "Box Internet (UPnP)"}</strong>
            {network.upnp_box.max_downstream_mbps && (
              <span className="rounded bg-indigo-100 dark:bg-indigo-900/60 px-1.5 py-0.5 font-mono text-[10px]">
                {network.upnp_box.max_downstream_mbps}/{network.upnp_box.max_upstream_mbps || "?"} Mbps
              </span>
            )}
            <span>:</span>
            <span className="font-mono text-blue-700 dark:text-blue-300">
              ↓ {formatBitrate(network.upnp_box.rx_bytes_per_sec)}
            </span>
            <span>/</span>
            <span className="font-mono text-emerald-700 dark:text-emerald-300">
              ↑ {formatBitrate(network.upnp_box.tx_bytes_per_sec)}
            </span>
          </span>
          <div className="flex items-center gap-3">
            {selectedIface !== "upnp_box" && !compareMode && (
              <button
                onClick={() => setSelectedIface("upnp_box")}
                className="font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
              >
                Voir 24h box
              </button>
            )}
            <button
              onClick={() => toggleCompareWithBox("upnp_box")}
              className="font-semibold text-pf-blue dark:text-pf-blue-light hover:underline"
            >
              Comparer Box vs Serveur →
            </button>
          </div>
        </div>
      )}

      {/* Live Container Traffic Sub-bar when viewing Global */}
      {!compareMode &&
        selectedIface === "all" &&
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
          {hoverIdx !== null && !compareMode && primary.samples[hoverIdx] ? (
            <span className="inline-flex items-center gap-2 rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-700 dark:text-slate-200">
              <Clock className="h-3 w-3" />
              {formatTimeLabel(primary.samples[hoverIdx].timestamp)} — RX{" "}
              {formatBitrate(primary.samples[hoverIdx].rx_bytes_per_sec)} / TX{" "}
              {formatBitrate(primary.samples[hoverIdx].tx_bytes_per_sec)}
            </span>
          ) : hoverIdx !== null && compareMode && hoverIdx < compareAligned.len ? (
            <span className="inline-flex items-center gap-2 rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-slate-700 dark:text-slate-200">
              <Clock className="h-3 w-3" />
              {formatTimeLabel(compareAligned.times[hoverIdx])} — {getShortLabel(selectedIface)}:{" "}
              {formatBitrate(compareAligned.valsA[hoverIdx])} vs {getShortLabel(compareIface)}:{" "}
              {formatBitrate(compareAligned.valsB[hoverIdx])}
            </span>
          ) : (
            <span>
              {activePointCount} points
              {historyData?.retention_hours ? ` • Rétention ${historyData.retention_hours}h` : ""}
            </span>
          )}
        </div>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-44 overflow-visible cursor-crosshair select-none touch-pan-y"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            if (activePointCount < 2) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            setHoverIdx(Math.round(relX * (activePointCount - 1)));
          }}
          onTouchStart={(e) => {
            if (activePointCount < 2 || e.touches.length === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.touches[0].clientX - rect.left) / rect.width));
            setHoverIdx(Math.round(relX * (activePointCount - 1)));
          }}
          onTouchMove={(e) => {
            if (activePointCount < 2 || e.touches.length === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.touches[0].clientX - rect.left) / rect.width));
            setHoverIdx(Math.round(relX * (activePointCount - 1)));
          }}
          onTouchEnd={() => setHoverIdx(null)}
          onTouchCancel={() => setHoverIdx(null)}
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
            <linearGradient id="cmpBGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.02" />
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

          {!compareMode && primary.samples.length > 1 && (
            <>
              <path d={buildValuesPath(primary.samples.map((s) => s.rx_bytes_per_sec), true)} fill="url(#rxGrad)" />
              <path d={buildValuesPath(primary.samples.map((s) => s.tx_bytes_per_sec), true)} fill="url(#txGrad)" />
              <path
                d={buildValuesPath(primary.samples.map((s) => s.rx_bytes_per_sec), false)}
                fill="none"
                stroke="#0066cc"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <path
                d={buildValuesPath(primary.samples.map((s) => s.tx_bytes_per_sec), false)}
                fill="none"
                stroke="#3e8635"
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
            </>
          )}

          {compareMode && compareAligned.len > 1 && (
            <>
              <path d={buildValuesPath(compareAligned.valsA, true)} fill="url(#rxGrad)" />
              <path d={buildValuesPath(compareAligned.valsB, true)} fill="url(#cmpBGrad)" />
              <path
                d={buildValuesPath(compareAligned.valsA, false)}
                fill="none"
                stroke="#0066cc"
                strokeWidth="2.3"
                strokeLinejoin="round"
              />
              <path
                d={buildValuesPath(compareAligned.valsB, false)}
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2.3"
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

        {activePointCount >= 2 && (
          <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
            <span>
              {formatTimeLabel(compareMode ? compareAligned.times[0] : primary.samples[0].timestamp)}
            </span>
            <span>
              {formatTimeLabel(
                compareMode
                  ? compareAligned.times[Math.floor(compareAligned.len / 2)]
                  : primary.samples[Math.floor(primary.samples.length / 2)].timestamp
              )}
            </span>
            <span>
              {formatTimeLabel(
                compareMode
                  ? compareAligned.times[compareAligned.len - 1]
                  : primary.samples[primary.samples.length - 1].timestamp
              )}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
