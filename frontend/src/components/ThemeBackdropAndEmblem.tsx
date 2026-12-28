import React, { useEffect, useRef } from "react";
import { MatrixRainCanvas } from "./MatrixRainCanvas";

interface ThemeLogoProps {
  themeId: string;
  className?: string;
}

/** Crisp inline SVG emblems representing each built-in theme (Debian, SUSE, FMA, DMC, Apple, Matrix). */
export const ThemeEmblem: React.FC<ThemeLogoProps> = ({ themeId, className = "h-5 w-5" }) => {
  if (themeId === "debian") {
    // Classic Debian red open spiral swirl
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Debian">
        <path
          d="M36.5 41.5c-4.5 1.8-9.8.6-12.5-3.1-3-4.1-2-10.3 2.1-13.5 4.9-3.9 12.2-2.9 16 2.1 4.4 5.8 3.2 14.5-2.7 19-6.9 5.3-17.2 3.8-22.4-3.3C11 34.8 12.8 22.8 21 16.8c9.3-6.8 22.6-4.7 29.3 4.8 5.4 7.7 5.3 18.2.2 25.8"
          stroke="#d70a53"
          strokeWidth="4.6"
          strokeLinecap="round"
        />
        <circle cx="33" cy="33" r="2.6" fill="#fb7185" />
      </svg>
    );
  }

  if (themeId === "suse") {
    // Stylized openSUSE / SUSE Geeko Chameleon silhouette
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo SUSE Linux">
        <path
          d="M14 40c0-11 9-20 22-20 8 0 15 4 19 10 2 3 1 6-2 7l-7 1c-2 0-4 2-5 4-2 4-6 6-11 6-9 0-16-3-16-8z"
          fill="#30ba78"
          fillOpacity="0.22"
          stroke="#30ba78"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
        {/* Curled chameleon tail */}
        <path
          d="M15 39c-5 0-8 4-7 9 1 4 5 6 9 5 3-1 4-4 3-6"
          stroke="#73ba25"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Iconic Geeko round eye */}
        <circle cx="43" cy="29" r="5" fill="#0c1b17" stroke="#73ba25" strokeWidth="2.6" />
        <circle cx="44" cy="29" r="1.9" fill="#bbf7d0" />
        {/* Smile line */}
        <path d="M48 35c3 0 5-1 6-2" stroke="#73ba25" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    );
  }

  if (themeId === "fma") {
    // Fullmetal Alchemist: Brotherhood — Flamel Cross (winged & crowned cross with serpent)
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Fullmetal Alchemist">
        {/* Crown */}
        <path d="M25 13l3-5 4 4 4-4 3 5z" fill="#eab308" />
        {/* Wings */}
        <path
          d="M32 22c-7-4-15-5-21-2 4 4 9 7 15 8M32 22c7-4 15-5 21-2-4 4-9 7-15 8"
          stroke="#eab308"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Cross */}
        <path d="M32 15v41M22 27h20" stroke="#ef4444" strokeWidth="3.4" strokeLinecap="round" />
        {/* Serpent coiling around the cross */}
        <path
          d="M27 21c6 2 8 6 2 10-6 4-6 8 2 11 6 2 6 7-1 10"
          stroke="#facc15"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (themeId === "dmc") {
    // Devil May Cry — Crossed Rebellion (crimson) & Yamato (electric cyan) blades + demon crest
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Devil May Cry">
        {/* Demon wing silhouette */}
        <path
          d="M32 18l-18-6 5 12-9 6 12 4M32 18l18-6-5 12 9 6-12 4"
          stroke="#dc2626"
          strokeOpacity="0.65"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Rebellion Blade (Crimson) */}
        <path d="M16 14l32 36" stroke="#ef4444" strokeWidth="3.6" strokeLinecap="round" />
        <path d="M19 25l8-7" stroke="#f87171" strokeWidth="2.8" strokeLinecap="round" />
        {/* Yamato Katana (Vergil Electric Blue) */}
        <path d="M48 14L16 50" stroke="#38bdf8" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M38 20l8 7" stroke="#bae6fd" strokeWidth="2.6" strokeLinecap="round" />
        {/* Center ruby gem */}
        <polygon points="32,27 36,32 32,37 28,32" fill="#dc2626" stroke="#fca5a5" strokeWidth="1.5" />
      </svg>
    );
  }

  if (themeId === "apple") {
    // Minimalist Apple Liquid Glass emblem
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Apple Liquid Glass">
        <defs>
          <linearGradient id="appleGlassGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#60a5fa" />
            <stop offset="50%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#f472b6" />
          </linearGradient>
        </defs>
        <path
          d="M35 16c2-4 6-6 9-6-1 4-4 8-9 9-1-1-1-2 0-3z"
          fill="url(#appleGlassGrad)"
        />
        <path
          d="M44 23c-4 0-7 2-9 2s-5-2-9-2c-7 0-13 6-13 15 0 10 7 20 13 20 3 0 5-2 9-2s6 2 9 2c5 0 11-8 12-15-5-2-8-6-8-11 0-4 2-7 5-9-3-2-6 0-9 0z"
          fill="url(#appleGlassGrad)"
          fillOpacity="0.88"
          stroke="rgba(255,255,255,0.85)"
          strokeWidth="1.8"
        />
      </svg>
    );
  }

  if (themeId === "matrix") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Matrix">
        <rect x="8" y="8" width="48" height="48" rx="6" stroke="#00ff41" strokeWidth="3" fill="#020803" />
        <text x="16" y="30" fill="#00ff41" fontSize="14" fontFamily="monospace" fontWeight="bold">01</text>
        <text x="34" y="47" fill="#86efac" fontSize="14" fontFamily="monospace" fontWeight="bold">10</text>
      </svg>
    );
  }

  return null;
};

