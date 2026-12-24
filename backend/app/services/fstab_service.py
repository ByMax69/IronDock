"""Host /etc/fstab & real block-device (/dev/sd*, nvme*, vd*, mapper) mount monitoring."""

from __future__ import annotations

import os
import re
from datetime import datetime, timezone
from pathlib import Path

from app.core.config import Settings
from app.models.schemas import FstabMountInfo, FstabMountsResponse, MountHealthStatus

REAL_BLOCK_DEV_RE = re.compile(r"^/dev/(sd[a-z]+\d*|nvme\d+n\d+(p\d+)?|hd[a-z]+\d*|vd[a-z]+\d*|mmcblk\d+(p\d+)?|md\d+|mapper/.+|disk/.+)")
IGNORED_FSTAB_TYPES = {"swap", "sw", "proc", "sysfs", "devpts", "tmpfs", "devtmpfs", "cgroup", "cgroup2", "none"}


def parse_fstab_text(text: str) -> list[dict[str, str]]:
    """Parse /etc/fstab lines into structured mount entries (skipping comments and swap/pseudo-FS)."""
    entries: list[dict[str, str]] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 4:
            continue
        spec, mountpoint, fstype, options = parts[0], parts[1], parts[2], parts[3]
        if fstype.lower() in IGNORED_FSTAB_TYPES or mountpoint.lower() in {"none", "swap"}:
            continue
        # Decode octal escape for spaces in fstab (\040)
        mountpoint = mountpoint.replace("\\040", " ")
        entries.append(
            {
                "spec": spec,
                "mountpoint": mountpoint,
                "fstype": fstype,
                "options": options,
            }
        )
    return entries


def parse_proc_mounts_text(text: str) -> dict[str, dict[str, str]]:
    """Parse /proc/mounts keyed by mountpoint, preferring real /dev/* devices over rootfs."""
    mounts: dict[str, dict[str, str]] = {}
    for raw in text.splitlines():
        parts = raw.split()
        if len(parts) < 4:
            continue
        device, mountpoint, fstype, options = parts[0], parts[1].replace("\\040", " "), parts[2], parts[3]
        if fstype in IGNORED_FSTAB_TYPES and device != "rootfs":
            continue
        existing = mounts.get(mountpoint)
        # Prefer concrete /dev/* entry over generic `rootfs` or `overlay`
        if existing is None or (not existing["device"].startswith("/dev/") and device.startswith("/dev/")):
            mounts[mountpoint] = {
                "device": device,
                "mountpoint": mountpoint,
                "fstype": fstype,
                "options": options,
            }
    return mounts


def _statvfs_for_mountpoint(mountpoint: str, host_root: Path | None) -> tuple[int, int, int, float] | None:
    """Compute disk usage (total, used, free, percent) for a host mountpoint."""
    candidates: list[Path] = []
    if host_root and host_root.exists():
        rel = mountpoint.lstrip("/")
        candidates.append(host_root / rel if rel else host_root)
    candidates.append(Path(mountpoint))

    for target in candidates:
        try:
            if not target.exists():
                continue
            st = os.statvfs(str(target))
            total = st.f_blocks * st.f_frsize
            if total <= 0:
                continue
            free = st.f_bavail * st.f_frsize
            used = (st.f_blocks - st.f_bfree) * st.f_frsize
            percent = round((used / total) * 100.0, 1)
            return int(total), int(used), int(free), percent
        except OSError:
            continue
    return None


