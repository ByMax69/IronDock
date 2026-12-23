"""Host CPU, RAM, filesystem and real-time RX/TX network metrics collector."""

from __future__ import annotations

import os
import platform
import socket
import time
from collections import deque
from datetime import datetime, timezone
from pathlib import Path

import psutil

from app.core.config import Settings
from app.models.schemas import (
    FilesystemUsage,
    HostSummary,
    NetworkInterfaceStats,
    NetworkSample,
    NetworkSnapshot,
    ResourceCounters,
)
from app.services.mock_provider import MockInfrastructureState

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


class HostMetricsService:
    """Collects Linux host telemetry with support for mounted /host/proc and /host/sys."""

    def __init__(self, settings: Settings, mock_state: MockInfrastructureState | None = None) -> None:
        self.settings = settings
        self.mock_state = mock_state
        self._last_net_ts: float | None = None
        self._last_net_counters: dict[str, tuple[int, int]] = {}
        self._history: dict[str, deque[NetworkSample]] = {
            "all": deque(maxlen=settings.network_history_points)
        }
        # Prime psutil cpu_percent so subsequent reads are non-blocking
        try:
            psutil.cpu_percent(interval=None)
        except Exception:
            pass

    def _proc_path(self, rel: str) -> Path | None:
        host_candidate = Path(self.settings.host_proc) / rel
        if host_candidate.exists():
            return host_candidate
        local_candidate = Path("/proc") / rel
        if local_candidate.exists():
            return local_candidate
        return None

    def _read_proc_net_dev(self) -> dict[str, tuple[int, int]] | None:
        path = self._proc_path("net/dev")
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

    def _read_iface_state(self, iface: str) -> tuple[bool, int | None]:
        for root in (Path(self.settings.host_sys), Path("/sys")):
            oper = root / "class/net" / iface / "operstate"
            if oper.exists():
                try:
                    state = oper.read_text(encoding="utf-8").strip().lower()
                    is_up = state in {"up", "unknown"}
                    speed_file = root / "class/net" / iface / "speed"
                    speed_mbps: int | None = None
                    if speed_file.exists():
                        try:
                            val = int(speed_file.read_text(encoding="utf-8").strip())
                            if val > 0:
                                speed_mbps = val
                        except (OSError, ValueError):
                            pass
                    return is_up, speed_mbps
                except OSError:
                    pass
        return True, None

    def collect_network(self) -> NetworkSnapshot:
        if self.settings.mock_mode and self.mock_state:
            return self.mock_state.get_network_snapshot()

        now = time.monotonic()
        now_iso = datetime.now(timezone.utc).isoformat()
        raw = self._read_proc_net_dev()
        if raw is None:
            ps_net = psutil.net_io_counters(pernic=True)
            raw = {name: (stats.bytes_recv, stats.bytes_sent) for name, stats in ps_net.items()}

        dt = (now - self._last_net_ts) if self._last_net_ts is not None else 0.0
        interfaces: list[NetworkInterfaceStats] = []
        total_rx_bps = 0.0
        total_tx_bps = 0.0

        for name, (rx_total, tx_total) in sorted(raw.items()):
            if name == "lo" or name.startswith("veth"):
                continue
            prev = self._last_net_counters.get(name)
            if prev is not None and dt > 0.05:
                rx_bps = max(0.0, (rx_total - prev[0]) / dt)
                tx_bps = max(0.0, (tx_total - prev[1]) / dt)
            else:
                rx_bps = 0.0
                tx_bps = 0.0

            if name not in self._history:
                self._history[name] = deque(maxlen=self.settings.network_history_points)
            self._history[name].append(
                NetworkSample(
                    timestamp=now_iso,
                    rx_bytes_per_sec=round(rx_bps, 1),
                    tx_bytes_per_sec=round(tx_bps, 1),
                )
            )
            total_rx_bps += rx_bps
            total_tx_bps += tx_bps
            is_up, speed_mbps = self._read_iface_state(name)
            interfaces.append(
                NetworkInterfaceStats(
                    name=name,
                    is_up=is_up,
                    speed_mbps=speed_mbps,
                    rx_bytes_per_sec=round(rx_bps, 1),
                    tx_bytes_per_sec=round(tx_bps, 1),
                    rx_total_bytes=rx_total,
                    tx_total_bytes=tx_total,
                    history=list(self._history[name]),
                )
            )

        self._last_net_ts = now
        self._last_net_counters = raw
        self._history["all"].append(
            NetworkSample(
                timestamp=now_iso,
                rx_bytes_per_sec=round(total_rx_bps, 1),
                tx_bytes_per_sec=round(total_tx_bps, 1),
            )
        )

        return NetworkSnapshot(
            collected_at=now_iso,
            total_rx_bytes_per_sec=round(total_rx_bps, 1),
            total_tx_bytes_per_sec=round(total_tx_bps, 1),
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
