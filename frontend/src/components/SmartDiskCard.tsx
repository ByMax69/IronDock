import React from "react";
import { AlertTriangle, Clock, HardDrive, Thermometer } from "lucide-react";
import type { SmartDiskInfo } from "../types";
import { formatBytes, formatHours } from "../utils/format";
import { StatusBadge } from "./StatusBadge";

export const SmartDiskCard: React.FC<{ disk: SmartDiskInfo }> = ({ disk }) => {
  const borderAccent =
    disk.alert_level === "critical"
      ? "border-l-4 border-l-pf-danger"
      : disk.alert_level === "warning"
      ? "border-l-4 border-l-pf-warning"
      : "border-l-4 border-l-pf-success";

  const tempColor =
    disk.temperature_c !== null && disk.temperature_c >= 65
      ? "text-red-600 dark:text-red-400 font-bold"
      : disk.temperature_c !== null && disk.temperature_c >= 50
      ? "text-amber-600 dark:text-amber-400 font-semibold"
      : "text-slate-900 dark:text-slate-100 font-semibold";

  return (
    <div
      className={`rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark p-4 shadow-sm ${borderAccent}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 shrink-0 text-pf-blue dark:text-pf-blue-light" />
            <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white truncate">
              {disk.device}
            </span>
            <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300">
              {disk.protocol}
            </span>
          </div>
          <p className="mt-1 text-xs font-medium text-slate-700 dark:text-slate-300 truncate" title={disk.model}>
            {disk.model}
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            S/N: {disk.serial} {disk.capacity_bytes ? `• ${formatBytes(disk.capacity_bytes, 0)}` : ""}
          </p>
        </div>
        <StatusBadge status={disk.smart_status} />
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 dark:border-slate-700/70 pt-3 text-xs">
        <div>
          <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
            <Thermometer className="h-3.5 w-3.5" />
            Temp.
          </div>
          <div className={`mt-0.5 font-mono ${tempColor}`}>
            {disk.temperature_c !== null ? `${disk.temperature_c} °C` : "—"}
          </div>
        </div>

        <div>
          <div className="text-slate-500 dark:text-slate-400">Usure</div>
          <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
            {disk.wear_level_pct !== null ? `${disk.wear_level_pct}%` : "N/A"}
          </div>
          {disk.wear_level_pct !== null && (
            <div className="mt-1 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  disk.wear_level_pct >= 90
                    ? "bg-pf-danger"
                    : disk.wear_level_pct >= 75
                    ? "bg-pf-warning"
                    : "bg-pf-blue"
                }`}
                style={{ width: `${Math.min(100, disk.wear_level_pct)}%` }}
              />
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
            <Clock className="h-3.5 w-3.5" />
            Allumé
          </div>
          <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate" title={formatHours(disk.power_on_hours)}>
            {disk.power_on_hours !== null ? `${disk.power_on_hours.toLocaleString("fr-FR")} h` : "—"}
          </div>
        </div>
      </div>

      {disk.alerts.length > 0 && (
        <div className="mt-3 space-y-1 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-200">
          {disk.alerts.map((alert, idx) => (
            <div key={idx} className="flex items-start gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <span>{alert}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
