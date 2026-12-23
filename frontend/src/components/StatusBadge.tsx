import React from "react";
import type { SmartStatus, UnifiedStatus } from "../types";

export const StatusBadge: React.FC<{ status: UnifiedStatus | SmartStatus; detail?: string }> = ({
  status,
  detail,
}) => {
  const styles: Record<string, string> = {
    UP: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
    PASSED:
      "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
    DOWN: "bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
    PAUSED:
      "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
    FAILED:
      "bg-red-100 text-red-800 border-red-300 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800",
    UNKNOWN:
      "bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
  };

  const dotColor: Record<string, string> = {
    UP: "bg-emerald-500",
    PASSED: "bg-emerald-500",
    DOWN: "bg-slate-400",
    PAUSED: "bg-amber-500",
    FAILED: "bg-red-500",
    UNKNOWN: "bg-slate-400",
  };

  return (
    <span
      title={detail || status}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-wide ${
        styles[status] || styles.UNKNOWN
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotColor[status] || dotColor.UNKNOWN}`} />
      {status}
    </span>
  );
};