/** Fullmetal Alchemist: Brotherhood animated glowing transmutation circle overlay */
const FmaTransmutationBackdrop: React.FC<{ animated: boolean }> = ({ animated }) => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden flex items-center justify-center"
    >
      <svg
        viewBox="0 0 500 500"
        className={`w-[580px] h-[580px] max-w-[92vw] max-h-[92vh] opacity-[0.14] ${
          animated ? "irondock-fma-spin" : ""
        }`}
        fill="none"
      >
        {/* Outer rings */}
        <circle cx="250" cy="250" r="232" stroke="#eab308" strokeWidth="2.5" />
        <circle cx="250" cy="250" r="218" stroke="#b91c1c" strokeWidth="1.8" strokeDasharray="10 6" />
        <circle cx="250" cy="250" r="196" stroke="#eab308" strokeWidth="2" />
        {/* Hexagram (dual equilateral triangles — Brotherhood alchemical geometry) */}
        <polygon points="250,54 420,348 80,348" stroke="#eab308" strokeWidth="2.2" />
        <polygon points="250,446 420,152 80,152" stroke="#dc2626" strokeWidth="2.2" />
        {/* Inner transmutation rings & square */}
        <rect
          x="152"
          y="152"
          width="196"
          height="196"
          transform="rotate(45 250 250)"
          stroke="#f59e0b"
          strokeWidth="1.6"
        />
        <circle cx="250" cy="250" r="98" stroke="#38bdf8" strokeWidth="1.8" strokeDasharray="6 4" />
        <circle cx="250" cy="250" r="54" stroke="#eab308" strokeWidth="2" />
        {/* Node medallions */}
        {[0, 60, 120, 180, 240, 300].map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const cx = 250 + 196 * Math.cos(rad);
          const cy = 250 + 196 * Math.sin(rad);
          return <circle key={deg} cx={cx} cy={cy} r="14" stroke="#eab308" strokeWidth="1.8" fill="#14100d" />;
        })}
        {/* Central Flamel cross silhouette */}
        <path d="M250 206v88M228 232h44" stroke="#ef4444" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
      {/* Subtle Brotherhood blue transmutation spark glow */}
      {animated && (
        <div className="absolute h-72 w-72 rounded-full bg-sky-400/10 blur-3xl irondock-fma-pulse" />
      )}
    </div>
  );
};

