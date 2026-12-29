/**
 * Procedural Web Audio API sound effects for themed UI validations:
 * - Final Fantasy VII (Cloud / Sephiroth): iconic crystalline FF7 menu confirm chime.
 * - Star Wars: lightsaber plasma snap-hum + captured Force lightning electric crackle.
 * Zero external audio assets required; respects user mute setting and browser autoplay rules.
 */

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

/**
 * Final Fantasy VII — Crystalline Menu Confirm Chime ("tink-ding!")
 * Quick ascending two-tone bell shimmer characteristic of FF7 option validation.
 */
export function playFf7ConfirmSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.18, now);
  master.connect(ctx.destination);

  // Note 1: crisp grace chime (B5 -> 987.77 Hz)
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = "triangle";
  osc1.frequency.setValueAtTime(987.77, now);
  gain1.gain.setValueAtTime(0.0001, now);
  gain1.gain.linearRampToValueAtTime(0.75, now + 0.006);
  gain1.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);
  osc1.connect(gain1);
  gain1.connect(master);
  osc1.start(now);
  osc1.stop(now + 0.1);

  // Note 2: bright iconic FF7 confirm bell (E6 -> 1318.51 Hz + octave/fifth shimmer)
  const t2 = now + 0.048;
  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = "sine";
  osc2.frequency.setValueAtTime(1318.51, t2);
  gain2.gain.setValueAtTime(0.0001, t2);
  gain2.gain.linearRampToValueAtTime(0.95, t2 + 0.006);
  gain2.gain.exponentialRampToValueAtTime(0.0008, t2 + 0.28);
  osc2.connect(gain2);
  gain2.connect(master);
  osc2.start(t2);
  osc2.stop(t2 + 0.29);

  // Harmonic crystalline overtone (B6 -> 1975.53 Hz)
  const osc3 = ctx.createOscillator();
  const gain3 = ctx.createGain();
  osc3.type = "sine";
  osc3.frequency.setValueAtTime(1975.53, t2);
  gain3.gain.setValueAtTime(0.0001, t2);
  gain3.gain.linearRampToValueAtTime(0.35, t2 + 0.005);
  gain3.gain.exponentialRampToValueAtTime(0.0008, t2 + 0.21);
  osc3.connect(gain3);
  gain3.connect(master);
  osc3.start(t2);
  osc3.stop(t2 + 0.22);
}

/**
 * Star Wars — Lightsaber plasma snap-hum + Force Lightning capture crackle
 */
export function playStarWarsConfirmSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.20, now);
  master.connect(ctx.destination);

  // 1. Lightsaber twin detuned plasma oscillators through a resonant sweeping filter ("vwoom!")
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.setValueAtTime(3.2, now);
  filter.frequency.setValueAtTime(280, now);
  filter.frequency.exponentialRampToValueAtTime(1450, now + 0.065);
  filter.frequency.exponentialRampToValueAtTime(420, now + 0.28);

  const humGain = ctx.createGain();
  humGain.gain.setValueAtTime(0.0001, now);
  humGain.gain.linearRampToValueAtTime(0.85, now + 0.02);
  humGain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);

  const oscA = ctx.createOscillator();
  oscA.type = "sawtooth";
  oscA.frequency.setValueAtTime(98, now);
  oscA.frequency.exponentialRampToValueAtTime(146, now + 0.08);
  oscA.frequency.exponentialRampToValueAtTime(112, now + 0.28);

  const oscB = ctx.createOscillator();
  oscB.type = "sawtooth";
  oscB.frequency.setValueAtTime(102.5, now);
  oscB.frequency.exponentialRampToValueAtTime(151, now + 0.08);
  oscB.frequency.exponentialRampToValueAtTime(116, now + 0.28);

  oscA.connect(filter);
  oscB.connect(filter);
  filter.connect(humGain);
  humGain.connect(master);

  oscA.start(now);
  oscB.start(now);
  oscA.stop(now + 0.31);
  oscB.stop(now + 0.31);

  // 2. Brief Force Lightning electric snap/crackle absorbed into the blade ("kssht!")
  const sampleCount = Math.floor(ctx.sampleRate * 0.11);
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    // Jagged electric crackle bursts
    const burst = Math.sin(i * 0.19) > 0.3 ? 1 : 0.25;
    data[i] = (Math.random() * 2 - 1) * burst * Math.exp(-i / (sampleCount * 0.45));
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.setValueAtTime(2200, now);

  const crackleGain = ctx.createGain();
  crackleGain.gain.setValueAtTime(0.45, now);
  crackleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

  noise.connect(hp);
  hp.connect(crackleGain);
  crackleGain.connect(master);
  noise.start(now);
  noise.stop(now + 0.11);
}

export function playSoundPack(soundPack?: string | null): void {
  if (soundPack === "ff7") {
    playFf7ConfirmSound();
  } else if (soundPack === "star_wars") {
    playStarWarsConfirmSound();
  }
}

export function hasSoundPack(soundPack?: string | null): boolean {
  return soundPack === "ff7" || soundPack === "star_wars";
}

export function playThemeConfirmSound(themeId: string, soundPack?: string | null): void {
  if (soundPack && soundPack !== "none") {
    playSoundPack(soundPack);
    return;
  }
  if (themeId === "ff7_cloud" || themeId === "ff7_sephiroth") {
    playFf7ConfirmSound();
  } else if (themeId === "star_wars") {
    playStarWarsConfirmSound();
  }
}

export function hasThemeSound(themeId: string, soundPack?: string | null): boolean {
  if (hasSoundPack(soundPack)) return true;
  return themeId === "ff7_cloud" || themeId === "ff7_sephiroth" || themeId === "star_wars";
}
