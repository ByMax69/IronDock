"""Libvirt / QEMU / KVM service wrapper with async offloading and XML console extraction."""

from __future__ import annotations

import asyncio
import logging
import socket
import xml.etree.ElementTree as ET
from typing import Any

from fastapi import HTTPException, status

from app.core.config import Settings
from app.models.schemas import UnifiedStatus, VmConsoleCapabilities, VmInfo, VmListResponse
from app.services.mock_provider import MockInfrastructureState

logger = logging.getLogger("irondock.libvirt")

try:
    import libvirt  # type: ignore
except ImportError:
    libvirt = None

STATE_MAP: dict[int, tuple[UnifiedStatus, str]] = {
    0: ("UNKNOWN", "nostate"),
    1: ("UP", "running"),
    2: ("UP", "blocked"),
    3: ("PAUSED", "paused"),
    4: ("DOWN", "shutdown"),
    5: ("DOWN", "shutoff"),
    6: ("DOWN", "crashed"),
    7: ("DOWN", "pmsuspended"),
}


def parse_domain_console_xml(xml_str: str) -> VmConsoleCapabilities:
    """Extract VNC, SPICE and Serial console capabilities & indices from libvirt domain XML."""
    caps = VmConsoleCapabilities()
    try:
        root = ET.fromstring(xml_str)
    except ET.ParseError:
        return caps

    devices = root.find("devices")
    if devices is None:
        return caps

    for idx, graphics in enumerate(devices.findall("graphics")):
        gtype = graphics.attrib.get("type", "").lower()
        listen_el = graphics.find("listen")
        ltype = listen_el.attrib.get("type", "").lower() if listen_el is not None else ""
        listen_addr = listen_el.attrib.get("address") if (listen_el is not None and ltype == "address") else None
        listen_sock = listen_el.attrib.get("socket") if (listen_el is not None and ltype == "socket") else None
        has_passwd = bool(graphics.attrib.get("passwd"))

        if gtype == "vnc":
            caps.vnc_available = True
            caps.vnc_index = idx
            caps.vnc_password_required = has_passwd
            port_str = graphics.attrib.get("port")
            if port_str and port_str.isdigit():
                port_num = int(port_str)
                if port_num > 0:
                    caps.vnc_port = port_num
            caps.vnc_host = listen_addr or graphics.attrib.get("listen") or ("127.0.0.1" if ltype != "none" else None)
            caps.vnc_socket = listen_sock or graphics.attrib.get("socket")
        elif gtype == "spice":
            caps.spice_available = True
            caps.spice_index = idx
            caps.spice_password_required = has_passwd
            port_str = graphics.attrib.get("port")
            if port_str and port_str.isdigit():
                port_num = int(port_str)
                if port_num > 0:
                    caps.spice_port = port_num
            tls_port_str = graphics.attrib.get("tlsPort")
            if tls_port_str and tls_port_str.isdigit():
                tls_num = int(tls_port_str)
                if tls_num > 0:
                    caps.spice_tls_port = tls_num
            caps.spice_host = listen_addr or graphics.attrib.get("listen") or ("127.0.0.1" if ltype != "none" else None)
            caps.spice_socket = listen_sock or graphics.attrib.get("socket")

    if devices.find("serial") is not None or devices.find("console") is not None:
        caps.serial_available = True

    return caps


