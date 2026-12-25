"""UPnP / IGD (Internet Gateway Device) bandwidth monitor for ISP routers/boxes (Home Assistant style)."""

from __future__ import annotations

import ipaddress
import logging
import math
import random
import re
import socket
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from urllib.parse import urljoin, urlparse

import httpx

from app.core.config import Settings
from app.models.schemas import UpnpBoxStatus

logger = logging.getLogger("irondock.upnp")

SSDP_ADDR = ("239.255.255.250", 1900)
WAN_COMMON_SERVICE = "urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1"
UINT32_MOD = 1 << 32
MAX_UPNP_XML_BYTES = 262_144
MAX_UPNP_SANE_BPS = 1_500_000_000.0


@dataclass
class _UpnpEndpoint:
    location_url: str
    friendly_name: str
    control_url: str
    service_type: str = WAN_COMMON_SERVICE
    max_downstream_mbps: int | None = None
    max_upstream_mbps: int | None = None
    link_status: str | None = None


def is_safe_lan_url(url: str) -> bool:
    """Ensure manually provided UPnP URL uses http(s) and points to a private/local address (anti-SSRF)."""
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False
    host = parsed.hostname
    try:
        ip = ipaddress.ip_address(host)
        return (
            (ip.is_private or ip.is_loopback)
            and not ip.is_link_local
            and not ip.is_unspecified
            and not ip.is_multicast
            and not ip.is_reserved
        )
    except ValueError:
        # Allow local hostnames like `mafreebox.freebox.fr`, `livebox.home`, `fritz.box`, `router.local`
        return "." not in host or host.endswith((".local", ".lan", ".home", ".box", ".localdomain", ".freebox.fr"))


def parse_upnp_device_xml(location_url: str, xml_text: str) -> _UpnpEndpoint | None:
    """Extract friendlyName and WANCommonInterfaceConfig:1 controlURL from an IGD XML document."""
    if not xml_text or len(xml_text.encode("utf-8", errors="ignore")) > MAX_UPNP_XML_BYTES:
        return None
    upper = xml_text[:2048].upper()
    if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
        logger.warning("Rejected UPnP XML containing DTD/ENTITY declaration")
        return None
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return None

    friendly_name = "Box Internet (UPnP)"
    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "friendlyName" and el.text and el.text.strip():
            friendly_name = el.text.strip()
            break

    url_base = location_url
    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag == "URLBase" and el.text and el.text.strip():
            url_base = el.text.strip()
            break

    for el in root.iter():
        tag = el.tag.rsplit("}", 1)[-1]
        if tag != "service":
            continue
        stype = ""
        ctrl = ""
        for child in el:
            ctag = child.tag.rsplit("}", 1)[-1]
            if ctag == "serviceType" and child.text:
                stype = child.text.strip()
            elif ctag == "controlURL" and child.text:
                ctrl = child.text.strip()
        if "WANCommonInterfaceConfig" in stype and ctrl:
            resolved_ctrl = urljoin(url_base, ctrl)
            if not is_safe_lan_url(resolved_ctrl):
                logger.warning("Rejected non-LAN UPnP controlURL: %s", resolved_ctrl)
                continue
            return _UpnpEndpoint(
                location_url=location_url,
                friendly_name=friendly_name,
                control_url=resolved_ctrl,
                service_type=stype,
            )
    return None


def _extract_soap_tag(xml_text: str, tag_name: str) -> str | None:
    try:
        root = ET.fromstring(xml_text)
        for el in root.iter():
            if el.tag.rsplit("}", 1)[-1] == tag_name and el.text is not None:
                return el.text.strip()
    except ET.ParseError:
        m = re.search(rf"<(?:\w+:)?{re.escape(tag_name)}[^>]*>([^<]+)<", xml_text)
        if m:
            return m.group(1).strip()
    return None


