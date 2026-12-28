/**
 * Physical PC XT/AT keymap translation for QEMU VNC (noVNC QEMU Extended Key Event)
 * and SPICE (spice-html5 AT scancodes).
 *
 * Why this is needed:
 * Mobile virtual keyboards (iOS / Android) emit Unicode characters without physical
 * keyboard `code` scancodes. When noVNC sends raw keysyms without a physical `code`,
 * QEMU translates them using its default `en-us` (QWERTY) keymap — causing AZERTY guest
 * VMs to receive scrambled letters/digits (e.g. 'a' -> 'q', 'm' -> ',', '1' -> '&').
 * By emitting the exact physical DOM `code` (e.g. "KeyQ" for French 'a', Shift+"Digit1"
 * for French '1', AltRight+"Digit0" for French '@'), QEMU forwards the true hardware
 * scancode so the AZERTY guest OS types the exact intended character.
 */

export type ConsoleKeymap = "fr" | "us";

const KEYMAP_STORAGE_KEY = "irondock_console_keymap_v1";

export function getDefaultConsoleKeymap(): ConsoleKeymap {
  if (typeof window === "undefined") return "fr";
  try {
    const saved = localStorage.getItem(KEYMAP_STORAGE_KEY);
    if (saved === "fr" || saved === "us") return saved;
  } catch {
    // ignore
  }
  const lang = (navigator.language || "").toLowerCase();
  return lang.startsWith("fr") ? "fr" : "us";
}

export function saveConsoleKeymap(layout: ConsoleKeymap): void {
  try {
    localStorage.setItem(KEYMAP_STORAGE_KEY, layout);
  } catch {
    // ignore
  }
}

export interface PhysicalKeyStroke {
  /** DOM physical KeyboardEvent.code (mapped to XT scancode by noVNC) */
  code: string;
  /** US-QWERTY keysym corresponding to that physical key (fallback if QEMU Extended Key Event is off) */
  usKeysym: number;
  /** Legacy keyCode expected by spice-html5's AT scancode table */
  spiceCode: number;
  shift?: boolean;
  altGr?: boolean;
}

function isFirefoxBrowser(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("Firefox");
}

function spiceCodeFor(code: string, defaultCode: number): number {
  if (!isFirefoxBrowser()) return defaultCode;
  if (code === "Minus") return 173;
  if (code === "Equal") return 61;
  if (code === "Semicolon") return 59;
  return defaultCode;
}

interface RawKeyDef {
  code: string;
  spice: number;
  unshiftedUs: number;
  shiftedUs: number;
}