/** Devil May Cry animated crimson embers + Vergil Yamato electric slash sparks canvas */
const DmcEmbersBackdrop: React.FC<{ animated: boolean }> = ({ animated }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!animated) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    interface Ember {
      x: number;
      y: number;
      vx: number;
      vy: number;
      size: number;
      alpha: number;
      cyan: boolean;
    }

    let embers: Ember[] = [];
    let slashTimer = 0;
    let activeSlash: { x1: number; y1: number; x2: number; y2: number; alpha: number; cyan: boolean } | null = null;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      embers = Array.from({ length: 42 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * 0.7,
        vy: -(0.5 + Math.random() * 1.4),
        size: 1.4 + Math.random() * 2.4,
        alpha: 0.25 + Math.random() * 0.55,
        cyan: Math.random() > 0.76,
      }));
    };

    resize();
    window.addEventListener("resize", resize);

    let rafId = 0;
    let lastTs = 0;

    const draw = (ts: number) => {
      rafId = window.requestAnimationFrame(draw);
      if (ts - lastTs < 45) return;
      lastTs = ts;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (const e of embers) {
        e.x += e.vx + Math.sin(ts / 900 + e.y / 60) * 0.25;
        e.y += e.vy;
        if (e.y < -10) {
          e.y = canvas.height + 10;
          e.x = Math.random() * canvas.width;
        }
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.size, 0, Math.PI * 2);
        ctx.fillStyle = e.cyan
          ? `rgba(56, 189, 248, ${e.alpha})`
          : `rgba(239, 68, 68, ${e.alpha})`;
        ctx.fill();
      }

      // Occasional subtle Rebellion / Yamato diagonal blade flash
      slashTimer += 1;
      if (slashTimer > 95 && !activeSlash) {
        slashTimer = 0;
        const startX = Math.random() * canvas.width * 0.7 + canvas.width * 0.15;
        const startY = Math.random() * canvas.height * 0.5 + canvas.height * 0.1;
        activeSlash = {
          x1: startX - 110,
          y1: startY + 70,
          x2: startX + 130,
          y2: startY - 90,
          alpha: 0.55,
          cyan: Math.random() > 0.45,
        };
      }
      if (activeSlash) {
        ctx.save();
        ctx.strokeStyle = activeSlash.cyan
          ? `rgba(56, 189, 248, ${activeSlash.alpha})`
          : `rgba(239, 68, 68, ${activeSlash.alpha})`;
        ctx.lineWidth = 2.2;
        ctx.shadowColor = activeSlash.cyan ? "#38bdf8" : "#dc2626";
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(activeSlash.x1, activeSlash.y1);
        ctx.lineTo(activeSlash.x2, activeSlash.y2);
        ctx.stroke();
        ctx.restore();
        activeSlash.alpha -= 0.045;
        if (activeSlash.alpha <= 0) activeSlash = null;
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [animated]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      {animated && <canvas ref={canvasRef} className="w-full h-full opacity-55" />}
      {/* Subtle DMC Style Rank watermark in bottom-right corner */}
      <div className="fixed bottom-16 lg:bottom-5 right-5 select-none text-right opacity-15">
        <div className="font-black italic tracking-tighter text-5xl text-red-500 drop-shadow-[0_0_12px_rgba(220,38,38,0.8)]">
          SSS
        </div>
        <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-sky-400">
          Smokin&apos; Sexy Style
        </div>
      </div>
    </div>
  );
};

/** Apple Liquid Glass ambient luminous mesh gradient orbs */
const AppleLiquidGlassBackdrop: React.FC<{ animated: boolean }> = ({ animated }) => {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
      <div
        className={`absolute -top-24 -left-24 h-96 w-96 rounded-full bg-sky-300/45 blur-3xl ${
          animated ? "irondock-liquid-float" : ""
        }`}
      />
      <div
        className={`absolute top-1/3 -right-24 h-[28rem] w-[28rem] rounded-full bg-violet-300/40 blur-3xl ${
          animated ? "irondock-liquid-float-alt" : ""
        }`}
      />
      <div
        className={`absolute -bottom-24 left-1/3 h-96 w-96 rounded-full bg-pink-200/45 blur-3xl ${
          animated ? "irondock-liquid-float" : ""
        }`}
      />
    </div>
  );
};

/** Subtle distribution watermark for Debian & SUSE Linux */
const DistroWatermark: React.FC<{ themeId: "debian" | "suse" }> = ({ themeId }) => (
  <div
    aria-hidden="true"
    className="pointer-events-none fixed bottom-16 lg:bottom-5 right-5 z-0 opacity-[0.11] select-none"
  >
    <ThemeEmblem themeId={themeId} className="h-36 w-36" />
  </div>
);

interface ThemeBackdropProps {
  themeId: string;
  showMatrixRain: boolean;
  animationsEnabled: boolean;
}

export const ThemeBackdrop: React.FC<ThemeBackdropProps> = ({
  themeId,
  showMatrixRain,
  animationsEnabled,
}) => {
  if (showMatrixRain) {
    return <MatrixRainCanvas active={true} />;
  }
  if (themeId === "apple") {
    return <AppleLiquidGlassBackdrop animated={animationsEnabled} />;
  }
  if (themeId === "fma") {
    return <FmaTransmutationBackdrop animated={animationsEnabled} />;
  }
  if (themeId === "dmc") {
    return <DmcEmbersBackdrop animated={animationsEnabled} />;
  }
  if (themeId === "debian" || themeId === "suse") {
    return <DistroWatermark themeId={themeId} />;
  }
  return null;
};