class UpnpBoxService:
    """Discovers the LAN UPnP IGD router/box and polls WAN RX/TX bandwidth like Home Assistant."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.enabled: bool = settings.upnp_enabled
        self.manual_location_url: str = settings.upnp_location_url.strip()
        self._endpoint: _UpnpEndpoint | None = None
        self._last_discover_ts: float = 0.0
        self._last_poll_ts: float | None = None
        self._last_rx_bytes: int | None = None
        self._last_tx_bytes: int | None = None
        self._rx_total_64: int = 0
        self._tx_total_64: int = 0
        self._last_status = UpnpBoxStatus(enabled=self.enabled, available=False)
        self._mock_tick = 0
        if settings.mock_mode:
            self._rx_total_64 = 1_842_300_000_000
            self._tx_total_64 = 714_920_000_000

    def configure(self, *, enabled: bool, location_url: str) -> None:
        clean_url = location_url.strip()
        if clean_url and not is_safe_lan_url(clean_url):
            raise ValueError("L'URL UPnP doit être en http(s) vers une adresse locale/LAN privée.")
        changed = (clean_url != self.manual_location_url) or (enabled != self.enabled)
        self.enabled = enabled
        self.manual_location_url = clean_url
        if changed:
            self._endpoint = None
            self._last_discover_ts = 0.0

    def _ssdp_discover_locations(self, timeout: float = 1.6) -> list[str]:
        locations: list[str] = []
        search_targets = (
            "urn:schemas-upnp-org:device:InternetGatewayDevice:1",
            "urn:schemas-upnp-org:device:InternetGatewayDevice:2",
            "urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1",
        )
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
        sock.settimeout(0.45)
        try:
            for st in search_targets:
                msg = (
                    "M-SEARCH * HTTP/1.1\r\n"
                    "HOST: 239.255.255.250:1900\r\n"
                    'MAN: "ssdp:discover"\r\n'
                    "MX: 1\r\n"
                    f"ST: {st}\r\n\r\n"
                ).encode("ascii")
                try:
                    sock.sendto(msg, SSDP_ADDR)
                except OSError:
                    continue

            deadline = time.monotonic() + timeout
            while time.monotonic() < deadline:
                try:
                    data, _ = sock.recvfrom(4096)
                except socket.timeout:
                    break
                except OSError:
                    break
                text = data.decode("utf-8", errors="ignore")
                m = re.search(r"^LOCATION:\s*(\S+)", text, re.IGNORECASE | re.MULTILINE)
                if m:
                    loc = m.group(1).strip()
                    if loc not in locations and is_safe_lan_url(loc):
                        locations.append(loc)
        finally:
            sock.close()
        return locations

    def _soap_call(self, ep: _UpnpEndpoint, action: str) -> str | None:
        envelope = (
            '<?xml version="1.0" encoding="utf-8"?>'
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
            's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
            "<s:Body>"
            f'<u:{action} xmlns:u="{ep.service_type}"/>'
            "</s:Body>"
            "</s:Envelope>"
        )
        headers = {
            "Content-Type": 'text/xml; charset="utf-8"',
            "SOAPACTION": f'"{ep.service_type}#{action}"',
        }
        try:
            with httpx.Client(timeout=2.5, follow_redirects=False) as client:
                resp = client.post(ep.control_url, content=envelope.encode("utf-8"), headers=headers)
                if resp.status_code == 200 and len(resp.content) <= MAX_UPNP_XML_BYTES:
                    return resp.text
        except Exception as exc:
            logger.debug("UPnP SOAP %s failed on %s: %s", action, ep.control_url, exc)
        return None

    def discover_sync(self, force: bool = False) -> UpnpBoxStatus:
        if not self.enabled:
            self._last_status = UpnpBoxStatus(enabled=False, available=False, message="Collecte UPnP désactivée.")
            return self._last_status

        if self.settings.mock_mode:
            return self.poll_sync()

        now = time.monotonic()
        if not force and self._endpoint is not None:
            return self._last_status
        if not force and (now - self._last_discover_ts) < 60.0:
            return self._last_status

        self._last_discover_ts = now
        candidates: list[str] = []
        if self.manual_location_url:
            candidates.append(self.manual_location_url)
        else:
            candidates.extend(self._ssdp_discover_locations())

        for loc in candidates:
            if not is_safe_lan_url(loc):
                continue
            try:
                with httpx.Client(timeout=2.5, follow_redirects=False) as client:
                    resp = client.get(loc)
                    resp.raise_for_status()
                    if len(resp.content) > MAX_UPNP_XML_BYTES:
                        continue
                ep = parse_upnp_device_xml(loc, resp.text)
                if ep is not None:
                    # Query link capacities once upon discovery
                    props_xml = self._soap_call(ep, "GetCommonLinkProperties")
                    if props_xml:
                        ep.link_status = _extract_soap_tag(props_xml, "NewPhysicalLinkStatus")
                        down_str = _extract_soap_tag(props_xml, "NewLayer1DownstreamMaxBitRate")
                        up_str = _extract_soap_tag(props_xml, "NewLayer1UpstreamMaxBitRate")
                        if down_str and down_str.isdigit() and int(down_str) > 0:
                            ep.max_downstream_mbps = max(1, int(down_str) // 1_000_000)
                        if up_str and up_str.isdigit() and int(up_str) > 0:
                            ep.max_upstream_mbps = max(1, int(up_str) // 1_000_000)
                    self._endpoint = ep
                    logger.info("Discovered UPnP IGD box: %s (%s)", ep.friendly_name, ep.control_url)
                    self._last_status = UpnpBoxStatus(
                        enabled=True,
                        available=True,
                        friendly_name=ep.friendly_name,
                        location_url=ep.location_url,
                        link_status=ep.link_status or "Up",
                        max_downstream_mbps=ep.max_downstream_mbps,
                        max_upstream_mbps=ep.max_upstream_mbps,
                    )
                    return self._last_status
            except Exception as exc:
                logger.debug("UPnP descriptor fetch failed for %s: %s", loc, exc)

        self._endpoint = None
        self._last_status = UpnpBoxStatus(
            enabled=True,
            available=False,
            location_url=self.manual_location_url or None,
            message="Aucune box UPnP IGD détectée sur le LAN (activez UPnP sur votre box ou renseignez son URL XML).",
        )
        return self._last_status

    def poll_sync(self) -> UpnpBoxStatus:
        if not self.enabled:
            self._last_status = UpnpBoxStatus(enabled=False, available=False, message="Collecte UPnP désactivée.")
            return self._last_status

        if self.settings.mock_mode:
            self._mock_tick += 1
            t = self._mock_tick
            # Realistic household/ISP fiber box traffic (slightly higher than server alone!)
            rx_bps = max(500_000.0, 29_000_000 + 11_000_000 * math.sin(t / 4.0) + random.uniform(-2_000_000, 2_500_000))
            tx_bps = max(250_000.0, 14_500_000 + 5_500_000 * math.cos(t / 3.4) + random.uniform(-1_000_000, 1_400_000))
            self._rx_total_64 += int(rx_bps * 2)
            self._tx_total_64 += int(tx_bps * 2)
            self._last_status = UpnpBoxStatus(
                enabled=True,
                available=True,
                friendly_name="Box Fibre UPnP (IGD Démo)",
                location_url="http://192.168.1.1:49152/gatedesc.xml",
                link_status="Up",
                max_downstream_mbps=1000,
                max_upstream_mbps=500,
                rx_bytes_per_sec=round(rx_bps, 1),
                tx_bytes_per_sec=round(tx_bps, 1),
                rx_total_bytes=self._rx_total_64,
                tx_total_bytes=self._tx_total_64,
            )
            return self._last_status

        if self._endpoint is None:
            self.discover_sync(force=False)
            if self._endpoint is None:
                return self._last_status

        ep = self._endpoint
        rx_xml = self._soap_call(ep, "GetTotalBytesReceived")
        tx_xml = self._soap_call(ep, "GetTotalBytesSent")
        rx_str = _extract_soap_tag(rx_xml, "NewTotalBytesReceived") if rx_xml else None
        tx_str = _extract_soap_tag(tx_xml, "NewTotalBytesSent") if tx_xml else None

        if not (rx_str and rx_str.isdigit() and tx_str and tx_str.isdigit()):
            # Retry discovery next cycle if box rebooted or changed port
            self._endpoint = None
            self._last_status = UpnpBoxStatus(
                enabled=True,
                available=False,
                friendly_name=ep.friendly_name,
                location_url=ep.location_url,
                message="Impossible de lire les compteurs SOAP UPnP de la box.",
            )
            return self._last_status

        rx_raw = int(rx_str)
        tx_raw = int(tx_str)
        now = time.monotonic()

        rx_bps = 0.0
        tx_bps = 0.0
        if self._last_poll_ts is not None and self._last_rx_bytes is not None and self._last_tx_bytes is not None:
            dt = now - self._last_poll_ts
            if dt > 0.1:
                # Handle genuine 32-bit UPnP IGD counter rollover & reject firmware reset spikes (e.g. NB6VAC)
                rx_delta = rx_raw - self._last_rx_bytes
                if rx_delta < 0:
                    if self._last_rx_bytes < UINT32_MOD and self._last_rx_bytes > (UINT32_MOD - 512 * 1024 * 1024):
                        rx_delta += UINT32_MOD
                    else:
                        rx_delta = -1
                tx_delta = tx_raw - self._last_tx_bytes
                if tx_delta < 0:
                    if self._last_tx_bytes < UINT32_MOD and self._last_tx_bytes > (UINT32_MOD - 512 * 1024 * 1024):
                        tx_delta += UINT32_MOD
                    else:
                        tx_delta = -1

                if rx_delta >= 0 and (rx_delta / dt) <= MAX_UPNP_SANE_BPS:
                    rx_bps = rx_delta / dt
                    self._rx_total_64 += rx_delta
                if tx_delta >= 0 and (tx_delta / dt) <= MAX_UPNP_SANE_BPS:
                    tx_bps = tx_delta / dt
                    self._tx_total_64 += tx_delta
        else:
            self._rx_total_64 = rx_raw
            self._tx_total_64 = tx_raw

        self._last_poll_ts = now
        self._last_rx_bytes = rx_raw
        self._last_tx_bytes = tx_raw

        self._last_status = UpnpBoxStatus(
            enabled=True,
            available=True,
            friendly_name=ep.friendly_name,
            location_url=ep.location_url,
            link_status=ep.link_status or "Up",
            max_downstream_mbps=ep.max_downstream_mbps,
            max_upstream_mbps=ep.max_upstream_mbps,
            rx_bytes_per_sec=round(rx_bps, 1),
            tx_bytes_per_sec=round(tx_bps, 1),
            rx_total_bytes=self._rx_total_64,
            tx_total_bytes=self._tx_total_64,
        )
        return self._last_status

    @property
    def last_status(self) -> UpnpBoxStatus:
        return self._last_status
