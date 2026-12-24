import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  ClipboardPaste,
  Copy,
  Keyboard,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { api, buildWsUrl } from "../api/client";
import type { VmInfo } from "../types";
import { StatusBadge } from "./StatusBadge";

interface VmConsoleDrawerProps {
  vm: VmInfo | null;
  onClose: () => void;
}

type ConsoleTab = "vnc" | "serial";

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

export const VmConsoleDrawer: React.FC<VmConsoleDrawerProps> = ({ vm, onClose }) => {
  const [tab, setTab] = useState<ConsoleTab>("vnc");
  const [fullscreen, setFullscreen] = useState(false);
  const [connStatus, setConnStatus] = useState<"connecting" | "connected" | "disconnected" | "error">("connecting");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const [autoReconnectCount, setAutoReconnectCount] = useState(0);

  // Host <-> VM Clipboard controls
  const [clipboardAllowed, setClipboardAllowed] = useState(true);
  const [clipboardPanelOpen, setClipboardPanelOpen] = useState(false);
  const [pasteBuffer, setPasteBuffer] = useState("");
  const [pasteFeedback, setPasteFeedback] = useState<string | null>(null);
  const [sendingKeys, setSendingKeys] = useState(false);

  const vncContainerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<any>(null);

  const serialContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const serialWsRef = useRef<WebSocket | null>(null);
  const clipboardAllowedRef = useRef(clipboardAllowed);
  clipboardAllowedRef.current = clipboardAllowed;

  useEffect(() => {
    if (!vm) return;
    setAutoReconnectCount(0);
    if (!vm.console.vnc_available && vm.console.serial_available) {
      setTab("serial");
    } else {
      setTab("vnc");
    }
  }, [vm?.id]);

  const showFeedback = useCallback((msg: string) => {
    setPasteFeedback(msg);
    window.setTimeout(() => setPasteFeedback(null), 3000);
  }, []);

  // Type text reliably into VNC via RFB keysym injection (works even at GRUB/TTY without guest agent)
  const typeTextIntoVnc = useCallback(
    async (text: string) => {
      const rfb = rfbRef.current;
      if (!rfb || !text) return;
      setSendingKeys(true);
      try {
        rfb.focus?.();
        // Also populate RFB clipboard buffer for desktop VMs with vdagent
        try {
          rfb.clipboardPasteFrom?.(text);
        } catch {
          // ignore if unsupported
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

  // Paste text into Serial TTY (xterm.js WebSocket)
  const pasteTextIntoSerial = useCallback(
    (text: string) => {
      const ws = serialWsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !text) return;
      ws.send(text.replace(/\r\n/g, "\r"));
      showFeedback(`${text.length} caractère(s) collé(s) sur la console série`);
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
      } else {
        pasteTextIntoSerial(text);
      }
    } catch {
      // Fallback for non-HTTPS origins where navigator.clipboard.readText() is restricted
      setClipboardPanelOpen(true);
      showFeedback("Utilisez le panneau Presse-papiers (Ctrl+V puis Envoyer) en mode HTTP.");
    }
  }, [clipboardAllowed, tab, typeTextIntoVnc, pasteTextIntoSerial, showFeedback]);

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

  // VNC (noVNC / RFB) connection lifecycle with auto-reconnect & host clipboard sync
  useEffect(() => {
    if (!vm || tab !== "vnc") return;
    let cancelled = false;
    let retryTimer: number | null = null;
    setConnStatus("connecting");
    setStatusMsg("Négociation WebSocket VNC...");

    const initVnc = async () => {
      try {
        const { ticket } = await api.createWsTicket();
        if (cancelled || !vncContainerRef.current) return;

        const rfbModule = await import("@novnc/novnc");
        const RFB = rfbModule.default;
        if (cancelled || !vncContainerRef.current) return;

        vncContainerRef.current.innerHTML = "";
        const wsUrl = buildWsUrl(`/ws/vms/${encodeURIComponent(vm.id)}/vnc`, ticket);
        const isTouchOrIos =
          /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ||
          window.matchMedia?.("(pointer: coarse)").matches;

        // Avoid forcing wsProtocols on iOS WebKit and disable remote resizeSession on touch devices
        const rfb = new RFB(vncContainerRef.current, wsUrl);
        rfb.scaleViewport = true;
        rfb.clipViewport = false;
        rfb.resizeSession = !isTouchOrIos;
        rfb.qualityLevel = isTouchOrIos ? 5 : 7;
        rfb.compressionLevel = 2;
        rfb.background = "#111418";

        const triggerCanvasLayout = () => {
          window.requestAnimationFrame(() => {
            window.dispatchEvent(new Event("resize"));
          });
        };

        rfb.addEventListener("connect", () => {
          if (!cancelled) {
            setConnStatus("connected");
            setAutoReconnectCount(0);
            setStatusMsg("Session VNC active");
            triggerCanvasLayout();
            if (!isTouchOrIos) rfb.focus?.();
          }
        });

        rfb.addEventListener("desktopname", () => {
          if (!cancelled) triggerCanvasLayout();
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
          setConnStatus(clean ? "disconnected" : "error");
          setStatusMsg(clean ? "Console VNC fermée" : "Connexion VNC interrompue — reconnexion...");
          if (!clean && autoReconnectCount < 4) {
            retryTimer = window.setTimeout(() => {
              if (!cancelled) {
                setAutoReconnectCount((c) => c + 1);
                setReconnectNonce((n) => n + 1);
              }
            }, 2000);
          }
        });

        rfbRef.current = rfb;
      } catch (err: any) {
        if (!cancelled) {
          setConnStatus("error");
          setStatusMsg(err?.message || "Impossible de se connecter à la console VNC.");
        }
      }
    };

    initVnc();

    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      try {
        rfbRef.current?.disconnect();
      } catch {
        // ignore
      }
      rfbRef.current = null;
    };
  }, [vm?.id, tab, reconnectNonce]);

  // Serial console (xterm.js) lifecycle with ResizeObserver, keepalive & clipboard shortcuts
  useEffect(() => {
    if (!vm || tab !== "serial") return;
    let cancelled = false;
    let keepaliveTimer: number | null = null;
    setConnStatus("connecting");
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

    // Enable Ctrl+Shift+C / Ctrl+Shift+V host clipboard inside xterm.js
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

    const initSerial = async () => {
      try {
        const { ticket } = await api.createWsTicket();
        if (cancelled) return;
        const ws = new WebSocket(buildWsUrl(`/ws/vms/${encodeURIComponent(vm.id)}/serial`, ticket));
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
      } catch (err: any) {
        if (!cancelled) {
          setConnStatus("error");
          setStatusMsg(err?.message || "Impossible d'ouvrir la console série.");
        }
      }
    };

    initSerial();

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
  }, [vm?.id, tab, reconnectNonce]);

  if (!vm) return null;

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
            {/* Protocol switcher */}
            <div className="inline-flex rounded bg-slate-800 p-0.5 text-xs">
              <button
                onClick={() => setTab("vnc")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                  tab === "vnc" ? "bg-pf-blue text-white" : "text-slate-300 hover:text-white"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                VNC
              </button>
              <button
                onClick={() => setTab("serial")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                  tab === "serial" ? "bg-pf-blue text-white" : "text-slate-300 hover:text-white"
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                Série
              </button>
            </div>

            {/* Host Clipboard Authorization Toggle */}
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
              Presse-papiers {clipboardAllowed ? "ON" : "OFF"}
            </button>

            {/* Quick Paste from Host */}
            <button
              onClick={handleQuickPasteFromHost}
              disabled={!clipboardAllowed || connStatus !== "connected" || sendingKeys}
              className="inline-flex items-center gap-1 rounded border border-pf-blue/70 bg-pf-blue/20 px-2.5 py-1.5 text-xs font-medium text-blue-200 hover:bg-pf-blue hover:text-white disabled:opacity-40 transition"
              title="Coller le contenu du presse-papiers de votre machine hôte dans la VM"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              Coller hôte
            </button>

            <button
              onClick={() => setClipboardPanelOpen((v) => !v)}
              disabled={!clipboardAllowed}
              className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
              title="Ouvrir la zone de collage manuel (utile sur HTTP ou pour les commandes multi-lignes)"
            >
              <Keyboard className="h-3.5 w-3.5" />
              Zone collage
            </button>

            {tab === "serial" && (
              <button
                onClick={handleCopySerialSelection}
                disabled={!clipboardAllowed}
                className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                title="Copier la sélection du terminal (Ctrl+Shift+C)"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            )}

            {tab === "vnc" && (
              <>
                <button
                  onClick={() => rfbRef.current?.sendCtrlAltDel?.()}
                  disabled={connStatus !== "connected"}
                  className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                  title="Envoyer Ctrl+Alt+Suppr"
                >
                  <Send className="h-3.5 w-3.5" />
                  Ctrl+Alt+Del
                </button>
                <button
                  onClick={() => sendVncKeyCombo([KEYSYM_CTRL_L, KEYSYM_ALT_L, KEYSYM_F1])}
                  disabled={connStatus !== "connected"}
                  className="hidden xl:inline-flex rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-mono text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                  title="Basculer TTY1 (Ctrl+Alt+F1)"
                >
                  TTY1
                </button>
                <button
                  onClick={() => sendVncKeyCombo([KEYSYM_CTRL_L, KEYSYM_ALT_L, KEYSYM_F2])}
                  disabled={connStatus !== "connected"}
                  className="hidden xl:inline-flex rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-xs font-mono text-slate-300 hover:bg-slate-700 disabled:opacity-40"
                  title="Basculer TTY2 (Ctrl+Alt+F2)"
                >
                  TTY2
                </button>
              </>
            )}

            <button
              onClick={() => {
                setAutoReconnectCount(0);
                setReconnectNonce((n) => n + 1);
              }}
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

        {/* Manual Clipboard / Host Paste Helper Bar */}
        {clipboardPanelOpen && clipboardAllowed && (
          <div className="border-b border-slate-700 bg-[#1b2028] px-4 py-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
            <textarea
              rows={2}
              value={pasteBuffer}
              onChange={(e) => setPasteBuffer(e.target.value)}
              placeholder="Collez ici depuis l'hôte (Ctrl+V), puis cliquez sur Envoyer vers la VM (compatible VNC même sans agent invité, et Console Série)..."
              className="flex-1 rounded border border-slate-600 bg-[#111418] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-pf-blue-light focus:outline-none"
            />
            <div className="flex sm:flex-col gap-1.5 shrink-0">
              <button
                onClick={async () => {
                  if (!pasteBuffer) return;
                  if (tab === "vnc") {
                    await typeTextIntoVnc(pasteBuffer);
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

        {/* Console Viewport (explicit min-h-0 + absolute canvas mount fixes iOS Safari 0px black screen) */}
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
          ) : tab === "vnc" ? (
            <div className="h-full w-full flex flex-col min-h-0">
              {vm.console.spice_available && !vm.console.vnc_available && (
                <div className="shrink-0 bg-amber-950/70 border-b border-amber-700 px-4 py-2 text-xs text-amber-200">
                  Cette VM utilise uniquement SPICE. Activez un périphérique VNC dans libvirt ou basculez sur l&apos;onglet Série (xterm.js).
                </div>
              )}
              <div className="relative flex-1 min-h-[260px] w-full overflow-hidden">
                <div ref={vncContainerRef} className="irondock-vnc-viewport" />
              </div>
            </div>
          ) : (
            <div ref={serialContainerRef} className="h-full w-full p-2" />
          )}
        </div>
      </div>
    </div>
  );
};