const KEYS: Record<string, RawKeyDef> = {
  Backquote: { code: "Backquote", spice: 192, unshiftedUs: 0x60, shiftedUs: 0x7e },
  Digit1: { code: "Digit1", spice: 49, unshiftedUs: 0x31, shiftedUs: 0x21 },
  Digit2: { code: "Digit2", spice: 50, unshiftedUs: 0x32, shiftedUs: 0x40 },
  Digit3: { code: "Digit3", spice: 51, unshiftedUs: 0x33, shiftedUs: 0x23 },
  Digit4: { code: "Digit4", spice: 52, unshiftedUs: 0x34, shiftedUs: 0x24 },
  Digit5: { code: "Digit5", spice: 53, unshiftedUs: 0x35, shiftedUs: 0x25 },
  Digit6: { code: "Digit6", spice: 54, unshiftedUs: 0x36, shiftedUs: 0x5e },
  Digit7: { code: "Digit7", spice: 55, unshiftedUs: 0x37, shiftedUs: 0x26 },
  Digit8: { code: "Digit8", spice: 56, unshiftedUs: 0x38, shiftedUs: 0x2a },
  Digit9: { code: "Digit9", spice: 57, unshiftedUs: 0x39, shiftedUs: 0x28 },
  Digit0: { code: "Digit0", spice: 48, unshiftedUs: 0x30, shiftedUs: 0x29 },
  Minus: { code: "Minus", spice: 189, unshiftedUs: 0x2d, shiftedUs: 0x5f },
  Equal: { code: "Equal", spice: 187, unshiftedUs: 0x3d, shiftedUs: 0x2b },

  KeyQ: { code: "KeyQ", spice: 81, unshiftedUs: 0x71, shiftedUs: 0x51 },
  KeyW: { code: "KeyW", spice: 87, unshiftedUs: 0x77, shiftedUs: 0x57 },
  KeyE: { code: "KeyE", spice: 69, unshiftedUs: 0x65, shiftedUs: 0x45 },
  KeyR: { code: "KeyR", spice: 82, unshiftedUs: 0x72, shiftedUs: 0x52 },
  KeyT: { code: "KeyT", spice: 84, unshiftedUs: 0x74, shiftedUs: 0x54 },
  KeyY: { code: "KeyY", spice: 89, unshiftedUs: 0x79, shiftedUs: 0x59 },
  KeyU: { code: "KeyU", spice: 85, unshiftedUs: 0x75, shiftedUs: 0x55 },
  KeyI: { code: "KeyI", spice: 73, unshiftedUs: 0x69, shiftedUs: 0x49 },
  KeyO: { code: "KeyO", spice: 79, unshiftedUs: 0x6f, shiftedUs: 0x4f },
  KeyP: { code: "KeyP", spice: 80, unshiftedUs: 0x70, shiftedUs: 0x50 },
  BracketLeft: { code: "BracketLeft", spice: 219, unshiftedUs: 0x5b, shiftedUs: 0x7b },
  BracketRight: { code: "BracketRight", spice: 221, unshiftedUs: 0x5d, shiftedUs: 0x7d },

  KeyA: { code: "KeyA", spice: 65, unshiftedUs: 0x61, shiftedUs: 0x41 },
  KeyS: { code: "KeyS", spice: 83, unshiftedUs: 0x73, shiftedUs: 0x53 },
  KeyD: { code: "KeyD", spice: 68, unshiftedUs: 0x64, shiftedUs: 0x44 },
  KeyF: { code: "KeyF", spice: 70, unshiftedUs: 0x66, shiftedUs: 0x46 },
  KeyG: { code: "KeyG", spice: 71, unshiftedUs: 0x67, shiftedUs: 0x47 },
  KeyH: { code: "KeyH", spice: 72, unshiftedUs: 0x68, shiftedUs: 0x48 },
  KeyJ: { code: "KeyJ", spice: 74, unshiftedUs: 0x6a, shiftedUs: 0x4a },
  KeyK: { code: "KeyK", spice: 75, unshiftedUs: 0x6b, shiftedUs: 0x4b },
  KeyL: { code: "KeyL", spice: 76, unshiftedUs: 0x6c, shiftedUs: 0x4c },
  Semicolon: { code: "Semicolon", spice: 186, unshiftedUs: 0x3b, shiftedUs: 0x3a },
  Quote: { code: "Quote", spice: 222, unshiftedUs: 0x27, shiftedUs: 0x22 },
  Backslash: { code: "Backslash", spice: 220, unshiftedUs: 0x5c, shiftedUs: 0x7c },

  IntlBackslash: { code: "IntlBackslash", spice: 0, unshiftedUs: 0x3c, shiftedUs: 0x3e },
  KeyZ: { code: "KeyZ", spice: 90, unshiftedUs: 0x7a, shiftedUs: 0x5a },
  KeyX: { code: "KeyX", spice: 88, unshiftedUs: 0x78, shiftedUs: 0x58 },
  KeyC: { code: "KeyC", spice: 67, unshiftedUs: 0x63, shiftedUs: 0x43 },
  KeyV: { code: "KeyV", spice: 86, unshiftedUs: 0x76, shiftedUs: 0x56 },
  KeyB: { code: "KeyB", spice: 66, unshiftedUs: 0x62, shiftedUs: 0x42 },
  KeyN: { code: "KeyN", spice: 78, unshiftedUs: 0x6e, shiftedUs: 0x4e },
  KeyM: { code: "KeyM", spice: 77, unshiftedUs: 0x6d, shiftedUs: 0x4d },
  Comma: { code: "Comma", spice: 188, unshiftedUs: 0x2c, shiftedUs: 0x3c },
  Period: { code: "Period", spice: 190, unshiftedUs: 0x2e, shiftedUs: 0x3e },
  Slash: { code: "Slash", spice: 191, unshiftedUs: 0x2f, shiftedUs: 0x3f },

  Space: { code: "Space", spice: 32, unshiftedUs: 0x20, shiftedUs: 0x20 },
  Enter: { code: "Enter", spice: 13, unshiftedUs: 0xff0d, shiftedUs: 0xff0d },
  Tab: { code: "Tab", spice: 9, unshiftedUs: 0xff09, shiftedUs: 0xff09 },
};

