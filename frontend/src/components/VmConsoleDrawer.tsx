import React, { useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Maximize2, Minimize2, Monitor, RefreshCw, Send, Terminal, X } from "lucide-react";
import { api, buildWsUrl } from "../api/client";
import type { VmInfo } from "../types";
import { StatusBadge } from "./StatusBadge";

interface VmConsoleDrawerProps {
  vm: VmInfo | null;
  onClose: () => void;
}

type ConsoleTab = "vnc" | "serial";

export const VmConsoleDrawer: React.FC<VmConsoleDrawerProps> = ({ vm, onClose }) => {
  const [tab, setTab] = useState<ConsoleTab>("vnc");
  const [fullscreen, setFullscreen] = useState(false);
  const [connStatus, setConnStatus] = useState<"connecting" | "connected" | "disconnected" | "error">("connecting");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const vncContainerRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<any>(null);

  const serialContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const serialWsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!vm) return;
    if (!vm.console.vnc_available && vm.console.serial_available) {
      setTab("serial");
    } else {
      setTab("vnc");
    }
  }, [vm?.id]);

  // VNC (noVNC / RFB) connection lifecycle
  useEffect(() => {
    if (!vm || tab !== "vnc") return;
    let cancelled = false;
    setConnStatus("connecting");
    setStatusMsg("Négociation WebSocket VNC...");

    const initVnc = async () => {
      try {
        const { ticket } = await api.createWsTicket();
        if (cancelled || !vncContainerRef.current) return;

        // Dynamic import using @novnc/novnc v1.7+ ESM root export
        const rfbModule = await import("@novnc/novnc");
        const RFB = rfbModule.default;
        if (cancelled || !vncContainerRef.current) return;

        vncContainerRef.current.innerHTML = "";
        const wsUrl = buildWsUrl(`/ws/vms/${encodeURIComponent(vm.id)}/vnc`, ticket);
        const rfb = new RFB(vncContainerRef.current, wsUrl, {
          wsProtocols: ["binary"],
        });
        rfb.scaleViewport = true;
        rfb.resizeSession = true;
        rfb.background = "#111418";

        rfb.addEventListener("connect", () => {
          if (!cancelled) {
            setConnStatus("connected");
            setStatusMsg("Session VNC active");
          }
        });
        rfb.addEventListener("disconnect", (ev: any) => {
          if (!cancelled) {
            setConnStatus(ev?.detail?.clean ? "disconnected" : "error");
            setStatusMsg(ev?.detail?.clean ? "Console VNC fermée" : "Connexion VNC interrompue");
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
      try {
        rfbRef.current?.disconnect();
      } catch {
        // ignore
      }
      rfbRef.current = null;
    };
  }, [vm?.id, tab, reconnectNonce]);

  // Serial console (xterm.js) connection lifecycle
  useEffect(() => {
    if (!vm || tab !== "serial") return;
    let cancelled = false;
    setConnStatus("connecting");
    setStatusMsg("Ouverture du terminal série...");

    const fitAddon = new FitAddon();
    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "JetBrains Mono, ui-monospace, monospace",
      fontSize: 13,
      theme: {
        background: "#111418",
        foreground: "#e2e8f0",
        cursor: "#2b9af3",
      },
    });
    term.loadAddon(fitAddon);

    if (serialContainerRef.current) {
      serialContainerRef.current.innerHTML = "";
      term.open(serialContainerRef.current);
      fitAddon.fit();
    }
    termRef.current = term;

    const onResize = () => {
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
    window.addEventListener("resize", onResize);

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
            onResize();
          }
        };
        ws.onmessage = (ev) => {
          if (typeof ev.data === "string") {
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
      window.removeEventListener("resize", onResize);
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
        {/* Top Console Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 bg-pf-masthead px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <Monitor className="h-5 w-5 text-pf-blue-light shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">Console VM — {vm.name}</h2>
                <StatusBadge status={vm.status} />
              </div>
              <p className="text-xs text-slate-400">
                {statusMsg || "Prêt"} • {vm.vcpus} vCPU • {vm.memory_mb} MiB
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Protocol switcher */}
            <div className="inline-flex rounded bg-slate-800 p-0.5 text-xs">
              <button
                onClick={() => setTab("vnc")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                  tab === "vnc" ? "bg-pf-blue text-white" : "text-slate-300 hover:text-white"
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                VNC (noVNC)
              </button>
              <button
                onClick={() => setTab("serial")}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium transition ${
                  tab === "serial" ? "bg-pf-blue text-white" : "text-slate-300 hover:text-white"
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                Série (xterm.js)
              </button>
            </div>

            {tab === "vnc" && (
              <button
                onClick={() => rfbRef.current?.sendCtrlAltDel?.()}
                disabled={connStatus !== "connected"}
                className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                title="Envoyer Ctrl+Alt+Suppr à la VM"
              >
                <Send className="h-3.5 w-3.5" />
                Ctrl+Alt+Del
              </button>
            )}

            <button
              onClick={() => setReconnectNonce((n) => n + 1)}
              className="inline-flex items-center gap-1 rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              title="Reconnecter la console"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reconnecter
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

        {/* Console Viewport */}
        <div className="relative flex-1 overflow-hidden bg-[#111418]">
          {vm.status !== "UP" ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <Monitor className="h-12 w-12 text-slate-600 mb-3" />
              <p className="text-sm font-semibold text-slate-200">La machine virtuelle est arrêtée ({vm.raw_state}).</p>
              <p className="mt-1 text-xs text-slate-400">
                Démarrez la VM depuis la liste pour ouvrir sa console graphique ou série.
              </p>
            </div>
          ) : tab === "vnc" ? (
            <div className="h-full w-full flex flex-col">
              {vm.console.spice_available && !vm.console.vnc_available && (
                <div className="bg-amber-950/70 border-b border-amber-700 px-4 py-2 text-xs text-amber-200">
                  Cette VM utilise uniquement SPICE. Activez un périphérique VNC dans libvirt ou basculez sur l&apos;onglet Série (xterm.js).
                </div>
              )}
              <div ref={vncContainerRef} className="flex-1 w-full h-full" />
            </div>
          ) : (
            <div ref={serialContainerRef} className="h-full w-full p-2" />
          )}
        </div>
      </div>
    </div>
  );
};