def _evaluate_mount(
    *,
    mountpoint: str,
    fstab_spec: str,
    device: str,
    fstype: str,
    fstab_options: str,
    mount_options: str,
    in_fstab: bool,
    is_mounted: bool,
    usage: tuple[int, int, int, float] | None,
) -> FstabMountInfo:
    opt_set = {o.strip() for o in mount_options.split(",") if o.strip()}
    fstab_opt_set = {o.strip() for o in fstab_options.split(",") if o.strip()}
    read_only = "ro" in opt_set
    expected_ro = "ro" in fstab_opt_set
    noauto = "noauto" in fstab_opt_set

    alerts: list[str] = []
    status: MountHealthStatus = "OK"

    if not is_mounted:
        if noauto:
            status = "WARNING"
            alerts.append("Déclaré en noauto dans /etc/fstab (actuellement non monté)")
        else:
            status = "UNMOUNTED"
            alerts.append("Point de montage déclaré dans /etc/fstab mais NON monté !")
    else:
        if read_only and not expected_ro:
            status = "CRITICAL"
            alerts.append("Monté en lecture seule (ro) — vérifiez dmesg / fsck")

    total_b = used_b = free_b = None
    pct: float | None = None
    if usage is not None:
        total_b, used_b, free_b, pct = usage
        if pct >= 90.0:
            alerts.append(f"Espace disque critique ({pct}% >= 90%)")
            if status != "UNMOUNTED":
                status = "CRITICAL"
        elif pct >= 80.0:
            alerts.append(f"Espace disque élevé ({pct}% >= 80%)")
            if status == "OK":
                status = "WARNING"

    return FstabMountInfo(
        mountpoint=mountpoint,
        fstab_spec=fstab_spec,
        device=device,
        fstype=fstype,
        fstab_options=fstab_options,
        mount_options=mount_options,
        in_fstab=in_fstab,
        is_mounted=is_mounted,
        read_only=read_only,
        status=status,
        total_bytes=total_b,
        used_bytes=used_b,
        free_bytes=free_b,
        percent=pct,
        alerts=alerts,
    )


