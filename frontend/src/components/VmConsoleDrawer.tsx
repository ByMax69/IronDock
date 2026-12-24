import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  AlertTriangle,
  ClipboardPaste,
  Copy,
  KeyRound,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  Tv,
  X,
} from "lucide-react";
import { api, buildWsUrl } from "../api/client";
import type { VmConsoleInfo, VmInfo } from "../types";
import { StatusBadge } from "./StatusBadge";

interface VmConsoleDrawerProps {
  vm: VmInfo | null;
  onClose: () => void;
}

type ConsoleTab = "vnc" | "spice" | "serial";

const KEYSYM_RETURN = 0xff0d;
const KEYSYM_TAB = 0xff09;
const KEYSYM_CTRL_L = 0xffe3;
const KEYSYM_ALT_L = 0xffe9;
const KEYSYM_F1 = 0xffbe;
const KEYSYM_F2 = 0xffbf;

function charToKeysym(ch: string): number | null {
  if (ch === "\n" || ch === "\r") return KEYSYM_RETURN;
  if (ch === "\t") return KEYSYM_TAB;
  const cp = ch.codePointAt(0);
  if (cp === undefined) return null;
  if (cp >= 0x20 && cp <= 0x7e) return cp;
  if (cp >= 0xa0 && cp <= 0xff) return cp;
  return 0x01000000 | cp;
}

const SPICE_SYMBOL_MAP: Record<string, { keyCode: number; shiftKey: boolean }> = {
  " ": { keyCode: 32, shiftKey: false },
  "!": { keyCode: 49, shiftKey: true },
  "@": { keyCode: 50, shiftKey: true },
  "#": { keyCode: 51, shiftKey: true },
  "$": { keyCode: 52, shiftKey: true },
  "%": { keyCode: 53, shiftKey: true },
  "^": { keyCode: 54, shiftKey: true },
  "&": { keyCode: 55, shiftKey: true },
  "*": { keyCode: 56, shiftKey: true },
  "(": { keyCode: 57, shiftKey: true },
  ")": { keyCode: 48, shiftKey: true },
  ";": { keyCode: 186, shiftKey: false },
  ":": { keyCode: 186, shiftKey: true },
  "=": { keyCode: 187, shiftKey: false },
  "+": { keyCode: 187, shiftKey: true },
  ",": { keyCode: 188, shiftKey: false },
  "<": { keyCode: 188, shiftKey: true },
  "-": { keyCode: 189, shiftKey: false },
  "_": { keyCode: 189, shiftKey: true },
  ".": { keyCode: 190, shiftKey: false },
  ">": { keyCode: 190, shiftKey: true },
  "/": { keyCode: 191, shiftKey: false },
  "?": { keyCode: 191, shiftKey: true },
  "`": { keyCode: 192, shiftKey: false },
  "~": { keyCode: 192, shiftKey: true },
  "[": { keyCode: 219, shiftKey: false },
  "{": { keyCode: 219, shiftKey: true },
  "\\": { keyCode: 220, shiftKey: false },
  "|": { keyCode: 220, shiftKey: true },
  "]": { keyCode: 221, shiftKey: false },
  "}": { keyCode: 221, shiftKey: true },
  "'": { keyCode: 222, shiftKey: false },
  '"': { keyCode: 222, shiftKey: true },
};

function charToSpiceKeySpec(ch: string): { keyCode: number; shiftKey: boolean; key: string } | null {
  if (ch === "\n" || ch === "\r") return { keyCode: 13, shiftKey: false, key: "Enter" };
  if (ch === "\t") return { keyCode: 9, shiftKey: false, key: "Tab" };
  if (ch >= "a" && ch <= "z") return { keyCode: ch.toUpperCase().charCodeAt(0), shiftKey: false, key: ch };
  if (ch >= "A" && ch <= "Z") return { keyCode: ch.charCodeAt(0), shiftKey: true, key: ch };
  if (ch >= "0" && ch <= "9") return { keyCode: ch.charCodeAt(0), shiftKey: false, key: ch };
  const sym = SPICE_SYMBOL_MAP[ch];
  if (sym) return { keyCode: sym.keyCode, shiftKey: sym.shiftKey, key: ch };
  return null;
}

