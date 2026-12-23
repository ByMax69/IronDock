"""SMART disk health collector via smartctl --json with TTL caching & alerts."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import time
from datetime import datetime, timezone
from typing import Any

from app.core.config import Settings
from app.models.schemas import AlertLevel, SmartDiskInfo, SmartResponse, SmartStatus
from app.services.mock_provider import MockInfrastructureState

logger = logging.getLogger("irondock.smart")

DEVICE_REGEX = re.compile(r"^/dev/(sd[a-z]+|nvme\d+n\d+|nvme\d+|hd[a-z]+|vd[a-z]+|mmcblk\d+)$")
SMARTCTL_TIMEOUT_SECONDS = 10.0


def parse_smartctl_payload(device: str, payload: dict[str, Any]) -> SmartDiskInfo:
    """Normalize smartctl -a -j JSON output across SATA/SAS and NVMe drives."""
    model = str(payload.get("model_name") or payload.get("scsi_model_name") or "Disque inconnu")
    serial = str(payload.get("serial_number") or "N/A")
    dev_info = payload.get("device") or {}
    protocol = str(dev_info.get("protocol") or dev_info.get("type") or "UNKNOWN").upper()

    capacity_bytes: int | None = None
    user_cap = payload.get("user_capacity")
    if isinstance(user_cap, dict) and isinstance(user_cap.get("bytes"), int):
        capacity_bytes = user_cap["bytes"]

    smart_status: SmartStatus = "UNKNOWN"
    status_obj = payload.get("smart_status")
    if isinstance(status_obj, dict) and "passed" in status_obj:
        smart_status = "PASSED" if bool(status_obj["passed"]) else "FAILED"

    temperature_c: int | None = None
    temp_obj = payload.get("temperature")
    if isinstance(temp_obj, dict) and isinstance(temp_obj.get("current"), (int, float)):
        temperature_c = int(temp_obj["current"])

    power_on_hours: int | None = None
    poh_obj = payload.get("power_on_time")
    if isinstance(poh_obj, dict) and isinstance(poh_obj.get("hours"), (int, float)):
        power_on_hours = int(poh_obj["hours"])

    wear_level_pct: int | None = None
    reallocated_sectors: int | None = None

    # NVMe specific health log
    nvme_log = payload.get("nvme_smart_health_information_log")
    if isinstance(nvme_log, dict):
        protocol = "NVMe"
        if isinstance(nvme_log.get("percentage_used"), (int, float)):
            wear_level_pct = int(nvme_log["percentage_used"])
        if temperature_c is None and isinstance(nvme_log.get("temperature"), (int, float)):
            temperature_c = int(nvme_log["temperature"])
        if power_on_hours is None and isinstance(nvme_log.get("power_on_hours"), (int, float)):
            power_on_hours = int(nvme_log["power_on_hours"])
        if isinstance(nvme_log.get("media_errors"), (int, float)):
            reallocated_sectors = int(nvme_log["media_errors"])

    # ATA / SATA SMART attribute table
    ata_table = (payload.get("ata_smart_attributes") or {}).get("table")
    if isinstance(ata_table, list):
        for attr in ata_table:
            if not isinstance(attr, dict):
                continue
            attr_id = attr.get("id")
            attr_name = str(attr.get("name", "")).lower()
            raw_val = (attr.get("raw") or {}).get("value")
            norm_val = attr.get("value")

            if attr_id in {194, 190} and temperature_c is None and isinstance(raw_val, int):
                temperature_c = raw_val & 0xFF
            elif attr_id == 9 and power_on_hours is None and isinstance(raw_val, int):
                power_on_hours = raw_val
            elif attr_id == 5 and isinstance(raw_val, int):
                reallocated_sectors = raw_val
            elif wear_level_pct is None and isinstance(norm_val, int):
                if any(k in attr_name for k in ("wear", "life_left", "lifetime_remain", "ssd_life")):
                    # Most ATA SSDs count down from 100 to 0
                    wear_level_pct = max(0, min(100, 100 - norm_val))
                elif "percent_used" in attr_name or "percentage_used" in attr_name:
                    wear_level_pct = max(0, min(100, norm_val))

    # Alert evaluation
    alerts: list[str] = []
    alert_level: AlertLevel = "ok"

    if smart_status == "FAILED":
        alerts.append("Échec du test SMART global (remplacement disque urgent)")
        alert_level = "critical"

    if temperature_c is not None:
        if temperature_c >= 65:
            alerts.append(f"Température critique ({temperature_c}°C >= 65°C)")
            alert_level = "critical"
        elif temperature_c >= 50:
            alerts.append(f"Température élevée ({temperature_c}°C >= 50°C)")
            if alert_level != "critical":
                alert_level = "warning"

    if wear_level_pct is not None:
        if wear_level_pct >= 90:
            alerts.append(f"Usure SSD critique ({wear_level_pct}% >= 90%)")
            alert_level = "critical"
        elif wear_level_pct >= 75:
            alerts.append(f"Usure SSD élevée ({wear_level_pct}% >= 75%)")
            if alert_level != "critical":
                alert_level = "warning"

    if reallocated_sectors is not None and reallocated_sectors > 0:
        alerts.append(f"{reallocated_sectors} secteur(s)/erreur(s) média détecté(s)")
        if alert_level == "ok":
            alert_level = "warning"

    return SmartDiskInfo(
        device=device,
        model=model,
        serial=serial,
        protocol=protocol,
        capacity_bytes=capacity_bytes,
        smart_status=smart_status,
        temperature_c=temperature_c,
        wear_level_pct=wear_level_pct,
        power_on_hours=power_on_hours,
        reallocated_sectors=reallocated_sectors,
        alert_level=alert_level,
        alerts=alerts,
    )


class SmartService:
    """Async smartctl runner with strict device validation and TTL cache."""

    def __init__(self, settings: Settings, mock_state: MockInfrastructureState | None = None) -> None:
        self.settings = settings
        self.mock_state = mock_state
        self._cache: SmartResponse | None = None
        self._cache_ts: float = 0.0
        self._lock = asyncio.Lock()

    async def get_smart_data(self, force_refresh: bool = False) -> SmartResponse:
        if self.settings.mock_mode and self.mock_state:
            return self.mock_state.get_smart_response()

        if not self.settings.smart_enabled:
            return SmartResponse(
                available=False,
                collected_at=datetime.now(timezone.utc).isoformat(),
                message="Collecte SMART désactivée (SMART_ENABLED=false).",
                disks=[],
            )

        now = time.monotonic()
        if (
            not force_refresh
            and self._cache is not None
            and (now - self._cache_ts) < self.settings.smart_cache_ttl_seconds
        ):
            return self._cache

        async with self._lock:
            now = time.monotonic()
            if (
                not force_refresh
                and self._cache is not None
                and (now - self._cache_ts) < self.settings.smart_cache_ttl_seconds
            ):
                return self._cache

            result = await self._collect_real_smart()
            self._cache = result
            self._cache_ts = time.monotonic()
            return result

    async def _run_smartctl(self, args: list[str]) -> dict[str, Any] | None:
        binary = shutil.which("smartctl")
        if not binary:
            return None
        try:
            proc = await asyncio.create_subprocess_exec(
                binary,
                *args,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=SMARTCTL_TIMEOUT_SECONDS)
            if not stdout:
                return None
            return json.loads(stdout.decode("utf-8", errors="replace"))
        except (asyncio.TimeoutError, OSError, json.JSONDecodeError) as exc:
            logger.warning("smartctl failed for args %s: %s", args, exc)
            return None

    async def _collect_real_smart(self) -> SmartResponse:
        now_iso = datetime.now(timezone.utc).isoformat()
        if not shutil.which("smartctl"):
            return SmartResponse(
                available=False,
                collected_at=now_iso,
                message="Binaire smartctl introuvable dans le conteneur.",
                disks=[],
            )

        scan = await self._run_smartctl(["--scan-open", "-j"])
        if not scan or not isinstance(scan.get("devices"), list):
            return SmartResponse(
                available=False,
                collected_at=now_iso,
                message="Aucun disque SMART détecté (vérifiez devices: et CAP_SYS_RAWIO).",
                disks=[],
            )

        devices: list[tuple[str, str | None]] = []
        for entry in scan["devices"]:
            name = str(entry.get("name", ""))
            dev_type = entry.get("type")
            if DEVICE_REGEX.match(name):
                devices.append((name, str(dev_type) if dev_type else None))

        if not devices:
            return SmartResponse(
                available=True,
                collected_at=now_iso,
                message="Aucun périphérique bloc compatible détecté.",
                disks=[],
            )

        async def _inspect(dev: str, dev_type: str | None) -> SmartDiskInfo | None:
            args = ["-a", "-j"]
            if dev_type and re.match(r"^[a-zA-Z0-9,_-]+$", dev_type):
                args.extend(["-d", dev_type])
            args.append(dev)
            payload = await self._run_smartctl(args)
            if not payload:
                return None
            return parse_smartctl_payload(dev, payload)

        results = await asyncio.gather(*[_inspect(d, t) for d, t in devices])
        disks = [d for d in results if d is not None]
        return SmartResponse(
            available=True,
            collected_at=now_iso,
            disks=disks,
        )