class LibvirtService:
    """Manages libvirt KVM virtual machines safely outside the asyncio event loop."""

    def __init__(self, settings: Settings, mock_state: MockInfrastructureState | None = None) -> None:
        self.settings = settings
        self.mock_state = mock_state
        self._conn: Any = None

    def _get_connection(self) -> Any:
        if libvirt is None:
            return None
        try:
            if self._conn is not None and self._conn.isAlive():
                return self._conn
        except Exception:
            self._conn = None
        try:
            self._conn = libvirt.open(self.settings.libvirt_uri)
            return self._conn
        except Exception as exc:
            logger.warning("Cannot connect to libvirt (%s): %s", self.settings.libvirt_uri, exc)
            self._conn = None
            return None

    def is_available(self) -> bool:
        if self.settings.mock_mode:
            return True
        return self._get_connection() is not None

    def _extract_ips(self, domain: Any) -> list[str]:
        if libvirt is None or not domain.isActive():
            return []
        ips: list[str] = []
        sources = [
            getattr(libvirt, "VIR_DOMAIN_INTERFACE_ADDRESSES_SRC_AGENT", 1),
            getattr(libvirt, "VIR_DOMAIN_INTERFACE_ADDRESSES_SRC_LEASE", 0),
            getattr(libvirt, "VIR_DOMAIN_INTERFACE_ADDRESSES_SRC_ARP", 2),
        ]
        for src in sources:
            try:
                ifaces = domain.interfaceAddresses(src, 0)
            except Exception:
                continue
            for name, val in (ifaces or {}).items():
                if name == "lo":
                    continue
                for addr in val.get("addrs") or []:
                    ip = addr.get("addr")
                    if ip and not ip.startswith("127.") and ip not in ips:
                        ips.append(ip)
            if ips:
                break
        return ips

    def _domain_to_schema(self, domain: Any) -> VmInfo:
        state_code, max_mem_kb, mem_kb, nr_virt_cpu, _ = domain.info()
        unified_status, raw_state = STATE_MAP.get(state_code, ("UNKNOWN", "unknown"))
        xml_desc = ""
        try:
            xml_desc = domain.XMLDesc(0)
        except Exception:
            pass
        console = parse_domain_console_xml(xml_desc)

        try:
            autostart = bool(domain.autostart())
        except Exception:
            autostart = False

        return VmInfo(
            id=domain.UUIDString(),
            name=domain.name(),
            status=unified_status,
            raw_state=raw_state,
            vcpus=int(nr_virt_cpu),
            memory_mb=int(max_mem_kb // 1024),
            memory_used_mb=int(mem_kb // 1024) if unified_status == "UP" else 0,
            cpu_percent=None,
            ip_addresses=self._extract_ips(domain),
            autostart=autostart,
            os_variant="KVM / QEMU",
            tags=["kvm", "libvirt"],
            console=console,
        )

    def _list_vms_sync(self) -> VmListResponse:
        conn = self._get_connection()
        if conn is None:
            return VmListResponse(
                available=False,
                libvirt_uri=self.settings.libvirt_uri,
                message=f"Connexion libvirt indisponible ({self.settings.libvirt_uri}).",
                items=[],
            )
        try:
            domains = conn.listAllDomains(0)
            items = [self._domain_to_schema(d) for d in domains]
            items.sort(key=lambda x: x.name.lower())
            return VmListResponse(
                available=True,
                libvirt_uri=self.settings.libvirt_uri,
                items=items,
            )
        except Exception as exc:
            logger.error("Failed listing libvirt domains: %s", exc)
            return VmListResponse(
                available=False,
                libvirt_uri=self.settings.libvirt_uri,
                message=f"Erreur lors de la lecture des VMs : {exc}",
                items=[],
            )

    async def list_vms(self) -> VmListResponse:
        if self.settings.mock_mode and self.mock_state:
            return VmListResponse(
                available=True,
                libvirt_uri="qemu:///system (mock)",
                items=sorted(self.mock_state.vms.values(), key=lambda x: x.name.lower()),
            )
        return await asyncio.to_thread(self._list_vms_sync)

    def _find_domain_sync(self, vm_id: str) -> tuple[Any, Any]:
        conn = self._get_connection()
        if conn is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Service libvirt indisponible.",
            )
        try:
            return conn, conn.lookupByUUIDString(vm_id)
        except Exception:
            try:
                return conn, conn.lookupByName(vm_id)
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"Machine virtuelle '{vm_id}' introuvable.",
                ) from exc

    async def get_vm(self, vm_id: str) -> VmInfo:
        if self.settings.mock_mode and self.mock_state:
            vm = self.mock_state.vms.get(vm_id)
            if not vm:
                for candidate in self.mock_state.vms.values():
                    if candidate.name == vm_id:
                        vm = candidate
                        break
            if not vm:
                raise HTTPException(status_code=404, detail=f"Machine virtuelle '{vm_id}' introuvable.")
            return vm

        def _get() -> VmInfo:
            _, domain = self._find_domain_sync(vm_id)
            return self._domain_to_schema(domain)

        return await asyncio.to_thread(_get)

    async def perform_action(self, vm_id: str, action: str) -> VmInfo:
        if self.settings.mock_mode and self.mock_state:
            try:
                return self.mock_state.perform_vm_action(vm_id, action)
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Machine virtuelle '{vm_id}' introuvable.") from exc

        def _exec() -> VmInfo:
            _, domain = self._find_domain_sync(vm_id)
            active = bool(domain.isActive())
            try:
                if action == "start":
                    if active:
                        raise HTTPException(status_code=400, detail="La VM est déjà démarrée.")
                    domain.create()
                elif action == "shutdown":
                    if not active:
                        raise HTTPException(status_code=400, detail="La VM est déjà arrêtée.")
                    domain.shutdown()
                elif action == "destroy":
                    if not active:
                        raise HTTPException(status_code=400, detail="La VM est déjà arrêtée.")
                    domain.destroy()
                elif action == "reboot":
                    if not active:
                        raise HTTPException(status_code=400, detail="Impossible de redémarrer une VM arrêtée.")
                    domain.reboot(0)
                elif action == "reset":
                    if not active:
                        raise HTTPException(status_code=400, detail="Impossible de réinitialiser une VM arrêtée.")
                    domain.reset(0)
                else:
                    raise HTTPException(status_code=400, detail=f"Action inconnue : {action}")
            except HTTPException:
                raise
            except Exception as exc:
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail=f"Échec de l'action '{action}' sur la VM : {exc}",
                ) from exc
            return self._domain_to_schema(domain)

        return await asyncio.to_thread(_exec)

    def open_graphics_socket_sync(self, vm_id: str, graphics_index: int = 0) -> socket.socket:
        """Open a live socket to QEMU VNC/SPICE via libvirt openGraphicsFD (Cockpit mechanism)."""
        _conn, domain = self._find_domain_sync(vm_id)
        if not domain.isActive():
            raise HTTPException(status_code=400, detail="La VM doit être démarrée pour ouvrir la console graphique.")
        skipauth = getattr(libvirt, "VIR_DOMAIN_OPEN_GRAPHICS_SKIPAUTH", 1)
        try:
            fd = domain.openGraphicsFD(graphics_index, skipauth)
        except Exception:
            fd = domain.openGraphicsFD(graphics_index, 0)
        sock = socket.socket(fileno=fd)
        sock.setblocking(False)
        return sock

    def open_serial_stream_sync(self, vm_id: str) -> tuple[Any, Any, Any]:
        """Open a non-blocking libvirt console stream for serial TTY bridging."""
        conn, domain = self._find_domain_sync(vm_id)
        if not domain.isActive():
            raise HTTPException(status_code=400, detail="La VM doit être démarrée pour ouvrir la console série.")
        stream = conn.newStream(libvirt.VIR_STREAM_NONBLOCK)
        flags = getattr(libvirt, "VIR_DOMAIN_CONSOLE_FORCE", 1)
        domain.openConsole(None, stream, flags)
        return conn, domain, stream
