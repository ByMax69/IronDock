"""Host CPU, RAM, filesystem, live RX/TX metrics and persistent 24h bandwidth history."""

from __future__ import annotations

import json
import logging
import math
import os
import platform
import random
import re
import socket
import time
from collections import deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import psutil

from app.core.config import Settings
from app.models.schemas import (
    FilesystemUsage,
    HostSummary,
    NetworkHistoryPoint,
    NetworkHistoryResponse,
    NetworkHistorySummary,
    NetworkHistoryWindow,
    NetworkInterfaceStats,
    NetworkSample,
    NetworkSnapshot,
    ResourceCounters,
    ResourceHistoryPoint,
    ResourceHistoryResponse,
    ResourceHistorySummary,
    SfrBoxStatus,
    TelemetrySettingsResponse,
    TelemetrySettingsUpdate,
    UpnpBoxStatus,
)
from app.services.mock_provider import MockInfrastructureState
from app.services.sfr_box_service import SfrBoxService
from app.services.upnp_service import UpnpBoxService

logger = logging.getLogger("irondock.host")

IGNORED_FSTYPES = {
    "tmpfs",
    "devtmpfs",
    "squashfs",
    "overlay",
    "proc",
    "sysfs",
    "cgroup",
    "cgroup2",
    "autofs",
    "debugfs",
    "tracefs",
    "mqueue",
    "hugetlbfs",
    "fusectl",
    "nsfs",
    "ramfs",
}


@dataclass
class _MinuteBucket:
    minute_epoch: int
    rx_sum: float = 0.0
    tx_sum: float = 0.0
    rx_peak: float = 0.0
    tx_peak: float = 0.0
    count: int = 0

    def add(self, rx: float, tx: float) -> None:
        self.rx_sum += rx
        self.tx_sum += tx
        self.rx_peak = max(self.rx_peak, rx)
        self.tx_peak = max(self.tx_peak, tx)
        self.count += 1

    def to_point(self) -> NetworkHistoryPoint:
        denom = max(1, self.count)
        ts = datetime.fromtimestamp(self.minute_epoch * 60, tz=timezone.utc).isoformat()
        return NetworkHistoryPoint(
            timestamp=ts,
            rx_bytes_per_sec=round(self.rx_sum / denom, 1),
            tx_bytes_per_sec=round(self.tx_sum / denom, 1),
            rx_peak_bytes_per_sec=round(self.rx_peak, 1),
            tx_peak_bytes_per_sec=round(self.tx_peak, 1),
        )


@dataclass
class _ResourceMinuteBucket:
    minute_epoch: int
    cpu_sum: float = 0.0
    cpu_peak: float = 0.0
    ram_sum: float = 0.0
    ram_peak: float = 0.0
    ram_used_sum: float = 0.0
    ram_total_bytes: int = 0
    count: int = 0

    def add(self, cpu_pct: float, ram_pct: float, ram_used: int, ram_total: int) -> None:
        self.cpu_sum += cpu_pct
        self.cpu_peak = max(self.cpu_peak, cpu_pct)
        self.ram_sum += ram_pct
        self.ram_peak = max(self.ram_peak, ram_pct)
        self.ram_used_sum += float(ram_used)
        self.ram_total_bytes = ram_total
        self.count += 1

    def to_point(self) -> ResourceHistoryPoint:
        denom = max(1, self.count)
        ts = datetime.fromtimestamp(self.minute_epoch * 60, tz=timezone.utc).isoformat()
        return ResourceHistoryPoint(
            timestamp=ts,
            cpu_percent=round(self.cpu_sum / denom, 1),
            cpu_peak_percent=round(self.cpu_peak, 1),
            ram_percent=round(self.ram_sum / denom, 1),
            ram_peak_percent=round(self.ram_peak, 1),
            ram_used_bytes=int(self.ram_used_sum / denom),
            ram_total_bytes=self.ram_total_bytes,
        )


