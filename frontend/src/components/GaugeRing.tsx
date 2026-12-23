import React from "react";

interface GaugeRingProps {
  percent: number;
  label: string;
  sublabel?: string;
  size?: number;
}

export const GaugeRing: React.FC<GaugeRingProps> = ({ percent, label, sublabel, size = 104 }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeWidth = 9;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  const color =
    clamped >= 90 ? "#c9190b" : clamped >= 75 ? "#f0ab00" : "#0066cc";

  return (
    <div className="flex items-center gap-4">
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            className="text-slate-200 dark:text-slate-700"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            className="transition-all duration-500 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold text-slate-900 dark:text-white">{clamped.toFixed(0)}%</span>
        </div>
      </div>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{label}</div>
        {sublabel && <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sublabel}</div>}
      </div>
    </div>
  );
};
