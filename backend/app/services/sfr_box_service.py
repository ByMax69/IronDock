"""SFR Box NB6VAC / Neufbox monitor (Home Assistant sfr_box API + miniupnpd live throughput)."""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import logging
import math
import random
import re
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from urllib.parse import urlparse

import httpx

from app.core.config import Settings
from app.models.schemas import SfrBoxStatus
from app.services.upnp_service import (
    UINT32_MOD,
    _extract_soap_tag,
    _UpnpEndpoint,
    is_safe_lan_url,
    parse_upnp_device_xml,
)

logger = logging.getLogger("irondock.sfr_box")

MAX_XML_BYTES = 262_144  # 256 KiB cap against memory exhaustion
# Realistic ceiling for residential fiber/DSL box (10 Gbps = 1.25 GB/s; reject obvious 32-bit counter glitch spikes)
MAX_SANE_BYTES_PER_SEC = 1_500_000_000.0

# Known miniupnpd descriptor URLs served by SFR Box NB6 / NB6VAC / Box 7 / Box 8
NB6VAC_UPNP_PATHS: tuple[tuple[int, str], ...] = (
    (49152, "/gatedesc.xml"),
    (49152, "/rootDesc.xml"),
    (5000, "/rootDesc.xml"),
    (5000, "/gatedesc.xml"),
    (49153, "/gatedesc.xml"),
    (5555, "/rootDesc.xml"),
    (1900, "/igd.xml"),
)

HOST_RE = re.compile(r"^[a-zA-Z0-9.-]{1,128}$")


def normalize_and_validate_sfr_host(raw_host: str) -> str:
    """Validate an SFR Box LAN IP or local hostname (strict anti-SSRF)."""
    clean = raw_host.strip()
    if not clean:
        return "192.168.1.1"
    # Accept optional http:// prefix and strip path/userinfo safely
    if "://" in clean:
        parsed = urlparse(clean)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("Hôte SFR Box invalide (indiquez une IP LAN comme 192.168.1.1).")
        host = parsed.hostname
    else:
        if "/" in clean or "@" in clean or ":" in clean:
            raise ValueError("Hôte SFR Box invalide (indiquez uniquement l'IP ou le nom d'hôte LAN, ex. 192.168.1.1).")
        host = clean

    if not HOST_RE.match(host):
        raise ValueError("Nom d'hôte SFR Box invalide.")

    try:
        ip = ipaddress.ip_address(host)
        if not (
            (ip.is_private or ip.is_loopback)
            and not ip.is_link_local
            and not ip.is_unspecified
            and not ip.is_multicast
            and not ip.is_reserved
        ):
            raise ValueError("L'adresse de la box SFR doit être une IP privée LAN (ex. 192.168.1.1).")
    except ValueError as exc:
        if "privée LAN" in str(exc):
            raise
        lower = host.lower()
        if "." in lower and not lower.endswith((".local", ".lan", ".home", ".box", ".localdomain", ".sfr.box")):
            raise ValueError("L'hôte SFR Box doit être une IP LAN privée ou un nom local (.local/.lan/.home/.box).")

    return host


def _safe_parse_xml(xml_text: str) -> ET.Element | None:
    """Parse small XML safely while rejecting DTD/ENTITY declarations."""
    if not xml_text or len(xml_text.encode("utf-8", errors="ignore")) > MAX_XML_BYTES:
        return None
    upper = xml_text[:2048].upper()
    if "<!DOCTYPE" in upper or "<!ENTITY" in upper:
        logger.warning("Rejected XML response containing DTD/ENTITY declaration")
        return None
    try:
        return ET.fromstring(xml_text)
    except ET.ParseError:
        return None


def compute_sfr_auth_hash(token: str, username: str, password: str) -> str:
    """Compute SFR Box NB6VAC API v1.0 HMAC-SHA256 authentication hash for auth.checkToken."""
    user_sha = hashlib.sha256(username.encode("utf-8")).hexdigest().encode("ascii")
    pass_sha = hashlib.sha256(password.encode("utf-8")).hexdigest().encode("ascii")
    key = token.encode("utf-8")
    h_user = hmac.new(key, user_sha, hashlib.sha256).hexdigest()
    h_pass = hmac.new(key, pass_sha, hashlib.sha256).hexdigest()
    return h_user + h_pass