class FstabMountService:
    """Monitors host /etc/fstab entries and mounted physical block devices (/dev/sd*, /dev/nvme*, /)."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def _find_fstab_path(self) -> Path | None:
        for candidate in (Path(self.settings.host_fstab), Path("/etc/fstab")):
            if candidate.exists() and candidate.is_file():
                return candidate
        return None

    def _find_proc_mounts(self) -> Path | None:
        for candidate in (Path(self.settings.host_proc) / "mounts", Path("/proc/mounts")):
            if candidate.exists() and candidate.is_file():
                return candidate
        return None

    def _mock_mounts(self) -> FstabMountsResponse:
        now = datetime.now(timezone.utc).isoformat()
        items = [
            _evaluate_mount(
                mountpoint="/",
                fstab_spec="UUID=8f91c2a0-4b21-4d1e-9a10-001122334455",
                device="/dev/nvme0n1p2",
                fstype="xfs",
                fstab_options="defaults,noatime",
                mount_options="rw,noatime,attr2,inode64",
                in_fstab=True,
                is_mounted=True,
                usage=(500 * 1024**3, 168 * 1024**3, 332 * 1024**3, 33.6),
            ),
            _evaluate_mount(
                mountpoint="/boot/efi",
                fstab_spec="UUID=A1B2-C3D4",
                device="/dev/nvme0n1p1",
                fstype="vfat",
                fstab_options="umask=0077",
                mount_options="rw,relatime,fmask=0077,dmask=0077",
                in_fstab=True,
                is_mounted=True,
                usage=(512 * 1024**2, 24 * 1024**2, 488 * 1024**2, 4.7),
            ),
            _evaluate_mount(
                mountpoint="/var/lib/libvirt/images",
                fstab_spec="/dev/nvme1n1p1",
                device="/dev/nvme1n1p1",
                fstype="xfs",
                fstab_options="defaults,noatime",
                mount_options="rw,noatime",
                in_fstab=True,
                is_mounted=True,
                usage=(2000 * 1024**3, 1240 * 1024**3, 760 * 1024**3, 62.0),
            ),
            _evaluate_mount(
                mountpoint="/mnt/hdd-docker",
                fstab_spec="/dev/sda1",
                device="/dev/sda1",
                fstype="ext4",
                fstab_options="defaults,nofail",
                mount_options="rw,relatime",
                in_fstab=True,
                is_mounted=True,
                usage=(4000 * 1024**3, 3360 * 1024**3, 640 * 1024**3, 84.0),
            ),
            _evaluate_mount(
                mountpoint="/mnt/hdd-backup",
                fstab_spec="/dev/sdb1",
                device="/dev/sdb1",
                fstype="ext4",
                fstab_options="defaults",
                mount_options="rw,relatime",
                in_fstab=True,
                is_mounted=True,
                usage=(8000 * 1024**3, 2940 * 1024**3, 5060 * 1024**3, 36.8),
            ),
        ]
        return FstabMountsResponse(
            collected_at=now,
            fstab_path="/etc/fstab (mock)",
            fstab_available=True,
            total=len(items),
            mounted=sum(1 for i in items if i.is_mounted),
            unmounted=sum(1 for i in items if not i.is_mounted),
            alerts_count=sum(1 for i in items if i.status != "OK"),
            items=items,
        )

    def collect_mounts(self) -> FstabMountsResponse:
        if self.settings.mock_mode:
            return self._mock_mounts()

        now = datetime.now(timezone.utc).isoformat()
        fstab_path = self._find_fstab_path()
        proc_mounts_path = self._find_proc_mounts()
        host_root = Path(self.settings.host_root_mount)

        fstab_entries: list[dict[str, str]] = []
        if fstab_path:
            try:
                fstab_entries = parse_fstab_text(fstab_path.read_text(encoding="utf-8", errors="ignore"))
            except OSError:
                fstab_entries = []

        active_mounts: dict[str, dict[str, str]] = {}
        if proc_mounts_path:
            try:
                active_mounts = parse_proc_mounts_text(proc_mounts_path.read_text(encoding="utf-8", errors="ignore"))
            except OSError:
                active_mounts = {}

        items: list[FstabMountInfo] = []
        seen_mountpoints: set[str] = set()

        # 1. All entries declared in /etc/fstab
        for entry in fstab_entries:
            mp = entry["mountpoint"]
            seen_mountpoints.add(mp)
            active = active_mounts.get(mp)
            is_mounted = active is not None
            resolved_dev = active["device"] if active else entry["spec"]
            active_fstype = active["fstype"] if active else entry["fstype"]
            active_opts = active["options"] if active else ""
            usage = _statvfs_for_mountpoint(mp, host_root) if is_mounted else None
            items.append(
                _evaluate_mount(
                    mountpoint=mp,
                    fstab_spec=entry["spec"],
                    device=resolved_dev,
                    fstype=active_fstype,
                    fstab_options=entry["options"],
                    mount_options=active_opts,
                    in_fstab=True,
                    is_mounted=is_mounted,
                    usage=usage,
                )
            )

        # 2. Additional mounted physical block devices (/dev/sda1, /dev/sdb1, /dev/nvme*, /dev/vda1...) not in fstab
        for mp, active in sorted(active_mounts.items()):
            if mp in seen_mountpoints:
                continue
            dev = active["device"]
            if not REAL_BLOCK_DEV_RE.match(dev):
                continue
            # Ignore internal container bind mounts like /etc/hosts or /host/root
            if mp.startswith(("/host/", "/etc/", "/var/lib/docker/overlay2")):
                continue
            seen_mountpoints.add(mp)
            usage = _statvfs_for_mountpoint(mp, host_root)
            items.append(
                _evaluate_mount(
                    mountpoint=mp,
                    fstab_spec=dev,
                    device=dev,
                    fstype=active["fstype"],
                    fstab_options="",
                    mount_options=active["options"],
                    in_fstab=False,
                    is_mounted=True,
                    usage=usage,
                )
            )

        # Sort: unmounted/critical first, then `/`, then alphabetical
        priority = {"UNMOUNTED": 0, "CRITICAL": 1, "WARNING": 2, "OK": 3}
        items.sort(key=lambda x: (priority.get(x.status, 9), 0 if x.mountpoint == "/" else 1, x.mountpoint))

        return FstabMountsResponse(
            collected_at=now,
            fstab_path=str(fstab_path) if fstab_path else self.settings.host_fstab,
            fstab_available=fstab_path is not None,
            total=len(items),
            mounted=sum(1 for i in items if i.is_mounted),
            unmounted=sum(1 for i in items if not i.is_mounted),
            alerts_count=sum(1 for i in items if i.status != "OK"),
            items=items,
        )
