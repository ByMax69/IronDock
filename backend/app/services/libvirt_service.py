"""Libvirt / QEMU / KVM service wrapper with async offloading and XML console extraction."""

from __future__ import annotations

import asyncio
import logging
import re
import socket
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any
from xml.sax.saxutils import escape as xml_escape

from fastapi import HTTPException, status

from app.core.config import Settings
from app.models.schemas import (
    UnifiedStatus,
    VmConsoleCapabilities,
    VmInfo,
    VmListResponse,
    VmSnapshotInfo,
    VmSnapshotListResponse,
)
from app.services.mock_provider import MockInfrastructureState

logger = logging.getLogger("irondock.libvirt")

SNAPSHOT_NAME_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")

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


def build_snapshot_xml(name: str, description: str = "") -> str:
    """Build a safely escaped libvirt <domainsnapshot> XML document."""
    safe_name = xml_escape(name.strip())
    safe_desc = xml_escape(description.strip())
    desc_el = f"<description>{safe_desc}</description>" if safe_desc else ""
    return f"<domainsnapshot><name>{safe_name}</name>{desc_el}</domainsnapshot>"


def parse_snapshot_xml(xml_str: str, *, is_current: bool = False) -> VmSnapshotInfo:
    """Parse a libvirt snapshot XML descriptor into a VmSnapshotInfo model."""
    name = "snapshot"
    description = ""
    created_at = datetime.now(timezone.utc).isoformat()
    state = "unknown"
    parent: str | None = None
    try:
        root = ET.fromstring(xml_str)
        name_el = root.find("name")
        if name_el is not None and name_el.text:
            name = name_el.text.strip()
        desc_el = root.find("description")
        if desc_el is not None and desc_el.text:
            description = desc_el.text.strip()
        ctime_el = root.find("creationTime")
        if ctime_el is not None and ctime_el.text and ctime_el.text.strip().isdigit():
            created_at = datetime.fromtimestamp(int(ctime_el.text.strip()), tz=timezone.utc).isoformat()
        state_el = root.find("state")
        if state_el is not None and state_el.text:
            state = state_el.text.strip()
        parent_name_el = root.find("parent/name")
        if parent_name_el is not None and parent_name_el.text:
            parent = parent_name_el.text.strip()
    except ET.ParseError:
        pass
    return VmSnapshotInfo(
        name=name,
        description=description,
        created_at=created_at,
        state=state,
        parent=parent,
        is_current=is_current,
    )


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

    @staticmethod
    def _validate_snapshot_name(name: str) -> str:
        clean = name.strip()
        if not SNAPSHOT_NAME_RE.match(clean):
            raise HTTPException(
                status_code=422,
                detail="Nom de snapshot invalide (autorisé : lettres, chiffres, '.', '_', '-', max 64 car.).",
            )
        return clean

    async def list_snapshots(self, vm_id: str) -> VmSnapshotListResponse:
        if self.settings.mock_mode and self.mock_state:
            try:
                vm, snaps = self.mock_state.list_vm_snapshots(vm_id)
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Machine virtuelle '{vm_id}' introuvable.") from exc
            snaps.sort(key=lambda s: s.created_at, reverse=True)
            return VmSnapshotListResponse(vm_id=vm.id, vm_name=vm.name, items=snaps)

        def _list() -> VmSnapshotListResponse:
            _, domain = self._find_domain_sync(vm_id)
            current_name: str | None = None
            try:
                if domain.hasCurrentSnapshot(0):
                    current_name = domain.snapshotCurrent(0).getName()
            except Exception:
                current_name = None
            items: list[VmSnapshotInfo] = []
            try:
                for snap in domain.listAllSnapshots(0):
                    sname = snap.getName()
                    xml_str = snap.getXMLDesc(0)
                    items.append(parse_snapshot_xml(xml_str, is_current=(sname == current_name)))
            except Exception as exc:
                raise HTTPException(
                    status_code=500,
                    detail=f"Impossible de lister les snapshots de {domain.name()} : {exc}",
                ) from exc
            items.sort(key=lambda s: s.created_at, reverse=True)
            return VmSnapshotListResponse(
                vm_id=domain.UUIDString(),
                vm_name=domain.name(),
                items=items,
            )

        return await asyncio.to_thread(_list)

    async def create_snapshot(
        self,
        vm_id: str,
        name: str,
        description: str = "",
        disk_only: bool = False,
    ) -> tuple[str, str, VmSnapshotInfo]:
        clean_name = self._validate_snapshot_name(name)
        if self.settings.mock_mode and self.mock_state:
            try:
                vm, snap = self.mock_state.create_vm_snapshot(vm_id, clean_name, description, disk_only)
                return vm.id, vm.name, snap
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Machine virtuelle '{vm_id}' introuvable.") from exc
            except ValueError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc

        def _create() -> tuple[str, str, VmSnapshotInfo]:
            _, domain = self._find_domain_sync(vm_id)
            xml_payload = build_snapshot_xml(clean_name, description)
            flags = 0
            if disk_only:
                flags |= getattr(libvirt, "VIR_DOMAIN_SNAPSHOT_CREATE_DISK_ONLY", 16)
                flags |= getattr(libvirt, "VIR_DOMAIN_SNAPSHOT_CREATE_ATOMIC", 64)
            try:
                snap = domain.snapshotCreateXML(xml_payload, flags)
            except Exception as exc:
                msg = str(exc)
                hint = ""
                if "raw" in msg.lower() or "format" in msg.lower():
                    hint = " (Les snapshots internes nécessitent des disques qcow2, ou essayez l'option 'Disque uniquement'.)"
                elif "nvram" in msg.lower() or "pflash" in msg.lower() or "uefi" in msg.lower():
                    hint = " (VM UEFI/OVMF détectée : activez l'option 'Disque uniquement' pour un snapshot externe.)"
                raise HTTPException(
                    status_code=400,
                    detail=f"Échec de la création du snapshot '{clean_name}' : {msg}{hint}",
                ) from exc
            info = parse_snapshot_xml(snap.getXMLDesc(0), is_current=True)
            return domain.UUIDString(), domain.name(), info

        return await asyncio.to_thread(_create)

    async def revert_snapshot(self, vm_id: str, snap_name: str) -> tuple[str, str]:
        clean_name = self._validate_snapshot_name(snap_name)
        if self.settings.mock_mode and self.mock_state:
            try:
                vm = self.mock_state.revert_vm_snapshot(vm_id, clean_name)
                return vm.id, vm.name
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Machine virtuelle '{vm_id}' introuvable.") from exc
            except LookupError as exc:
                raise HTTPException(status_code=404, detail=f"Snapshot '{clean_name}' introuvable.") from exc

        def _revert() -> tuple[str, str]:
            _, domain = self._find_domain_sync(vm_id)
            try:
                snap = domain.snapshotLookupByName(clean_name, 0)
            except Exception as exc:
                raise HTTPException(status_code=404, detail=f"Snapshot '{clean_name}' introuvable.") from exc
            flags = getattr(libvirt, "VIR_DOMAIN_SNAPSHOT_REVERT_FORCE", 4)
            try:
                domain.revertToSnapshot(snap, flags)
            except Exception:
                try:
                    domain.revertToSnapshot(snap, 0)
                except Exception as exc:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Échec de la restauration du snapshot '{clean_name}' : {exc}",
                    ) from exc
            return domain.UUIDString(), domain.name()

        return await asyncio.to_thread(_revert)

    async def delete_snapshot(self, vm_id: str, snap_name: str, delete_children: bool = False) -> tuple[str, str]:
        clean_name = self._validate_snapshot_name(snap_name)
        if self.settings.mock_mode and self.mock_state:
            try:
                vm = self.mock_state.delete_vm_snapshot(vm_id, clean_name, delete_children=delete_children)
                return vm.id, vm.name
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Machine virtuelle '{vm_id}' introuvable.") from exc
            except LookupError as exc:
                raise HTTPException(status_code=404, detail=f"Snapshot '{clean_name}' introuvable.") from exc

        def _delete() -> tuple[str, str]:
            _, domain = self._find_domain_sync(vm_id)
            try:
                snap = domain.snapshotLookupByName(clean_name, 0)
            except Exception as exc:
                raise HTTPException(status_code=404, detail=f"Snapshot '{clean_name}' introuvable.") from exc
            flags = getattr(libvirt, "VIR_DOMAIN_SNAPSHOT_DELETE_CHILDREN", 1) if delete_children else 0
            try:
                snap.delete(flags)
            except Exception as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"Échec de la suppression du snapshot '{clean_name}' : {exc}",
                ) from exc
            return domain.UUIDString(), domain.name()

        return await asyncio.to_thread(_delete)
