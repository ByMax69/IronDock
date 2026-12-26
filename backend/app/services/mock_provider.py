"""Realistic stateful mock provider for demonstration, development and CI tests."""

from __future__ import annotations

import math
import random
import time
from collections import deque
from datetime import datetime, timezone

from app.models.schemas import (
    ContainerInfo,
    ContainerPort,
    FilesystemUsage,
    HostSummary,
    NetworkInterfaceStats,
    NetworkSample,
    NetworkSnapshot,
    ResourceCounters,
    SmartDiskInfo,
    SmartResponse,
    VmConsoleCapabilities,
    VmInfo,
    VmSnapshotInfo,
)


class MockInfrastructureState:
    """Stateful in-memory simulator for host, SMART, libvirt VMs and Docker containers."""

    def __init__(self, history_points: int = 60) -> None:
        self._start_time = time.time() - 86400 * 14 - 7342
        self._tick = 0
        self._history_points = history_points
        self._net_history: dict[str, deque[NetworkSample]] = {
            "all": deque(maxlen=history_points),
            "br0": deque(maxlen=history_points),
            "eno1": deque(maxlen=history_points),
            "virbr0": deque(maxlen=history_points),
            "docker0": deque(maxlen=history_points),
            "containers": deque(maxlen=history_points),
        }
        self._rx_totals = {
            "br0": 912_412_340_120,
            "eno1": 892_412_340_120,
            "virbr0": 148_219_500_000,
            "docker0": 64_120_880_000,
            "containers": 88_450_120_000,
        }
        self._tx_totals = {
            "br0": 561_982_110_400,
            "eno1": 541_982_110_400,
            "virbr0": 95_402_100_000,
            "docker0": 42_910_320_000,
            "containers": 61_300_440_000,
        }

        self.vms: dict[str, VmInfo] = {
            "a4f8c2d0-1b3e-4e9a-9c71-001122334401": VmInfo(
                id="a4f8c2d0-1b3e-4e9a-9c71-001122334401",
                name="rhel9-prod-app01",
                status="UP",
                raw_state="running",
                vcpus=4,
                memory_mb=8192,
                memory_used_mb=5340,
                cpu_percent=18.6,
                ip_addresses=["192.168.122.41"],
                autostart=True,
                os_variant="Red Hat Enterprise Linux 9.4",
                tags=["prod", "web", "app"],
                console=VmConsoleCapabilities(
                    vnc_available=True,
                    spice_available=False,
                    serial_available=True,
                    vnc_port=5901,
                    vnc_host="127.0.0.1",
                ),
            ),
            "a4f8c2d0-1b3e-4e9a-9c71-001122334402": VmInfo(
                id="a4f8c2d0-1b3e-4e9a-9c71-001122334402",
                name="debian12-db-primary",
                status="UP",
                raw_state="running",
                vcpus=8,
                memory_mb=16384,
                memory_used_mb=12480,
                cpu_percent=34.2,
                ip_addresses=["192.168.122.52"],
                autostart=True,
                os_variant="Debian 12 Bookworm",
                tags=["prod", "database", "postgresql"],
                console=VmConsoleCapabilities(
                    vnc_available=True,
                    spice_available=True,
                    serial_available=True,
                    vnc_index=0,
                    vnc_port=5902,
                    vnc_host="127.0.0.1",
                    spice_index=1,
                    spice_port=5903,
                    spice_host="127.0.0.1",
                ),
            ),
            "a4f8c2d0-1b3e-4e9a-9c71-001122334403": VmInfo(
                id="a4f8c2d0-1b3e-4e9a-9c71-001122334403",
                name="ubuntu24-staging-ci",
                status="DOWN",
                raw_state="shutoff",
                vcpus=4,
                memory_mb=8192,
                memory_used_mb=0,
                cpu_percent=0.0,
                ip_addresses=[],
                autostart=False,
                os_variant="Ubuntu 24.04 LTS",
                tags=["staging", "runner", "ci"],
                console=VmConsoleCapabilities(
                    vnc_available=True,
                    spice_available=False,
                    serial_available=True,
                    vnc_port=None,
                    vnc_host="127.0.0.1",
                ),
            ),
            "a4f8c2d0-1b3e-4e9a-9c71-001122334404": VmInfo(
                id="a4f8c2d0-1b3e-4e9a-9c71-001122334404",
                name="fedora41-lab-sandbox",
                status="UP",
                raw_state="running",
                vcpus=2,
                memory_mb=4096,
                memory_used_mb=1890,
                cpu_percent=6.4,
                ip_addresses=["192.168.122.88"],
                autostart=False,
                os_variant="Fedora Server 41",
                tags=["lab", "sandbox"],
                console=VmConsoleCapabilities(
                    vnc_available=True,
                    spice_available=False,
                    serial_available=True,
                    vnc_port=5904,
                    vnc_host="127.0.0.1",
                ),
            ),
        }

        self.vm_snapshots: dict[str, list[VmSnapshotInfo]] = {
            "a4f8c2d0-1b3e-4e9a-9c71-001122334401": [
                VmSnapshotInfo(
                    name="pre-upgrade-rhel94",
                    description="Avant mise à jour noyau 5.14 et paquets sécurité",
                    created_at="2026-12-18T09:15:00+00:00",
                    state="running",
                    parent=None,
                    is_current=False,
                ),
                VmSnapshotInfo(
                    name="post-upgrade-clean",
                    description="État stable validé après redémarrage",
                    created_at="2026-12-22T14:40:00+00:00",
                    state="running",
                    parent="pre-upgrade-rhel94",
                    is_current=True,
                ),
            ],
            "a4f8c2d0-1b3e-4e9a-9c71-001122334402": [
                VmSnapshotInfo(
                    name="pg16-baseline",
                    description="Snapshot disque avant migration schéma PostgreSQL",
                    created_at="2026-12-21T03:00:00+00:00",
                    state="disk-snapshot",
                    parent=None,
                    is_current=True,
                ),
            ],
        }

        self.containers: dict[str, ContainerInfo] = {
            "c10a9f4b218e99d1000000000000000000000000000000000000000000000001": ContainerInfo(
                id="c10a9f4b218e99d1000000000000000000000000000000000000000000000001",
                short_id="c10a9f4b218e",
                name="traefik-edge-proxy",
                image="traefik:v3.2",
                status="UP",
                raw_state="running",
                state_detail="Up 14 days (healthy)",
                created_at="2026-12-09T08:15:00Z",
                ports=[
                    ContainerPort(private_port=80, public_port=80, protocol="tcp", host_ip="0.0.0.0"),
                    ContainerPort(private_port=443, public_port=443, protocol="tcp", host_ip="0.0.0.0"),
                ],
                cpu_percent=2.4,
                mem_used_bytes=92 * 1024 * 1024,
                mem_limit_bytes=512 * 1024 * 1024,
                labels={
                    "com.irondock.tier": "ingress",
                    "env": "prod",
                    "traefik.enable": "true",
                    "traefik.http.routers.traefik.rule": "Host(`traefik.homelab.local`)",
                    "traefik.http.routers.traefik.entrypoints": "websecure",
                    "traefik.http.routers.traefik.tls": "true",
                },
                tags=["ingress", "prod", "v3.2"],
                traefik_urls=["https://traefik.homelab.local"],
            ),
            "d42e77ab883c11f2000000000000000000000000000000000000000000000002": ContainerInfo(
                id="d42e77ab883c11f2000000000000000000000000000000000000000000000002",
                short_id="d42e77ab883c",
                name="prometheus-metrics",
                image="prom/prometheus:v2.55.1",
                status="UP",
                raw_state="running",
                state_detail="Up 14 days",
                created_at="2026-12-09T08:16:12Z",
                ports=[ContainerPort(private_port=9090, public_port=9090, protocol="tcp", host_ip="127.0.0.1")],
                cpu_percent=5.8,
                mem_used_bytes=428 * 1024 * 1024,
                mem_limit_bytes=2 * 1024 * 1024 * 1024,
                labels={
                    "com.irondock.tier": "observability",
                    "env": "prod",
                    "traefik.enable": "true",
                    "traefik.http.routers.prom.rule": "Host(`prometheus.homelab.local`)",
                    "traefik.http.routers.prom.entrypoints": "websecure",
                    "traefik.http.routers.prom.tls.certresolver": "letsencrypt",
                },
                tags=["observability", "metrics", "v2.55.1"],
                traefik_urls=["https://prometheus.homelab.local"],
            ),
            "e89b12cd440a77e3000000000000000000000000000000000000000000000003": ContainerInfo(
                id="e89b12cd440a77e3000000000000000000000000000000000000000000000003",
                short_id="e89b12cd440a",
                name="redis-session-cache",
                image="redis:7.4-alpine",
                status="UP",
                raw_state="running",
                state_detail="Up 6 days (healthy)",
                created_at="2026-12-17T11:40:00Z",
                ports=[ContainerPort(private_port=6379, public_port=6379, protocol="tcp", host_ip="127.0.0.1")],
                cpu_percent=1.1,
                mem_used_bytes=64 * 1024 * 1024,
                mem_limit_bytes=512 * 1024 * 1024,
                labels={"com.irondock.tier": "cache", "env": "prod"},
                tags=["cache", "redis", "7.4-alpine"],
            ),
            "f51c88ea991b22d4000000000000000000000000000000000000000000000004": ContainerInfo(
                id="f51c88ea991b22d4000000000000000000000000000000000000000000000004",
                short_id="f51c88ea991b",
                name="backup-restic-worker",
                image="restic/restic:0.17.3",
                status="DOWN",
                raw_state="exited",
                state_detail="Exited (0) 3 hours ago",
                created_at="2026-12-20T02:00:00Z",
                ports=[],
                cpu_percent=0.0,
                mem_used_bytes=0,
                mem_limit_bytes=1024 * 1024 * 1024,
                labels={"com.irondock.tier": "backup", "env": "ops"},
                tags=["backup", "ops", "0.17.3"],
            ),
            "a90d33fc112e55b5000000000000000000000000000000000000000000000005": ContainerInfo(
                id="a90d33fc112e55b5000000000000000000000000000000000000000000000005",
                short_id="a90d33fc112e",
                name="grafana-dashboards",
                image="grafana/grafana-oss:11.4.0",
                status="UP",
                raw_state="running",
                state_detail="Up 14 days",
                created_at="2026-12-09T08:17:05Z",
                ports=[ContainerPort(private_port=3000, public_port=3000, protocol="tcp", host_ip="127.0.0.1")],
                cpu_percent=3.2,
                mem_used_bytes=214 * 1024 * 1024,
                mem_limit_bytes=1024 * 1024 * 1024,
                labels={
                    "com.irondock.tier": "observability",
                    "env": "prod",
                    "traefik.enable": "true",
                    "traefik.http.routers.grafana.rule": "Host(`grafana.homelab.local`)",
                    "traefik.http.routers.grafana.entrypoints": "websecure",
                    "traefik.http.routers.grafana.tls": "true",
                },
                tags=["observability", "ui", "11.4.0"],
                traefik_urls=["https://grafana.homelab.local"],
            ),
        }

        # Pre-seed 20 historical network samples so charts look rich immediately
        now = time.time()
        for i in range(20, 0, -1):
            ts = datetime.fromtimestamp(now - i * 2, tz=timezone.utc).isoformat()
            self._append_network_sample(ts, step=i)

    def _append_network_sample(self, ts: str, step: int | None = None) -> tuple[float, float, dict[str, tuple[float, float]]]:
        t = step if step is not None else self._tick
        eno1_rx = max(250_000.0, 14_500_000 + 6_200_000 * math.sin(t / 4.2) + random.uniform(-1_200_000, 1_800_000))
        eno1_tx = max(120_000.0, 8_200_000 + 3_900_000 * math.cos(t / 3.5) + random.uniform(-900_000, 1_100_000))
        br0_rx = max(280_000.0, eno1_rx * 1.04)
        br0_tx = max(140_000.0, eno1_tx * 1.04)
        virbr_rx = max(50_000.0, 4_100_000 + 1_600_000 * math.sin(t / 2.8) + random.uniform(-400_000, 500_000))
        virbr_tx = max(50_000.0, 3_200_000 + 1_400_000 * math.cos(t / 3.1) + random.uniform(-300_000, 450_000))
        docker_rx = max(20_000.0, 1_900_000 + 800_000 * math.sin(t / 5.0) + random.uniform(-200_000, 300_000))
        docker_tx = max(20_000.0, 1_450_000 + 650_000 * math.cos(t / 4.6) + random.uniform(-180_000, 260_000))
        containers_rx = round(docker_rx * 1.45, 1)
        containers_tx = round(docker_tx * 1.42, 1)

        per_nic = {
            "br0": (round(br0_rx, 1), round(br0_tx, 1)),
            "eno1": (round(eno1_rx, 1), round(eno1_tx, 1)),
            "virbr0": (round(virbr_rx, 1), round(virbr_tx, 1)),
            "docker0": (round(docker_rx, 1), round(docker_tx, 1)),
            "containers": (containers_rx, containers_tx),
        }
        for name, (rx, tx) in per_nic.items():
            self._rx_totals[name] += int(rx * 2)
            self._tx_totals[name] += int(tx * 2)
            self._net_history[name].append(NetworkSample(timestamp=ts, rx_bytes_per_sec=rx, tx_bytes_per_sec=tx))

        # br0 carries host + VM + container traffic (no double-counting!)
        total_rx = round(br0_rx, 1)
        total_tx = round(br0_tx, 1)
        self._net_history["all"].append(NetworkSample(timestamp=ts, rx_bytes_per_sec=total_rx, tx_bytes_per_sec=total_tx))
        return total_rx, total_tx, per_nic

    def get_network_snapshot(self) -> NetworkSnapshot:
        self._tick += 1
        now_iso = datetime.now(timezone.utc).isoformat()
        total_rx, total_tx, per_nic = self._append_network_sample(now_iso)
        speeds = {"br0": 10000, "eno1": 10000, "virbr0": 10000, "docker0": 10000, "containers": None}
        kinds = {"br0": "bridge", "eno1": "physical", "virbr0": "kvm", "docker0": "docker", "containers": "containers"}
        masters = {"br0": None, "eno1": "br0", "virbr0": None, "docker0": None, "containers": None}
        interfaces = [
            NetworkInterfaceStats(
                name=name,
                kind=kinds[name],  # type: ignore[arg-type]
                master=masters[name],
                is_up=True,
                speed_mbps=speeds[name],
                rx_bytes_per_sec=rx,
                tx_bytes_per_sec=tx,
                rx_total_bytes=self._rx_totals[name],
                tx_total_bytes=self._tx_totals[name],
                history=list(self._net_history[name]),
            )
            for name, (rx, tx) in per_nic.items()
        ]
        c_rx, c_tx = per_nic["containers"]
        return NetworkSnapshot(
            collected_at=now_iso,
            total_rx_bytes_per_sec=total_rx,
            total_tx_bytes_per_sec=total_tx,
            total_rx_bytes=self._rx_totals["br0"],
            total_tx_bytes=self._tx_totals["br0"],
            total_interfaces=["br0"],
            containers_rx_bytes_per_sec=c_rx,
            containers_tx_bytes_per_sec=c_tx,
            total_history=list(self._net_history["all"]),
            interfaces=interfaces,
        )

    def get_host_summary(self) -> HostSummary:
        now = time.time()
        cpu_pct = round(max(4.0, min(96.0, 28.5 + 9.0 * math.sin(self._tick / 6.0) + random.uniform(-2.5, 2.5))), 1)
        mem_total = 64 * 1024 * 1024 * 1024
        mem_used = int(mem_total * (0.54 + 0.02 * math.sin(self._tick / 10.0)))
        mem_avail = mem_total - mem_used
        vms = list(self.vms.values())
        containers = list(self.containers.values())
        return HostSummary(
            hostname="hv-prod-eu01.irondock.local",
            os_name="Rocky Linux 9.4 (Blue Onyx)",
            kernel="5.14.0-427.el9.x86_64",
            uptime_seconds=int(now - self._start_time),
            collected_at=datetime.now(timezone.utc).isoformat(),
            cpu_percent=cpu_pct,
            cpu_cores=16,
            load_avg=[round(cpu_pct / 10.0, 2), round(cpu_pct / 11.2, 2), round(cpu_pct / 12.0, 2)],
            mem_total_bytes=mem_total,
            mem_used_bytes=mem_used,
            mem_available_bytes=mem_avail,
            mem_percent=round(mem_used / mem_total * 100, 1),
            swap_total_bytes=8 * 1024 * 1024 * 1024,
            swap_used_bytes=512 * 1024 * 1024,
            filesystems=[
                FilesystemUsage(
                    mountpoint="/",
                    device="/dev/nvme0n1p2",
                    fstype="xfs",
                    total_bytes=500 * 1024**3,
                    used_bytes=168 * 1024**3,
                    free_bytes=332 * 1024**3,
                    percent=33.6,
                ),
                FilesystemUsage(
                    mountpoint="/var/lib/libvirt/images",
                    device="/dev/nvme1n1p1",
                    fstype="xfs",
                    total_bytes=2000 * 1024**3,
                    used_bytes=1240 * 1024**3,
                    free_bytes=760 * 1024**3,
                    percent=62.0,
                ),
                FilesystemUsage(
                    mountpoint="/var/lib/docker",
                    device="/dev/sda1",
                    fstype="ext4",
                    total_bytes=1000 * 1024**3,
                    used_bytes=410 * 1024**3,
                    free_bytes=590 * 1024**3,
                    percent=41.0,
                ),
            ],
            counters=ResourceCounters(
                vms_total=len(vms),
                vms_up=sum(1 for v in vms if v.status == "UP"),
                vms_down=sum(1 for v in vms if v.status != "UP"),
                containers_total=len(containers),
                containers_up=sum(1 for c in containers if c.status == "UP"),
                containers_down=sum(1 for c in containers if c.status != "UP"),
            ),
        )

    def get_smart_response(self) -> SmartResponse:
        temp_jitter = random.choice([-1, 0, 0, 1])
        return SmartResponse(
            available=True,
            collected_at=datetime.now(timezone.utc).isoformat(),
            disks=[
                SmartDiskInfo(
                    device="/dev/nvme0n1",
                    model="Samsung SSD 990 PRO 2TB",
                    serial="S73WNJ0W104921",
                    protocol="NVMe",
                    capacity_bytes=2000398934016,
                    smart_status="PASSED",
                    temperature_c=41 + temp_jitter,
                    wear_level_pct=4,
                    power_on_hours=3412,
                    reallocated_sectors=0,
                    alert_level="ok",
                    alerts=[],
                ),
                SmartDiskInfo(
                    device="/dev/nvme1n1",
                    model="WD_BLACK SN850X 2TB",
                    serial="WDS200T2X0E-98412",
                    protocol="NVMe",
                    capacity_bytes=2000398934016,
                    smart_status="PASSED",
                    temperature_c=52 + temp_jitter,
                    wear_level_pct=19,
                    power_on_hours=9140,
                    reallocated_sectors=0,
                    alert_level="warning",
                    alerts=["Température élevée (>= 50°C)"],
                ),
                SmartDiskInfo(
                    device="/dev/sda",
                    model="Seagate IronWolf Pro 8TB",
                    serial="ZA188KLP",
                    protocol="SATA",
                    capacity_bytes=8001563222016,
                    smart_status="PASSED",
                    temperature_c=36,
                    wear_level_pct=None,
                    power_on_hours=21480,
                    reallocated_sectors=0,
                    alert_level="ok",
                    alerts=[],
                ),
                SmartDiskInfo(
                    device="/dev/sdb",
                    model="Crucial MX500 1TB SSD",
                    serial="2104E4D88122",
                    protocol="SATA",
                    capacity_bytes=1000204886016,
                    smart_status="PASSED",
                    temperature_c=39,
                    wear_level_pct=78,
                    power_on_hours=34810,
                    reallocated_sectors=2,
                    alert_level="warning",
                    alerts=["Usure SSD élevée (>= 75%)", "2 secteurs réalloués détectés"],
                ),
            ],
        )

    def _find_vm(self, vm_id: str) -> VmInfo | None:
        if vm_id in self.vms:
            return self.vms[vm_id]
        for candidate in self.vms.values():
            if candidate.name == vm_id:
                return candidate
        return None

    def list_vm_snapshots(self, vm_id: str) -> tuple[VmInfo, list[VmSnapshotInfo]]:
        vm = self._find_vm(vm_id)
        if not vm:
            raise KeyError(vm_id)
        return vm, list(self.vm_snapshots.get(vm.id, []))

    def create_vm_snapshot(
        self,
        vm_id: str,
        name: str,
        description: str = "",
        disk_only: bool = False,
    ) -> tuple[VmInfo, VmSnapshotInfo]:
        vm = self._find_vm(vm_id)
        if not vm:
            raise KeyError(vm_id)
        snaps = self.vm_snapshots.setdefault(vm.id, [])
        if any(s.name == name for s in snaps):
            raise ValueError(f"Un snapshot nommé '{name}' existe déjà sur la VM {vm.name}.")
        parent_name = next((s.name for s in snaps if s.is_current), snaps[-1].name if snaps else None)
        for s in snaps:
            s.is_current = False
        snap = VmSnapshotInfo(
            name=name,
            description=description.strip(),
            created_at=datetime.now(timezone.utc).isoformat(),
            state="disk-snapshot" if disk_only else vm.raw_state,
            parent=parent_name,
            is_current=True,
        )
        snaps.append(snap)
        return vm, snap

    def revert_vm_snapshot(self, vm_id: str, snap_name: str) -> VmInfo:
        vm = self._find_vm(vm_id)
        if not vm:
            raise KeyError(vm_id)
        snaps = self.vm_snapshots.get(vm.id, [])
        target = next((s for s in snaps if s.name == snap_name), None)
        if target is None:
            raise LookupError(snap_name)
        for s in snaps:
            s.is_current = s.name == snap_name
        if target.state == "shutoff":
            vm.status = "DOWN"
            vm.raw_state = "shutoff"
            vm.cpu_percent = 0.0
            vm.memory_used_mb = 0
        elif target.state == "running":
            vm.status = "UP"
            vm.raw_state = "running"
            if vm.memory_used_mb == 0:
                vm.memory_used_mb = int(vm.memory_mb * 0.45)
        return vm

    def delete_vm_snapshot(self, vm_id: str, snap_name: str, delete_children: bool = False) -> VmInfo:
        vm = self._find_vm(vm_id)
        if not vm:
            raise KeyError(vm_id)
        snaps = self.vm_snapshots.get(vm.id, [])
        target = next((s for s in snaps if s.name == snap_name), None)
        if target is None:
            raise LookupError(snap_name)
        to_remove = {snap_name}
        if delete_children:
            changed = True
            while changed:
                changed = False
                for s in snaps:
                    if s.parent in to_remove and s.name not in to_remove:
                        to_remove.add(s.name)
                        changed = True
        else:
            for s in snaps:
                if s.parent == snap_name:
                    s.parent = target.parent
        remaining = [s for s in snaps if s.name not in to_remove]
        if target.is_current and remaining:
            fallback = next((s for s in remaining if s.name == target.parent), remaining[-1])
            fallback.is_current = True
        self.vm_snapshots[vm.id] = remaining
        return vm

    def perform_vm_action(self, vm_id: str, action: str) -> VmInfo:
        vm = self.vms.get(vm_id)
        if not vm:
            raise KeyError(vm_id)
        if action == "start":
            vm.status = "UP"
            vm.raw_state = "running"
            vm.memory_used_mb = int(vm.memory_mb * 0.48)
            vm.cpu_percent = round(random.uniform(5.0, 22.0), 1)
            if not vm.ip_addresses:
                vm.ip_addresses = [f"192.168.122.{random.randint(60, 190)}"]
            if vm.console.vnc_port is None:
                vm.console.vnc_port = 5903
        elif action in {"shutdown", "destroy"}:
            vm.status = "DOWN"
            vm.raw_state = "shutoff"
            vm.memory_used_mb = 0
            vm.cpu_percent = 0.0
            vm.ip_addresses = []
        elif action in {"reboot", "reset"}:
            vm.status = "UP"
            vm.raw_state = "running"
            vm.cpu_percent = round(random.uniform(12.0, 35.0), 1)
        return vm

    def perform_container_action(self, container_id: str, action: str) -> ContainerInfo:
        container = self._find_container(container_id)
        if not container:
            raise KeyError(container_id)
        if action == "start":
            container.status = "UP"
            container.raw_state = "running"
            container.state_detail = "Up Less than a minute"
            container.cpu_percent = round(random.uniform(0.5, 4.5), 1)
            container.mem_used_bytes = random.randint(48, 220) * 1024 * 1024
        elif action == "stop":
            container.status = "DOWN"
            container.raw_state = "exited"
            container.state_detail = "Exited (0) just now"
            container.cpu_percent = 0.0
            container.mem_used_bytes = 0
        elif action == "restart":
            container.status = "UP"
            container.raw_state = "running"
            container.state_detail = "Up Less than a minute (restarted)"
            container.cpu_percent = round(random.uniform(1.0, 6.0), 1)
        return container

    def _find_container(self, container_id: str) -> ContainerInfo | None:
        if container_id in self.containers:
            return self.containers[container_id]
        for c in self.containers.values():
            if c.short_id == container_id or c.name == container_id:
                return c
        return None

    def get_container_logs(self, container_id: str, tail: int = 100) -> tuple[ContainerInfo, list[str]]:
        container = self._find_container(container_id)
        if not container:
            raise KeyError(container_id)
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        lines = [
            f"{now} [INFO] Starting {container.name} ({container.image})",
            f"{now} [INFO] Configuration loaded from /etc/{container.name.split('-')[0]}/config.yml",
            f"{now} [INFO] Healthcheck listener ready (status={container.status})",
            f"{now} [INFO] Connected to internal overlay network docker0",
            f"{now} [INFO] Metrics endpoint active, processing steady workload",
        ]
        return container, lines[-tail:]
