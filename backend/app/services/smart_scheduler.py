"""SMART verification scheduler with JSON persistence and smartctl self-test runner."""

from __future__ import annotations

import asyncio
import json
import logging
import shutil
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import HTTPException, status

from app.core.config import Settings
from app.models.schemas import (
    SmartRunRecord,
    SmartSchedule,
    SmartScheduleCreate,
    SmartScheduleListResponse,
    SmartScheduleUpdate,
    SmartTestType,
)
from app.services.smart_service import DEVICE_REGEX, SmartService

logger = logging.getLogger("irondock.smart_scheduler")


def compute_next_run(schedule: SmartSchedule, now: datetime | None = None) -> str | None:
    """Calculate the next UTC execution timestamp for a SMART schedule."""
    if not schedule.enabled:
        return None
    ref = now or datetime.now(timezone.utc)

    if schedule.frequency == "hourly":
        candidate = ref.replace(minute=schedule.run_minute, second=0, microsecond=0)
        if candidate <= ref:
            candidate += timedelta(hours=1)
        return candidate.isoformat()

    if schedule.frequency == "custom":
        minutes = schedule.interval_minutes or 60
        if schedule.last_run_at:
            try:
                last_dt = datetime.fromisoformat(schedule.last_run_at)
                nxt = last_dt + timedelta(minutes=minutes)
                if nxt > ref:
                    return nxt.isoformat()
            except ValueError:
                pass
        return (ref + timedelta(minutes=minutes)).isoformat()

    if schedule.frequency == "daily":
        candidate = ref.replace(hour=schedule.run_hour, minute=schedule.run_minute, second=0, microsecond=0)
        if candidate <= ref:
            candidate += timedelta(days=1)
        return candidate.isoformat()

    if schedule.frequency == "weekly":
        target_dow = schedule.day_of_week if schedule.day_of_week is not None else 6  # Sunday default
        candidate = ref.replace(hour=schedule.run_hour, minute=schedule.run_minute, second=0, microsecond=0)
        days_ahead = (target_dow - candidate.weekday()) % 7
        candidate += timedelta(days=days_ahead)
        if candidate <= ref:
            candidate += timedelta(days=7)
        return candidate.isoformat()

    return None


