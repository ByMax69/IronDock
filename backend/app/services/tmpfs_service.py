"""RAM disk (tmpfs) creation, inspection and safe unmounting service."""

from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
from pathlib import Path

import psutil
from fastapi import HTTPException, status

from app.core.config import Settings
from app.models.schemas import TmpfsCreateRequest, TmpfsListResponse, TmpfsMountInfo

logger = logging.getLogger("irondock.tmpfs")

NAME_REGEX = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$")


class TmpfsService:
    """Safely creates and removes RAM-backed tmpfs mounts inside a confined base directory."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.base_dir = Path(settings.tmpfs_base_dir).resolve()
        self._mock_mounts: dict[str, TmpfsMountInfo] = {}
        if settings.mock_mode:
            self._mock_mounts["build-cache"] = TmpfsMountInfo(
                name="build-cache",
                mountpoint=str(self.base_dir / "build-cache"),
                size_bytes=2048 * 1024 * 1024,
                used_bytes=486 * 1024 * 1024,
                free_bytes=(2048 - 486) * 1024 * 1024,
                percent=23.7,
                options="rw,nosuid,nodev,noexec,size=2048m,mode=0755",
                managed=True,
            )

    def _ram_limits(self) -> tuple[int, int, int]:
        if self.settings.mock_mode:
            total = 64 * 1024**3
            avail = 29 * 1024**3
        else:
            mem = psutil.virtual_memory()
            total = int(mem.total)
            avail = int(mem.available)
        max_rec_mb = max(64, int((avail * self.settings.tmpfs_max_ram_ratio) // (1024 * 1024)))
        return total, avail, max_rec_mb

    def _safe_target_path(self, name: str) -> Path:
        if not NAME_REGEX.match(name):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Nom de tmpfs invalide (lettres, chiffres, '-' et '_' uniquement).",
            )
        target = (self.base_dir / name).resolve()
        if target.parent != self.base_dir:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Chemin hors du répertoire autorisé.")
        return target

    def _list_real_mounts_sync(self) -> list[TmpfsMountInfo]:
        items: list[TmpfsMountInfo] = []
        base_str = str(self.base_dir)
        mounts_file = Path("/proc/mounts")
        if not mounts_file.exists():
            return items
        try:
            for line in mounts_file.read_text(encoding="utf-8").splitlines():
                parts = line.split()
                if len(parts) < 4:
                    continue
                _src, mnt, fstype, opts = parts[0], parts[1], parts[2], parts[3]
                if fstype != "tmpfs":
                    continue
                managed = mnt == base_str or mnt.startswith(base_str + "/")
                # Show managed mounts + key visible user tmpfs (/dev/shm, /tmp)
                if not managed and mnt not in {"/tmp", "/dev/shm"}:
                    continue
                try:
                    usage = psutil.disk_usage(mnt)
                except OSError:
                    continue
                items.append(
                    TmpfsMountInfo(
                        name=Path(mnt).name or mnt,
                        mountpoint=mnt,
                        size_bytes=usage.total,
                        used_bytes=usage.used,
                        free_bytes=usage.free,
                        percent=round(usage.percent, 1),
                        options=opts,
                        managed=managed,
                    )
                )
        except OSError as exc:
            logger.warning("Cannot read /proc/mounts: %s", exc)
        items.sort(key=lambda x: (0 if x.managed else 1, x.mountpoint))
        return items

    async def list_tmpfs(self) -> TmpfsListResponse:
        total, avail, max_rec_mb = self._ram_limits()
        if self.settings.mock_mode:
            return TmpfsListResponse(
                available=True,
                base_dir=str(self.base_dir),
                host_ram_total_bytes=total,
                host_ram_available_bytes=avail,
                max_recommended_mb=max_rec_mb,
                items=sorted(self._mock_mounts.values(), key=lambda x: x.name),
            )

        items = await asyncio.to_thread(self._list_real_mounts_sync)
        mount_bin = shutil.which("mount")
        return TmpfsListResponse(
            available=bool(mount_bin),
            base_dir=str(self.base_dir),
            host_ram_total_bytes=total,
            host_ram_available_bytes=avail,
            max_recommended_mb=max_rec_mb,
            message=None if mount_bin else "Binaire `mount` indisponible dans le conteneur.",
            items=items,
        )

    async def create_tmpfs(self, req: TmpfsCreateRequest) -> TmpfsMountInfo:
        target = self._safe_target_path(req.name)
        _total, _avail, max_rec_mb = self._ram_limits()
        if req.size_mb > max_rec_mb:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Taille demandée ({req.size_mb} Mo) supérieure au plafond de sécurité RAM ({max_rec_mb} Mo).",
            )

        opts_list = [f"size={req.size_mb}m", f"mode={req.mode}"]
        if req.nodev:
            opts_list.append("nodev")
        if req.nosuid:
            opts_list.append("nosuid")
        if req.noexec:
            opts_list.append("noexec")
        opts = ",".join(opts_list)

        if self.settings.mock_mode:
            if req.name in self._mock_mounts:
                raise HTTPException(status_code=409, detail=f"Le disque RAM '{req.name}' existe déjà.")
            size_b = req.size_mb * 1024 * 1024
            info = TmpfsMountInfo(
                name=req.name,
                mountpoint=str(target),
                size_bytes=size_b,
                used_bytes=0,
                free_bytes=size_b,
                percent=0.0,
                options=f"rw,{opts}",
                managed=True,
            )
            self._mock_mounts[req.name] = info
            return info

        mount_bin = shutil.which("mount")
        if not mount_bin:
            raise HTTPException(status_code=503, detail="Commande `mount` introuvable dans le conteneur.")

        existing = await asyncio.to_thread(self._list_real_mounts_sync)
        if any(m.mountpoint == str(target) for m in existing):
            raise HTTPException(status_code=409, detail=f"Un montage tmpfs existe déjà sur {target}.")

        try:
            target.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Impossible de créer {target} : {exc}") from exc

        proc = await asyncio.create_subprocess_exec(
            mount_bin,
            "-t",
            "tmpfs",
            "-o",
            opts,
            f"irondock-{req.name}",
            str(target),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=10.0)
        if proc.returncode != 0:
            err_msg = stderr.decode("utf-8", errors="replace").strip()
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=(
                    f"Échec du montage tmpfs ({err_msg}). "
                    "Vérifiez que CAP_SYS_ADMIN est activé et que le dossier /mnt/irondock-tmpfs est monté en rshared."
                ),
            )

        usage = psutil.disk_usage(str(target))
        return TmpfsMountInfo(
            name=req.name,
            mountpoint=str(target),
            size_bytes=usage.total,
            used_bytes=usage.used,
            free_bytes=usage.free,
            percent=round(usage.percent, 1),
            options=opts,
            managed=True,
        )

    async def delete_tmpfs(self, name: str) -> str:
        target = self._safe_target_path(name)
        if self.settings.mock_mode:
            if name not in self._mock_mounts:
                raise HTTPException(status_code=404, detail=f"Disque RAM '{name}' introuvable.")
            del self._mock_mounts[name]
            return str(target)

        umount_bin = shutil.which("umount")
        if not umount_bin:
            raise HTTPException(status_code=503, detail="Commande `umount` introuvable.")

        existing = await asyncio.to_thread(self._list_real_mounts_sync)
        match = next((m for m in existing if m.mountpoint == str(target) and m.managed), None)
        if not match:
            raise HTTPException(status_code=404, detail=f"Aucun tmpfs géré trouvé sur {target}.")

        proc = await asyncio.create_subprocess_exec(
            umount_bin,
            str(target),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        _stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=10.0)
        if proc.returncode != 0:
            err_msg = stderr.decode("utf-8", errors="replace").strip()
            raise HTTPException(status_code=500, detail=f"Impossible de démonter {target} : {err_msg}")

        try:
            if target.exists() and not any(target.iterdir()):
                os.rmdir(target)
        except OSError:
            pass
        return str(target)
