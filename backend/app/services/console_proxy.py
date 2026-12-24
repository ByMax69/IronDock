"""WebSocket console proxies for VM VNC (noVNC / RFB) and Serial TTY (xterm.js)."""

from __future__ import annotations

import asyncio
import json
import logging
import socket
import struct
from datetime import datetime, timezone

from fastapi import WebSocket, WebSocketDisconnect

from app.core.config import Settings
from app.models.schemas import VmInfo
from app.services.libvirt_service import LibvirtService

logger = logging.getLogger("irondock.console")


class ConsoleProxyService:
    """Bridges authenticated WebSockets to QEMU VNC endpoints or libvirt serial streams."""

    def __init__(self, settings: Settings, libvirt_service: LibvirtService) -> None:
        self.settings = settings
        self.libvirt_service = libvirt_service

    async def proxy_vnc(self, websocket: WebSocket, vm: VmInfo) -> None:
        """Bidirectional binary WebSocket <-> VNC TCP/Unix socket bridge for noVNC."""
        subprotocol = "binary" if "binary" in websocket.headers.get("sec-websocket-protocol", "") else None
        await websocket.accept(subprotocol=subprotocol)

        if vm.status != "UP":
            await websocket.close(code=4009, reason="La VM doit être démarrée pour ouvrir la console VNC.")
            return

        if self.settings.mock_mode:
            await self._run_mock_rfb_session(websocket, vm)
            return

        caps = vm.console
        if not caps.vnc_available:
            await websocket.close(code=4004, reason="Aucune console VNC configurée sur cette VM.")
            return

        try:
            if caps.vnc_socket:
                reader, writer = await asyncio.wait_for(
                    asyncio.open_unix_connection(caps.vnc_socket),
                    timeout=5.0,
                )
            elif caps.vnc_port:
                target_host = self.settings.vnc_host_override.strip() or caps.vnc_host or "127.0.0.1"
                if target_host == "0.0.0.0":
                    target_host = "127.0.0.1"
                reader, writer = await asyncio.wait_for(
                    asyncio.open_connection(target_host, caps.vnc_port),
                    timeout=5.0,
                )
                # Reduce keyboard/mouse input latency on VNC TCP sessions
                sock = writer.get_extra_info("socket")
                if sock is not None:
                    try:
                        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                        sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
                    except OSError:
                        pass
            else:
                await websocket.close(code=4004, reason="Port ou socket VNC introuvable dans la config libvirt.")
                return
        except Exception as exc:
            logger.warning("VNC upstream connection failed for %s: %s", vm.name, exc)
            await websocket.close(code=1011, reason=f"Impossible de joindre VNC : {exc}")
            return

        async def ws_to_tcp() -> None:
            try:
                while True:
                    event = await websocket.receive()
                    if event.get("type") == "websocket.disconnect":
                        break
                    data = event.get("bytes")
                    if data:
                        writer.write(data)
                        await writer.drain()
            except (WebSocketDisconnect, RuntimeError, ConnectionError):
                pass

        async def tcp_to_ws() -> None:
            try:
                while True:
                    chunk = await reader.read(65536)
                    if not chunk:
                        break
                    await websocket.send_bytes(chunk)
            except (WebSocketDisconnect, RuntimeError, ConnectionError):
                pass

        tasks = [asyncio.create_task(ws_to_tcp()), asyncio.create_task(tcp_to_ws())]
        try:
            _, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for t in pending:
                t.cancel()
        finally:
            try:
                writer.close()
                await writer.wait_closed()
            except Exception:
                pass
            try:
                await websocket.close()
            except Exception:
                pass

    async def _run_mock_rfb_session(self, websocket: WebSocket, vm: VmInfo) -> None:
        """Minimal RFB 3.8 server speaking enough protocol to render a live demo screen in noVNC."""
        width, height = 640, 360
        try:
            # 1. ProtocolVersion handshake
            await websocket.send_bytes(b"RFB 003.008\n")
            _ = await websocket.receive_bytes()

            # 2. Security handshake: SecurityType None (1)
            await websocket.send_bytes(b"\x01\x01")
            _ = await websocket.receive_bytes()
            await websocket.send_bytes(struct.pack("!I", 0))  # SecurityResult OK

            # 3. ClientInit -> ServerInit
            _ = await websocket.receive_bytes()
            title = f"IronDock Mock VNC - {vm.name}".encode("utf-8")
            pixel_format = struct.pack(
                "!BBBBHHHBBBxxx",
                32,  # bits-per-pixel
                24,  # depth
                0,   # big-endian-flag
                1,   # true-colour-flag
                255, 255, 255,  # red/green/blue max
                16, 8, 0,       # red/green/blue shift
            )
            server_init = struct.pack("!HH", width, height) + pixel_format + struct.pack("!I", len(title)) + title
            await websocket.send_bytes(server_init)

            # Pre-build a crisp OpenShift-styled console framebuffer (BGRA 32-bit)
            def make_rect(x: int, y: int, w: int, h: int, r: int, g: int, b: int) -> bytes:
                pixel = bytes([b, g, r, 0])
                header = struct.pack("!HHHHi", x, y, w, h, 0)  # Raw encoding = 0
                return header + pixel * (w * h)

            frame_rects = (
                make_rect(0, 0, width, height, 18, 22, 28)
                + make_rect(0, 0, width, 40, 0, 102, 204)
                + make_rect(24, 64, width - 48, 240, 28, 34, 42)
                + make_rect(44, 92, 220, 14, 62, 195, 114)
                + make_rect(44, 122, 360, 10, 210, 220, 230)
                + make_rect(44, 146, 290, 10, 145, 160, 178)
                + make_rect(44, 170, 320, 10, 145, 160, 178)
                + make_rect(44, 212, 16, 18, 43, 154, 243)
            )
            initial_update = struct.pack("!BBH", 0, 0, 8) + frame_rects

            sent_initial = False
            buf = bytearray()
            while True:
                event = await websocket.receive()
                if event.get("type") == "websocket.disconnect":
                    break
                chunk = event.get("bytes")
                if not chunk:
                    continue
                buf.extend(chunk)

                # Properly parse coalesced RFB client-to-server messages (crucial on iOS Safari/WebKit)
                while buf:
                    msg_type = buf[0]
                    if msg_type == 0:  # SetPixelFormat (20 bytes)
                        if len(buf) < 20:
                            break
                        del buf[:20]
                    elif msg_type == 2:  # SetEncodings (4 + 4*num bytes)
                        if len(buf) < 4:
                            break
                        num_enc = struct.unpack("!H", buf[2:4])[0]
                        total = 4 + num_enc * 4
                        if len(buf) < total:
                            break
                        del buf[:total]
                    elif msg_type == 3:  # FramebufferUpdateRequest (10 bytes)
                        if len(buf) < 10:
                            break
                        incremental = buf[1]
                        del buf[:10]
                        if not sent_initial or incremental == 0:
                            await websocket.send_bytes(initial_update)
                            sent_initial = True
                        else:
                            await asyncio.sleep(0.4)
                            cursor_on = int(datetime.now(timezone.utc).timestamp()) % 2 == 0
                            c = (43, 154, 243) if cursor_on else (28, 34, 42)
                            blink = struct.pack("!BBH", 0, 0, 1) + make_rect(44, 212, 16, 18, *c)
                            await websocket.send_bytes(blink)
                    elif msg_type == 4:  # KeyEvent (8 bytes)
                        if len(buf) < 8:
                            break
                        del buf[:8]
                    elif msg_type == 5:  # PointerEvent (6 bytes)
                        if len(buf) < 6:
                            break
                        del buf[:6]
                    elif msg_type == 6:  # ClientCutText (8 + len bytes)
                        if len(buf) < 8:
                            break
                        txt_len = struct.unpack("!I", buf[4:8])[0]
                        total = 8 + txt_len
                        if len(buf) < total:
                            break
                        del buf[:total]
                    else:
                        # Unknown extension message: discard remainder safely
                        buf.clear()
                        break
        except (WebSocketDisconnect, RuntimeError, ConnectionError):
            pass

    async def proxy_serial(self, websocket: WebSocket, vm: VmInfo) -> None:
        """Bidirectional WebSocket <-> VM serial console (xterm.js)."""
        await websocket.accept()
        if vm.status != "UP":
            await websocket.send_text("\r\n\x1b[31m[IronDock] La VM est arrêtée. Démarrez-la avant d'ouvrir la console série.\x1b[0m\r\n")
            await websocket.close(code=4009)
            return

        if self.settings.mock_mode:
            await self._run_mock_serial_session(websocket, vm)
            return

        try:
            _, _, stream = await asyncio.to_thread(self.libvirt_service.open_serial_stream_sync, vm.id)
        except Exception as exc:
            await websocket.send_text(f"\r\n\x1b[31m[IronDock] Impossible d'ouvrir la console série : {exc}\x1b[0m\r\n")
            await websocket.close(code=1011)
            return

        await websocket.send_text(f"\x1b[32m[IronDock] Connecté à la console série de {vm.name} (ttyS0)\x1b[0m\r\n")
        stop_event = asyncio.Event()

        async def ws_to_stream() -> None:
            try:
                while not stop_event.is_set():
                    raw = await websocket.receive_text()
                    # Handle JSON control frames (resize / keepalive ping)
                    if raw.startswith("{"):
                        try:
                            ctrl = json.loads(raw)
                            ctype = ctrl.get("type")
                            if ctype == "resize":
                                continue
                            if ctype == "ping":
                                await websocket.send_text("")
                                continue
                        except json.JSONDecodeError:
                            pass
                    # Chunk large clipboard pastes so serial ttyS0 buffer never overflows
                    data = raw.encode("utf-8")
                    chunk_size = 128
                    for i in range(0, len(data), chunk_size):
                        await asyncio.to_thread(stream.send, data[i : i + chunk_size])
                        if len(data) > chunk_size:
                            await asyncio.sleep(0.01)
            except (WebSocketDisconnect, RuntimeError, Exception):
                stop_event.set()

        async def stream_to_ws() -> None:
            try:
                while not stop_event.is_set():
                    try:
                        chunk = await asyncio.to_thread(stream.recv, 4096)
                    except Exception:
                        await asyncio.sleep(0.05)
                        continue
                    if chunk == b"":
                        break
                    if chunk:
                        await websocket.send_text(chunk.decode("utf-8", errors="replace"))
                    else:
                        await asyncio.sleep(0.03)
            except (WebSocketDisconnect, RuntimeError, Exception):
                stop_event.set()

        tasks = [asyncio.create_task(ws_to_stream()), asyncio.create_task(stream_to_ws())]
        try:
            _, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for t in pending:
                t.cancel()
        finally:
            try:
                await asyncio.to_thread(stream.finish)
            except Exception:
                pass
            try:
                await websocket.close()
            except Exception:
                pass

    async def _run_mock_serial_session(self, websocket: WebSocket, vm: VmInfo) -> None:
        """Interactive simulated Linux serial shell for demo & testing."""
        ip = vm.ip_addresses[0] if vm.ip_addresses else "192.168.122.10"
        prompt = f"\x1b[1;32mroot@{vm.name}\x1b[0m:\x1b[1;34m~\x1b[0m# "
        banner = (
            f"\x1b[1;36mIronDock Serial Console (MOCK) — {vm.name}\x1b[0m\r\n"
            f"{vm.os_variant or 'Linux'} | {vm.vcpus} vCPU | {vm.memory_mb} MiB RAM | IP {ip}\r\n"
            "Tapez \x1b[1mhelp\x1b[0m pour afficher les commandes disponibles.\r\n\r\n"
            + prompt
        )
        await websocket.send_text(banner)

        cmd_buffer = ""
        try:
            while True:
                data = await websocket.receive_text()
                if data.startswith("{"):
                    try:
                        parsed = json.loads(data)
                        if parsed.get("type") == "resize":
                            continue
                    except json.JSONDecodeError:
                        pass

                for ch in data:
                    if ch in ("\r", "\n"):
                        cmd = cmd_buffer.strip()
                        cmd_buffer = ""
                        await websocket.send_text("\r\n")
                        if cmd == "help":
                            out = "Commandes : help, uname -a, uptime, ip a, free -h, df -h, whoami, clear, exit\r\n"
                        elif cmd in ("uname", "uname -a"):
                            out = f"Linux {vm.name} 5.14.0-427.el9.x86_64 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux\r\n"
                        elif cmd == "uptime":
                            out = " 17:14:22 up 14 days,  2:18,  1 user,  load average: 0.42, 0.38, 0.31\r\n"
                        elif cmd in ("ip a", "ip addr"):
                            out = f"2: enp1s0: <BROADCAST,MULTICAST,UP> mtu 1500\r\n    inet {ip}/24 brd 192.168.122.255 scope global enp1s0\r\n"
                        elif cmd in ("free", "free -h"):
                            used = vm.memory_used_mb or int(vm.memory_mb * 0.5)
                            free = max(0, vm.memory_mb - used)
                            out = f"              total        used        free\r\nMem:         {vm.memory_mb}Mi      {used}Mi      {free}Mi\r\n"
                        elif cmd in ("df", "df -h"):
                            out = "Filesystem      Size  Used Avail Use% Mounted on\r\n/dev/vda2        60G   21G   39G  35% /\r\n"
                        elif cmd == "whoami":
                            out = "root\r\n"
                        elif cmd == "clear":
                            await websocket.send_text("\x1b[2J\x1b[H" + prompt)
                            continue
                        elif cmd == "exit":
                            await websocket.send_text("logout\r\n")
                            await websocket.close()
                            return
                        elif cmd == "":
                            out = ""
                        else:
                            out = f"bash: {cmd.split()[0]}: command not found (tapez 'help')\r\n"
                        await websocket.send_text(out + prompt)
                    elif ch in ("\x7f", "\b"):
                        if cmd_buffer:
                            cmd_buffer = cmd_buffer[:-1]
                            await websocket.send_text("\b \b")
                    elif ch == "\x03":
                        cmd_buffer = ""
                        await websocket.send_text("^C\r\n" + prompt)
                    else:
                        cmd_buffer += ch
                        await websocket.send_text(ch)
        except (WebSocketDisconnect, RuntimeError):
            pass