class SmartSchedulerService:
    """Manages persistent SMART check schedules and executes periodic/on-demand runs."""

    def __init__(self, settings: Settings, smart_service: SmartService) -> None:
        self.settings = settings
        self.smart_service = smart_service
        self._schedules: dict[str, SmartSchedule] = {}
        self._runs: list[SmartRunRecord] = []
        self._task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()
        self._state_file = Path(settings.data_dir) / "smart_schedules.json"
        self._load_state()
        if not self._schedules and settings.mock_mode:
            self._seed_demo_schedules()

    def _seed_demo_schedules(self) -> None:
        now = datetime.now(timezone.utc)
        s1 = SmartSchedule(
            id="sched-daily-short",
            name="Test SMART court quotidien",
            device="all",
            test_type="short",
            frequency="daily",
            run_hour=3,
            run_minute=0,
            enabled=True,
            created_at=(now - timedelta(days=12)).isoformat(),
            last_run_at=(now - timedelta(hours=6)).isoformat(),
            last_status="success",
            last_summary="4/4 disques analysés (PASSED, 2 avertissements température/usure)",
        )
        s1.next_run_at = compute_next_run(s1, now)

        s2 = SmartSchedule(
            id="sched-weekly-long",
            name="Test SMART étendu hebdomadaire (NVMe)",
            device="/dev/nvme0n1",
            test_type="long",
            frequency="weekly",
            run_hour=4,
            run_minute=30,
            day_of_week=6,
            enabled=True,
            created_at=(now - timedelta(days=10)).isoformat(),
            last_run_at=(now - timedelta(days=3)).isoformat(),
            last_status="success",
            last_summary="Self-test long lancé sur /dev/nvme0n1 (PASSED)",
        )
        s2.next_run_at = compute_next_run(s2, now)

        self._schedules[s1.id] = s1
        self._schedules[s2.id] = s2
        self._runs = [
            SmartRunRecord(
                id="run-demo-1",
                schedule_id=s1.id,
                schedule_name=s1.name,
                device="all",
                test_type="short",
                started_at=(now - timedelta(hours=6, minutes=2)).isoformat(),
                finished_at=(now - timedelta(hours=6)).isoformat(),
                status="warning",
                summary="4 disques vérifiés : 4 PASSED, 2 avertissements (/dev/nvme1n1 52°C, /dev/sdb usure 78%)",
                triggered_by="scheduler",
            ),
            SmartRunRecord(
                id="run-demo-2",
                schedule_id=s2.id,
                schedule_name=s2.name,
                device="/dev/nvme0n1",
                test_type="long",
                started_at=(now - timedelta(days=3, minutes=1)).isoformat(),
                finished_at=(now - timedelta(days=3)).isoformat(),
                status="success",
                summary="Self-test long initié sur /dev/nvme0n1 — état PASSED",
                triggered_by="scheduler",
            ),
        ]

    def _load_state(self) -> None:
        if not self._state_file.exists():
            return
        try:
            raw = json.loads(self._state_file.read_text(encoding="utf-8"))
            for item in raw.get("schedules", []):
                sched = SmartSchedule.model_validate(item)
                sched.next_run_at = compute_next_run(sched)
                self._schedules[sched.id] = sched
            for run in raw.get("runs", []):
                self._runs.append(SmartRunRecord.model_validate(run))
        except Exception as exc:
            logger.warning("Could not load SMART schedules from %s: %s", self._state_file, exc)

    def _save_state(self) -> None:
        try:
            self._state_file.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "schedules": [s.model_dump() for s in self._schedules.values()],
                "runs": [r.model_dump() for r in self._runs[:50]],
            }
            self._state_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        except OSError as exc:
            logger.debug("Skipping SMART schedule persistence (%s): %s", self._state_file, exc)

    def _validate_device(self, device: str) -> str:
        dev = device.strip()
        if dev.lower() == "all":
            return "all"
        if not DEVICE_REGEX.match(dev):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Périphérique disque invalide : '{dev}'. Utilisez 'all' ou un chemin /dev/sdX / /dev/nvmeXnY.",
            )
        return dev

    async def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop(), name="irondock-smart-scheduler")

    async def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None

    def list_schedules(self) -> SmartScheduleListResponse:
        now = datetime.now(timezone.utc)
        for s in self._schedules.values():
            if s.enabled and not s.next_run_at:
                s.next_run_at = compute_next_run(s, now)
        schedules = sorted(self._schedules.values(), key=lambda s: s.created_at)
        return SmartScheduleListResponse(schedules=schedules, recent_runs=self._runs[:30])

    async def create_schedule(self, req: SmartScheduleCreate) -> SmartSchedule:
        device = self._validate_device(req.device)
        if req.frequency == "custom" and not req.interval_minutes:
            raise HTTPException(status_code=400, detail="interval_minutes est requis pour une fréquence personnalisée.")

        now = datetime.now(timezone.utc)
        sched = SmartSchedule(
            id=f"sched-{uuid.uuid4().hex[:8]}",
            name=req.name.strip(),
            device=device,
            test_type=req.test_type,
            frequency=req.frequency,
            interval_minutes=req.interval_minutes,
            run_hour=req.run_hour,
            run_minute=req.run_minute,
            day_of_week=req.day_of_week,
            enabled=req.enabled,
            created_at=now.isoformat(),
        )
        sched.next_run_at = compute_next_run(sched, now)
        async with self._lock:
            self._schedules[sched.id] = sched
            self._save_state()
        return sched

    async def update_schedule(self, schedule_id: str, req: SmartScheduleUpdate) -> SmartSchedule:
        async with self._lock:
            sched = self._schedules.get(schedule_id)
            if not sched:
                raise HTTPException(status_code=404, detail=f"Planification SMART '{schedule_id}' introuvable.")
            updates = req.model_dump(exclude_unset=True)
            if "device" in updates and updates["device"] is not None:
                updates["device"] = self._validate_device(updates["device"])
            updated = sched.model_copy(update=updates)
            updated.next_run_at = compute_next_run(updated)
            self._schedules[schedule_id] = updated
            self._save_state()
            return updated

    async def delete_schedule(self, schedule_id: str) -> None:
        async with self._lock:
            if schedule_id not in self._schedules:
                raise HTTPException(status_code=404, detail=f"Planification SMART '{schedule_id}' introuvable.")
            del self._schedules[schedule_id]
            self._save_state()

    async def _trigger_smartctl_selftest(self, device: str, test_type: SmartTestType) -> tuple[bool, str]:
        if test_type == "health_scan":
            return True, "Lecture SMART effectuée"
        if self.settings.mock_mode:
            return True, f"Self-test {test_type} simulé sur {device}"
        binary = shutil.which("smartctl")
        if not binary:
            return False, "Binaire smartctl introuvable"
        if not DEVICE_REGEX.match(device):
            return False, f"Périphérique non autorisé : {device}"
        try:
            proc = await asyncio.create_subprocess_exec(
                binary,
                "-t",
                test_type,
                device,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=15.0)
            out_txt = (stdout or stderr).decode("utf-8", errors="replace").strip()
            if proc.returncode in {0, 4}:
                return True, f"Self-test {test_type} lancé sur {device}"
            return False, f"smartctl code {proc.returncode} sur {device}: {out_txt[:120]}"
        except Exception as exc:
            return False, f"Erreur smartctl sur {device}: {exc}"

    async def run_schedule_now(self, schedule_id: str, triggered_by: str = "manual") -> SmartRunRecord:
        sched = self._schedules.get(schedule_id)
        if not sched:
            raise HTTPException(status_code=404, detail=f"Planification SMART '{schedule_id}' introuvable.")
        return await self._execute_schedule(sched, triggered_by=triggered_by)

    async def _execute_schedule(self, sched: SmartSchedule, triggered_by: str) -> SmartRunRecord:
        started = datetime.now(timezone.utc)
        smart_data = await self.smart_service.get_smart_data(force_refresh=True)

        targets = [d.device for d in smart_data.disks] if sched.device == "all" else [sched.device]
        if not targets:
            status_val: str = "error" if not smart_data.available else "warning"
            summary = smart_data.message or "Aucun disque SMART disponible à vérifier."
        else:
            errors: list[str] = []
            warnings: list[str] = []
            for dev in targets:
                ok, msg = await self._trigger_smartctl_selftest(dev, sched.test_type)
                if not ok:
                    errors.append(msg)

            # Evaluate current disk health on target disks
            disk_map = {d.device: d for d in smart_data.disks}
            for dev in targets:
                d = disk_map.get(dev)
                if d:
                    if d.smart_status == "FAILED" or d.alert_level == "critical":
                        errors.append(f"{dev}: critique ({'; '.join(d.alerts) or d.smart_status})")
                    elif d.alert_level == "warning":
                        warnings.append(f"{dev}: {', '.join(d.alerts)}")

            if errors:
                status_val = "error"
                summary = f"{len(targets)} disque(s) — erreurs: {' | '.join(errors[:3])}"
            elif warnings:
                status_val = "warning"
                summary = f"{len(targets)} disque(s) ({sched.test_type}) — avertissements: {' | '.join(warnings[:3])}"
            else:
                status_val = "success"
                summary = f"{len(targets)} disque(s) vérifié(s) ({sched.test_type}) — tous sains (PASSED)."

        finished = datetime.now(timezone.utc)
        record = SmartRunRecord(
            id=f"run-{uuid.uuid4().hex[:8]}",
            schedule_id=sched.id,
            schedule_name=sched.name,
            device=sched.device,
            test_type=sched.test_type,
            started_at=started.isoformat(),
            finished_at=finished.isoformat(),
            status=status_val,  # type: ignore[arg-type]
            summary=summary,
            triggered_by=triggered_by,
        )

        async with self._lock:
            if sched.id in self._schedules:
                current = self._schedules[sched.id]
                current.last_run_at = finished.isoformat()
                current.last_status = status_val  # type: ignore[assignment]
                current.last_summary = summary
                current.next_run_at = compute_next_run(current, finished)
            self._runs.insert(0, record)
            self._runs = self._runs[:50]
            self._save_state()

        return record

    async def _loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(30.0)
                now = datetime.now(timezone.utc)
                due: list[SmartSchedule] = []
                for sched in list(self._schedules.values()):
                    if not sched.enabled or not sched.next_run_at:
                        continue
                    try:
                        due_dt = datetime.fromisoformat(sched.next_run_at)
                    except ValueError:
                        sched.next_run_at = compute_next_run(sched, now)
                        continue
                    if due_dt <= now:
                        due.append(sched)
                for sched in due:
                    logger.info("Executing due SMART schedule %s (%s)", sched.name, sched.id)
                    await self._execute_schedule(sched, triggered_by="scheduler")
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.exception("SMART scheduler loop error: %s", exc)
                await asyncio.sleep(15.0)
