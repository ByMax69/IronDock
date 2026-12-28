import React, { useEffect, useRef } from "react";
import { MatrixRainCanvas } from "./MatrixRainCanvas";

interface ThemeLogoProps {
  themeId: string;
  className?: string;
}

/** Theme emblems using official logos/artworks (Debian, SUSE, FF7 Cloud & Sephiroth) and crisp SVGs (Star Wars, FMA, DMC, Apple, Matrix). */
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

  if (themeId === "star_wars") {
    // Star Wars — Cyan Lightsaber catching violet Force Lightning
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none" aria-label="Logo Star Wars Sabre Laser">
        {/* Force lightning bolts caught on the blade */}
        <path
          d="M8 18 L20 22 L15 28 L31 30"
          stroke="#c084fc"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M14 44 L23 37 L21 33 L32 31"
          stroke="#a855f7"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Lightsaber outer cyan plasma glow */}
        <line x1="20" y1="50" x2="52" y2="10" stroke="#38bdf8" strokeWidth="7" strokeLinecap="round" opacity="0.45" />
        {/* Lightsaber white-hot core */}
        <line x1="20" y1="50" x2="52" y2="10" stroke="#f0f9ff" strokeWidth="2.8" strokeLinecap="round" />
        {/* Metallic lightsaber hilt */}
        <line x1="12" y1="58" x2="21" y2="48" stroke="#94a3b8" strokeWidth="5.5" strokeLinecap="round" />
        <line x1="15" y1="55" x2="18" y2="51" stroke="#1e293b" strokeWidth="3.5" strokeLinecap="round" />
        {/* Plasma clash capture point */}
        <circle cx="34" cy="31" r="5" fill="#e9d5ff" opacity="0.85" />
        <circle cx="34" cy="31" r="2.5" fill="#ffffff" />
      </svg>
    );
  }

  if (themeId === "fma") {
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

/**
 * Final Fantasy VII — Cloud (Midgar Mako) or Animated Front-Facing Sephiroth (Masamune + Flames + Black Feathers)
 */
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

    interface Feather {
      x: number;
      y: number;
      vx: number;
      vy: number;
      rot: number;
      vrot: number;
      size: number;
      alpha: number;
    }

    let particles: Particle[] = [];
    let feathers: Feather[] = [];
    let glintPhase = 0;

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      particles = Array.from({ length: variant === "sephiroth" ? 64 : 46 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * (variant === "sephiroth" ? 0.9 : 0.45),
        vy: -(0.45 + Math.random() * (variant === "sephiroth" ? 1.85 : 0.85)),
        r: 1.3 + Math.random() * 2.7,
        alpha: 0.28 + Math.random() * 0.6,
        phase: Math.random() * Math.PI * 2,
        alt: Math.random() > 0.7,
      }));
      feathers =
        variant === "sephiroth"
          ? Array.from({ length: 12 }, () => ({
              x: Math.random() * canvas.width,
              y: Math.random() * canvas.height,
              vx: 0.35 + Math.random() * 0.65,
              vy: 0.25 + Math.random() * 0.55,
              rot: Math.random() * Math.PI * 2,
              vrot: (Math.random() - 0.5) * 0.025,
              size: 10 + Math.random() * 14,
              alpha: 0.3 + Math.random() * 0.35,
            }))
          : [];
    };

    resize();
    window.addEventListener("resize", resize);

    let rafId = 0;
    let lastTs = 0;
    const draw = (ts: number) => {
      rafId = window.requestAnimationFrame(draw);
      if (ts - lastTs < 40) return;
      lastTs = ts;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Particles (Mako Lifestream for Cloud, Nibelheim Fire Embers for Sephiroth)
      for (const p of particles) {
        p.x += p.vx + Math.sin(ts / 900 + p.phase) * 0.45;
        p.y += p.vy;
        if (p.y < -12) {
          p.y = canvas.height + 12;
          p.x = Math.random() * canvas.width;
        }
        const glow = p.alpha * (0.72 + 0.28 * Math.sin(ts / 450 + p.phase));
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        if (variant === "cloud") {
          ctx.fillStyle = p.alt
            ? `rgba(110, 231, 183, ${glow})`
            : `rgba(45, 212, 191, ${glow})`;
        } else {
          ctx.fillStyle = p.alt
            ? `rgba(254, 240, 138, ${glow})`
            : `rgba(249, 115, 22, ${glow})`;
        }
        ctx.fill();
      }

      if (variant === "sephiroth") {
        // Animated Masamune metallic steel glint sweeping diagonally across Sephiroth's blade
        glintPhase = (ts % 4200) / 4200;
        if (glintPhase < 0.36) {
          const prog = glintPhase / 0.36;
          const bx1 = canvas.width * 0.28;
          const by1 = canvas.height * 0.42;
          const bx2 = canvas.width * 0.74;
          const by2 = canvas.height * 0.96;
          const gx = bx1 + (bx2 - bx1) * prog;
          const gy = by1 + (by2 - by1) * prog;
          const fade = Math.sin(prog * Math.PI);

          ctx.save();
          ctx.strokeStyle = `rgba(255, 237, 213, ${0.42 * fade})`;
          ctx.lineWidth = 2.6;
          ctx.shadowColor = "#fb923c";
          ctx.shadowBlur = 16;
          ctx.beginPath();
          ctx.moveTo(bx1, by1);
          ctx.lineTo(bx2, by2);
          ctx.stroke();

          // Bright traveling star-glint on the Masamune edge
          const rad = ctx.createRadialGradient(gx, gy, 1, gx, gy, 32);
          rad.addColorStop(0, `rgba(255, 255, 255, ${0.85 * fade})`);
          rad.addColorStop(0.35, `rgba(251, 146, 60, ${0.45 * fade})`);
          rad.addColorStop(1, "rgba(251, 146, 60, 0)");
          ctx.fillStyle = rad;
          ctx.beginPath();
          ctx.arc(gx, gy, 32, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Drifting black One-Winged Angel feathers
        for (const f of feathers) {
          f.x += f.vx + Math.sin(ts / 1200 + f.rot) * 0.4;
          f.y += f.vy;
          f.rot += f.vrot;
          if (f.y > canvas.height + 24 || f.x > canvas.width + 24) {
            f.x = Math.random() * canvas.width * 0.7;
            f.y = -20;
          }
          ctx.save();
          ctx.translate(f.x, f.y);
          ctx.rotate(f.rot);
          ctx.beginPath();
          ctx.ellipse(0, 0, f.size, f.size * 0.24, 0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(12, 10, 14, ${f.alpha + 0.25})`;
          ctx.strokeStyle = `rgba(251, 146, 60, ${f.alpha * 0.45})`;
          ctx.lineWidth = 0.8;
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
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
          variant === "cloud"
            ? "object-right opacity-[0.30]"
            : `object-top opacity-[0.34] ${animated ? "irondock-sephiroth-breathe" : ""}`
        }`}
      />
      {/* Atmospheric vignette + flickering Nibelheim flame glow for Sephiroth */}
      <div
        className={
          variant === "cloud"
            ? "absolute inset-0 bg-gradient-to-br from-[#05100f]/86 via-[#071614]/58 to-[#04231f]/40"
            : "absolute inset-0 bg-gradient-to-br from-[#120706]/82 via-[#190a08]/52 to-[#3b1208]/36"
        }
      />
      {variant === "sephiroth" && animated && (
        <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-orange-600/20 via-red-700/10 to-transparent irondock-fma-pulse" />
      )}
      {animated && <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-80" />}
    </div>
  );
};

/**
 * Star Wars — Animated Lightsaber intercepting & capturing crackling Force Lightning in deep space
 */
const StarWarsBackdrop: React.FC<{ animated: boolean }> = ({ animated }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const shouldAnimate = animated && !reducedMotion;

    interface Star {
      x: number;
      y: number;
      r: number;
      phase: number;
    }

    interface Spark {
      x: number;
      y: number;
      vx: number;
      vy: number;
      life: number;
      maxLife: number;
      purple: boolean;
    }

    let stars: Star[] = [];
    let sparks: Spark[] = [];

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      stars = Array.from({ length: 85 }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: 0.6 + Math.random() * 1.5,
        phase: Math.random() * Math.PI * 2,
      }));
    };

    resize();
    window.addEventListener("resize", resize);

    /** Recursive midpoint-displacement jagged Force Lightning bolt */
    const buildLightningPath = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      displace: number,
      depth: number
    ): [number, number][] => {
      if (depth <= 0) return [[x1, y1], [x2, y2]];
      const mx = (x1 + x2) / 2 + (Math.random() - 0.5) * displace;
      const my = (y1 + y2) / 2 + (Math.random() - 0.5) * displace;
      const left = buildLightningPath(x1, y1, mx, my, displace * 0.55, depth - 1);
      const right = buildLightningPath(mx, my, x2, y2, displace * 0.55, depth - 1);
      return [...left.slice(0, -1), ...right];
    };

    const strokeBolt = (pts: [number, number][], outerColor: string, coreColor: string, width: number) => {
      if (pts.length < 2) return;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Outer violet-electric aura
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.strokeStyle = outerColor;
      ctx.lineWidth = width * 3.2;
      ctx.shadowColor = "#a855f7";
      ctx.shadowBlur = 22;
      ctx.stroke();

      // Blazing white-violet core
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = width;
      ctx.shadowColor = "#e9d5ff";
      ctx.shadowBlur = 8;
      ctx.stroke();
      ctx.restore();
    };

    const drawFrame = (ts: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // 1. Deep space twinkling starfield
      for (const s of stars) {
        const tw = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(ts / 900 + s.phase));
        ctx.fillStyle = `rgba(226, 232, 240, ${tw})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Lightsaber geometry (defensive diagonal guard across right/center-right)
      const swayX = shouldAnimate ? Math.sin(ts / 1400) * 6 : 0;
      const swayY = shouldAnimate ? Math.cos(ts / 1700) * 4 : 0;

      const hiltEndX = w * 0.55 + swayX;
      const hiltEndY = h * 0.89 + swayY;
      const emitterX = w * 0.61 + swayX;
      const emitterY = h * 0.77 + swayY;
      const tipX = w * 0.87 + swayX;
      const tipY = h * 0.16 + swayY;

      // Capture point along the lightsaber blade where Force Lightning hits & is absorbed!
      const captureT = shouldAnimate ? 0.46 + Math.sin(ts / 650) * 0.14 : 0.48;
      const capX = emitterX + (tipX - emitterX) * captureT;
      const capY = emitterY + (tipY - emitterY) * captureT;

      // 3. Draw crackling Sith Force Lightning arcs flying IN and being CAPTURED on the blade
      const originLeftX = w * 0.06;
      const originLeftY = h * (0.24 + (shouldAnimate ? Math.sin(ts / 850) * 0.06 : 0));
      const originTopX = w * 0.28;
      const originTopY = h * 0.05;

      const bolt1 = buildLightningPath(originLeftX, originLeftY, capX, capY, 72, 5);
      strokeBolt(bolt1, "rgba(168, 85, 247, 0.55)", "rgba(243, 232, 255, 0.92)", 1.9);

      // Secondary upper lightning arc also pulled into the lightsaber blade
      const cap2T = Math.min(0.82, captureT + 0.16);
      const cap2X = emitterX + (tipX - emitterX) * cap2T;
      const cap2Y = emitterY + (tipY - emitterY) * cap2T;
      const bolt2 = buildLightningPath(originTopX, originTopY, cap2X, cap2Y, 58, 5);
      strokeBolt(bolt2, "rgba(147, 51, 234, 0.45)", "rgba(233, 213, 255, 0.82)", 1.5);

      // Subtle third arc branching from left into the lower blade
      if (!shouldAnimate || Math.sin(ts / 180) > -0.35) {
        const cap3T = Math.max(0.18, captureT - 0.16);
        const cap3X = emitterX + (tipX - emitterX) * cap3T;
        const cap3Y = emitterY + (tipY - emitterY) * cap3T;
        const bolt3 = buildLightningPath(originLeftX, originLeftY + 50, cap3X, cap3Y, 46, 4);
        strokeBolt(bolt3, "rgba(192, 132, 252, 0.4)", "rgba(245, 208, 254, 0.78)", 1.2);
      }

      // 4. Draw Lightsaber Plasma Blade (multi-layer humming cyan-blue glow + blazing white core)
      const humFlicker = shouldAnimate ? 0.88 + Math.random() * 0.24 : 1;
      ctx.save();
      ctx.lineCap = "round";

      // Wide ambient plasma aura
      ctx.strokeStyle = `rgba(14, 165, 233, ${0.24 * humFlicker})`;
      ctx.lineWidth = 34;
      ctx.shadowColor = "#38bdf8";
      ctx.shadowBlur = 40;
      ctx.beginPath();
      ctx.moveTo(emitterX, emitterY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Intense mid plasma sheath
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.72 * humFlicker})`;
      ctx.lineWidth = 14;
      ctx.shadowColor = "#0ea5e9";
      ctx.shadowBlur = 22;
      ctx.beginPath();
      ctx.moveTo(emitterX, emitterY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // White-hot plasma core
      ctx.strokeStyle = "#f8fafc";
      ctx.lineWidth = 5.2;
      ctx.shadowColor = "#ffffff";
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(emitterX, emitterY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();
      ctx.restore();

      // 5. Captured lightning crawling tightly along the blade surface
      const crawlStartT = Math.max(0.08, captureT - 0.28);
      const crawlEndT = Math.min(0.94, captureT + 0.28);
      const crawlBolt = buildLightningPath(
        emitterX + (tipX - emitterX) * crawlStartT,
        emitterY + (tipY - emitterY) * crawlStartT,
        emitterX + (tipX - emitterX) * crawlEndT,
        emitterY + (tipY - emitterY) * crawlEndT,
        24,
        4
      );
      strokeBolt(crawlBolt, "rgba(192, 132, 252, 0.55)", "rgba(255, 255, 255, 0.9)", 1.2);

      // 6. Metallic Lightsaber Hilt (emitter shroud + grip bands + pommel)
      ctx.save();
      ctx.lineCap = "butt";
      ctx.strokeStyle = "#64748b";
      ctx.lineWidth = 15;
      ctx.beginPath();
      ctx.moveTo(hiltEndX, hiltEndY);
      ctx.lineTo(emitterX, emitterY);
      ctx.stroke();

      // Dark ribbed grip section
      const gx1 = hiltEndX + (emitterX - hiltEndX) * 0.18;
      const gy1 = hiltEndY + (emitterY - hiltEndY) * 0.18;
      const gx2 = hiltEndX + (emitterX - hiltEndX) * 0.72;
      const gy2 = hiltEndY + (emitterY - hiltEndY) * 0.72;
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 13;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(gx1, gy1);
      ctx.lineTo(gx2, gy2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Emitter ring highlight
      ctx.strokeStyle = "#e2e8f0";
      ctx.lineWidth = 17;
      ctx.beginPath();
      ctx.moveTo(emitterX - (emitterX - hiltEndX) * 0.12, emitterY - (emitterY - hiltEndY) * 0.12);
      ctx.lineTo(emitterX, emitterY);
      ctx.stroke();
      ctx.restore();

      // 7. Blazing Plasma-Lightning Clash Capture Flare on the blade
      const flareRadius = 56 * (shouldAnimate ? 0.85 + Math.random() * 0.3 : 1);
      const clashGrad = ctx.createRadialGradient(capX, capY, 2, capX, capY, flareRadius);
      clashGrad.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      clashGrad.addColorStop(0.25, "rgba(216, 180, 254, 0.78)");
      clashGrad.addColorStop(0.55, "rgba(56, 189, 248, 0.42)");
      clashGrad.addColorStop(1, "rgba(14, 165, 233, 0)");
      ctx.fillStyle = clashGrad;
      ctx.beginPath();
      ctx.arc(capX, capY, flareRadius, 0, Math.PI * 2);
      ctx.fill();

      // 8. Flying electric clash sparks radiating from the capture point
      if (shouldAnimate) {
        for (let k = 0; k < 3; k++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = 1.6 + Math.random() * 4.2;
          sparks.push({
            x: capX + (Math.random() - 0.5) * 14,
            y: capY + (Math.random() - 0.5) * 14,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            life: 0,
            maxLife: 14 + Math.random() * 18,
            purple: Math.random() > 0.48,
          });
        }
        if (sparks.length > 65) sparks = sparks.slice(-65);

        for (let i = sparks.length - 1; i >= 0; i--) {
          const sp = sparks[i];
          sp.x += sp.vx;
          sp.y += sp.vy;
          sp.vx *= 0.95;
          sp.vy *= 0.95;
          sp.life += 1;
          if (sp.life >= sp.maxLife) {
            sparks.splice(i, 1);
            continue;
          }
          const alpha = 1 - sp.life / sp.maxLife;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = sp.purple
            ? `rgba(216, 180, 254, ${alpha})`
            : `rgba(125, 211, 252, ${alpha})`;
          ctx.fill();
        }
      }
    };

    if (!shouldAnimate) {
      drawFrame(0);
      return () => {
        window.removeEventListener("resize", resize);
      };
    }

    let rafId = 0;
    let lastTs = 0;
    const loop = (ts: number) => {
      rafId = window.requestAnimationFrame(loop);
      if (ts - lastTs < 45) return;
      lastTs = ts;
      drawFrame(ts);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [animated]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_75%_40%,rgba(14,165,233,0.14),rgba(5,8,17,0.92)_65%)]" />
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full opacity-65" />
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
  if (themeId === "star_wars") {
    return <StarWarsBackdrop animated={animationsEnabled} />;
  }
  if (themeId === "debian" || themeId === "suse") {
    return <DistroWatermark themeId={themeId} />;
  }
  return null;
};
