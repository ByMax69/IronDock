import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Hand,
  KeyRound,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Terminal,
  Tv,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api, buildWsUrl } from "../api/client";
import type { VmConsoleInfo, VmInfo } from "../types";
import {
  type ConsoleKeymap,
  getDefaultConsoleKeymap,
  mapCharToPhysicalKey,
  saveConsoleKeymap,
} from "../utils/consoleKeymap";
import { StatusBadge } from "./StatusBadge";

export type ConsoleTab = "vnc" | "spice" | "serial";

interface InstallPromptLike {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface VmConsoleDrawerProps {
  vm: VmInfo | null;
  onClose: () => void;
  standalone?: boolean;
  initialProtocol?: ConsoleTab | null;
  installPrompt?: InstallPromptLike | null;
  onInstallPwa?: () => void;
}

// X11 KeySyms for noVNC
const KEYSYM_BACKSPACE = 0xff08;
const KEYSYM_TAB = 0xff09;
const KEYSYM_RETURN = 0xff0d;
const KEYSYM_ESCAPE = 0xff1b;
const KEYSYM_DELETE = 0xffff;
const KEYSYM_LEFT = 0xff51;
const KEYSYM_UP = 0xff52;
const KEYSYM_RIGHT = 0xff53;
const KEYSYM_DOWN = 0xff54;
const KEYSYM_SHIFT_L = 0xffe1;
const KEYSYM_CTRL_L = 0xffe3;
const KEYSYM_ALT_L = 0xffe9;
const KEYSYM_ALT_GR = 0xfe03;
const KEYSYM_SUPER_L = 0xffeb;
const KEYSYM_F1 = 0xffbe;
const KEYSYM_F2 = 0xffbf;

const SENTINEL = " ";

function charToKeysym(ch: string): number | null {
  if (ch === "\n" || ch === "\r") return KEYSYM_RETURN;
  if (ch === "\t") return KEYSYM_TAB;
  const cp = ch.codePointAt(0);
  if (cp === undefined) return null;
  if (cp >= 0x20 && cp <= 0x7e) return cp;
  if (cp >= 0xa0 && cp <= 0xff) return cp;
  return 0x01000000 | cp;
}

function createSyntheticKeyEvent(
  type: "keydown" | "keyup",
  keyCode: number,
  key: string,
  opts: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {}
): KeyboardEvent {
  const ev = new KeyboardEvent(type, {
    key,
    keyCode,
    which: keyCode,
    shiftKey: Boolean(opts.shiftKey),
    ctrlKey: Boolean(opts.ctrlKey),
    altKey: Boolean(opts.altKey),
    bubbles: true,
    cancelable: true,
  });
  if (ev.keyCode !== keyCode) {
    Object.defineProperty(ev, "keyCode", { get: () => keyCode });
  }
  if (ev.which !== keyCode) {
    Object.defineProperty(ev, "which", { get: () => keyCode });
  }
  return ev;
}

/** Dispatch a mouse event onto a SPICE canvas with pixel-accurate offsetX/offsetY regardless of CSS zoom/scaling. */
function dispatchSpiceCanvasMouse(
  canvas: HTMLCanvasElement,
  type: "mousemove" | "mousedown" | "mouseup",
  normX: number,
  normY: number,
  button = 0
) {
  const clampedX = Math.max(0, Math.min(1, normX));
  const clampedY = Math.max(0, Math.min(1, normY));
  const rect = canvas.getBoundingClientRect();
  const clientX = rect.left + clampedX * rect.width;
  const clientY = rect.top + clampedY * rect.height;
  const offsetX = Math.round(clampedX * (canvas.width || rect.width));
  const offsetY = Math.round(clampedY * (canvas.height || rect.height));
  const buttons =
    type === "mouseup" ? 0 : button === 2 ? 2 : button === 1 ? 4 : type === "mousedown" ? 1 : 0;

  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button,
    buttons,
  });
  Object.defineProperty(ev, "offsetX", { get: () => offsetX });
  Object.defineProperty(ev, "offsetY", { get: () => offsetY });
  canvas.dispatchEvent(ev);
}

/** Dispatch a mouse event onto a noVNC canvas using normalized [0..1] coordinates. */
function dispatchVncCanvasMouse(
  canvas: HTMLCanvasElement,
  type: "mousemove" | "mousedown" | "mouseup",
  normX: number,
  normY: number,
  button = 0
) {
  const clampedX = Math.max(0, Math.min(1, normX));
  const clampedY = Math.max(0, Math.min(1, normY));
  const rect = canvas.getBoundingClientRect();
  const clientX = rect.left + clampedX * rect.width;
  const clientY = rect.top + clampedY * rect.height;
  const buttons =
    type === "mouseup" ? 0 : button === 2 ? 2 : button === 1 ? 4 : type === "mousedown" ? 1 : 0;

  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    button,
    buttons,
  });
  canvas.dispatchEvent(ev);
}

type SpecialKeyName =
  | "Escape"
  | "Tab"
  | "Enter"
  | "Backspace"
  | "Delete"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Super";

const SPECIAL_KEY_MAP: Record<
  SpecialKeyName,
  { keysym: number; code: string; spiceCode: number; serialSeq: string; key: string }
> = {
  Escape: { keysym: KEYSYM_ESCAPE, code: "Escape", spiceCode: 27, serialSeq: "\x1b", key: "Escape" },
  Tab: { keysym: KEYSYM_TAB, code: "Tab", spiceCode: 9, serialSeq: "\t", key: "Tab" },
  Enter: { keysym: KEYSYM_RETURN, code: "Enter", spiceCode: 13, serialSeq: "\r", key: "Enter" },
  Backspace: { keysym: KEYSYM_BACKSPACE, code: "Backspace", spiceCode: 8, serialSeq: "\x7f", key: "Backspace" },
  Delete: { keysym: KEYSYM_DELETE, code: "Delete", spiceCode: 46, serialSeq: "\x1b[3~", key: "Delete" },
  ArrowUp: { keysym: KEYSYM_UP, code: "ArrowUp", spiceCode: 38, serialSeq: "\x1b[A", key: "ArrowUp" },
  ArrowDown: { keysym: KEYSYM_DOWN, code: "ArrowDown", spiceCode: 40, serialSeq: "\x1b[B", key: "ArrowDown" },
  ArrowLeft: { keysym: KEYSYM_LEFT, code: "ArrowLeft", spiceCode: 37, serialSeq: "\x1b[D", key: "ArrowLeft" },
  ArrowRight: { keysym: KEYSYM_RIGHT, code: "ArrowRight", spiceCode: 39, serialSeq: "\x1b[C", key: "ArrowRight" },
  Super: { keysym: KEYSYM_SUPER_L, code: "MetaLeft", spiceCode: 91, serialSeq: "", key: "Meta" },
};

function detectTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ||
    Boolean(window.matchMedia?.("(pointer: coarse)").matches)
  );
}

