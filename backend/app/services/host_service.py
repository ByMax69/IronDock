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
    NetworkInterfaceStats,
    NetworkSample,
    NetworkSnapshot,
    ResourceCounters,
)
from app.services.mock_provider import MockInfrastructureState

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


class HostMetricsService:
    """Collects Linux host telemetry with 24h per-minute persisted bandwidth history."""

    def __init__(self, settings: Settings, mock_state: MockInfrastructureState | None = None) -> None:
        self.settings = settings
        self.mock_state = mock_state
        self._last_net_ts: float | None = None
        self._last_net_counters: dict[str, tuple[int, int]] = {}
        self._history: dict[str, deque[NetworkSample]] = {
            "all": deque(maxlen=settings.network_history_points)
        }
        # 24h rolling per-minute history (up to 1440 points per interface)
        self._history_24h: dict[str, deque[NetworkHistoryPoint]] = {
            "all": deque(maxlen=settings.network_24h_minutes)
        }
        self._current_buckets: dict[str, _MinuteBucket] = {}
        self._history_file = Path(settings.data_dir) / "bandwidth_24h.json"
        self._last_persist_ts = time.monotonic()

        if settings.mock_mode:
            self._seed_mock_24h_history()
        else:
            self._load_24h_history()

        try:
            psutil.cpu_percent(interval=None)
        except Exception:
            pass

    def _seed_mock_24h_history(self) -> None:
        """Pre-populate 24 hours of realistic day/night bandwidth curves for demo mode."""
        now_min = int(time.time() // 60)
        total_mins = min(1440, self.settings.network_24h_minutes)
        ifaces = ("br0", "eno1", "virbr0", "docker0", "containers")
        for key in ("all", *ifaces):
            self._history_24h[key] = deque(maxlen=total_mins)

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

            per_nic = {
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
            tot_rx = br0_rx + virbr_rx + containers_rx
            tot_tx = br0_tx + virbr_tx + containers_tx
            self._history_24h["all"].append(
                NetworkHistoryPoint(
                    timestamp=ts,
                    rx_bytes_per_sec=round(tot_rx, 1),
                    tx_bytes_per_sec=round(tot_tx, 1),
                    rx_peak_bytes_per_sec=round(tot_rx * 1.25, 1),
                    tx_peak_bytes_per_sec=round(tot_tx * 1.25, 1),
                )
            )

    def _load_24h_history(self) -> None:
        if not self._history_file.exists():
            return
        try:
            cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
            raw = json.loads(self._history_file.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                return
            for iface, pts in raw.items():
                if not isinstance(pts, list):
                    continue
                dq: deque[NetworkHistoryPoint] = deque(maxlen=self.settings.network_24h_minutes)
                for p in pts:
                    try:
                        pt = NetworkHistoryPoint.model_validate(p)
                        if datetime.fromisoformat(pt.timestamp) >= cutoff:
                            dq.append(pt)
                    except Exception:
                        continue
                self._history_24h[iface] = dq
        except Exception as exc:
            logger.warning("Could not load 24h bandwidth history: %s", exc)

    def _persist_24h_history(self, force: bool = False) -> None:
        if self.settings.mock_mode:
            return
        now = time.monotonic()
        if not force and (now - self._last_persist_ts) < 60.0:
            return
        self._last_persist_ts = now
        try:
            self._history_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                iface: [p.model_dump() for p in dq]
                for iface, dq in self._history_24h.items()
            }
            self._history_file.write_text(json.dumps(payload), encoding="utf-8")
        except OSError as exc:
            logger.debug("Skipping 24h bandwidth persistence (%s): %s", self._history_file, exc)

    def _record_24h_sample(self, iface: str, rx_bps: float, tx_bps: float) -> None:
        now_min = int(time.time() // 60)
        if iface not in self._history_24h:
            self._history_24h[iface] = deque(maxlen=self.settings.network_24h_minutes)

        bucket = self._current_buckets.get(iface)
        if bucket is None:
            bucket = _MinuteBucket(minute_epoch=now_min)
            self._current_buckets[iface] = bucket
        elif bucket.minute_epoch != now_min:
            self._history_24h[iface].append(bucket.to_point())
            bucket = _MinuteBucket(minute_epoch=now_min)
            self._current_buckets[iface] = bucket
        bucket.add(rx_bps, tx_bps)

    def get_network_history(
        self,
        window: Literal["live", "1h", "6h", "24h"] = "24h",
        interface: str = "all",
    ) -> NetworkHistoryResponse:
        iface = interface.strip() or "all"
        if window == "live":
            if self.settings.mock_mode and self.mock_state:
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
                points=points,
                summary=self._summarize_points(points, granularity),
            )

        # 1h (60 min), 6h (360 min -> 5 min buckets = 72 pts), 24h (1440 min -> 10 min buckets = 144 pts)
        minutes_map = {"1h": 60, "6h": 360, "24h": 1440}
        downsample_map = {"1h": 1, "6h": 5, "24h": 10}
        target_minutes = minutes_map[window]
        group_size = downsample_map[window]

        series = list(self._history_24h.get(iface) or self._history_24h.get("all", []))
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

    def collect_network(self) -> NetworkSnapshot:
        if self.settings.mock_mode and self.mock_state:
            snap = self.mock_state.get_network_snapshot()
            self._record_24h_sample("all", snap.total_rx_bytes_per_sec, snap.total_tx_bytes_per_sec)
            for nic in snap.interfaces:
                self._record_24h_sample(nic.name, nic.rx_bytes_per_sec, nic.tx_bytes_per_sec)
            return snap

        now = time.monotonic()
        now_iso = datetime.now(timezone.utc).isoformat()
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

            if master and kind == "physical":
                bridge_slaves_rates.setdefault(master, []).append((rx_bps, tx_bps))

        for name, (is_up, speed_mbps, kind, master, rx_bps, tx_bps, rx_total, tx_total) in parsed_meta.items():
            if name.startswith("veth") or name.startswith("vnet"):
                continue

            # If this is a Linux host bridge (like br0) with physical slave(s) (like enp1s0),
            # report effective bridge throughput as max(br0 self, sum(physical slaves)) so L2-forwarded
            # VM/container traffic crossing br0 is accurately reflected on br0!
            eff_rx_bps = rx_bps
            eff_tx_bps = tx_bps
            if kind == "bridge" and name in bridge_slaves_rates:
                slaves_rx = sum(r for r, _ in bridge_slaves_rates[name])
                slaves_tx = sum(t for _, t in bridge_slaves_rates[name])
                eff_rx_bps = max(rx_bps, slaves_rx)
                eff_tx_bps = max(tx_bps, slaves_tx)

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

            if kind == "docker":
                docker_bridge_rx_bps += eff_rx_bps
                docker_bridge_tx_bps += eff_tx_bps
                docker_bridge_rx_total += rx_total
                docker_bridge_tx_total += tx_total
            elif kind == "bridge":
                host_rx_bps += eff_rx_bps
                host_tx_bps += eff_tx_bps
            elif kind == "physical":
                # Avoid double-counting a physical NIC already rolled into its master bridge (e.g. br0)
                if not master or master not in parsed_meta:
                    host_rx_bps += eff_rx_bps
                    host_tx_bps += eff_tx_bps
            elif kind == "kvm":
                host_rx_bps += eff_rx_bps
                host_tx_bps += eff_tx_bps

            interfaces.append(
                NetworkInterfaceStats(
                    name=name,
                    kind=kind,
                    master=master,
                    is_up=is_up,
                    speed_mbps=speed_mbps,
                    rx_bytes_per_sec=round(eff_rx_bps, 1),
                    tx_bytes_per_sec=round(eff_tx_bps, 1),
                    rx_total_bytes=rx_total,
                    tx_total_bytes=tx_total,
                    history=list(self._history[name]),
                )
            )

        # Aggregate Docker container network traffic (prefer veth* which captures ALL container + inter-container traffic)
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

        # Total bandwidth = Host/Bridges (br0, physical NICs, KVM) + Docker Containers traffic
        total_rx_bps = host_rx_bps + containers_rx_bps
        total_tx_bps = host_tx_bps + containers_tx_bps

        # Sort interfaces cleanly: bridges (br0) & physical first, then containers, docker, kvm
        order = {"bridge": 0, "physical": 1, "containers": 2, "docker": 3, "kvm": 4, "other": 5}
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
            containers_rx_bytes_per_sec=round(containers_rx_bps, 1),
            containers_tx_bytes_per_sec=round(containers_tx_bps, 1),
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

        return HostSummary(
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