function stroke(keyName: keyof typeof KEYS, mods: { shift?: boolean; altGr?: boolean } = {}): PhysicalKeyStroke {
  const k = KEYS[keyName];
  return {
    code: k.code,
    usKeysym: mods.shift ? k.shiftedUs : k.unshiftedUs,
    spiceCode: spiceCodeFor(k.code, k.spice),
    shift: Boolean(mods.shift),
    altGr: Boolean(mods.altGr),
  };
}

/** Standard French PC AZERTY (ISO 105-key) character -> physical key stroke table */
const FR_AZERTY_MAP: Record<string, [keyof typeof KEYS, { shift?: boolean; altGr?: boolean }?]> = {
  // Number row
  "²": ["Backquote"],
  "&": ["Digit1"],
  "1": ["Digit1", { shift: true }],
  "é": ["Digit2"],
  "2": ["Digit2", { shift: true }],
  "~": ["Digit2", { altGr: true }],
  '"': ["Digit3"],
  "3": ["Digit3", { shift: true }],
  "#": ["Digit3", { altGr: true }],
  "'": ["Digit4"],
  "4": ["Digit4", { shift: true }],
  "{": ["Digit4", { altGr: true }],
  "(": ["Digit5"],
  "5": ["Digit5", { shift: true }],
  "[": ["Digit5", { altGr: true }],
  "-": ["Digit6"],
  "6": ["Digit6", { shift: true }],
  "|": ["Digit6", { altGr: true }],
  "è": ["Digit7"],
  "7": ["Digit7", { shift: true }],
  "`": ["Digit7", { altGr: true }],
  "_": ["Digit8"],
  "8": ["Digit8", { shift: true }],
  "\\": ["Digit8", { altGr: true }],
  "ç": ["Digit9"],
  "9": ["Digit9", { shift: true }],
  "^": ["Digit9", { altGr: true }],
  "à": ["Digit0"],
  "0": ["Digit0", { shift: true }],
  "@": ["Digit0", { altGr: true }],
  ")": ["Minus"],
  "°": ["Minus", { shift: true }],
  "]": ["Minus", { altGr: true }],
  "=": ["Equal"],
  "+": ["Equal", { shift: true }],
  "}": ["Equal", { altGr: true }],

  // Top letter row (AZERTYUIOP)
  a: ["KeyQ"], A: ["KeyQ", { shift: true }],
  z: ["KeyW"], Z: ["KeyW", { shift: true }],
  e: ["KeyE"], E: ["KeyE", { shift: true }], "€": ["KeyE", { altGr: true }],
  r: ["KeyR"], R: ["KeyR", { shift: true }],
  t: ["KeyT"], T: ["KeyT", { shift: true }],
  y: ["KeyY"], Y: ["KeyY", { shift: true }],
  u: ["KeyU"], U: ["KeyU", { shift: true }],
  i: ["KeyI"], I: ["KeyI", { shift: true }],
  o: ["KeyO"], O: ["KeyO", { shift: true }],
  p: ["KeyP"], P: ["KeyP", { shift: true }],
  "$": ["BracketRight"],
  "£": ["BracketRight", { shift: true }],

  // Home row (QSDFGHJKLM)
  q: ["KeyA"], Q: ["KeyA", { shift: true }],
  s: ["KeyS"], S: ["KeyS", { shift: true }],
  d: ["KeyD"], D: ["KeyD", { shift: true }],
  f: ["KeyF"], F: ["KeyF", { shift: true }],
  g: ["KeyG"], G: ["KeyG", { shift: true }],
  h: ["KeyH"], H: ["KeyH", { shift: true }],
  j: ["KeyJ"], J: ["KeyJ", { shift: true }],
  k: ["KeyK"], K: ["KeyK", { shift: true }],
  l: ["KeyL"], L: ["KeyL", { shift: true }],
  m: ["Semicolon"], M: ["Semicolon", { shift: true }],
  "ù": ["Quote"],
  "%": ["Quote", { shift: true }],
  "*": ["Backslash"],
  "µ": ["Backslash", { shift: true }],

  // Bottom row (WXCVBN,;:!)
  "<": ["IntlBackslash"],
  ">": ["IntlBackslash", { shift: true }],
  w: ["KeyZ"], W: ["KeyZ", { shift: true }],
  x: ["KeyX"], X: ["KeyX", { shift: true }],
  c: ["KeyC"], C: ["KeyC", { shift: true }],
  v: ["KeyV"], V: ["KeyV", { shift: true }],
  b: ["KeyB"], B: ["KeyB", { shift: true }],
  n: ["KeyN"], N: ["KeyN", { shift: true }],
  ",": ["KeyM"],
  "?": ["KeyM", { shift: true }],
  ";": ["Comma"],
  ".": ["Comma", { shift: true }],
  ":": ["Period"],
  "/": ["Period", { shift: true }],
  "!": ["Slash"],
  "§": ["Slash", { shift: true }],

  // Whitespace & control
  " ": ["Space"],
  "\n": ["Enter"],
  "\r": ["Enter"],
  "\t": ["Tab"],
};

