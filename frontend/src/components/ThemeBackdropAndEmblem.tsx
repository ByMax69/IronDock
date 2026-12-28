import React, { useEffect, useRef } from "react";
import { MatrixRainCanvas } from "./MatrixRainCanvas";

interface ThemeLogoProps {
  themeId: string;
  className?: string;
}

/** Theme emblems using official logos/artworks (Debian, SUSE, FF7 Cloud & Sephiroth) and crisp SVGs (FMA, DMC, Apple, Matrix). */
export const ThemeEmblem: React.FC<ThemeLogoProps> = ({ themeId, className = "h-5 w-5" }) => {
  if (themeId === "debian") {
    return (
      <img
        src="/themes/debian-logo.png"
        alt="Logo officiel Debian"
        className={`${className} object-contain select-none`}
        draggable={false}
      />
    );
  }

  if (themeId === "suse") {
    return (
      <img
        src="/themes/suse-logo.png"
        alt="Logo officiel SUSE Linux"
        className={`${className} object-contain select-none`}
        draggable={false}
      />
    );
  }

  if (themeId === "ff7_cloud") {
    return (
      <img
        src="/themes/ff7-cloud-avatar.webp"
        alt="Final Fantasy VII — Cloud Strife"
        className={`${className} rounded-full object-cover ring-1 ring-emerald-400/80 select-none`}
        draggable={false}
      />
    );
  }

  if (themeId === "ff7_sephiroth") {
    return (
      <img
        src="/themes/ff7-sephiroth-avatar.webp"
        alt="Final Fantasy VII — Sephiroth"
        className={`${className} rounded-full object-cover ring-1 ring-orange-400/80 select-none`}
        draggable={false}
      />
    );
  }

  if (themeId === "fma") {
    // Fullmetal Alchemist: Brotherhood — Flamel Cross (winged & crowned cross with serpent)
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Fullmetal Alchemist">
        <path d="M25 13l3-5 4 4 4-4 3 5z" fill="#eab308" />
        <path
          d="M32 22c-7-4-15-5-21-2 4 4 9 7 15 8M32 22c7-4 15-5 21-2-4 4-9 7-15 8"
          stroke="#eab308"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M32 15v41M22 27h20" stroke="#ef4444" strokeWidth="3.4" strokeLinecap="round" />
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
        <path
          d="M32 18l-18-6 5 12-9 6 12 4M32 18l18-6-5 12 9 6-12 4"
          stroke="#dc2626"
          strokeOpacity="0.65"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <path d="M16 14l32 36" stroke="#ef4444" strokeWidth="3.6" strokeLinecap="round" />
        <path d="M19 25l8-7" stroke="#f87171" strokeWidth="2.8" strokeLinecap="round" />
        <path d="M48 14L16 50" stroke="#38bdf8" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M38 20l8 7" stroke="#bae6fd" strokeWidth="2.6" strokeLinecap="round" />
        <polygon points="32,27 36,32 32,37 28,32" fill="#dc2626" stroke="#fca5a5" strokeWidth="1.5" />
      </svg>
    );
  }

  if (themeId === "apple") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Apple Liquid Glass">
        <defs>
          <linearGradient id="appleGlassGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#60a5fa" />
            <stop offset="50%" stopColor="#818cf8" />
            <stop offset="100%" stopColor="#f472b6" />
          </linearGradient>
        </defs>
        <path d="M35 16c2-4 6-6 9-6-1 4-4 8-9 9-1-1-1-2 0-3z" fill="url(#appleGlassGrad)" />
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