def parse_sfr_system_xml(xml_text: str) -> dict[str, str | int | float | None] | None:
    root = _safe_parse_xml(xml_text)
    if root is None or root.attrib.get("stat") != "ok":
        return None
    el = root.find("system")
    if el is None:
        return None
    temp_c: float | None = None
    raw_temp = el.attrib.get("temperature", "").strip()
    if raw_temp.isdigit():
        val = int(raw_temp)
        temp_c = round(val / 1000.0, 1) if val > 200 else float(val)
    uptime: int | None = None
    raw_up = el.attrib.get("uptime", "").strip()
    if raw_up.isdigit():
        uptime = int(raw_up)
    return {
        "product_id": el.attrib.get("product_id") or None,
        "firmware": el.attrib.get("version_mainfirmware") or None,
        "net_infra": (el.attrib.get("net_infra") or "").lower() or None,
        "uptime_seconds": uptime,
        "temperature_c": temp_c,
    }


def parse_sfr_wan_xml(xml_text: str) -> dict[str, str | int | None] | None:
    root = _safe_parse_xml(xml_text)
    if root is None or root.attrib.get("stat") != "ok":
        return None
    el = root.find("wan")
    if el is None:
        return None
    uptime: int | None = None
    raw_up = el.attrib.get("uptime", "").strip()
    if raw_up.isdigit():
        uptime = int(raw_up)
    return {
        "wan_status": (el.attrib.get("status") or "").lower() or None,
        "wan_ip": el.attrib.get("ip_addr") or None,
        "wan_ipv6": el.attrib.get("ipv6_addr") or None,
        "infra": (el.attrib.get("infra") or "").lower() or None,
        "uptime_seconds": uptime,
    }


def parse_sfr_dsl_xml(xml_text: str) -> dict[str, str | int | float | None] | None:
    root = _safe_parse_xml(xml_text)
    if root is None or root.attrib.get("stat") != "ok":
        return None
    el = root.find("dsl")
    if el is None:
        return None

    def _to_int(key: str) -> int | None:
        v = el.attrib.get(key, "").strip()
        return int(v) if v.isdigit() else None

    def _to_float(key: str) -> float | None:
        v = el.attrib.get(key, "").strip()
        try:
            return round(float(v), 1)
        except ValueError:
            return None

    return {
        "status": (el.attrib.get("status") or "").lower() or None,
        "linemode": el.attrib.get("linemode") or None,
        "rate_down_kbps": _to_int("rate_down"),
        "rate_up_kbps": _to_int("rate_up"),
        "noise_down_db": _to_float("noise_down"),
        "noise_up_db": _to_float("noise_up"),
    }


def parse_sfr_ftth_xml(xml_text: str) -> dict[str, str | None] | None:
    root = _safe_parse_xml(xml_text)
    if root is None or root.attrib.get("stat") != "ok":
        return None
    el = root.find("ftth")
    if el is None:
        return None
    return {
        "ftth_status": (el.attrib.get("status") or "").lower() or None,
        "ftth_wanfibre": (el.attrib.get("wanfibre") or "").lower() or None,
    }


def compute_safe_counter_rate(
    prev_raw: int,
    curr_raw: int,
    dt_seconds: float,
    max_sane_bps: float = MAX_SANE_BYTES_PER_SEC,
) -> tuple[float, int] | None:
    """Compute byte rate with 32-bit rollover handling & NB6VAC firmware glitch spike protection.

    Returns ``(bytes_per_sec, delta_bytes)`` or ``None`` if the counter glitched/spiked.
    """
    if dt_seconds <= 0.05:
        return None
    delta = curr_raw - prev_raw
    if delta < 0:
        # Handle genuine 32-bit unsigned rollover ONLY if prev_raw was near the 4 GiB boundary
        if prev_raw < UINT32_MOD and prev_raw > (UINT32_MOD - 512 * 1024 * 1024):
            delta += UINT32_MOD
        else:
            # Counter reset (e.g. NB6VAC miniupnpd restart or glitch) — skip this tick cleanly
            return None
    rate = delta / dt_seconds
    if rate > max_sane_bps:
        # Reject impossible counter-wrap spike
        return None
    return rate, delta