/** Standard US QWERTY character -> physical key stroke table */
const US_QWERTY_MAP: Record<string, [keyof typeof KEYS, { shift?: boolean }?]> = {
  "`": ["Backquote"], "~": ["Backquote", { shift: true }],
  "1": ["Digit1"], "!": ["Digit1", { shift: true }],
  "2": ["Digit2"], "@": ["Digit2", { shift: true }],
  "3": ["Digit3"], "#": ["Digit3", { shift: true }],
  "4": ["Digit4"], "$": ["Digit4", { shift: true }],
  "5": ["Digit5"], "%": ["Digit5", { shift: true }],
  "6": ["Digit6"], "^": ["Digit6", { shift: true }],
  "7": ["Digit7"], "&": ["Digit7", { shift: true }],
  "8": ["Digit8"], "*": ["Digit8", { shift: true }],
  "9": ["Digit9"], "(": ["Digit9", { shift: true }],
  "0": ["Digit0"], ")": ["Digit0", { shift: true }],
  "-": ["Minus"], "_": ["Minus", { shift: true }],
  "=": ["Equal"], "+": ["Equal", { shift: true }],
  "[": ["BracketLeft"], "{": ["BracketLeft", { shift: true }],
  "]": ["BracketRight"], "}": ["BracketRight", { shift: true }],
  "\\": ["Backslash"], "|": ["Backslash", { shift: true }],
  ";": ["Semicolon"], ":": ["Semicolon", { shift: true }],
  "'": ["Quote"], '"': ["Quote", { shift: true }],
  ",": ["Comma"], "<": ["Comma", { shift: true }],
  ".": ["Period"], ">": ["Period", { shift: true }],
  "/": ["Slash"], "?": ["Slash", { shift: true }],
  " ": ["Space"],
  "\n": ["Enter"],
  "\r": ["Enter"],
  "\t": ["Tab"],
};

for (let i = 0; i < 26; i++) {
  const lower = String.fromCharCode(97 + i);
  const upper = String.fromCharCode(65 + i);
  const keyName = `Key${upper}` as keyof typeof KEYS;
  US_QWERTY_MAP[lower] = [keyName];
  US_QWERTY_MAP[upper] = [keyName, { shift: true }];
}

export function mapCharToPhysicalKey(ch: string, layout: ConsoleKeymap): PhysicalKeyStroke | null {
  // Normalize iOS smart quotes/apostrophes so passwords/commands typed on iPhone work cleanly
  const normalized =
    ch === "\u2018" || ch === "\u2019"
      ? "'"
      : ch === "\u201c" || ch === "\u201d"
      ? '"'
      : ch === "\u2013" || ch === "\u2014"
      ? "-"
      : ch;

  const table = layout === "fr" ? FR_AZERTY_MAP : US_QWERTY_MAP;
  const hit = table[normalized];
  if (hit) {
    return stroke(hit[0], hit[1]);
  }

  // Fallback for accented characters not directly on the chosen keyboard (e.g. É -> E, â -> a)
  if (normalized.charCodeAt(0) > 127) {
    const stripped = normalized.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (stripped.length > 0 && table[stripped[0]]) {
      const fb = table[stripped[0]];
      return stroke(fb[0], fb[1]);
    }
  }
  return null;
}