class HostMetricsService:
    """Collects Linux host telemetry with configurable rolling bandwidth history, RAM-only / delayed flush, and UPnP box WAN."""

    def __init__(
        self,
        settings: Settings,
        mock_state: MockInfrastructureState | None = None,
        upnp_service: UpnpBoxService | None = None,
        sfr_box_service: SfrBoxService | None = None,
    ) -> None:
        self.settings = settings
        self.mock_state = mock_state
        self.upnp_service = upnp_service or UpnpBoxService(settings)
        self.sfr_box_service = sfr_box_service or SfrBoxService(settings)
        self._last_net_ts: float | None = None
        self._last_net_counters: dict[str, tuple[int, int]] = {}
        self._history: dict[str, deque[NetworkSample]] = {
            "all": deque(maxlen=settings.network_history_points)
        }

        # Runtime configurable telemetry retention & disk flush policy
        self.retention_hours: int = max(1, min(720, settings.network_retention_hours))
        self.flush_interval_minutes: int = max(0, min(10080, settings.metrics_flush_interval_minutes))
        self.ram_only: bool = self.flush_interval_minutes == 0
        self.flush_on_shutdown: bool = settings.metrics_flush_on_shutdown
        self.upnp_enabled: bool = settings.upnp_enabled
        self.upnp_location_url: str = settings.upnp_location_url.strip()

        self._settings_file = Path(settings.data_dir) / "telemetry_settings.json"
        self._history_file = Path(settings.data_dir) / "bandwidth_24h.json"
        self._resource_history_file = Path(settings.data_dir) / "resources_history.json"
        self._last_disk_flush_at: str | None = None
        self._dirty: bool = False
        self._last_persist_ts = time.monotonic()

        self._load_telemetry_settings()
        self._max_history_minutes = self.retention_hours * 60

        # Rolling per-minute history (default 24h = 1440 points, up to 7d = 10080 points per interface)
        self._history_24h: dict[str, deque[NetworkHistoryPoint]] = {
            "all": deque(maxlen=self._max_history_minutes)
        }
        self._current_buckets: dict[str, _MinuteBucket] = {}

        # Rolling CPU & RAM history in RAM (shares exact same retention & disk flush interval!)
        self._resource_live_history: deque[ResourceHistoryPoint] = deque(maxlen=settings.network_history_points)
        self._resource_history_24h: deque[ResourceHistoryPoint] = deque(maxlen=self._max_history_minutes)
        self._resource_current_bucket: _ResourceMinuteBucket | None = None

        if settings.mock_mode:
            self._seed_mock_24h_history()
        else:
            self._load_24h_history()

        try:
            psutil.cpu_percent(interval=None)
        except Exception:
            pass

    def _load_telemetry_settings(self) -> None:
        if self.settings.irondock_env == "test" or not self._settings_file.exists():
            return
        try:
            raw = json.loads(self._settings_file.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            if isinstance(raw.get("retention_hours"), int):
                self.retention_hours = max(1, min(720, raw["retention_hours"]))
            if isinstance(raw.get("flush_interval_minutes"), int):
                self.flush_interval_minutes = max(0, min(10080, raw["flush_interval_minutes"]))
            if isinstance(raw.get("ram_only"), bool):
                self.ram_only = raw["ram_only"]
                if self.ram_only:
                    self.flush_interval_minutes = 0
            else:
                self.ram_only = self.flush_interval_minutes == 0
            if isinstance(raw.get("flush_on_shutdown"), bool):
                self.flush_on_shutdown = raw["flush_on_shutdown"]
            if isinstance(raw.get("upnp_enabled"), bool):
                self.upnp_enabled = raw["upnp_enabled"]
            if isinstance(raw.get("upnp_location_url"), str):
                self.upnp_location_url = raw["upnp_location_url"].strip()
            try:
                self.upnp_service.configure(
                    enabled=self.upnp_enabled,
                    location_url=self.upnp_location_url,
                )
            except ValueError:
                self.upnp_location_url = ""
                self.upnp_service.configure(enabled=self.upnp_enabled, location_url="")

            # Restore SFR Box NB6VAC settings
            sfr_enabled = raw.get("sfr_box_enabled")
            sfr_host = raw.get("sfr_box_host")
            sfr_user = raw.get("sfr_box_username")
            sfr_pass = raw.get("sfr_box_password")
            if isinstance(sfr_enabled, bool) or isinstance(sfr_host, str):
                try:
                    self.sfr_box_service.configure(
                        enabled=sfr_enabled if isinstance(sfr_enabled, bool) else self.sfr_box_service.enabled,
                        host=sfr_host if isinstance(sfr_host, str) else self.sfr_box_service.host,
                        username=sfr_user if isinstance(sfr_user, str) else self.sfr_box_service.username,
                        password=sfr_pass if isinstance(sfr_pass, str) else None,
                    )
                except ValueError:
                    pass
        except Exception as exc:
            logger.warning("Could not load telemetry settings: %s", exc)

    def _save_telemetry_settings(self) -> None:
        if self.settings.irondock_env == "test":
            return
        try:
            self._settings_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "retention_hours": self.retention_hours,
                "ram_only": self.ram_only,
                "flush_interval_minutes": self.flush_interval_minutes,
                "flush_on_shutdown": self.flush_on_shutdown,
                "upnp_enabled": self.upnp_enabled,
                "upnp_location_url": self.upnp_location_url,
                "sfr_box_enabled": self.sfr_box_service.enabled,
                "sfr_box_host": self.sfr_box_service.host,
                "sfr_box_username": self.sfr_box_service.username,
                "sfr_box_password": self.sfr_box_service.password_value,
            }
            tmp = self._settings_file.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            try:
                tmp.chmod(0o600)
            except OSError:
                pass
            os.replace(tmp, self._settings_file)
        except OSError as exc:
            logger.debug("Skipping telemetry settings persistence: %s", exc)

    def get_telemetry_settings(self) -> TelemetrySettingsResponse:
        total_points = sum(len(dq) for dq in self._history_24h.values()) + len(self._resource_history_24h)
        return TelemetrySettingsResponse(
            retention_hours=self.retention_hours,
            retention_days=max(1, round(self.retention_hours / 24)),
            ram_only=self.ram_only,
            flush_interval_minutes=self.flush_interval_minutes,
            flush_on_shutdown=self.flush_on_shutdown,
            upnp_enabled=self.upnp_enabled,
            upnp_location_url=self.upnp_location_url,
            sfr_box_enabled=self.sfr_box_service.enabled,
            sfr_box_host=self.sfr_box_service.host,
            sfr_box_username=self.sfr_box_service.username,
            sfr_box_password_set=self.sfr_box_service.password_set,
            last_disk_flush_at=self._last_disk_flush_at,
            ram_points_count=total_points,
            dirty=self._dirty,
            upnp_status=self.upnp_service.last_status if self.upnp_service else None,
            sfr_box_status=self.sfr_box_service.last_status if self.sfr_box_service else None,
        )

    def update_telemetry_settings(self, req: TelemetrySettingsUpdate) -> TelemetrySettingsResponse:
        clean_url = req.upnp_location_url.strip()
        self.upnp_service.configure(enabled=req.upnp_enabled, location_url=clean_url)
        self.sfr_box_service.configure(
            enabled=req.sfr_box_enabled,
            host=req.sfr_box_host,
            username=req.sfr_box_username,
            password=req.sfr_box_password,
            clear_password=req.clear_sfr_box_password,
        )

        target_hours = req.retention_days * 24 if req.retention_days is not None else req.retention_hours
        self.retention_hours = max(1, min(720, target_hours))
        if req.ram_only or req.flush_interval_minutes == 0:
            self.ram_only = True
            self.flush_interval_minutes = 0
        else:
            self.ram_only = False
            self.flush_interval_minutes = max(1, min(10080, req.flush_interval_minutes))
        self.flush_on_shutdown = req.flush_on_shutdown
        self.upnp_enabled = req.upnp_enabled
        self.upnp_location_url = clean_url

        # Dynamically resize existing in-memory history deques without losing collected points
        new_max = self.retention_hours * 60
        if new_max != self._max_history_minutes:
            self._max_history_minutes = new_max
            for iface, dq in list(self._history_24h.items()):
                self._history_24h[iface] = deque(list(dq)[-new_max:], maxlen=new_max)
            self._resource_history_24h = deque(list(self._resource_history_24h)[-new_max:], maxlen=new_max)

        self._save_telemetry_settings()
        return self.get_telemetry_settings()

    def flush_history_now(self) -> TelemetrySettingsResponse:
        self._persist_24h_history(force=True, manual=True)
        return self.get_telemetry_settings()

    def _seed_mock_24h_history(self) -> None:
        """Pre-populate realistic day/night bandwidth curves (including UPnP Box WAN) for demo mode."""
        now_min = int(time.time() // 60)
        total_mins = min(self._max_history_minutes, max(1440, self.settings.network_24h_minutes))
        ifaces = ("upnp_box", "sfr_box", "br0", "eno1", "virbr0", "docker0", "containers")
        for key in ("all", *ifaces):
            self._history_24h[key] = deque(maxlen=self._max_history_minutes)

        for offset in range(total_mins, 0, -1):
            minute_epoch = now_min - offset
            ts = datetime.fromtimestamp(minute_epoch * 60, tz=timezone.utc).isoformat()
            # Realistic diurnal cycle + burst spikes
            hour_angle = (minute_epoch % 1440) / 1440.0 * 2 * math.pi
            diurnal = 0.55 + 0.45 * math.sin(hour_angle - math.pi / 2)
            burst = 1.65 if (minute_epoch % 97 == 0) else 1.0

            eno1_rx = max(200_000.0, (12_000_000 * diurnal * burst) + random.uniform(-1_000_000, 1_500_000))
            eno1_tx = max(120_000.0, (7_500_000 * diurnal * burst) + random.uniform(-600_000, 900_000))
            br0_rx = eno1_rx * 1.04
            br0_tx = eno1_tx * 1.04
            virbr_rx = max(80_000.0, (3_800_000 * diurnal) + random.uniform(-300_000, 400_000))
            virbr_tx = max(60_000.0, (2_900_000 * diurnal) + random.uniform(-250_000, 350_000))
            docker_rx = max(40_000.0, (1_800_000 * diurnal) + random.uniform(-150_000, 220_000))
            docker_tx = max(30_000.0, (1_300_000 * diurnal) + random.uniform(-120_000, 180_000))
            containers_rx = docker_rx * 1.45
            containers_tx = docker_tx * 1.42

            # br0 carries host + VM + container external traffic (no double-counting!)
            tot_rx = br0_rx
            tot_tx = br0_tx

            # ISP Box UPnP WAN traffic (server + rest of home/office LAN)
            box_rx = tot_rx * 1.42 + max(300_000.0, 5_500_000 * diurnal + random.uniform(-700_000, 1_100_000))
            box_tx = tot_tx * 1.28 + max(150_000.0, 2_200_000 * diurnal + random.uniform(-350_000, 550_000))

            sfr_rx = box_rx * 0.96
            sfr_tx = box_tx * 0.95

            per_nic = {
                "upnp_box": (box_rx, box_tx),
                "sfr_box": (sfr_rx, sfr_tx),
                "br0": (br0_rx, br0_tx),
                "eno1": (eno1_rx, eno1_tx),
                "virbr0": (virbr_rx, virbr_tx),
                "docker0": (docker_rx, docker_tx),
                "containers": (containers_rx, containers_tx),
            }
            for nic, (rx, tx) in per_nic.items():
                self._history_24h[nic].append(
                    NetworkHistoryPoint(
                        timestamp=ts,
                        rx_bytes_per_sec=round(rx, 1),
                        tx_bytes_per_sec=round(tx, 1),
                        rx_peak_bytes_per_sec=round(rx * 1.25, 1),
                        tx_peak_bytes_per_sec=round(tx * 1.25, 1),
                    )
                )
            self._history_24h["all"].append(
                NetworkHistoryPoint(
                    timestamp=ts,
                    rx_bytes_per_sec=round(tot_rx, 1),
                    tx_bytes_per_sec=round(tot_tx, 1),
                    rx_peak_bytes_per_sec=round(tot_rx * 1.25, 1),
                    tx_peak_bytes_per_sec=round(tot_tx * 1.25, 1),
                )
            )
            # Realistic circadian CPU & RAM history curves for demo mode
            ram_total_mock = 64 * 1024**3
            cpu_val = max(4.0, min(95.0, round(26.0 + 28.0 * diurnal * (1.2 if burst > 1.0 else 1.0) + random.uniform(-4.5, 5.5), 1)))
            ram_val = max(18.0, min(92.0, round(46.0 + 12.0 * diurnal + random.uniform(-1.5, 2.0), 1)))
            self._resource_history_24h.append(
                ResourceHistoryPoint(
                    timestamp=ts,
                    cpu_percent=cpu_val,
                    cpu_peak_percent=min(100.0, round(cpu_val + random.uniform(2.0, 9.0), 1)),
                    ram_percent=ram_val,
                    ram_peak_percent=min(100.0, round(ram_val + random.uniform(0.5, 2.5), 1)),
                    ram_used_bytes=int(ram_total_mock * (ram_val / 100.0)),
                    ram_total_bytes=ram_total_mock,
                )
            )

    def _load_24h_history(self) -> None:
        if not self._history_file.exists():
            return
        try:
            stat = self._history_file.stat()
            self._last_disk_flush_at = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
            cutoff = datetime.now(timezone.utc) - timedelta(hours=self.retention_hours)
            raw = json.loads(self._history_file.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            for iface, pts in raw.items():
                if not isinstance(pts, list):
                    continue
                dq: deque[NetworkHistoryPoint] = deque(maxlen=self._max_history_minutes)
                for p in pts:
                    try:
                        pt = NetworkHistoryPoint.model_validate(p)
                        if datetime.fromisoformat(pt.timestamp) >= cutoff:
                            dq.append(pt)
                    except Exception:
                        continue
                self._history_24h[iface] = dq
        except Exception as exc:
            logger.warning("Could not load bandwidth history: %s", exc)

        # Also restore persisted CPU & RAM history (same retention cutoff)
        if self._resource_history_file.exists():
            try:
                cutoff = datetime.now(timezone.utc) - timedelta(hours=self.retention_hours)
                raw_res = json.loads(self._resource_history_file.read_text(encoding="utf-8"))
                if isinstance(raw_res, list):
                    dq_res: deque[ResourceHistoryPoint] = deque(maxlen=self._max_history_minutes)
                    for item in raw_res:
                        try:
                            pt = ResourceHistoryPoint.model_validate(item)
                            if datetime.fromisoformat(pt.timestamp) >= cutoff:
                                dq_res.append(pt)
                        except Exception:
                            continue
                    self._resource_history_24h = dq_res
            except Exception as exc:
                logger.warning("Could not load CPU/RAM history: %s", exc)

    def _persist_24h_history(self, force: bool = False, manual: bool = False) -> bool:
        if not manual:
            if self.settings.mock_mode:
                return False
            if self.ram_only or self.flush_interval_minutes == 0:
                return False
            if force and not self.flush_on_shutdown:
                return False
            now = time.monotonic()
            interval_sec = max(60.0, float(self.flush_interval_minutes) * 60.0)
            if not force:
                if not self._dirty or (now - self._last_persist_ts) < interval_sec:
                    return False

        self._last_persist_ts = time.monotonic()
        now_iso = datetime.now(timezone.utc).isoformat()

        if self.settings.mock_mode and manual:
            self._last_disk_flush_at = now_iso
            self._dirty = False
            return True

        try:
            self._history_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                iface: [p.model_dump() for p in dq]
                for iface, dq in self._history_24h.items()
            }
            tmp = self._history_file.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload), encoding="utf-8")
            os.replace(tmp, self._history_file)

            # Flush CPU & RAM history in the exact same disk write cycle (zero extra wakeups)
            res_payload = [p.model_dump() for p in self._resource_history_24h]
            res_tmp = self._resource_history_file.with_suffix(".tmp")
            res_tmp.write_text(json.dumps(res_payload), encoding="utf-8")
            os.replace(res_tmp, self._resource_history_file)

            self._last_disk_flush_at = now_iso
            self._dirty = False
            return True
        except OSError as exc:
            logger.debug("Skipping bandwidth persistence (%s): %s", self._history_file, exc)
            return False

    def _record_24h_sample(self, iface: str, rx_bps: float, tx_bps: float) -> None:
        now_min = int(time.time() // 60)
        if iface not in self._history_24h:
            self._history_24h[iface] = deque(maxlen=self._max_history_minutes)

        bucket = self._current_buckets.get(iface)
        if bucket is None:
            bucket = _MinuteBucket(minute_epoch=now_min)
            self._current_buckets[iface] = bucket
        elif bucket.minute_epoch != now_min:
            self._history_24h[iface].append(bucket.to_point())
            self._dirty = True
            bucket = _MinuteBucket(minute_epoch=now_min)
            self._current_buckets[iface] = bucket
        bucket.add(rx_bps, tx_bps)

    def _record_resource_sample(
        self,
        timestamp_iso: str,
        cpu_pct: float,
        ram_pct: float,
        ram_used: int,
        ram_total: int,
    ) -> None:
        self._resource_live_history.append(
            ResourceHistoryPoint(
                timestamp=timestamp_iso,
                cpu_percent=round(cpu_pct, 1),
                cpu_peak_percent=round(cpu_pct, 1),
                ram_percent=round(ram_pct, 1),
                ram_peak_percent=round(ram_pct, 1),
                ram_used_bytes=ram_used,
                ram_total_bytes=ram_total,
            )
        )
        now_min = int(time.time() // 60)
        bucket = self._resource_current_bucket
        if bucket is None:
            bucket = _ResourceMinuteBucket(minute_epoch=now_min)
            self._resource_current_bucket = bucket
        elif bucket.minute_epoch != now_min:
            self._resource_history_24h.append(bucket.to_point())
            self._dirty = True
            bucket = _ResourceMinuteBucket(minute_epoch=now_min)
            self._resource_current_bucket = bucket
        bucket.add(cpu_pct, ram_pct, ram_used, ram_total)

    def get_resource_history(
        self,
        window: NetworkHistoryWindow = "24h",
    ) -> ResourceHistoryResponse:
        if window == "live":
            points = list(self._resource_live_history)
            granularity = max(1, int(round(self.settings.telemetry_interval_seconds)))
            return ResourceHistoryResponse(
                window="live",
                granularity_seconds=granularity,
                retention_hours=self.retention_hours,
                retention_days=max(1, round(self.retention_hours / 24)),
                points=points,
                summary=self._summarize_resource_points(points),
            )

        minutes_map = {"1h": 60, "6h": 360, "24h": 1440, "48h": 2880, "7d": 10080, "14d": 20160, "30d": 43200}
        downsample_map = {"1h": 1, "6h": 5, "24h": 10, "48h": 20, "7d": 60, "14d": 120, "30d": 240}
        target_minutes = minutes_map[window]
        group_size = downsample_map[window]

        series = list(self._resource_history_24h)
        if self._resource_current_bucket and self._resource_current_bucket.count > 0:
            series.append(self._resource_current_bucket.to_point())

        sliced = series[-target_minutes:]
        if group_size > 1 and len(sliced) > group_size:
            aggregated: list[ResourceHistoryPoint] = []
            for idx in range(0, len(sliced), group_size):
                chunk = sliced[idx : idx + group_size]
                n = len(chunk)
                aggregated.append(
                    ResourceHistoryPoint(
                        timestamp=chunk[-1].timestamp,
                        cpu_percent=round(sum(p.cpu_percent for p in chunk) / n, 1),
                        cpu_peak_percent=round(max(p.cpu_peak_percent or p.cpu_percent for p in chunk), 1),
                        ram_percent=round(sum(p.ram_percent for p in chunk) / n, 1),
                        ram_peak_percent=round(max(p.ram_peak_percent or p.ram_percent for p in chunk), 1),
                        ram_used_bytes=int(sum(p.ram_used_bytes for p in chunk) / n),
                        ram_total_bytes=chunk[-1].ram_total_bytes,
                    )
                )
            points = aggregated
        else:
            points = sliced

        return ResourceHistoryResponse(
            window=window,
            granularity_seconds=group_size * 60,
            retention_hours=self.retention_hours,
            retention_days=max(1, round(self.retention_hours / 24)),
            points=points,
            summary=self._summarize_resource_points(sliced),
        )

    @staticmethod
    def _summarize_resource_points(points: list[ResourceHistoryPoint]) -> ResourceHistorySummary:
        if not points:
            return ResourceHistorySummary()
        n = len(points)
        return ResourceHistorySummary(
            avg_cpu_percent=round(sum(p.cpu_percent for p in points) / n, 1),
            peak_cpu_percent=round(max(p.cpu_peak_percent or p.cpu_percent for p in points), 1),
            avg_ram_percent=round(sum(p.ram_percent for p in points) / n, 1),
            peak_ram_percent=round(max(p.ram_peak_percent or p.ram_percent for p in points), 1),
            ram_total_bytes=points[-1].ram_total_bytes,
        )

    def get_network_history(
        self,
        window: NetworkHistoryWindow = "24h",
        interface: str = "all",
    ) -> NetworkHistoryResponse:
        iface = interface.strip() or "all"
        if window == "live":
            if iface in {"upnp_box", "sfr_box"}:
                raw_samples = list(self._history.get(iface, []))
            elif self.settings.mock_mode and self.mock_state:
                snap = self.mock_state.get_network_snapshot()
                raw_samples = snap.total_history if iface == "all" else next(
                    (i.history for i in snap.interfaces if i.name == iface), snap.total_history
                )
            else:
                raw_samples = list(self._history.get(iface) or self._history.get("all", []))

            points = [
                NetworkHistoryPoint(
                    timestamp=s.timestamp,
                    rx_bytes_per_sec=s.rx_bytes_per_sec,
                    tx_bytes_per_sec=s.tx_bytes_per_sec,
                    rx_peak_bytes_per_sec=s.rx_bytes_per_sec,
                    tx_peak_bytes_per_sec=s.tx_bytes_per_sec,
                )
                for s in raw_samples
            ]
            granularity = max(1, int(round(self.settings.telemetry_interval_seconds)))
            return NetworkHistoryResponse(
                window="live",
                interface=iface,
                granularity_seconds=granularity,
                retention_hours=self.retention_hours,
                retention_days=max(1, round(self.retention_hours / 24)),
                points=points,
                summary=self._summarize_points(points, granularity),
            )

        # 1h (60 min -> 1 min), 6h (360 min -> 5 min), 24h (1440 min -> 10 min),
        # 48h (2880 min -> 20 min), 7d (10080 min -> 60 min), 14d (20160 -> 120m), 30d (43200 -> 240m)
        minutes_map = {"1h": 60, "6h": 360, "24h": 1440, "48h": 2880, "7d": 10080, "14d": 20160, "30d": 43200}
        downsample_map = {"1h": 1, "6h": 5, "24h": 10, "48h": 20, "7d": 60, "14d": 120, "30d": 240}
        target_minutes = minutes_map[window]
        group_size = downsample_map[window]

        series = list(
            self._history_24h.get(iface)
            or ([] if iface in {"upnp_box", "sfr_box"} else self._history_24h.get("all", []))
        )
        active_bucket = self._current_buckets.get(iface)
        if active_bucket and active_bucket.count > 0:
            series.append(active_bucket.to_point())

        sliced = series[-target_minutes:]
        if group_size > 1 and len(sliced) > group_size:
            aggregated: list[NetworkHistoryPoint] = []
            for idx in range(0, len(sliced), group_size):
                chunk = sliced[idx : idx + group_size]
                n = len(chunk)
                aggregated.append(
                    NetworkHistoryPoint(
                        timestamp=chunk[-1].timestamp,
                        rx_bytes_per_sec=round(sum(p.rx_bytes_per_sec for p in chunk) / n, 1),
                        tx_bytes_per_sec=round(sum(p.tx_bytes_per_sec for p in chunk) / n, 1),
                        rx_peak_bytes_per_sec=round(max(p.rx_peak_bytes_per_sec or p.rx_bytes_per_sec for p in chunk), 1),
                        tx_peak_bytes_per_sec=round(max(p.tx_peak_bytes_per_sec or p.tx_bytes_per_sec for p in chunk), 1),
                    )
                )
            points = aggregated
        else:
            points = sliced

        granularity = group_size * 60
        return NetworkHistoryResponse(
            window=window,
            interface=iface,
            granularity_seconds=granularity,
            retention_hours=self.retention_hours,
            retention_days=max(1, round(self.retention_hours / 24)),
            points=points,
            summary=self._summarize_points(sliced, 60),
        )

    @staticmethod
    def _summarize_points(points: list[NetworkHistoryPoint], step_seconds: int) -> NetworkHistorySummary:
        if not points:
            return NetworkHistorySummary()
        n = len(points)
        avg_rx = sum(p.rx_bytes_per_sec for p in points) / n
        avg_tx = sum(p.tx_bytes_per_sec for p in points) / n
        peak_rx = max(p.rx_peak_bytes_per_sec or p.rx_bytes_per_sec for p in points)
        peak_tx = max(p.tx_peak_bytes_per_sec or p.tx_bytes_per_sec for p in points)
        total_rx = int(sum(p.rx_bytes_per_sec * step_seconds for p in points))
        total_tx = int(sum(p.tx_bytes_per_sec * step_seconds for p in points))
        return NetworkHistorySummary(
            avg_rx_bytes_per_sec=round(avg_rx, 1),
            avg_tx_bytes_per_sec=round(avg_tx, 1),
            peak_rx_bytes_per_sec=round(peak_rx, 1),
            peak_tx_bytes_per_sec=round(peak_tx, 1),
            total_rx_bytes=total_rx,
            total_tx_bytes=total_tx,
        )

    def _proc_path(self, rel: str) -> Path | None:
        host_candidate = Path(self.settings.host_proc) / rel
        if host_candidate.exists():
            return host_candidate
        local_candidate = Path("/proc") / rel
        if local_candidate.exists():
            return local_candidate
        return None

    def _read_proc_net_dev(self) -> dict[str, tuple[int, int]] | None:
        # IMPORTANT on Linux inside Docker:
        # `/host/proc/net/dev` is a symlink to `/proc/self/net/dev` (container namespace!),
        # whereas `/host/proc/1/net/dev` always reflects the HOST network namespace (br0, docker0, br-*, veth*, eno*).
        candidates = [
            Path(self.settings.host_proc) / "1/net/dev",
            Path(self.settings.host_proc) / "net/dev",
            Path("/proc/1/net/dev"),
            Path("/proc/net/dev"),
        ]
        path = next((p for p in candidates if p.exists()), None)
        if not path:
            return None
        counters: dict[str, tuple[int, int]] = {}
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
            for line in lines[2:]:
                if ":" not in line:
                    continue
                iface, data = line.split(":", 1)
                iface = iface.strip()
                fields = data.split()
                if len(fields) >= 9:
                    rx_bytes = int(fields[0])
                    tx_bytes = int(fields[8])
                    counters[iface] = (rx_bytes, tx_bytes)
            return counters
        except OSError:
            return None

    def _read_iface_meta(
        self, iface: str
    ) -> tuple[bool, int | None, Literal["physical", "bridge", "docker", "kvm", "containers", "other"], str | None]:
        """Inspect /host/sys/class/net/<iface> for state, speed, master bridge, and interface kind."""
        is_up = True
        speed_mbps: int | None = None
        master: str | None = None
        is_bridge = False
        has_device = False

        for root in (Path(self.settings.host_sys), Path("/sys")):
            iface_dir = root / "class/net" / iface
            if not iface_dir.exists():
                continue
            try:
                oper = iface_dir / "operstate"
                if oper.exists():
                    state = oper.read_text(encoding="utf-8").strip().lower()
                    is_up = state in {"up", "unknown"}
                speed_file = iface_dir / "speed"
                if speed_file.exists():
                    try:
                        val = int(speed_file.read_text(encoding="utf-8").strip())
                        if val > 0:
                            speed_mbps = val
                    except (OSError, ValueError):
                        pass
                master_link = iface_dir / "master"
                if master_link.exists() or master_link.is_symlink():
                    try:
                        master = Path(os.readlink(master_link)).name
                    except OSError:
                        pass
                is_bridge = (iface_dir / "bridge").is_dir()
                has_device = (iface_dir / "device").exists()
            except OSError:
                pass
            break

        # Classify interface cleanly
        if iface == "docker0" or re.match(r"^br-[0-9a-f]{8,}$", iface) or iface.startswith("veth"):
            kind: Literal["physical", "bridge", "docker", "kvm", "containers", "other"] = "docker"
        elif iface.startswith(("virbr", "vnet", "tap")):
            kind = "kvm"
        elif is_bridge or re.match(r"^(vm)?br\d+$", iface):
            kind = "bridge"
        elif has_device or iface.startswith(("en", "eth", "wl", "bond")):
            kind = "physical"
        else:
            kind = "other"

        return is_up, speed_mbps, kind, master

    def _build_upnp_iface(self, upnp_status: UpnpBoxStatus | None, now_iso: str) -> NetworkInterfaceStats | None:
        if not upnp_status or not upnp_status.available:
            return None
        if "upnp_box" not in self._history:
            self._history["upnp_box"] = deque(maxlen=self.settings.network_history_points)
        self._history["upnp_box"].append(
            NetworkSample(
                timestamp=now_iso,
                rx_bytes_per_sec=upnp_status.rx_bytes_per_sec,
                tx_bytes_per_sec=upnp_status.tx_bytes_per_sec,
            )
        )
        self._record_24h_sample("upnp_box", upnp_status.rx_bytes_per_sec, upnp_status.tx_bytes_per_sec)
        return NetworkInterfaceStats(
            name="upnp_box",
            display_name=upnp_status.friendly_name or "Box Internet (UPnP)",
            kind="wan",
            master=None,
            is_up=(upnp_status.link_status or "Up").lower() == "up",
            speed_mbps=upnp_status.max_downstream_mbps,
            rx_bytes_per_sec=upnp_status.rx_bytes_per_sec,
            tx_bytes_per_sec=upnp_status.tx_bytes_per_sec,
            rx_total_bytes=upnp_status.rx_total_bytes,
            tx_total_bytes=upnp_status.tx_total_bytes,
            history=list(self._history["upnp_box"]),
        )

    def _build_sfr_iface(self, sfr_status: SfrBoxStatus | None, now_iso: str) -> NetworkInterfaceStats | None:
        if not sfr_status or not sfr_status.available:
            return None
        if "sfr_box" not in self._history:
            self._history["sfr_box"] = deque(maxlen=self.settings.network_history_points)
        self._history["sfr_box"].append(
            NetworkSample(
                timestamp=now_iso,
                rx_bytes_per_sec=sfr_status.rx_bytes_per_sec,
                tx_bytes_per_sec=sfr_status.tx_bytes_per_sec,
            )
        )
        self._record_24h_sample("sfr_box", sfr_status.rx_bytes_per_sec, sfr_status.tx_bytes_per_sec)
        infra = f" ({sfr_status.net_infra.upper()})" if sfr_status.net_infra else ""
        label = f"SFR Box {sfr_status.product_id or 'NB6VAC'}{infra}"
        return NetworkInterfaceStats(
            name="sfr_box",
            display_name=label,
            kind="wan",
            master=None,
            is_up=(sfr_status.wan_status or "up").lower() == "up",
            speed_mbps=sfr_status.max_downstream_mbps,
            rx_bytes_per_sec=sfr_status.rx_bytes_per_sec,
            tx_bytes_per_sec=sfr_status.tx_bytes_per_sec,
            rx_total_bytes=sfr_status.rx_total_bytes,
            tx_total_bytes=sfr_status.tx_total_bytes,
            history=list(self._history["sfr_box"]),
        )

    def collect_network(self) -> NetworkSnapshot:
        now_iso = datetime.now(timezone.utc).isoformat()
        upnp_status = self.upnp_service.poll_sync() if self.upnp_service else None
        sfr_status = self.sfr_box_service.poll_sync() if self.sfr_box_service else None

        if self.settings.mock_mode and self.mock_state:
            snap = self.mock_state.get_network_snapshot()
            self._record_24h_sample("all", snap.total_rx_bytes_per_sec, snap.total_tx_bytes_per_sec)
            for nic in snap.interfaces:
                self._record_24h_sample(nic.name, nic.rx_bytes_per_sec, nic.tx_bytes_per_sec)
            upnp_iface = self._build_upnp_iface(upnp_status, now_iso)
            sfr_iface = self._build_sfr_iface(sfr_status, now_iso)
            ifaces = list(snap.interfaces)
            if upnp_iface is not None:
                ifaces.insert(0, upnp_iface)
            if sfr_iface is not None:
                ifaces.insert(0, sfr_iface)
            return snap.model_copy(
                update={"upnp_box": upnp_status, "sfr_box": sfr_status, "interfaces": ifaces}
            )

        now = time.monotonic()
        raw = self._read_proc_net_dev()
        if raw is None:
            ps_net = psutil.net_io_counters(pernic=True)
            raw = {name: (stats.bytes_recv, stats.bytes_sent) for name, stats in ps_net.items()}

        dt = (now - self._last_net_ts) if self._last_net_ts is not None else 0.0
        interfaces: list[NetworkInterfaceStats] = []

        # Track veth* (exact Docker container traffic, including inter-container L2 traffic)
        # Note: on the host end of a veth pair, veth RX == container TX and veth TX == container RX!
        veth_container_rx_bps = 0.0
        veth_container_tx_bps = 0.0
        veth_container_rx_total = 0
        veth_container_tx_total = 0
        veth_count = 0

        docker_bridge_rx_bps = 0.0
        docker_bridge_tx_bps = 0.0
        docker_bridge_rx_total = 0
        docker_bridge_tx_total = 0

        host_rx_bps = 0.0
        host_tx_bps = 0.0

        # Pre-compute metadata & per-interface rates
        parsed_meta: dict[str, tuple[bool, int | None, Literal["physical", "bridge", "docker", "kvm", "containers", "other"], str | None, float, float, int, int]] = {}
        bridge_slaves_rates: dict[str, list[tuple[float, float]]] = {}
        bridge_slaves_totals: dict[str, list[tuple[int, int]]] = {}

        for name, (rx_total, tx_total) in sorted(raw.items()):
            if name == "lo":
                continue
            prev = self._last_net_counters.get(name)
            if prev is not None and dt > 0.05:
                rx_bps = max(0.0, (rx_total - prev[0]) / dt)
                tx_bps = max(0.0, (tx_total - prev[1]) / dt)
            else:
                rx_bps = 0.0
                tx_bps = 0.0

            is_up, speed_mbps, kind, master = self._read_iface_meta(name)
            parsed_meta[name] = (is_up, speed_mbps, kind, master, rx_bps, tx_bps, rx_total, tx_total)

            if name.startswith("veth"):
                veth_count += 1
                # Invert direction from host veth -> container perspective
                veth_container_rx_bps += tx_bps
                veth_container_tx_bps += rx_bps
                veth_container_rx_total += tx_total
                veth_container_tx_total += rx_total
                continue

            # Track uplink slaves attached to a host bridge (physical NICs, bonds, VLANs — excluding veth/vnet/tap)
            if master and kind in {"physical", "other"} and not name.startswith(("vnet", "tap", "veth")):
                bridge_slaves_rates.setdefault(master, []).append((rx_bps, tx_bps))
                bridge_slaves_totals.setdefault(master, []).append((rx_total, tx_total))

        host_bridges_ifaces: list[NetworkInterfaceStats] = []
        standalone_physical_ifaces: list[NetworkInterfaceStats] = []
        kvm_ifaces: list[NetworkInterfaceStats] = []

        for name, (is_up, speed_mbps, kind, master, rx_bps, tx_bps, rx_total, tx_total) in parsed_meta.items():
            if name.startswith("veth") or name.startswith("vnet"):
                continue

            # If this is a Linux host bridge (like br0) with uplink slave(s) (like enp1s0/bond0),
            # report effective bridge throughput & cumulative totals as max(br0 self, sum(uplink slaves))
            # so L2-forwarded VM/container traffic crossing br0 is accurately reflected on br0!
            eff_rx_bps = rx_bps
            eff_tx_bps = tx_bps
            eff_rx_total = rx_total
            eff_tx_total = tx_total
            if kind == "bridge" and name in bridge_slaves_rates:
                slaves_rx = sum(r for r, _ in bridge_slaves_rates[name])
                slaves_tx = sum(t for _, t in bridge_slaves_rates[name])
                eff_rx_bps = max(rx_bps, slaves_rx)
                eff_tx_bps = max(tx_bps, slaves_tx)
                slaves_rx_tot = sum(r for r, _ in bridge_slaves_totals.get(name, []))
                slaves_tx_tot = sum(t for _, t in bridge_slaves_totals.get(name, []))
                eff_rx_total = max(rx_total, slaves_rx_tot)
                eff_tx_total = max(tx_total, slaves_tx_tot)

            if name not in self._history:
                self._history[name] = deque(maxlen=self.settings.network_history_points)
            self._history[name].append(
                NetworkSample(
                    timestamp=now_iso,
                    rx_bytes_per_sec=round(eff_rx_bps, 1),
                    tx_bytes_per_sec=round(eff_tx_bps, 1),
                )
            )
            self._record_24h_sample(name, eff_rx_bps, eff_tx_bps)

            stat_obj = NetworkInterfaceStats(
                name=name,
                kind=kind,
                master=master,
                is_up=is_up,
                speed_mbps=speed_mbps,
                rx_bytes_per_sec=round(eff_rx_bps, 1),
                tx_bytes_per_sec=round(eff_tx_bps, 1),
                rx_total_bytes=eff_rx_total,
                tx_total_bytes=eff_tx_total,
                history=list(self._history[name]),
            )

            if kind == "docker":
                docker_bridge_rx_bps += eff_rx_bps
                docker_bridge_tx_bps += eff_tx_bps
                docker_bridge_rx_total += eff_rx_total
                docker_bridge_tx_total += eff_tx_total
            elif kind == "bridge":
                host_bridges_ifaces.append(stat_obj)
            elif kind == "physical":
                if not master or master not in parsed_meta:
                    standalone_physical_ifaces.append(stat_obj)
            elif kind == "kvm":
                kvm_ifaces.append(stat_obj)

            interfaces.append(stat_obj)

        # Aggregate Docker container network traffic (for isolated viewing / comparison — NOT added on top of uplinks!)
        if veth_count > 0:
            containers_rx_bps = max(veth_container_rx_bps, docker_bridge_rx_bps)
            containers_tx_bps = max(veth_container_tx_bps, docker_bridge_tx_bps)
            containers_rx_total = max(veth_container_rx_total, docker_bridge_rx_total)
            containers_tx_total = max(veth_container_tx_total, docker_bridge_tx_total)
        else:
            containers_rx_bps = docker_bridge_rx_bps
            containers_tx_bps = docker_bridge_tx_bps
            containers_rx_total = docker_bridge_rx_total
            containers_tx_total = docker_bridge_tx_total

        if "containers" not in self._history:
            self._history["containers"] = deque(maxlen=self.settings.network_history_points)
        self._history["containers"].append(
            NetworkSample(
                timestamp=now_iso,
                rx_bytes_per_sec=round(containers_rx_bps, 1),
                tx_bytes_per_sec=round(containers_tx_bps, 1),
            )
        )
        self._record_24h_sample("containers", containers_rx_bps, containers_tx_bps)

        if veth_count > 0 or docker_bridge_rx_total > 0 or docker_bridge_tx_total > 0:
            interfaces.append(
                NetworkInterfaceStats(
                    name="containers",
                    kind="containers",
                    master=None,
                    is_up=True,
                    speed_mbps=None,
                    rx_bytes_per_sec=round(containers_rx_bps, 1),
                    tx_bytes_per_sec=round(containers_tx_bps, 1),
                    rx_total_bytes=containers_rx_total,
                    tx_total_bytes=containers_tx_total,
                    history=list(self._history["containers"]),
                )
            )

        # Append UPnP ISP Box & SFR Box NB6VAC WAN interfaces when available (separate from host total for comparison!)
        upnp_iface = self._build_upnp_iface(upnp_status, now_iso)
        if upnp_iface is not None:
            interfaces.append(upnp_iface)
        sfr_iface = self._build_sfr_iface(sfr_status, now_iso)
        if sfr_iface is not None:
            interfaces.append(sfr_iface)

        # Deduplicated Global Host Bandwidth calculation:
        # 1. If a host bridge (e.g. br0) is present & UP, it already carries host + VM + NAT container traffic.
        #    Only add standalone UP physical NICs that are NOT slaves of any bridge (never add docker0/veth/virbr0!).
        # 2. Otherwise (no host bridge), sum only standalone UP physical NICs (never double-count docker0/veth/virbr0!).
        # 3. Fallback (isolated container without host NICs): use containers or KVM bridges.
        active_host_bridges = [b for b in host_bridges_ifaces if b.is_up]
        active_standalone_phys = [p for p in standalone_physical_ifaces if p.is_up]

        if active_host_bridges:
            # If br0 is the master virtual bridge taking charge of host interfaces, count host bridges
            # (+ any genuinely independent active physical NIC not attached to a bridge) without any virtual duplicates
            counted_ifaces = active_host_bridges + active_standalone_phys
        elif active_standalone_phys:
            counted_ifaces = active_standalone_phys
        elif host_bridges_ifaces or standalone_physical_ifaces:
            counted_ifaces = host_bridges_ifaces + standalone_physical_ifaces
        elif kvm_ifaces:
            counted_ifaces = kvm_ifaces
        else:
            counted_ifaces = []

        if counted_ifaces:
            total_rx_bps = sum(i.rx_bytes_per_sec for i in counted_ifaces)
            total_tx_bps = sum(i.tx_bytes_per_sec for i in counted_ifaces)
            total_rx_bytes = sum(i.rx_total_bytes for i in counted_ifaces)
            total_tx_bytes = sum(i.tx_total_bytes for i in counted_ifaces)
            total_iface_names = [i.name for i in counted_ifaces]
        else:
            total_rx_bps = containers_rx_bps
            total_tx_bps = containers_tx_bps
            total_rx_bytes = containers_rx_total
            total_tx_bytes = containers_tx_total
            total_iface_names = ["containers"] if (veth_count > 0 or docker_bridge_rx_total > 0) else []

        # Sort interfaces cleanly: WAN Box (UPnP/SFR), bridges (br0) & physical first, then containers, docker, kvm
        order = {"wan": 0, "bridge": 1, "physical": 2, "containers": 3, "docker": 4, "kvm": 5, "other": 6}
        interfaces.sort(key=lambda x: (order.get(x.kind, 9), x.name))

        self._last_net_ts = now
        self._last_net_counters = raw
        self._history["all"].append(
            NetworkSample(
                timestamp=now_iso,
                rx_bytes_per_sec=round(total_rx_bps, 1),
                tx_bytes_per_sec=round(total_tx_bps, 1),
            )
        )
        self._record_24h_sample("all", total_rx_bps, total_tx_bps)
        self._persist_24h_history(force=False)

        return NetworkSnapshot(
            collected_at=now_iso,
            total_rx_bytes_per_sec=round(total_rx_bps, 1),
            total_tx_bytes_per_sec=round(total_tx_bps, 1),
            total_rx_bytes=total_rx_bytes,
            total_tx_bytes=total_tx_bytes,
            total_interfaces=total_iface_names,
            containers_rx_bytes_per_sec=round(containers_rx_bps, 1),
            containers_tx_bytes_per_sec=round(containers_tx_bps, 1),
            upnp_box=upnp_status,
            sfr_box=sfr_status,
            total_history=list(self._history["all"]),
            interfaces=interfaces,
        )

    def _read_uptime_seconds(self) -> int:
        uptime_path = self._proc_path("uptime")
        if uptime_path:
            try:
                return int(float(uptime_path.read_text(encoding="utf-8").split()[0]))
            except (OSError, ValueError, IndexError):
                pass
        return int(max(0, time.time() - psutil.boot_time()))

    def _read_hostname(self) -> str:
        host_file = self._proc_path("sys/kernel/hostname")
        if host_file:
            try:
                val = host_file.read_text(encoding="utf-8").strip()
                if val:
                    return val
            except OSError:
                pass
        return socket.gethostname()

    def _read_os_name(self) -> str:
        for candidate in (Path("/host/etc/os-release"), Path("/etc/os-release")):
            if candidate.exists():
                try:
                    for line in candidate.read_text(encoding="utf-8").splitlines():
                        if line.startswith("PRETTY_NAME="):
                            return line.split("=", 1)[1].strip().strip('"')
                except OSError:
                    pass
        return f"{platform.system()} {platform.release()}"

    def collect_host_summary(self, counters: ResourceCounters | None = None) -> HostSummary:
        if self.settings.mock_mode and self.mock_state:
            summary = self.mock_state.get_host_summary()
            if counters is not None:
                summary.counters = counters
            self._record_resource_sample(
                summary.collected_at,
                summary.cpu_percent,
                summary.mem_percent,
                summary.mem_used_bytes,
                summary.mem_total_bytes,
            )
            return summary

        mem = psutil.virtual_memory()
        swap = psutil.swap_memory()
        try:
            load1, load5, load15 = os.getloadavg()
            load_avg = [round(load1, 2), round(load5, 2), round(load15, 2)]
        except OSError:
            load_avg = [0.0, 0.0, 0.0]

        filesystems: list[FilesystemUsage] = []
        seen_devices: set[str] = set()
        for part in psutil.disk_partitions(all=False):
            if part.fstype in IGNORED_FSTYPES or part.device in seen_devices:
                continue
            if part.mountpoint.startswith(("/snap", "/run", "/proc", "/sys")):
                continue
            try:
                usage = psutil.disk_usage(part.mountpoint)
            except OSError:
                continue
            seen_devices.add(part.device)
            filesystems.append(
                FilesystemUsage(
                    mountpoint=part.mountpoint,
                    device=part.device,
                    fstype=part.fstype,
                    total_bytes=usage.total,
                    used_bytes=usage.used,
                    free_bytes=usage.free,
                    percent=round(usage.percent, 1),
                )
            )

        summary = HostSummary(
            hostname=self._read_hostname(),
            os_name=self._read_os_name(),
            kernel=platform.release(),
            uptime_seconds=self._read_uptime_seconds(),
            collected_at=datetime.now(timezone.utc).isoformat(),
            cpu_percent=round(psutil.cpu_percent(interval=None), 1),
            cpu_cores=psutil.cpu_count(logical=True) or 1,
            load_avg=load_avg,
            mem_total_bytes=mem.total,
            mem_used_bytes=mem.used,
            mem_available_bytes=mem.available,
            mem_percent=round(mem.percent, 1),
            swap_total_bytes=swap.total,
            swap_used_bytes=swap.used,
            filesystems=filesystems[:8],
            counters=counters or ResourceCounters(),
        )
        self._record_resource_sample(
            summary.collected_at,
            summary.cpu_percent,
            summary.mem_percent,
            summary.mem_used_bytes,
            summary.mem_total_bytes,
        )
        self._persist_24h_history(force=False)
        return summary