/** Fullmetal Alchemist: Brotherhood — Authentic Human Transmutation Circle rotating backdrop */
const FmaTransmutationBackdrop: React.FC<{ animated: boolean }> = ({ animated }) => {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden flex items-center justify-center"
    >
      <img
        src="/themes/fma-circle.png"
        alt=""
        draggable={false}
        className={`w-[620px] h-[620px] max-w-[92vw] max-h-[92vh] object-contain opacity-[0.20] drop-shadow-[0_0_18px_rgba(234,179,8,0.45)] select-none ${
          animated ? "irondock-fma-spin" : ""
        }`}
      />
      {animated && (
        <div className="absolute h-80 w-80 rounded-full bg-sky-400/12 blur-3xl irondock-fma-pulse" />
      )}
    </div>
  );
};

/** Final Fantasy VII — Authentic Cloud (Midgar Mako) or Sephiroth (Nibelheim Flames) backdrop + ambient particles */
const Ff7Backdrop: React.FC<{ variant: "cloud" | "sephiroth"; animated: boolean }> = ({
  variant,
  animated,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!animated) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    interface Particle {
      x: number;
      y: number;
      vx: number;
      vy: number;
      r: number;
      alpha: number;
      phase: number;
      alt: boolean;
    }

    let particles: Particle[] = [];
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      particles = Array.from({ length: 44 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * 0.45,
        vy: -(0.35 + Math.random() * (variant === "sephiroth" ? 1.35 : 0.85)),
        r: 1.3 + Math.random() * 2.6,
        alpha: 0.25 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2,
        alt: Math.random() > 0.72,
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

      for (const p of particles) {
        p.x += p.vx + Math.sin(ts / 1100 + p.phase) * 0.35;
        p.y += p.vy;
        if (p.y < -12) {
          p.y = canvas.height + 12;
          p.x = Math.random() * canvas.width;
        }
        const glow = p.alpha * (0.75 + 0.25 * Math.sin(ts / 500 + p.phase));
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        if (variant === "cloud") {
          // Lifestream Mako emerald & cyan motes
          ctx.fillStyle = p.alt
            ? `rgba(110, 231, 183, ${glow})`
            : `rgba(45, 212, 191, ${glow})`;
        } else {
          // Nibelheim flame embers & Masamune silver sparks
          ctx.fillStyle = p.alt
            ? `rgba(254, 215, 170, ${glow})`
            : `rgba(249, 115, 22, ${glow})`;
        }
        ctx.fill();
      }
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [variant, animated]);

  const bgSrc = variant === "cloud" ? "/themes/ff7-cloud-bg.webp" : "/themes/ff7-sephiroth-bg.webp";

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none">
      <img
        src={bgSrc}
        alt=""
        draggable={false}
        className={`h-full w-full object-cover ${
          variant === "cloud" ? "object-right opacity-[0.30]" : "object-center opacity-[0.30]"
        }`}
      />
      {/* Soft atmospheric vignette preserving maximum UI contrast */}
      <div
        className={
          variant === "cloud"
            ? "absolute inset-0 bg-gradient-to-br from-[#05100f]/88 via-[#071614]/60 to-[#04231f]/42"
            : "absolute inset-0 bg-gradient-to-br from-[#120706]/88 via-[#190a08]/58 to-[#311108]/40"
        }
      />
      {animated && <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-70" />}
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

/** Authentic distribution watermark for Debian & SUSE Linux */
const DistroWatermark: React.FC<{ themeId: "debian" | "suse" }> = ({ themeId }) => (
  <div
    aria-hidden="true"
    className="pointer-events-none fixed bottom-16 lg:bottom-5 right-5 z-0 opacity-[0.14] select-none"
  >
    <ThemeEmblem
      themeId={themeId}
      className={themeId === "suse" ? "w-52 h-auto" : "h-36 w-36"}
    />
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
  if (themeId === "ff7_cloud") {
    return <Ff7Backdrop variant="cloud" animated={animationsEnabled} />;
  }
  if (themeId === "ff7_sephiroth") {
    return <Ff7Backdrop variant="sephiroth" animated={animationsEnabled} />;
  }
  if (themeId === "debian" || themeId === "suse") {
    return <DistroWatermark themeId={themeId} />;
  }
  return null;
};