function createSyntheticKeyEvent(
  type: "keydown" | "keyup",
  spec: { keyCode: number; shiftKey: boolean; key: string }
): KeyboardEvent {
  const ev = new KeyboardEvent(type, {
    key: spec.key,
    keyCode: spec.keyCode,
    which: spec.keyCode,
    shiftKey: spec.shiftKey,
    bubbles: true,
    cancelable: true,
  });
  if (ev.keyCode !== spec.keyCode) {
    Object.defineProperty(ev, "keyCode", { get: () => spec.keyCode });
  }
  if (ev.which !== spec.keyCode) {
    Object.defineProperty(ev, "which", { get: () => spec.keyCode });
  }
  return ev;
}

export const VmConsoleDrawer: React.FC<VmConsoleDrawerProps> = ({ vm, onClose }) => {
  const [tab, setTab] = useState<ConsoleTab | null>(null);
  const [consoleInfo, setConsoleInfo] = useState<VmConsoleInfo | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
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

  const vncContainerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<any>(null);

  const spiceContainerRef = useRef<HTMLDivElement>(null);
  const spiceConnRef = useRef<any>(null);

  const serialContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const serialWsRef = useRef<WebSocket | null>(null);
  const clipboardAllowedRef = useRef(clipboardAllowed);
  clipboardAllowedRef.current = clipboardAllowed;

  const spiceScreenId = vm ? `irondock-spice-screen-${vm.id.replace(/[^a-zA-Z0-9_-]/g, "")}` : "irondock-spice-screen";

  // 1. Fetch fresh console capabilities + multi-channel console token BEFORE connecting
  useEffect(() => {
    if (!vm) {
      setConsoleInfo(null);
      setTab(null);
      setErrorDetail(null);
      setPasswordRequired(false);
      setConsolePassword("");
      setSpiceSubmittedPassword("");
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
        // Auto-pick the best protocol supported by this VM (e.g. SPICE for HAOS, VNC for standard KVM)
        setTab((prev) => {
          if (prev && ((prev === "vnc" && info.console.vnc_available) || (prev === "spice" && info.console.spice_available) || (prev === "serial" && info.console.serial_available))) {
            return prev;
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
  }, [vm?.id, reconnectNonce]);

  const showFeedback = useCallback((msg: string) => {
    setPasteFeedback(msg);
    window.setTimeout(() => setPasteFeedback(null), 3000);
  }, []);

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
          const ks = charToKeysym(ch);
          if (ks !== null) {
            rfb.sendKey(ks, null, true);
            rfb.sendKey(ks, null, false);
            await new Promise((r) => setTimeout(r, 8));
          }
        }
        showFeedback(`${normalized.length} caractère(s) collé(s) dans la VM`);
      } finally {
        setSendingKeys(false);
      }
    },
    [showFeedback]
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
      const container = spiceContainerRef.current;
      if (!container || !text) return;
      const target = (container.querySelector("canvas") as HTMLElement | null) || container;
      setSendingKeys(true);
      try {
        target.focus?.();
        const normalized = text.replace(/\r\n/g, "\n");
        let sent = 0;
        for (const ch of normalized) {
          const spec = charToSpiceKeySpec(ch);
          if (!spec) continue;
          target.dispatchEvent(createSyntheticKeyEvent("keydown", spec));
          target.dispatchEvent(createSyntheticKeyEvent("keyup", spec));
          sent += 1;
          await new Promise((r) => setTimeout(r, 12));
        }
        showFeedback(`${sent} caractère(s) collé(s) dans la VM SPICE`);
      } finally {
        setSendingKeys(false);
      }
    },
    [showFeedback]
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
      showFeedback("Utilisez le panneau Presse-papiers (Ctrl+V puis Envoyer) en mode HTTP.");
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
        const isTouchOrIos =
          /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ||
          window.matchMedia?.("(pointer: coarse)").matches;

        const rfb = new RFB(vncContainerRef.current, wsUrl, {
          credentials: consolePassword ? { password: consolePassword } : undefined,
        });
        rfb.scaleViewport = true;
        rfb.clipViewport = false;
        rfb.resizeSession = false;
        rfb.qualityLevel = isTouchOrIos ? 5 : 7;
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
            if (!isTouchOrIos) rfb.focus?.();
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
      fontSize: 13,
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
        term.focus();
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

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-sm">
      <div
        className={`flex flex-col bg-[#15181c] text-slate-100 border-l border-slate-700 shadow-2xl transition-all duration-200 ${
          fullscreen ? "w-full" : "w-full max-w-5xl"
        }`}
      >
        {/* Top Console Toolbar (iOS safe-area aware) */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 bg-pf-masthead px-4 pb-3"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Monitor className="h-5 w-5 text-pf-blue-light shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">Console VM — {vm.name}</h2>
                <StatusBadge status={vm.status} />
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    connStatus === "connected"
                      ? "bg-emerald-400"
                      : connStatus === "connecting"
                      ? "bg-amber-400 animate-pulse"
                      : "bg-red-500"
                  }`}
                  title={statusMsg}
                />
              </div>
              <p className="text-xs text-slate-400 truncate">
                {pasteFeedback || statusMsg || "Prêt"} • {vm.vcpus} vCPU • {vm.memory_mb} MiB
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Protocol switcher: VNC | SPICE | Série */}
            <div className="inline-flex rounded bg-slate-800 p-0.5 text-xs">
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

            {/* Host Clipboard Authorization Toggle (VNC, SPICE & Série) */}
            <button
              onClick={() => setClipboardAllowed((v) => !v)}
              title="Autoriser ou bloquer le copier-coller entre l'hôte et la VM"
              className={`inline-flex items-center gap-1 rounded border px-2 py-1.5 text-xs font-medium transition ${
                clipboardAllowed
                  ? "border-emerald-600/80 bg-emerald-950/60 text-emerald-300"
                  : "border-slate-600 bg-slate-800 text-slate-400"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Presse-papiers</span> {clipboardAllowed ? "ON" : "OFF"}
            </button>

            <button
              onClick={handleQuickPasteFromHost}
              disabled={!clipboardAllowed || connStatus !== "connected" || sendingKeys}
              className="inline-flex items-center gap-1 rounded border border-pf-blue/70 bg-pf-blue/20 px-2 py-1.5 text-xs font-medium text-blue-200 hover:bg-pf-blue hover:text-white disabled:opacity-40 transition"
              title="Coller le contenu du presse-papiers hôte dans la VM (VNC, SPICE ou Série)"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Coller</span>
            </button>

            <button
              onClick={() => setClipboardPanelOpen((v) => !v)}
              disabled={!clipboardAllowed}
              className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              title="Zone de collage manuel (HTTP / iOS / SPICE)"
            >
              <Keyboard className="h-3.5 w-3.5" />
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
                className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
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

            <button
              onClick={() => setFullscreen((f) => !f)}
              className="rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
              title={fullscreen ? "Réduire" : "Plein écran"}
            >
              {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>

            <button
              onClick={onClose}
              className="rounded border border-slate-600 bg-slate-800 p-1.5 text-slate-200 hover:bg-red-700 hover:border-red-600"
              title="Fermer la console"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Manual Clipboard / Host Paste Helper Bar (VNC, SPICE & Série) */}
        {clipboardPanelOpen && clipboardAllowed && (
          <div className="border-b border-slate-700 bg-[#1b2028] px-4 py-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
            <textarea
              rows={2}
              value={pasteBuffer}
              onChange={(e) => setPasteBuffer(e.target.value)}
              placeholder={
                tab === "spice"
                  ? "Collez ici depuis l'hôte (Ctrl+V), puis envoyez les frappes vers la console SPICE..."
                  : "Collez ici depuis l'hôte (Ctrl+V), puis cliquez sur Envoyer vers la VM..."
              }
              className="flex-1 rounded border border-slate-600 bg-[#111418] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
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
          className="relative flex-1 min-h-0 overflow-hidden bg-[#111418]"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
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
                <div className="relative h-full min-h-[260px] w-full overflow-hidden">
                  <div ref={vncContainerRef} className="irondock-vnc-viewport" />
                </div>
              )}

              {tab === "spice" && (
                <div className="relative h-full min-h-[260px] w-full overflow-hidden">
                  <div id={spiceScreenId} ref={spiceContainerRef} className="irondock-spice-viewport" />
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
                      className="w-full rounded border border-slate-600 bg-[#15181c] px-3 py-2 text-xs text-white focus:border-pf-blue-light focus:outline-none"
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
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#111418]/92 p-6">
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
      </div>
    </div>
  );
};