function detectIos(): boolean {
  if (typeof window === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export const VmConsoleDrawer: React.FC<VmConsoleDrawerProps> = ({
  vm,
  onClose,
  standalone = false,
  initialProtocol = null,
  installPrompt = null,
  onInstallPwa,
}) => {
  const isTouchDevice = detectTouchDevice();
  const isIos = detectIos();

  const [tab, setTab] = useState<ConsoleTab | null>(initialProtocol);
  const [consoleInfo, setConsoleInfo] = useState<VmConsoleInfo | null>(null);
  const [fullscreen, setFullscreen] = useState(standalone);
  const [connStatus, setConnStatus] = useState<"connecting" | "connected" | "disconnected" | "error">("connecting");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  // VNC / SPICE password prompt state
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [consolePassword, setConsolePassword] = useState("");
  const [spiceSubmittedPassword, setSpiceSubmittedPassword] = useState("");

  // Host <-> VM Clipboard controls
  const [clipboardAllowed, setClipboardAllowed] = useState(true);
  const [clipboardPanelOpen, setClipboardPanelOpen] = useState(false);
  const [pasteBuffer, setPasteBuffer] = useState("");
  const [pasteFeedback, setPasteFeedback] = useState<string | null>(null);
  const [sendingKeys, setSendingKeys] = useState(false);

  // Mobile / iOS Virtual Keyboard, Special Keys, Keymap (AZERTY/QWERTY), Trackpad & Zoom state
  const [mobileBarOpen, setMobileBarOpen] = useState(isTouchDevice);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [keymap, setKeymap] = useState<ConsoleKeymap>(getDefaultConsoleKeymap);
  const [stickyCtrl, setStickyCtrl] = useState(false);
  const [stickyAlt, setStickyAlt] = useState(false);
  const [mouseMode, setMouseMode] = useState<"direct" | "trackpad">("direct");
  const [zoom, setZoom] = useState(1);
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 });

  // Dedicated per-VM WebApp helper sheet
  const [webAppModalOpen, setWebAppModalOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // VisualViewport tracking (keeps console + toolbar right above the iOS software keyboard!)
  const [visualViewportBox, setVisualViewportBox] = useState<{ height: number; offsetTop: number } | null>(null);

  const vncContainerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<any>(null);

  const spiceContainerRef = useRef<HTMLDivElement>(null);
  const spiceConnRef = useRef<any>(null);

  const serialContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const serialWsRef = useRef<WebSocket | null>(null);

  const mobileInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const lastKeyDownBackspaceAtRef = useRef(0);
  const cursorNormRef = useRef(cursorNorm);
  cursorNormRef.current = cursorNorm;

  const stickyCtrlRef = useRef(stickyCtrl);
  stickyCtrlRef.current = stickyCtrl;
  const stickyAltRef = useRef(stickyAlt);
  stickyAltRef.current = stickyAlt;
  const keymapRef = useRef(keymap);
  keymapRef.current = keymap;
  const clipboardAllowedRef = useRef(clipboardAllowed);
  clipboardAllowedRef.current = clipboardAllowed;

  const toggleKeymap = useCallback(() => {
    setKeymap((prev) => {
      const next: ConsoleKeymap = prev === "fr" ? "us" : "fr";
      saveConsoleKeymap(next);
      return next;
    });
  }, []);

  const spiceScreenId = vm ? `irondock-spice-screen-${vm.id.replace(/[^a-zA-Z0-9_-]/g, "")}` : "irondock-spice-screen";

  // Track iOS / Android visualViewport when virtual keyboard appears
  useEffect(() => {
    if (!vm || typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const syncViewport = () => {
      // Only constrain when viewport differs meaningfully from layout (e.g. mobile keyboard open)
      if (isTouchDevice || vv.height < window.innerHeight - 60) {
        setVisualViewportBox({
          height: Math.round(vv.height),
          offsetTop: Math.max(0, Math.round(vv.offsetTop)),
        });
      } else {
        setVisualViewportBox(null);
      }
    };
    syncViewport();
    vv.addEventListener("resize", syncViewport);
    vv.addEventListener("scroll", syncViewport);
    return () => {
      vv.removeEventListener("resize", syncViewport);
      vv.removeEventListener("scroll", syncViewport);
    };
  }, [vm, isTouchDevice]);

  // 1. Fetch fresh console capabilities + multi-channel console token BEFORE connecting
  useEffect(() => {
    if (!vm) {
      setConsoleInfo(null);
      setTab(initialProtocol);
      setErrorDetail(null);
      setPasswordRequired(false);
      setConsolePassword("");
      setSpiceSubmittedPassword("");
      setZoom(1);
      setKeyboardOpen(false);
      return;
    }

    let cancelled = false;
    setErrorDetail(null);
    setPasswordRequired(false);
    setConnStatus("connecting");
    setStatusMsg("Récupération de la configuration console libvirt...");

    api
      .getVmConsoleInfo(vm.id)
      .then((info) => {
        if (cancelled) return;
        setConsoleInfo(info);
        setTab((prev) => {
          const preferred = prev || initialProtocol;
          if (
            preferred &&
            ((preferred === "vnc" && info.console.vnc_available) ||
              (preferred === "spice" && info.console.spice_available) ||
              (preferred === "serial" && info.console.serial_available))
          ) {
            return preferred;
          }
          if (info.console.vnc_available) return "vnc";
          if (info.console.spice_available) return "spice";
          return "serial";
        });
      })
      .catch((err: any) => {
        if (cancelled) return;
        setConnStatus("error");
        setErrorDetail(err?.message || "Impossible de lire les paramètres console de la VM.");
      });

    return () => {
      cancelled = true;
    };
  }, [vm?.id, reconnectNonce, initialProtocol]);

  const showFeedback = useCallback((msg: string) => {
    setPasteFeedback(msg);
    window.setTimeout(() => setPasteFeedback(null), 3000);
  }, []);

  /** Get the active primary display <canvas> for VNC or SPICE */
  const getActiveGraphicsCanvas = useCallback((): HTMLCanvasElement | null => {
    if (tab === "vnc") {
      return vncContainerRef.current?.querySelector("canvas") || null;
    }
    if (tab === "spice") {
      const container = spiceContainerRef.current;
      if (!container) return null;
      const canvases = Array.from(container.querySelectorAll("canvas"));
      if (canvases.length === 0) return null;
      // Primary SPICE screen canvas is the largest canvas (ignores tiny cursor canvas)
      return canvases.reduce((best, cur) =>
        cur.width * cur.height > best.width * best.height ? cur : best
      );
    }
    return null;
  }, [tab]);

  /** Send a SPICE key with explicit Shift/Ctrl/Alt keydown+keyup wrapping (required by spice-html5 AT scancodes). */
  const dispatchSpiceKey = useCallback(
    (spec: { keyCode: number; key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean }) => {
      const canvas = getActiveGraphicsCanvas();
      const target: EventTarget | null = canvas || spiceContainerRef.current;
      if (!target) return;

      if (spec.ctrlKey) {
        target.dispatchEvent(createSyntheticKeyEvent("keydown", 17, "Control", { ctrlKey: true }));
      }
      if (spec.altKey) {
        target.dispatchEvent(createSyntheticKeyEvent("keydown", 18, "Alt", { altKey: true }));
      }
      if (spec.shiftKey) {
        target.dispatchEvent(createSyntheticKeyEvent("keydown", 16, "Shift", { shiftKey: true }));
      }

      target.dispatchEvent(
        createSyntheticKeyEvent("keydown", spec.keyCode, spec.key, {
          shiftKey: spec.shiftKey,
          ctrlKey: spec.ctrlKey,
          altKey: spec.altKey,
        })
      );
      target.dispatchEvent(
        createSyntheticKeyEvent("keyup", spec.keyCode, spec.key, {
          shiftKey: spec.shiftKey,
          ctrlKey: spec.ctrlKey,
          altKey: spec.altKey,
        })
      );

      if (spec.shiftKey) {
        target.dispatchEvent(createSyntheticKeyEvent("keyup", 16, "Shift"));
      }
      if (spec.altKey) {
        target.dispatchEvent(createSyntheticKeyEvent("keyup", 18, "Alt"));
      }
      if (spec.ctrlKey) {
        target.dispatchEvent(createSyntheticKeyEvent("keyup", 17, "Control"));
      }
    },
    [getActiveGraphicsCanvas]
  );

  /** Send a character to noVNC using exact physical XT scancode for the active VM keymap (AZERTY FR / QWERTY US). */
  const sendVncChar = useCallback(
    (ch: string, opts: { ctrl?: boolean; alt?: boolean } = {}) => {
      const rfb = rfbRef.current;
      if (!rfb) return;
      const stroke = mapCharToPhysicalKey(ch, keymapRef.current);
      const useCtrl = Boolean(opts.ctrl);
      const useAlt = Boolean(opts.alt);

      if (stroke) {
        const useShift = Boolean(stroke.shift) && !useCtrl;
        const useAltGr = Boolean(stroke.altGr) && !useCtrl && !useAlt;
        if (useCtrl) rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", true);
        if (useAlt) rfb.sendKey(KEYSYM_ALT_L, "AltLeft", true);
        if (useAltGr) rfb.sendKey(KEYSYM_ALT_GR, "AltRight", true);
        if (useShift) rfb.sendKey(KEYSYM_SHIFT_L, "ShiftLeft", true);

        rfb.sendKey(stroke.usKeysym, stroke.code, true);
        rfb.sendKey(stroke.usKeysym, stroke.code, false);

        if (useShift) rfb.sendKey(KEYSYM_SHIFT_L, "ShiftLeft", false);
        if (useAltGr) rfb.sendKey(KEYSYM_ALT_GR, "AltRight", false);
        if (useAlt) rfb.sendKey(KEYSYM_ALT_L, "AltLeft", false);
        if (useCtrl) rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", false);
        return;
      }

      // Fallback to raw Unicode keysym if character has no physical key mapping
      const ks = charToKeysym(ch);
      if (ks === null) return;
      if (useCtrl) rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", true);
      if (useAlt) rfb.sendKey(KEYSYM_ALT_L, "AltLeft", true);
      rfb.sendKey(ks, null, true);
      rfb.sendKey(ks, null, false);
      if (useAlt) rfb.sendKey(KEYSYM_ALT_L, "AltLeft", false);
      if (useCtrl) rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", false);
    },
    []
  );

  /** Send a single character across VNC, SPICE or Serial, honoring active AZERTY/QWERTY layout & sticky Ctrl/Alt. */
  const sendCharacterToConsole = useCallback(
    (ch: string, consumeSticky = true) => {
      const useCtrl = stickyCtrlRef.current;
      const useAlt = stickyAltRef.current;

      if (tab === "vnc") {
        sendVncChar(ch, { ctrl: useCtrl, alt: useAlt });
      } else if (tab === "spice") {
        const stroke = mapCharToPhysicalKey(ch, keymapRef.current);
        if (!stroke || stroke.spiceCode === 0) return;
        dispatchSpiceKey({
          keyCode: stroke.spiceCode,
          key: ch,
          shiftKey: Boolean(stroke.shift) && !useCtrl,
          ctrlKey: useCtrl || Boolean(stroke.altGr),
          altKey: useAlt || Boolean(stroke.altGr),
        });
      } else if (tab === "serial") {
        const ws = serialWsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        let out = ch === "\n" ? "\r" : ch;
        if (useCtrl && ch.length === 1) {
          const lower = ch.toLowerCase();
          if (lower >= "a" && lower <= "z") {
            out = String.fromCharCode(lower.charCodeAt(0) - 96);
          }
        } else if (useAlt) {
          out = `\x1b${out}`;
        }
        ws.send(out);
      }

      if (consumeSticky) {
        if (useCtrl) setStickyCtrl(false);
        if (useAlt) setStickyAlt(false);
      }
    },
    [tab, sendVncChar, dispatchSpiceKey]
  );

  /** Send a named special key (Esc, Tab, Enter, Backspace, Delete, Arrows, Super) with sticky Ctrl/Alt support. */
  const sendSpecialKey = useCallback(
    (name: SpecialKeyName) => {
      const def = SPECIAL_KEY_MAP[name];
      const useCtrl = stickyCtrlRef.current;
      const useAlt = stickyAltRef.current;

      if (tab === "vnc") {
        const rfb = rfbRef.current;
        if (!rfb) return;
        if (useCtrl) rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", true);
        if (useAlt) rfb.sendKey(KEYSYM_ALT_L, "AltLeft", true);
        rfb.sendKey(def.keysym, def.code, true);
        rfb.sendKey(def.keysym, def.code, false);
        if (useAlt) rfb.sendKey(KEYSYM_ALT_L, "AltLeft", false);
        if (useCtrl) rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", false);
      } else if (tab === "spice") {
        // Note: Super/Meta (91) may not be in older spice-html5 AT tables; send Ctrl+Esc as safe Start menu fallback
        if (name === "Super") {
          dispatchSpiceKey({ keyCode: 27, key: "Escape", ctrlKey: true });
        } else {
          dispatchSpiceKey({
            keyCode: def.spiceCode,
            key: def.key,
            ctrlKey: useCtrl,
            altKey: useAlt,
          });
        }
      } else if (tab === "serial") {
        const ws = serialWsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN && def.serialSeq) {
          ws.send(def.serialSeq);
        }
      }

      if (useCtrl) setStickyCtrl(false);
      if (useAlt) setStickyAlt(false);
    },
    [tab, dispatchSpiceKey]
  );

  /** Quick Ctrl+C shortcut button (super handy on smartphones!) */
  const sendCtrlC = useCallback(() => {
    if (tab === "vnc") {
      const rfb = rfbRef.current;
      if (!rfb) return;
      rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", true);
      rfb.sendKey(0x63, "KeyC", true);
      rfb.sendKey(0x63, "KeyC", false);
      rfb.sendKey(KEYSYM_CTRL_L, "ControlLeft", false);
    } else if (tab === "spice") {
      dispatchSpiceKey({ keyCode: 67, key: "c", ctrlKey: true });
    } else if (tab === "serial") {
      const ws = serialWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send("\x03");
    }
    showFeedback("Ctrl+C envoyé");
  }, [tab, dispatchSpiceKey, showFeedback]);

  /** Synchronously open or close the native iOS / Android software keyboard! */
  const toggleMobileKeyboard = useCallback(() => {
    const input = mobileInputRef.current;
    if (!input) return;
    if (keyboardOpen && document.activeElement === input) {
      input.blur();
      setKeyboardOpen(false);
    } else {
      input.value = SENTINEL;
      input.focus({ preventScroll: true });
      try {
        input.setSelectionRange(1, 1);
      } catch {
        // ignore on unsupported inputs
      }
      setKeyboardOpen(true);
    }
  }, [keyboardOpen]);

  const resetMobileSentinel = (el: HTMLInputElement) => {
    el.value = SENTINEL;
    try {
      el.setSelectionRange(1, 1);
    } catch {
      // ignore
    }
  };

  const handleMobileInputChange = (e: React.FormEvent<HTMLInputElement>) => {
    if (isComposingRef.current) return;
    const el = e.currentTarget;
    const val = el.value;

    if (val.length === 0) {
      // iOS / Android Backspace pressed on sentinel
      if (Date.now() - lastKeyDownBackspaceAtRef.current > 80) {
        sendSpecialKey("Backspace");
      }
      resetMobileSentinel(el);
      return;
    }

    const added = val.startsWith(SENTINEL) ? val.slice(1) : val;
    if (added.length > 0) {
      for (const ch of added) {
        sendCharacterToConsole(ch, true);
      }
    }
    resetMobileSentinel(el);
  };

  const handleMobileInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isComposingRef.current) return;
    if (e.key === "Enter") {
      e.preventDefault();
      sendSpecialKey("Enter");
      resetMobileSentinel(e.currentTarget);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      lastKeyDownBackspaceAtRef.current = Date.now();
      sendSpecialKey("Backspace");
      resetMobileSentinel(e.currentTarget);
    } else if (e.key === "Tab") {
      e.preventDefault();
      sendSpecialKey("Tab");
      resetMobileSentinel(e.currentTarget);
    } else if (e.key === "Escape") {
      e.preventDefault();
      sendSpecialKey("Escape");
      resetMobileSentinel(e.currentTarget);
    } else if (
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight"
    ) {
      e.preventDefault();
      sendSpecialKey(e.key);
    }
  };

  const handleMobileCompositionEnd = (e: React.CompositionEvent<HTMLInputElement>) => {
    isComposingRef.current = false;
    const text = e.data || "";
    for (const ch of text) {
      sendCharacterToConsole(ch, true);
    }
    resetMobileSentinel(e.currentTarget);
  };

  /** Trigger a virtual mouse click (Left / Right / Double-click) at current cursor position for VNC & SPICE. */
  const triggerVirtualMouseClick = useCallback(
    (kind: "left" | "right" | "double") => {
      const canvas = getActiveGraphicsCanvas();
      if (!canvas) return;
      const { x, y } = cursorNormRef.current;
      const button = kind === "right" ? 2 : 0;
      const dispatch = tab === "spice" ? dispatchSpiceCanvasMouse : dispatchVncCanvasMouse;

      dispatch(canvas, "mousemove", x, y, 0);
      dispatch(canvas, "mousedown", x, y, button);
      dispatch(canvas, "mouseup", x, y, button);
      if (kind === "double") {
        window.setTimeout(() => {
          dispatch(canvas, "mousedown", x, y, 0);
          dispatch(canvas, "mouseup", x, y, 0);
        }, 70);
      }
    },
    [getActiveGraphicsCanvas, tab]
  );

  // Touch-to-Mouse & Trackpad gesture bridge (enables full touch control on SPICE + Trackpad mode on VNC & SPICE)
  useEffect(() => {
    if (!vm || (tab !== "vnc" && tab !== "spice")) return;
    // On VNC in direct mode, keep noVNC's native touch/pointer handling untouched
    if (tab === "vnc" && mouseMode === "direct") return;

    const hostEl = tab === "spice" ? spiceContainerRef.current : vncContainerRef.current;
    if (!hostEl) return;

    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let moved = false;
    let startTime = 0;
    let touchCount = 0;
    let isDraggingDirect = false;
    let longPressTimer: number | null = null;
    let longPressTriggered = false;

    const clearLongPress = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const clientToNorm = (canvas: HTMLCanvasElement, clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
      return {
        x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
      };
    };

    const dispatch = tab === "spice" ? dispatchSpiceCanvasMouse : dispatchVncCanvasMouse;

    const onTouchStart = (e: TouchEvent) => {
      const canvas = getActiveGraphicsCanvas();
      if (!canvas || e.touches.length === 0) return;

      // Prevent Safari bounce / double-tap zoom while interacting with VM screen
      if (e.cancelable) e.preventDefault();

      touchCount = e.touches.length;
      moved = false;
      longPressTriggered = false;
      startTime = Date.now();
      const t = e.touches[0];
      startX = lastX = t.clientX;
      startY = lastY = t.clientY;
      clearLongPress();

      if (touchCount === 1) {
        if (mouseMode === "direct") {
          const norm = clientToNorm(canvas, t.clientX, t.clientY);
          setCursorNorm(norm);
          dispatch(canvas, "mousemove", norm.x, norm.y, 0);
          longPressTimer = window.setTimeout(() => {
            if (!moved && !isDraggingDirect) {
              longPressTriggered = true;
              dispatch(canvas, "mousedown", norm.x, norm.y, 2);
              dispatch(canvas, "mouseup", norm.x, norm.y, 2);
              showFeedback("Clic droit envoyé");
            }
          }, 520);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const canvas = getActiveGraphicsCanvas();
      if (!canvas || e.touches.length === 0) return;
      if (e.cancelable) e.preventDefault();

      const t = e.touches[0];
      const dx = t.clientX - lastX;
      const dy = t.clientY - lastY;
      const totalDist = Math.hypot(t.clientX - startX, t.clientY - startY);

      if (totalDist > 8) {
        moved = true;
        clearLongPress();
      }

      if (e.touches.length === 2) {
        // Two-finger vertical drag -> scroll wheel inside VM
        if (Math.abs(dy) > 2) {
          canvas.dispatchEvent(
            new WheelEvent("wheel", {
              deltaY: -dy * 3,
              bubbles: true,
              cancelable: true,
            })
          );
        }
      } else if (e.touches.length === 1) {
        if (mouseMode === "trackpad") {
          const rect = canvas.getBoundingClientRect();
          const sensitivity = 1.45;
          const next = {
            x: Math.max(0, Math.min(1, cursorNormRef.current.x + (dx * sensitivity) / Math.max(rect.width, 200))),
            y: Math.max(0, Math.min(1, cursorNormRef.current.y + (dy * sensitivity) / Math.max(rect.height, 200))),
          };
          cursorNormRef.current = next;
          setCursorNorm(next);
          dispatch(canvas, "mousemove", next.x, next.y, 0);
        } else if (moved && !longPressTriggered) {
          const norm = clientToNorm(canvas, t.clientX, t.clientY);
          setCursorNorm(norm);
          if (!isDraggingDirect) {
            isDraggingDirect = true;
            dispatch(canvas, "mousedown", norm.x, norm.y, 0);
          }
          dispatch(canvas, "mousemove", norm.x, norm.y, 0);
        }
      }

      lastX = t.clientX;
      lastY = t.clientY;
    };

    const onTouchEnd = (e: TouchEvent) => {
      clearLongPress();
      const canvas = getActiveGraphicsCanvas();
      if (!canvas) return;
      if (e.cancelable) e.preventDefault();

      const elapsed = Date.now() - startTime;

      if (isDraggingDirect) {
        const norm = cursorNormRef.current;
        dispatch(canvas, "mouseup", norm.x, norm.y, 0);
        isDraggingDirect = false;
        return;
      }

      if (!moved && !longPressTriggered && elapsed < 450) {
        if (touchCount === 2) {
          const norm = cursorNormRef.current;
          dispatch(canvas, "mousedown", norm.x, norm.y, 2);
          dispatch(canvas, "mouseup", norm.x, norm.y, 2);
          showFeedback("Clic droit envoyé");
        } else if (touchCount === 1) {
          const norm =
            mouseMode === "trackpad"
              ? cursorNormRef.current
              : clientToNorm(canvas, startX, startY);
          setCursorNorm(norm);
          dispatch(canvas, "mousemove", norm.x, norm.y, 0);
          dispatch(canvas, "mousedown", norm.x, norm.y, 0);
          dispatch(canvas, "mouseup", norm.x, norm.y, 0);
        }
      }
    };

    hostEl.addEventListener("touchstart", onTouchStart, { passive: false });
    hostEl.addEventListener("touchmove", onTouchMove, { passive: false });
    hostEl.addEventListener("touchend", onTouchEnd, { passive: false });
    hostEl.addEventListener("touchcancel", clearLongPress);

    return () => {
      clearLongPress();
      hostEl.removeEventListener("touchstart", onTouchStart);
      hostEl.removeEventListener("touchmove", onTouchMove);
      hostEl.removeEventListener("touchend", onTouchEnd);
      hostEl.removeEventListener("touchcancel", clearLongPress);
    };
  }, [vm, tab, mouseMode, getActiveGraphicsCanvas, showFeedback]);

  const typeTextIntoVnc = useCallback(
    async (text: string) => {
      const rfb = rfbRef.current;
      if (!rfb || !text) return;
      setSendingKeys(true);
      try {
        rfb.focus?.();
        try {
          rfb.clipboardPasteFrom?.(text);
        } catch {
          // ignore
        }
        const normalized = text.replace(/\r\n/g, "\n");
        for (const ch of normalized) {
          sendVncChar(ch);
          await new Promise((r) => setTimeout(r, 12));
        }
        showFeedback(`${normalized.length} caractère(s) collé(s) (${keymapRef.current === "fr" ? "AZERTY" : "QWERTY"})`);
      } finally {
        setSendingKeys(false);
      }
    },
    [sendVncChar, showFeedback]
  );

  const pasteTextIntoSerial = useCallback(
    (text: string) => {
      const ws = serialWsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !text) return;
      ws.send(text.replace(/\r\n/g, "\r"));
      showFeedback(`${text.length} caractère(s) collé(s) sur la console série`);
    },
    [showFeedback]
  );

  const typeTextIntoSpice = useCallback(
    async (text: string) => {
      if (!text) return;
      setSendingKeys(true);
      try {
        const normalized = text.replace(/\r\n/g, "\n");
        let sent = 0;
        for (const ch of normalized) {
          const stroke = mapCharToPhysicalKey(ch, keymapRef.current);
          if (!stroke || stroke.spiceCode === 0) continue;
          dispatchSpiceKey({
            keyCode: stroke.spiceCode,
            key: ch,
            shiftKey: Boolean(stroke.shift),
            ctrlKey: Boolean(stroke.altGr),
            altKey: Boolean(stroke.altGr),
          });
          sent += 1;
          await new Promise((r) => setTimeout(r, 14));
        }
        showFeedback(`${sent} caractère(s) collé(s) en SPICE (${keymapRef.current === "fr" ? "AZERTY" : "QWERTY"})`);
      } finally {
        setSendingKeys(false);
      }
    },
    [dispatchSpiceKey, showFeedback]
  );

  const handleQuickPasteFromHost = useCallback(async () => {
    if (!clipboardAllowed) {
      showFeedback("Autorisez d'abord le copier-coller hôte.");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        showFeedback("Presse-papiers hôte vide.");
        return;
      }
      if (tab === "vnc") {
        await typeTextIntoVnc(text);
      } else if (tab === "spice") {
        await typeTextIntoSpice(text);
      } else if (tab === "serial") {
        pasteTextIntoSerial(text);
      } else {
        setClipboardPanelOpen(true);
      }
    } catch {
      setClipboardPanelOpen(true);
      showFeedback("Utilisez le panneau Presse-papiers (Coller puis Envoyer) sur HTTP / iOS.");
    }
  }, [clipboardAllowed, tab, typeTextIntoVnc, typeTextIntoSpice, pasteTextIntoSerial, showFeedback]);

  const handleCopySerialSelection = useCallback(async () => {
    if (!clipboardAllowed) return;
    const sel = termRef.current?.getSelection();
    if (!sel) {
      showFeedback("Sélectionnez du texte dans le terminal pour copier.");
      return;
    }
    try {
      await navigator.clipboard.writeText(sel);
      showFeedback("Sélection copiée dans le presse-papiers hôte.");
    } catch {
      showFeedback("Copie bloquée par le navigateur.");
    }
  }, [clipboardAllowed, showFeedback]);

  const sendVncKeyCombo = useCallback((keysyms: number[]) => {
    const rfb = rfbRef.current;
    if (!rfb) return;
    rfb.focus?.();
    for (const ks of keysyms) rfb.sendKey(ks, null, true);
    for (const ks of [...keysyms].reverse()) rfb.sendKey(ks, null, false);
  }, []);

  // 2. VNC (noVNC / RFB) connection lifecycle
  useEffect(() => {
    if (!vm || !consoleInfo || tab !== "vnc") return;
    if (!consoleInfo.console.vnc_available) {
      setConnStatus("error");
      setStatusMsg("VNC non configuré sur cette VM");
      setErrorDetail(
        consoleInfo.console.spice_available
          ? "Cette VM utilise SPICE (et non VNC). Cliquez sur l'onglet SPICE ci-dessus."
          : "Aucun périphérique graphique VNC n'est déclaré dans la configuration libvirt de cette VM."
      );
      return;
    }

    let cancelled = false;
    let connectedOnce = false;
    setConnStatus("connecting");
    setErrorDetail(null);
    setPasswordRequired(false);
    setStatusMsg("Connexion au proxy VNC...");

    const initVnc = async () => {
      try {
        const rfbModule = await import("@novnc/novnc");
        const RFB = rfbModule.default;
        if (cancelled || !vncContainerRef.current) return;

        vncContainerRef.current.innerHTML = "";
        const wsUrl = buildWsUrl(consoleInfo.vnc_ws_path, consoleInfo.console_token, "token");

        const rfb = new RFB(vncContainerRef.current, wsUrl, {
          credentials: consolePassword ? { password: consolePassword } : undefined,
        });
        rfb.scaleViewport = true;
        rfb.clipViewport = false;
        rfb.resizeSession = false;
        rfb.qualityLevel = isTouchDevice ? 5 : 7;
        rfb.compressionLevel = 2;
        rfb.background = "#111418";

        const triggerLayout = () => {
          window.requestAnimationFrame(() => {
            window.dispatchEvent(new Event("resize"));
          });
        };

        rfb.addEventListener("connect", () => {
          if (!cancelled) {
            connectedOnce = true;
            setConnStatus("connected");
            setPasswordRequired(false);
            setErrorDetail(null);
            setStatusMsg("Session VNC active");
            triggerLayout();
            if (!isTouchDevice) rfb.focus?.();
          }
        });

        rfb.addEventListener("desktopname", () => {
          if (!cancelled) triggerLayout();
        });

        rfb.addEventListener("credentialsrequired", () => {
          if (!cancelled) {
            setPasswordRequired(true);
            setStatusMsg("Mot de passe VNC requis");
          }
        });

        rfb.addEventListener("securityfailure", (ev: any) => {
          if (!cancelled) {
            setConnStatus("error");
            setErrorDetail(
              `Échec d'authentification VNC : ${ev?.detail?.reason || "identifiants refusés ou protocole incompatible"}`
            );
          }
        });

        rfb.addEventListener("clipboard", (ev: any) => {
          if (!cancelled && clipboardAllowedRef.current && ev?.detail?.text) {
            navigator.clipboard?.writeText(ev.detail.text).catch(() => {});
            showFeedback("Presse-papiers VM synchronisé vers l'hôte.");
          }
        });

        rfb.addEventListener("disconnect", (ev: any) => {
          if (cancelled) return;
          const clean = Boolean(ev?.detail?.clean);
          setConnStatus(clean && connectedOnce ? "disconnected" : "error");
          setStatusMsg(clean && connectedOnce ? "Console VNC fermée" : "Connexion VNC impossible");
          if (!connectedOnce) {
            const targetDesc = consoleInfo.console.vnc_socket
              ? `socket ${consoleInfo.console.vnc_socket}`
              : consoleInfo.console.vnc_port
              ? `${consoleInfo.console.vnc_host || "127.0.0.1"}:${consoleInfo.console.vnc_port}`
              : "libvirt openGraphicsFD";
            setErrorDetail(
              `Le flux VNC (${targetDesc}) n'a pas pu s'établir. Vérifiez que la VM est bien démarrée et que libvirtd est accessible.`
            );
          }
        });

        rfbRef.current = rfb;
      } catch (err: any) {
        if (!cancelled) {
          setConnStatus("error");
          setErrorDetail(err?.message || "Erreur lors de l'initialisation du client noVNC.");
        }
      }
    };

    initVnc();

    return () => {
      cancelled = true;
      try {
        rfbRef.current?.disconnect();
      } catch {
        // ignore
      }
      rfbRef.current = null;
    };
  }, [vm?.id, consoleInfo?.console_token, tab]);

  // 3. SPICE (spice-html5 — native HAOS & KVM SPICE console) lifecycle
  useEffect(() => {
    if (!vm || !consoleInfo || tab !== "spice") return;
    if (!consoleInfo.console.spice_available) {
      setConnStatus("error");
      setStatusMsg("SPICE non configuré sur cette VM");
      setErrorDetail(
        consoleInfo.console.vnc_available
          ? "Cette VM utilise VNC (et non SPICE). Basculez sur l'onglet VNC."
          : "Aucun périphérique graphique SPICE n'est configuré sur cette VM."
      );
      return;
    }

    if (consoleInfo.console.spice_password_required && !spiceSubmittedPassword) {
      setPasswordRequired(true);
      setConnStatus("connecting");
      setStatusMsg("Mot de passe SPICE requis");
      return;
    }

    let cancelled = false;
    setConnStatus("connecting");
    setErrorDetail(null);
    setPasswordRequired(false);
    setStatusMsg("Connexion au proxy SPICE (HTML5)...");

    const initSpice = async () => {
      try {
        const spiceMod = await import("@spice-project/spice-html5");
        if (cancelled || !spiceContainerRef.current) return;

        spiceContainerRef.current.innerHTML = "";
        const wsUrl = buildWsUrl(consoleInfo.spice_ws_path, consoleInfo.console_token, "token");

        const sc = new spiceMod.SpiceMainConn({
          uri: wsUrl,
          screen_id: spiceScreenId,
          password: spiceSubmittedPassword || "",
          onsuccess: () => {
            if (!cancelled) {
              setConnStatus("connected");
              setErrorDetail(null);
              setStatusMsg("Session SPICE active");
            }
          },
          onerror: (err: any) => {
            if (!cancelled) {
              setConnStatus("error");
              const msg = typeof err === "string" ? err : err?.message || "Flux SPICE interrompu ou incompatible.";
              setStatusMsg("Connexion SPICE interrompue");
              setErrorDetail(
                `${msg} — Astuce : si la VM utilise SPICE avec accélération OpenGL (listen='none' + gl='yes') ou TLS seul, utilisez la console Série ou ajoutez un affichage VNC/SPICE TCP.`
              );
            }
          },
        });

        spiceConnRef.current = sc;
        (window as any).spice_connection = sc;
        (window as any).sc = sc;
      } catch (err: any) {
        if (!cancelled) {
          setConnStatus("error");
          setErrorDetail(err?.message || "Erreur lors de l'initialisation du client SPICE HTML5.");
        }
      }
    };

    initSpice();

    return () => {
      cancelled = true;
      try {
        spiceConnRef.current?.stop?.();
      } catch {
        // ignore
      }
      if ((window as any).spice_connection === spiceConnRef.current) {
        (window as any).spice_connection = null;
      }
      if ((window as any).sc === spiceConnRef.current) {
        (window as any).sc = null;
      }
      spiceConnRef.current = null;
    };
  }, [vm?.id, consoleInfo?.console_token, tab, spiceSubmittedPassword, spiceScreenId]);

  // 4. Serial console (xterm.js) lifecycle
  useEffect(() => {
    if (!vm || !consoleInfo || tab !== "serial") return;
    let cancelled = false;
    let keepaliveTimer: number | null = null;
    setConnStatus("connecting");
    setErrorDetail(null);
    setPasswordRequired(false);
    setStatusMsg("Ouverture du terminal série...");

    const fitAddon = new FitAddon();
    const term = new XTerm({
      cursorBlink: true,
      scrollback: 5000,
      fontFamily: "JetBrains Mono, ui-monospace, monospace",
      fontSize: isTouchDevice ? 12 : 13,
      theme: {
        background: "#111418",
        foreground: "#e2e8f0",
        cursor: "#2b9af3",
      },
    });
    term.loadAddon(fitAddon);

    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (!clipboardAllowedRef.current) return true;
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyC") {
        const sel = term.getSelection();
        if (sel) navigator.clipboard?.writeText(sel).catch(() => {});
        return false;
      }
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyV") {
        navigator.clipboard
          ?.readText()
          .then((txt) => {
            if (txt && serialWsRef.current?.readyState === WebSocket.OPEN) {
              serialWsRef.current.send(txt.replace(/\r\n/g, "\r"));
            }
          })
          .catch(() => setClipboardPanelOpen(true));
        return false;
      }
      return true;
    });

    if (serialContainerRef.current) {
      serialContainerRef.current.innerHTML = "";
      term.open(serialContainerRef.current);
      fitAddon.fit();
    }
    termRef.current = term;

    const sendResize = () => {
      try {
        fitAddon.fit();
        if (serialWsRef.current && serialWsRef.current.readyState === WebSocket.OPEN) {
          serialWsRef.current.send(
            JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows })
          );
        }
      } catch {
        // ignore
      }
    };

    const observer = new ResizeObserver(() => sendResize());
    if (serialContainerRef.current) observer.observe(serialContainerRef.current);
    window.addEventListener("resize", sendResize);

    const ws = new WebSocket(buildWsUrl(consoleInfo.serial_ws_path, consoleInfo.console_token, "token"));
    serialWsRef.current = ws;

    ws.onopen = () => {
      if (!cancelled) {
        setConnStatus("connected");
        setStatusMsg("Console série active (ttyS0)");
        sendResize();
        if (!isTouchDevice) term.focus();
        keepaliveTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 25000);
      }
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string" && ev.data.length > 0) {
        term.write(ev.data);
      }
    };
    ws.onclose = () => {
      if (!cancelled) {
        setConnStatus("disconnected");
        setStatusMsg("Session série déconnectée");
        term.write("\r\n\x1b[33m[Connexion fermée]\x1b[0m\r\n");
      }
    };
    ws.onerror = () => {
      if (!cancelled) {
        setConnStatus("error");
        setStatusMsg("Erreur WebSocket console série");
      }
    };

    term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    });

    return () => {
      cancelled = true;
      if (keepaliveTimer) window.clearInterval(keepaliveTimer);
      observer.disconnect();
      window.removeEventListener("resize", sendResize);
      serialWsRef.current?.close();
      serialWsRef.current = null;
      term.dispose();
      termRef.current = null;
    };
  }, [vm?.id, consoleInfo?.console_token, tab]);

  if (!vm) return null;

  const caps = consoleInfo?.console || vm.console;
  const activeProto: ConsoleTab = tab || (caps.vnc_available ? "vnc" : caps.spice_available ? "spice" : "serial");
  const directWebAppPath = `/console/${encodeURIComponent(vm.id)}?proto=${activeProto}`;
  const directWebAppFullUrl =
    typeof window !== "undefined" ? `${window.location.origin}${directWebAppPath}` : directWebAppPath;

  const handleCtrlAltDel = async () => {
    if (tab === "vnc") {
      rfbRef.current?.sendCtrlAltDel?.();
    } else if (tab === "spice") {
      try {
        const spiceMod = await import("@spice-project/spice-html5");
        spiceMod.sendCtrlAltDel();
      } catch {
        // ignore
      }
    }
    showFeedback("Ctrl+Alt+Suppr envoyé");
  };

  const handleSubmitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (tab === "vnc" && rfbRef.current) {
      rfbRef.current.sendCredentials({ password: consolePassword });
      setPasswordRequired(false);
      setStatusMsg("Vérification du mot de passe VNC...");
    } else if (tab === "spice") {
      setSpiceSubmittedPassword(consolePassword);
      setPasswordRequired(false);
    }
  };

  const handleCopyDirectUrl = async () => {
    try {
      await navigator.clipboard.writeText(directWebAppFullUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      showFeedback("Copiez le lien manuellement ci-dessous.");
    }
  };

  const containerStyle: React.CSSProperties = visualViewportBox
    ? {
        top: `${visualViewportBox.offsetTop}px`,
        height: `${visualViewportBox.height}px`,
        bottom: "auto",
      }
    : {};

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      style={containerStyle}
    >
      {/* Hidden iOS / Android native keyboard capture input (font-size 16px prevents Safari auto-zoom!) */}
      <input
        ref={mobileInputRef}
        type="text"
        inputMode="text"
        enterKeyHint="send"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-label="Clavier virtuel mobile pour la console VM"
        defaultValue={SENTINEL}
        onInput={handleMobileInputChange}
        onKeyDown={handleMobileInputKeyDown}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={handleMobileCompositionEnd}
        onFocus={() => setKeyboardOpen(true)}
        onBlur={() => setKeyboardOpen(false)}
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "1px",
          height: "1px",
          opacity: 0,
          fontSize: "16px",
          pointerEvents: "none",
          zIndex: -1,
        }}
      />

      <div
        className={`flex flex-col bg-[#15181c] text-slate-100 border-l border-slate-700 shadow-2xl transition-all duration-200 h-full ${
          fullscreen || standalone ? "w-full" : "w-full max-w-5xl"
        }`}
      >
        {/* Top Console Toolbar (iOS safe-area aware, compact on smartphone) */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 bg-pf-masthead px-3 sm:px-4 pb-2.5"
          style={{ paddingTop: "max(0.6rem, env(safe-area-inset-top))" }}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {standalone && (
              <button
                onClick={onClose}
                className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 shrink-0"
                title="Retour à la console IronDock"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">IronDock</span>
              </button>
            )}
            <Monitor className="h-4 w-4 sm:h-5 sm:w-5 text-pf-blue-light shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <h2 className="text-xs sm:text-sm font-semibold text-white truncate">{vm.name}</h2>
                <StatusBadge status={vm.status} />
                <span
                  className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                    connStatus === "connected"
                      ? "bg-emerald-400"
                      : connStatus === "connecting"
                      ? "bg-amber-400 animate-pulse"
                      : "bg-red-500"
                  }`}
                  title={statusMsg}
                />
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {pasteFeedback || statusMsg || "Prêt"} • {vm.vcpus} vCPU • {vm.memory_mb} MiB
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Protocol switcher: VNC | SPICE | Série */}
            <div className="inline-flex rounded bg-slate-800 p-0.5 text-[11px] sm:text-xs">
              <button
                onClick={() => setTab("vnc")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                  tab === "vnc"
                    ? "bg-pf-blue text-white"
                    : caps.vnc_available
                    ? "text-slate-200 hover:text-white"
                    : "text-slate-500 hover:text-slate-300"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                VNC
              </button>
              <button
                onClick={() => setTab("spice")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                  tab === "spice"
                    ? "bg-pf-blue text-white"
                    : caps.spice_available
                    ? "text-slate-200 hover:text-white"
                    : "text-slate-500 hover:text-slate-300"
                }`}
              >
                <Tv className="h-3.5 w-3.5" />
                SPICE
              </button>
              <button
                onClick={() => setTab("serial")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition ${
                  tab === "serial" ? "bg-pf-blue text-white" : "text-slate-200 hover:text-white"
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                Série
              </button>
            </div>

            {/* Direct Mobile Soft Keyboard Trigger (also visible right in top bar for 1-tap iOS access!) */}
            <button
              type="button"
              onClick={toggleMobileKeyboard}
              disabled={connStatus !== "connected"}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${
                keyboardOpen
                  ? "border-pf-blue-light bg-pf-blue text-white"
                  : "border-pf-blue/70 bg-pf-blue/20 text-blue-200 hover:bg-pf-blue hover:text-white"
              }`}
              title="Ouvrir le clavier virtuel (iOS / Android)"
            >
              <Keyboard className="h-3.5 w-3.5" />
              <span className="hidden xs:inline sm:inline">Clavier</span>
            </button>

            {/* VM Guest Keyboard Layout Selector (AZERTY FR / QWERTY US) for VNC & SPICE */}
            {(tab === "vnc" || tab === "spice") && (
              <button
                type="button"
                onClick={toggleKeymap}
                className={`inline-flex items-center rounded border px-2 py-1.5 font-mono text-[11px] font-bold transition ${
                  keymap === "fr"
                    ? "border-emerald-500/70 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/70"
                    : "border-amber-500/70 bg-amber-950/60 text-amber-200 hover:bg-amber-900/70"
                }`}
                title="Disposition clavier de la VM invitée (basculer entre AZERTY FR et QWERTY US pour clavier mobile et collage)"
              >
                {keymap === "fr" ? "AZERTY" : "QWERTY"}
              </button>
            )}

            {/* Toggle mobile special-keys & touch toolbar */}
            <button
              type="button"
              onClick={() => setMobileBarOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs font-medium transition ${
                mobileBarOpen
                  ? "border-sky-500/80 bg-sky-950/60 text-sky-200"
                  : "border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
              title="Afficher / masquer la barre tactile mobile (touches spéciales, pavé tactile, zoom)"
            >
              <Hand className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Tactile</span>
            </button>

            {/* Dedicated VM WebApp button */}
            <button
              type="button"
              onClick={() => setWebAppModalOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded border border-indigo-500/70 bg-indigo-950/50 px-2 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-600 hover:text-white transition"
              title="Ouvrir ou installer une WebApp dédiée à cette VM"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden md:inline">WebApp VM</span>
            </button>

            {/* Host Clipboard Authorization Toggle */}
            <button
              onClick={() => setClipboardAllowed((v) => !v)}
              title="Autoriser ou bloquer le copier-coller entre l'hôte et la VM"
              className={`hidden sm:inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs font-medium transition ${
                clipboardAllowed
                  ? "border-emerald-600/80 bg-emerald-950/60 text-emerald-300"
                  : "border-slate-600 bg-slate-800 text-slate-400"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Presse-papiers</span> {clipboardAllowed ? "ON" : "OFF"}
            </button>

            <button
              onClick={handleQuickPasteFromHost}
              disabled={!clipboardAllowed || connStatus !== "connected" || sendingKeys}
              className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40 transition"
              title="Coller le presse-papiers dans la VM"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Coller</span>
            </button>

            {tab === "serial" && (
              <button
                onClick={handleCopySerialSelection}
                disabled={!clipboardAllowed}
                className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                title="Copier la sélection (Ctrl+Shift+C)"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            )}

            {(tab === "vnc" || tab === "spice") && (
              <button
                onClick={handleCtrlAltDel}
                disabled={connStatus !== "connected"}
                className="hidden sm:inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                title="Envoyer Ctrl+Alt+Suppr"
              >
                <Send className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Ctrl+Alt+Del</span>
              </button>
            )}

            {tab === "vnc" && (
              <>
                <button
                  onClick={() => sendVncKeyCombo([KEYSYM_CTRL_L, KEYSYM_ALT_L, KEYSYM_F1])}
                  disabled={connStatus !== "connected"}
                  className="hidden xl:inline-flex rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-mono text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                >
                  TTY1
                </button>
                <button
                  onClick={() => sendVncKeyCombo([KEYSYM_CTRL_L, KEYSYM_ALT_L, KEYSYM_F2])}
                  disabled={connStatus !== "connected"}
                  className="hidden xl:inline-flex rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-mono text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                >
                  TTY2
                </button>
              </>
            )}

            <button
              onClick={() => setReconnectNonce((n) => n + 1)}
              className="rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title="Reconnecter"
            >
              <RefreshCw className="h-4 w-4" />
            </button>

            {!standalone && (
              <button
                onClick={() => setFullscreen((f) => !f)}
                className="hidden sm:inline-flex rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
                title={fullscreen ? "Réduire" : "Plein écran"}
              >
                {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            )}

            {!standalone && (
              <button
                onClick={onClose}
                className="rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-red-700 hover:border-red-600"
                title="Fermer la console"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Dedicated Per-VM WebApp Helper Bar */}
        {webAppModalOpen && (
          <div className="border-b border-indigo-700/60 bg-[#171b27] px-3 sm:px-4 py-3 text-xs space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="font-semibold text-indigo-200 flex items-center gap-1.5">
                  <Smartphone className="h-4 w-4 text-indigo-400 shrink-0" />
                  WebApp dédiée — {vm.name} ({activeProto.toUpperCase()})
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  {!standalone ? (
                    <>
                      Pour installer la WebApp <strong>{vm.name} ({activeProto.toUpperCase()})</strong> (et non celle d&apos;IronDock), ouvrez d&apos;abord sa page dédiée ci-dessous : le serveur charge alors son propre manifeste PWA et sa propre icône VNC.
                    </>
                  ) : isIos ? (
                    <>
                      Vous êtes sur la page dédiée de <strong>{vm.name} ({activeProto.toUpperCase()})</strong>. Dans Safari, touchez <strong>Partager (↑) → « Sur l&apos;écran d&apos;accueil »</strong> : l&apos;icône ouvrira directement la console {activeProto.toUpperCase()} de cette VM.
                    </>
                  ) : (
                    <>
                      Vous êtes sur la page dédiée de <strong>{vm.name} ({activeProto.toUpperCase()})</strong>. Installez cette page pour créer une icône WebApp autonome qui ouvre directement la console {activeProto.toUpperCase()} de cette VM.
                    </>
                  )}
                </p>
              </div>
              <button
                onClick={() => setWebAppModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 min-w-[200px] truncate rounded border border-slate-700 bg-[#111418] px-2.5 py-1.5 font-mono text-[11px] text-indigo-200">
                {directWebAppFullUrl}
              </code>
              <button
                type="button"
                onClick={handleCopyDirectUrl}
                className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
              >
                {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedUrl ? "Copié !" : "Copier le lien"}
              </button>
              {!standalone && (
                <a
                  href={directWebAppPath}
                  className="inline-flex items-center gap-1 rounded bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-500"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Ouvrir la page WebApp {activeProto.toUpperCase()}
                </a>
              )}
              {standalone && installPrompt && onInstallPwa && (
                <button
                  type="button"
                  onClick={onInstallPwa}
                  className="inline-flex items-center gap-1 rounded bg-pf-blue px-3 py-1.5 font-semibold text-white hover:bg-pf-blue-hover"
                >
                  <Download className="h-3.5 w-3.5" />
                  Installer WebApp {vm.name} ({activeProto.toUpperCase()})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Manual Clipboard / Host Paste Helper Bar (VNC, SPICE & Série) */}
        {clipboardPanelOpen && clipboardAllowed && (
          <div className="border-b border-slate-700 bg-[#1b2028] px-3 sm:px-4 py-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
            <textarea
              rows={2}
              value={pasteBuffer}
              onChange={(e) => setPasteBuffer(e.target.value)}
              placeholder={
                tab === "spice"
                  ? "Collez ou tapez ici, puis envoyez vers la console SPICE..."
                  : "Collez ou tapez ici, puis cliquez sur Envoyer vers la VM..."
              }
              className="flex-1 rounded border border-slate-600 bg-[#111418] px-2.5 py-1.5 font-mono text-[16px] sm:text-xs text-slate-100 placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
            />
            <div className="flex sm:flex-col gap-1.5 shrink-0">
              <button
                onClick={async () => {
                  if (!pasteBuffer) return;
                  if (tab === "vnc") {
                    await typeTextIntoVnc(pasteBuffer);
                  } else if (tab === "spice") {
                    await typeTextIntoSpice(pasteBuffer);
                  } else {
                    pasteTextIntoSerial(pasteBuffer);
                  }
                  setPasteBuffer("");
                }}
                disabled={!pasteBuffer || connStatus !== "connected" || sendingKeys}
                className="rounded bg-pf-blue px-3 py-1.5 font-semibold text-white hover:bg-pf-blue-hover disabled:opacity-40"
              >
                {sendingKeys ? "Envoi..." : "Envoyer vers la VM"}
              </button>
              <button
                onClick={() => setClipboardPanelOpen(false)}
                className="rounded border border-slate-600 px-3 py-1 text-slate-300 hover:bg-slate-700"
              >
                Masquer
              </button>
            </div>
          </div>
        )}

        {/* Console Viewport */}
        <div
          className={`relative flex-1 min-h-0 bg-[#111418] ${zoom > 1 ? "overflow-auto" : "overflow-hidden"}`}
        >
          {vm.status !== "UP" ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <Monitor className="h-12 w-12 text-slate-600 mb-3" />
              <p className="text-sm font-semibold text-slate-200">La machine virtuelle est arrêtée ({vm.raw_state}).</p>
              <p className="mt-1 text-xs text-slate-400">
                Démarrez la VM depuis la liste pour ouvrir sa console graphique ou série.
              </p>
            </div>
          ) : (
            <>
              {tab === "vnc" && (
                <div
                  className="relative min-h-[240px]"
                  style={{
                    width: `${Math.round(zoom * 100)}%`,
                    height: `${Math.round(zoom * 100)}%`,
                  }}
                >
                  <div ref={vncContainerRef} className="irondock-vnc-viewport" />
                  {mouseMode === "trackpad" && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 h-4 w-4 rounded-full border-2 border-cyan-300 bg-cyan-400/40 shadow-[0_0_8px_rgba(34,211,238,0.9)]"
                      style={{ left: `${cursorNorm.x * 100}%`, top: `${cursorNorm.y * 100}%` }}
                    />
                  )}
                </div>
              )}

              {tab === "spice" && (
                <div
                  className="relative min-h-[240px]"
                  style={{
                    width: `${Math.round(zoom * 100)}%`,
                    height: `${Math.round(zoom * 100)}%`,
                  }}
                >
                  <div id={spiceScreenId} ref={spiceContainerRef} className="irondock-spice-viewport" />
                  {mouseMode === "trackpad" && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 h-4 w-4 rounded-full border-2 border-cyan-300 bg-cyan-400/40 shadow-[0_0_8px_rgba(34,211,238,0.9)]"
                      style={{ left: `${cursorNorm.x * 100}%`, top: `${cursorNorm.y * 100}%` }}
                    />
                  )}
                </div>
              )}

              {tab === "serial" && <div ref={serialContainerRef} className="h-full w-full p-2" />}

              {/* Password prompt overlay (VNC / SPICE) */}
              {passwordRequired && (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/75 p-4">
                  <form
                    onSubmit={handleSubmitPassword}
                    className="w-full max-w-sm rounded border border-slate-700 bg-[#212427] p-5 shadow-2xl space-y-3"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-white">
                      <KeyRound className="h-4 w-4 text-pf-blue-light" />
                      Mot de passe console {tab?.toUpperCase()} requis
                    </div>
                    <input
                      type="password"
                      autoFocus
                      required
                      value={consolePassword}
                      onChange={(e) => setConsolePassword(e.target.value)}
                      placeholder="Mot de passe configuré dans libvirt"
                      className="w-full rounded border border-slate-600 bg-[#15181c] px-3 py-2 text-[16px] sm:text-xs text-white focus:border-pf-blue-light focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="submit"
                        className="rounded bg-pf-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-pf-blue-hover"
                      >
                        Déverrouiller
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Explicit diagnostic overlay instead of silent black screen */}
              {errorDetail && !passwordRequired && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#111418]/92 p-4 sm:p-6">
                  <div className="max-w-lg rounded border border-amber-700/80 bg-[#1d2128] p-5 text-xs text-slate-200 shadow-2xl space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
                      <AlertTriangle className="h-5 w-5 shrink-0" />
                      Diagnostic Console ({tab?.toUpperCase()})
                    </div>
                    <p className="leading-relaxed text-slate-300">{errorDetail}</p>
                    <div className="rounded bg-[#111418] p-2.5 font-mono text-[11px] text-slate-400 space-y-0.5">
                      <div>VNC : {caps.vnc_available ? `${caps.vnc_socket || `${caps.vnc_host || "127.0.0.1"}:${caps.vnc_port ?? "FD"}`}` : "non configuré"}</div>
                      <div>SPICE : {caps.spice_available ? `${caps.spice_socket || `${caps.spice_host || "127.0.0.1"}:${caps.spice_port ?? "FD"}`}` : "non configuré"}</div>
                      <div>Série : {caps.serial_available ? "disponible (ttyS0)" : "non configurée"}</div>
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        onClick={() => setReconnectNonce((n) => n + 1)}
                        className="inline-flex items-center gap-1.5 rounded bg-pf-blue px-3 py-1.5 font-semibold text-white hover:bg-pf-blue-hover"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Réessayer
                      </button>
                      {caps.spice_available && tab !== "spice" && (
                        <button
                          onClick={() => setTab("spice")}
                          className="inline-flex items-center gap-1.5 rounded border border-pf-blue-light px-3 py-1.5 font-semibold text-blue-300 hover:bg-pf-blue/20"
                        >
                          <Tv className="h-3.5 w-3.5" />
                          Ouvrir en SPICE
                        </button>
                      )}
                      {caps.vnc_available && tab !== "vnc" && (
                        <button
                          onClick={() => setTab("vnc")}
                          className="inline-flex items-center gap-1.5 rounded border border-pf-blue-light px-3 py-1.5 font-semibold text-blue-300 hover:bg-pf-blue/20"
                        >
                          <Monitor className="h-3.5 w-3.5" />
                          Ouvrir en VNC
                        </button>
                      )}
                      {caps.serial_available && tab !== "serial" && (
                        <button
                          onClick={() => setTab("serial")}
                          className="inline-flex items-center gap-1.5 rounded border border-slate-500 px-3 py-1.5 font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          <Terminal className="h-3.5 w-3.5" />
                          Ouvrir console Série
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Mobile / iOS Touch Control & Special Keys Dock (stays right above the iOS software keyboard) */}
        {mobileBarOpen && vm.status === "UP" && (
          <div
            className="shrink-0 border-t border-slate-700 bg-[#1a1e24] px-2 pt-1.5 space-y-1.5 select-none"
            style={{
              paddingBottom: keyboardOpen ? "0.375rem" : "max(0.5rem, env(safe-area-inset-bottom))",
            }}
          >
            {/* Row 1: Native Keyboard + Mouse/Trackpad + Clicks + Zoom + Paste */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[11px]">
              <button
                type="button"
                onClick={toggleMobileKeyboard}
                disabled={connStatus !== "connected"}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-semibold transition disabled:opacity-40 ${
                  keyboardOpen
                    ? "bg-pf-blue text-white ring-1 ring-blue-300"
                    : "bg-pf-blue/85 text-white active:bg-pf-blue-hover"
                }`}
              >
                <Keyboard className="h-3.5 w-3.5" />
                {keyboardOpen ? "Masquer clavier" : "Clavier iOS/Mobile"}
              </button>

              {(tab === "vnc" || tab === "spice") && (
                <>
                  <button
                    type="button"
                    onClick={toggleKeymap}
                    className={`shrink-0 rounded border px-2 py-1.5 font-mono font-bold transition ${
                      keymap === "fr"
                        ? "border-emerald-500/80 bg-emerald-950/70 text-emerald-200"
                        : "border-amber-500/80 bg-amber-950/70 text-amber-200"
                    }`}
                    title="Disposition clavier de la VM (AZERTY / QWERTY)"
                  >
                    {keymap === "fr" ? "FR AZERTY" : "US QWERTY"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setMouseMode((m) => (m === "direct" ? "trackpad" : "direct"))}
                    className={`shrink-0 inline-flex items-center gap-1 rounded border px-2 py-1.5 font-medium transition ${
                      mouseMode === "trackpad"
                        ? "border-cyan-400 bg-cyan-950/70 text-cyan-200"
                        : "border-slate-600 bg-slate-800 text-slate-200"
                    }`}
                    title="Basculer entre toucher direct et mode pavé tactile précis"
                  >
                    <MousePointerClick className="h-3.5 w-3.5" />
                    {mouseMode === "trackpad" ? "Pavé ON" : "Tactile"}
                  </button>

                  <button
                    type="button"
                    onClick={() => triggerVirtualMouseClick("left")}
                    disabled={connStatus !== "connected"}
                    className="shrink-0 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 font-medium text-slate-200 active:bg-slate-600 disabled:opacity-40"
                  >
                    Clic G
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVirtualMouseClick("right")}
                    disabled={connStatus !== "connected"}
                    className="shrink-0 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 font-medium text-slate-200 active:bg-slate-600 disabled:opacity-40"
                  >
                    Clic D
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerVirtualMouseClick("double")}
                    disabled={connStatus !== "connected"}
                    className="shrink-0 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 font-medium text-slate-200 active:bg-slate-600 disabled:opacity-40"
                  >
                    2×Clic
                  </button>

                  <div className="shrink-0 inline-flex items-center rounded border border-slate-600 bg-slate-800 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
                      disabled={zoom <= 1}
                      className="px-2 py-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                      title="Dézoomer"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      className="px-1.5 py-1.5 font-mono text-[10px] text-slate-300 border-x border-slate-700"
                      title="Réinitialiser le zoom"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                      disabled={zoom >= 2.5}
                      className="px-2 py-1.5 text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                      title="Zoomer"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={() => setClipboardPanelOpen((v) => !v)}
                disabled={!clipboardAllowed}
                className="shrink-0 inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 font-medium text-slate-200 active:bg-slate-600 disabled:opacity-40"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Texte
              </button>
            </div>

            {/* Row 2: Sticky Modifiers + Special Keys (horizontally scrollable) */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => setStickyCtrl((v) => !v)}
                disabled={connStatus !== "connected"}
                className={`shrink-0 rounded border px-2.5 py-1.5 font-bold transition disabled:opacity-40 ${
                  stickyCtrl
                    ? "border-blue-400 bg-pf-blue text-white"
                    : "border-slate-600 bg-slate-800 text-slate-200"
                }`}
              >
                Ctrl
              </button>
              <button
                type="button"
                onClick={() => setStickyAlt((v) => !v)}
                disabled={connStatus !== "connected"}
                className={`shrink-0 rounded border px-2.5 py-1.5 font-bold transition disabled:opacity-40 ${
                  stickyAlt
                    ? "border-blue-400 bg-pf-blue text-white"
                    : "border-slate-600 bg-slate-800 text-slate-200"
                }`}
              >
                Alt
              </button>
              {(
                [
                  ["Esc", "Escape"],
                  ["Tab", "Tab"],
                  ["Entrée", "Enter"],
                  ["⌫", "Backspace"],
                  ["↑", "ArrowUp"],
                  ["↓", "ArrowDown"],
                  ["←", "ArrowLeft"],
                  ["→", "ArrowRight"],
                  ["Suppr", "Delete"],
                  ["Super", "Super"],
                ] as [string, SpecialKeyName][]
              ).map(([label, keyName]) => (
                <button
                  key={keyName}
                  type="button"
                  onClick={() => sendSpecialKey(keyName)}
                  disabled={connStatus !== "connected"}
                  className="shrink-0 rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 font-semibold text-slate-100 active:bg-pf-blue disabled:opacity-40"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={sendCtrlC}
                disabled={connStatus !== "connected"}
                className="shrink-0 rounded border border-amber-600/70 bg-amber-950/60 px-2.5 py-1.5 font-semibold text-amber-200 active:bg-amber-700 disabled:opacity-40"
              >
                Ctrl+C
              </button>
              {(tab === "vnc" || tab === "spice") && (
                <button
                  type="button"
                  onClick={handleCtrlAltDel}
                  disabled={connStatus !== "connected"}
                  className="shrink-0 rounded border border-red-600/70 bg-red-950/60 px-2.5 py-1.5 font-semibold text-red-200 active:bg-red-700 disabled:opacity-40"
                >
                  Ctrl+Alt+Del
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