@dataclass
class _SfrMetaCache:
    fetched_at: float = 0.0
    product_id: str | None = None
    firmware: str | None = None
    net_infra: str | None = None
    wan_status: str | None = None
    wan_ip: str | None = None
    wan_ipv6: str | None = None
    uptime_seconds: int | None = None
    temperature_c: float | None = None
    dsl_linemode: str | None = None
    dsl_rate_down_kbps: int | None = None
    dsl_rate_up_kbps: int | None = None
    dsl_noise_down_db: float | None = None
    dsl_noise_up_db: float | None = None
    ftth_status: str | None = None
    ftth_wanfibre: str | None = None
    api_reachable: bool = False


class SfrBoxService:
    """Monitors an SFR Box NB6VAC (Neufbox API /api/1.0/ + miniupnpd live WAN RX/TX counters)."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.enabled: bool = settings.sfr_box_enabled
        self.host: str = normalize_and_validate_sfr_host(settings.sfr_box_host)
        self.username: str = settings.sfr_box_username.strip() or "admin"
        self._password: str = settings.sfr_box_password
        self._meta = _SfrMetaCache()
        self._upnp_ep: _UpnpEndpoint | None = None
        self._last_upnp_probe_ts: float = 0.0
        self._last_poll_ts: float | None = None
        self._last_rx_raw: int | None = None
        self._last_tx_raw: int | None = None
        self._rx_total_64: int = 0
        self._tx_total_64: int = 0
        self._mock_tick: int = 0
        self._last_status = SfrBoxStatus(enabled=self.enabled, available=False, host=self.host)

        if settings.mock_mode:
            self._rx_total_64 = 1_412_880_000_000
            self._tx_total_64 = 528_140_000_000

    @property
    def password_set(self) -> bool:
        return bool(self._password)

    @property
    def password_value(self) -> str:
        return self._password

    @property
    def last_status(self) -> SfrBoxStatus:
        return self._last_status

    def configure(
        self,
        *,
        enabled: bool,
        host: str,
        username: str = "admin",
        password: str | None = None,
        clear_password: bool = False,
    ) -> None:
        clean_host = normalize_and_validate_sfr_host(host)
        changed = (clean_host != self.host) or (enabled != self.enabled)
        self.enabled = enabled
        self.host = clean_host
        self.username = username.strip() or "admin"
        if clear_password:
            self._password = ""
        elif password is not None and password != "":
            self._password = password
        if changed:
            self._meta = _SfrMetaCache()
            self._upnp_ep = None
            self._last_upnp_probe_ts = 0.0
            self._last_poll_ts = None
            self._last_rx_raw = None
            self._last_tx_raw = None

    def _api_get(self, client: httpx.Client, method: str, params: dict[str, str] | None = None) -> str | None:
        query = {"method": method}
        if params:
            query.update(params)
        url = f"http://{self.host}/api/1.0/"
        try:
            resp = client.get(url, params=query)
            if resp.status_code == 200 and len(resp.content) <= MAX_XML_BYTES:
                return resp.text
        except Exception as exc:
            logger.debug("SFR API %s failed on %s: %s", method, self.host, exc)
        return None

    def _refresh_sfr_metadata_sync(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and self._meta.api_reachable and (now - self._meta.fetched_at) < 30.0:
            return
        if not force and not self._meta.api_reachable and (now - self._meta.fetched_at) < 30.0 and self._meta.fetched_at > 0:
            return

        self._meta.fetched_at = now
        try:
            with httpx.Client(timeout=2.5, follow_redirects=False) as client:
                sys_xml = self._api_get(client, "system.getInfo")
                wan_xml = self._api_get(client, "wan.getInfo")

                sys_info = parse_sfr_system_xml(sys_xml) if sys_xml else None
                wan_info = parse_sfr_wan_xml(wan_xml) if wan_xml else None

                if not sys_info and not wan_info:
                    self._meta.api_reachable = False
                    return

                self._meta.api_reachable = True
                if sys_info:
                    self._meta.product_id = str(sys_info["product_id"]) if sys_info["product_id"] else None
                    self._meta.firmware = str(sys_info["firmware"]) if sys_info["firmware"] else None
                    self._meta.net_infra = str(sys_info["net_infra"]) if sys_info["net_infra"] else None
                    self._meta.uptime_seconds = (
                        int(sys_info["uptime_seconds"]) if sys_info["uptime_seconds"] is not None else None
                    )
                    self._meta.temperature_c = (
                        float(sys_info["temperature_c"]) if sys_info["temperature_c"] is not None else None
                    )
                if wan_info:
                    self._meta.wan_status = str(wan_info["wan_status"]) if wan_info["wan_status"] else None
                    self._meta.wan_ip = str(wan_info["wan_ip"]) if wan_info["wan_ip"] else None
                    self._meta.wan_ipv6 = str(wan_info["wan_ipv6"]) if wan_info["wan_ipv6"] else None
                    if not self._meta.net_infra and wan_info["infra"]:
                        self._meta.net_infra = str(wan_info["infra"])
                    if self._meta.uptime_seconds is None and wan_info["uptime_seconds"] is not None:
                        self._meta.uptime_seconds = int(wan_info["uptime_seconds"])

                # Fetch FTTH or DSL specific diagnostics based on detected infra (same as Home Assistant sfr_box)
                infra = (self._meta.net_infra or "").lower()
                if infra == "ftth":
                    ftth_xml = self._api_get(client, "ftth.getInfo")
                    ftth_info = parse_sfr_ftth_xml(ftth_xml) if ftth_xml else None
                    if ftth_info:
                        self._meta.ftth_status = ftth_info["ftth_status"]
                        self._meta.ftth_wanfibre = ftth_info["ftth_wanfibre"]
                else:
                    dsl_xml = self._api_get(client, "dsl.getInfo")
                    dsl_info = parse_sfr_dsl_xml(dsl_xml) if dsl_xml else None
                    if dsl_info:
                        self._meta.dsl_linemode = str(dsl_info["linemode"]) if dsl_info["linemode"] else None
                        self._meta.dsl_rate_down_kbps = (
                            int(dsl_info["rate_down_kbps"]) if dsl_info["rate_down_kbps"] is not None else None
                        )
                        self._meta.dsl_rate_up_kbps = (
                            int(dsl_info["rate_up_kbps"]) if dsl_info["rate_up_kbps"] is not None else None
                        )
                        self._meta.dsl_noise_down_db = (
                            float(dsl_info["noise_down_db"]) if dsl_info["noise_down_db"] is not None else None
                        )
                        self._meta.dsl_noise_up_db = (
                            float(dsl_info["noise_up_db"]) if dsl_info["noise_up_db"] is not None else None
                        )
        except Exception as exc:
            logger.debug("SFR metadata refresh error on %s: %s", self.host, exc)
            self._meta.api_reachable = False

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
            with httpx.Client(timeout=2.0, follow_redirects=False) as client:
                resp = client.post(ep.control_url, content=envelope.encode("utf-8"), headers=headers)
                if resp.status_code == 200 and len(resp.content) <= MAX_XML_BYTES:
                    return resp.text
        except Exception as exc:
            logger.debug("SFR NB6VAC UPnP SOAP %s failed on %s: %s", action, ep.control_url, exc)
        return None

    def _probe_nb6vac_upnp(self, force: bool = False) -> _UpnpEndpoint | None:
        now = time.monotonic()
        if not force and self._upnp_ep is not None:
            return self._upnp_ep
        if not force and (now - self._last_upnp_probe_ts) < 60.0:
            return None
        self._last_upnp_probe_ts = now

        # Probe direct NB6VAC miniupnpd XML descriptors on the configured box IP
        with httpx.Client(timeout=1.5, follow_redirects=False) as client:
            for port, path in NB6VAC_UPNP_PATHS:
                loc = f"http://{self.host}:{port}{path}"
                if not is_safe_lan_url(loc):
                    continue
                try:
                    resp = client.get(loc)
                    if resp.status_code != 200 or len(resp.content) > MAX_XML_BYTES:
                        continue
                    ep = parse_upnp_device_xml(loc, resp.text)
                    if ep is not None:
                        props_xml = self._soap_call(ep, "GetCommonLinkProperties")
                        if props_xml:
                            down_str = _extract_soap_tag(props_xml, "NewLayer1DownstreamMaxBitRate")
                            up_str = _extract_soap_tag(props_xml, "NewLayer1UpstreamMaxBitRate")
                            if down_str and down_str.isdigit() and int(down_str) > 0:
                                ep.max_downstream_mbps = max(1, int(down_str) // 1_000_000)
                            if up_str and up_str.isdigit() and int(up_str) > 0:
                                ep.max_upstream_mbps = max(1, int(up_str) // 1_000_000)
                        self._upnp_ep = ep
                        logger.info("Detected SFR Box NB6VAC miniupnpd at %s", loc)
                        return ep
                except Exception:
                    continue
        return None

    def test_connection_sync(self) -> SfrBoxStatus:
        """Actively test SFR Box NB6VAC API + miniupnpd live counters (for UI 'Tester la box SFR' button)."""
        if self.settings.mock_mode:
            return self.poll_sync(force_probe=True)
        self._refresh_sfr_metadata_sync(force=True)
        self._probe_nb6vac_upnp(force=True)
        return self.poll_sync(force_probe=False)

    def poll_sync(self, *, force_probe: bool = False) -> SfrBoxStatus:
        if not self.enabled and not force_probe:
            self._last_status = SfrBoxStatus(
                enabled=False,
                available=False,
                host=self.host,
                message="Supervision SFR Box NB6VAC désactivée.",
            )
            return self._last_status

        if self.settings.mock_mode:
            self._mock_tick += 1
            t = self._mock_tick
            rx_bps = max(600_000.0, 26_500_000 + 9_500_000 * math.sin(t / 3.8) + random.uniform(-1_800_000, 2_200_000))
            tx_bps = max(250_000.0, 12_800_000 + 4_800_000 * math.cos(t / 3.2) + random.uniform(-900_000, 1_200_000))
            self._rx_total_64 += int(rx_bps * 2)
            self._tx_total_64 += int(tx_bps * 2)
            self._last_status = SfrBoxStatus(
                enabled=self.enabled or force_probe,
                available=True,
                host=self.host,
                product_id="NB6VAC-FXC-r1",
                firmware="NB6VAC-MAIN-R4.0.45d",
                net_infra="ftth",
                wan_status="up",
                wan_ip="92.184.102.44",
                wan_ipv6="2a02:8428:1234::1",
                uptime_seconds=1_635_153 + self._mock_tick * 2,
                temperature_c=43.8,
                ftth_status="up",
                ftth_wanfibre="in",
                throughput_source="upnp_igd",
                max_downstream_mbps=1000,
                max_upstream_mbps=500,
                rx_bytes_per_sec=round(rx_bps, 1),
                tx_bytes_per_sec=round(tx_bps, 1),
                rx_total_bytes=self._rx_total_64,
                tx_total_bytes=self._tx_total_64,
            )
            return self._last_status

        self._refresh_sfr_metadata_sync(force=force_probe)
        ep = self._probe_nb6vac_upnp(force=force_probe)

        rx_bps = 0.0
        tx_bps = 0.0
        throughput_source = "none"
        hint_msg: str | None = None

        if ep is not None:
            rx_xml = self._soap_call(ep, "GetTotalBytesReceived")
            tx_xml = self._soap_call(ep, "GetTotalBytesSent")
            rx_str = _extract_soap_tag(rx_xml, "NewTotalBytesReceived") if rx_xml else None
            tx_str = _extract_soap_tag(tx_xml, "NewTotalBytesSent") if tx_xml else None

            if rx_str and rx_str.isdigit() and tx_str and tx_str.isdigit():
                rx_raw = int(rx_str)
                tx_raw = int(tx_str)
                now = time.monotonic()
                throughput_source = "upnp_igd"
                max_sane = MAX_SANE_BYTES_PER_SEC
                if ep.max_downstream_mbps and ep.max_downstream_mbps > 0:
                    max_sane = max(ep.max_downstream_mbps * 250_000.0 * 2.0, 250_000_000.0)

                if self._last_poll_ts is not None and self._last_rx_raw is not None and self._last_tx_raw is not None:
                    dt = now - self._last_poll_ts
                    rx_calc = compute_safe_counter_rate(self._last_rx_raw, rx_raw, dt, max_sane_bps=max_sane)
                    tx_calc = compute_safe_counter_rate(self._last_tx_raw, tx_raw, dt, max_sane_bps=max_sane)
                    if rx_calc is not None:
                        rx_bps, rx_delta = rx_calc
                        self._rx_total_64 += rx_delta
                    if tx_calc is not None:
                        tx_bps, tx_delta = tx_calc
                        self._tx_total_64 += tx_delta
                else:
                    self._rx_total_64 = rx_raw
                    self._tx_total_64 = tx_raw

                self._last_poll_ts = now
                self._last_rx_raw = rx_raw
                self._last_tx_raw = tx_raw
            else:
                self._upnp_ep = None

        if throughput_source == "none" and self._meta.api_reachable:
            if self._meta.dsl_rate_down_kbps or self._meta.dsl_rate_up_kbps:
                throughput_source = "dsl_sync"
                hint_msg = (
                    "Synchro DSL lue via /api/1.0/. Pour le débit temps réel en octets/s, "
                    "activez UPnP sur la NB6VAC (Réseau V4 → NAT → UPnP = ON)."
                )
            else:
                hint_msg = (
                    "API NB6VAC connectée (/api/1.0/), mais miniupnpd injoignable : "
                    "activez UPnP dans l'interface NB6VAC (Réseau V4 → NAT → UPnP = ON) pour les débits Upload/Download."
                )

        available = self._meta.api_reachable or (throughput_source == "upnp_igd")
        if not available:
            hint_msg = (
                f"Box SFR NB6VAC injoignable sur http://{self.host}/api/1.0/ "
                "(vérifiez l'IP LAN de la box et la connectivité réseau)."
            )

        max_down = ep.max_downstream_mbps if ep else None
        max_up = ep.max_upstream_mbps if ep else None
        if max_down is None and self._meta.dsl_rate_down_kbps:
            max_down = max(1, round(self._meta.dsl_rate_down_kbps / 1000))
        if max_up is None and self._meta.dsl_rate_up_kbps:
            max_up = max(1, round(self._meta.dsl_rate_up_kbps / 1000))

        self._last_status = SfrBoxStatus(
            enabled=self.enabled,
            available=available,
            host=self.host,
            product_id=self._meta.product_id or ("SFR Box NB6VAC" if available else None),
            firmware=self._meta.firmware,
            net_infra=self._meta.net_infra,
            wan_status=self._meta.wan_status or ("up" if throughput_source == "upnp_igd" else None),
            wan_ip=self._meta.wan_ip,
            wan_ipv6=self._meta.wan_ipv6,
            uptime_seconds=self._meta.uptime_seconds,
            temperature_c=self._meta.temperature_c,
            dsl_linemode=self._meta.dsl_linemode,
            dsl_rate_down_kbps=self._meta.dsl_rate_down_kbps,
            dsl_rate_up_kbps=self._meta.dsl_rate_up_kbps,
            dsl_noise_down_db=self._meta.dsl_noise_down_db,
            dsl_noise_up_db=self._meta.dsl_noise_up_db,
            ftth_status=self._meta.ftth_status,
            ftth_wanfibre=self._meta.ftth_wanfibre,
            throughput_source=throughput_source,  # type: ignore[arg-type]
            max_downstream_mbps=max_down,
            max_upstream_mbps=max_up,
            rx_bytes_per_sec=round(rx_bps, 1),
            tx_bytes_per_sec=round(tx_bps, 1),
            rx_total_bytes=self._rx_total_64,
            tx_total_bytes=self._tx_total_64,
            message=hint_msg,
        )
        return self._last_status
