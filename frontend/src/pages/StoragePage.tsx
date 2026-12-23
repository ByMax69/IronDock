import React, { useState } from "react";
import { HardDrive, RefreshCw } from "lucide-react";
import { api } from "../api/client";
import { SmartDiskCard } from "../components/SmartDiskCard";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { formatBytes } from "../utils/format";

export const StoragePage: React.FC = () => {
  const { smart, host, triggerRefresh } = useRealtime();
  const { canOperate } = useAuth();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshSmart();
      triggerRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <HardDrive className="h-5 w-5 text-pf-blue dark:text-pf-blue-light" />
            Stockage & Santé SMART
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Supervision matérielle des disques HDD / SSD / NVMe et systèmes de fichiers hôtes
          </p>
        </div>
        {canOperate && (
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Forcer la relecture SMART
          </button>
        )}
      </div>

      {smart && smart.disks.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {smart.disks.map((disk) => (
            <SmartDiskCard key={disk.device} disk={disk} />
          ))}
        </div>
      ) : (
        <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
          {smart?.message || "Aucun disque SMART détecté."}
        </div>
      )}

      {host && host.filesystems.length > 0 && (
        <div className="rounded border border-pf-border dark:border-pf-border-dark bg-pf-card dark:bg-pf-card-dark shadow-sm overflow-x-auto">
          <div className="border-b border-slate-200 dark:border-slate-700 px-4 py-3 text-sm font-semibold text-slate-900 dark:text-white">
            Partitions & Points de montage
          </div>
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700 text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/70 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Point de montage</th>
                <th className="px-4 py-2.5">Périphérique</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Utilisé / Total</th>
                <th className="px-4 py-2.5 w-48">Occupation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {host.filesystems.map((fs) => (
                <tr key={fs.mountpoint}>
                  <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">{fs.mountpoint}</td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{fs.device}</td>
                  <td className="px-4 py-2.5 text-slate-500">{fs.fstype}</td>
                  <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">
                    {formatBytes(fs.used_bytes)} / {formatBytes(fs.total_bytes)}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            fs.percent >= 90 ? "bg-pf-danger" : fs.percent >= 75 ? "bg-pf-warning" : "bg-pf-blue"
                          }`}
                          style={{ width: `${Math.min(100, fs.percent)}%` }}
                        />
                      </div>
                      <span className="w-10 text-right">{fs.percent}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
