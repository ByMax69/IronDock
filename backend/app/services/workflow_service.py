"""Workflow automation engine with NTFY incoming alert listener and whitelisted structured actions."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Awaitable, Callable
from email.header import decode_header
import json
import logging
import os
import re
import time
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin, urlparse

import httpx
from fastapi import HTTPException, status

from app.core.audit import record_audit_event
from app.core.config import Settings
from app.models.schemas import (
    HostAlert,
    NtfyIncomingEvent,
    NtfyIngestResponse,
    NtfyListenerStatus,
    NtfyTopicNotificationSample,
    NtfyTopicSamplesResponse,
    WorkflowCreate,
    WorkflowDefinition,
    WorkflowListResponse,
    WorkflowRunRecord,
    WorkflowStep,
    WorkflowStepResult,
    WorkflowUpdate,
)
from app.services.container_updates_service import ContainerUpdatesService
from app.services.docker_service import DockerService
from app.services.host_service import HostMetricsService
from app.services.libvirt_service import LibvirtService
from app.services.ntfy_service import NtfyService, validate_ntfy_server_url, validate_ntfy_topic
from app.services.smart_service import SmartService

logger = logging.getLogger("irondock.workflows")

MAX_WORKFLOWS = 50
MAX_RUN_HISTORY = 100
MAX_STORED_NTFY_SAMPLES = 500
MAX_NTFY_POLL_BYTES = 4 * 1024 * 1024
NTFY_SINCE_RE = re.compile(r"^(?:all|\d{1,4}[smhd])$")
ALERT_TRIGGER_COOLDOWN_SECONDS = 900.0
SAFE_SNAP_PREFIX_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$")
ALLOWED_CONTAINER_ACTIONS = {"start", "stop", "restart"}
ALLOWED_VM_ACTIONS = {"start", "shutdown", "destroy", "reboot", "reset"}

_DOWN_TEXT_RE = re.compile(
    r"(?:\bdown\b|\boffline\b|hors[\s-]ligne|\bcritical\b|\bcritique\b|\bfailed\b|\bunhealthy\b|"
    r"\bunreachable\b|\bdead\b|\berror\b|\berreur\b|\bpanne\b|\bindisponible\b|\binjoignable\b|"
    r"arr[eê]t[eé]e?s?|\b[eé]chec\b|\btimeout\b|\bexpir[eé]\b|\bko\b|\bcrash(?:ed)?\b|\bstopped\b|"
    r"\bdegraded\b|\bdisconnect(?:ed)?\b|\[down\]|🔴|❌|🚨|💀|⛔|❗)",
    re.IGNORECASE,
)
_UP_TEXT_RE = re.compile(
    r"(?:\bup\b|\bonline\b|en[\s-]ligne|\brecovered\b|\bresolved\b|\bhealthy\b|\brestored\b|"
    r"r[eé]solu|r[eé]tabli|\bdisponible\b|d[eé]marr[eé]e?s?|op[eé]rationnel|\bsucc[eè]s\b|"
    r"\bok\b|\brunning\b|\bconnected\b|back[\s-]online|\[up\]|🟢|✅|✔️|💚|👍)",
    re.IGNORECASE,
)
_RECOVERY_OVERRIDE_RE = re.compile(
    r"(?:\brecovered\b|\bresolved\b|\brestored\b|r[eé]tabli|r[eé]solu|is\s+up|back\s+up|back\s+online|est\s+up|est\s+en\s+ligne)",
    re.IGNORECASE,
)
_DOWN_TAGS = {
    "red_circle",
    "rotating_light",
    "x",
    "cross_mark",
    "skull",
    "fire",
    "warning",
    "down",
    "offline",
    "critical",
    "alert",
    "error",
    "ko",
    "sos",
}
_UP_TAGS = {
    "green_circle",
    "white_check_mark",
    "heavy_check_mark",
    "up",
    "online",
    "recovered",
    "resolved",
    "ok",
    "healthy",
    "success",
    "tada",
}


def _decode_rfc2047(raw: str) -> str:
    """Decode RFC 2047 encoded headers (e.g. '=?UTF-8?B?...?=') when present in incoming NTFY titles."""
    val = raw or ""
    if "=?" not in val:
        return val
    try:
        parts: list[str] = []
        for chunk, charset in decode_header(val):
            if isinstance(chunk, bytes):
                parts.append(chunk.decode(charset or "utf-8", errors="replace"))
            else:
                parts.append(str(chunk))
        return "".join(parts)
    except Exception:
        return val


_DASH_TRANSLATE = str.maketrans({
    "\u2014": "-",  # em-dash —
    "\u2013": "-",  # en-dash –
    "\u2012": "-",  # figure dash ‒
    "\u2011": "-",  # non-breaking hyphen ‑
    "\u2212": "-",  # minus sign −
    "\u2019": "'",  # right single quotation mark ’
    "\u2018": "'",  # left single quotation mark ‘
    "\u201c": '"',  # left double quotation mark “
    "\u201d": '"',  # right double quotation mark ”
})


def _normalize_match_text(text: str) -> tuple[str, str]:
    """Return (collapsed_lower, accent_and_punctuation_folded_lower) for resilient title/message matching."""
    collapsed = re.sub(r"\s+", " ", (text or "")).strip().lower()
    punct_folded = collapsed.translate(_DASH_TRANSLATE)
    folded = "".join(
        ch for ch in unicodedata.normalize("NFKD", punct_folded) if unicodedata.category(ch) != "Mn"
    )
    return collapsed, folded


def _classify_text_state(text: str) -> str:
    text_down = bool(_DOWN_TEXT_RE.search(text))
    text_up = bool(_UP_TEXT_RE.search(text))
    if text_up and not text_down:
        return "up"
    if text_down and not text_up:
        return "down"
    if text_up and text_down:
        if _RECOVERY_OVERRIDE_RE.search(text):
            return "up"
        return "down"
    return "unknown"


def detect_ntfy_notification_state(event: NtfyIncomingEvent) -> str:
    """Classify an incoming NTFY notification as 'down', 'up', or 'unknown' (Uptime Kuma / Healthchecks / NTFY style)."""
    tags_lower = {t.strip().lstrip("#").lower() for t in event.tags if t.strip()}
    title = _decode_rfc2047(event.title)
    message = event.message or ""

    tag_down = bool(tags_lower & _DOWN_TAGS)
    tag_up = bool(tags_lower & _UP_TAGS)
    if tag_up and not tag_down:
        return "up"
    if tag_down and not tag_up:
        return "down"

    # Prefer explicit UP/DOWN indicator in title first (e.g. "[Service] ✅ Up" with body "was down for 2m")
    title_state = _classify_text_state(title)
    if title_state != "unknown":
        return title_state

    return _classify_text_state(f"{title} {message}")


def _resolve_safe_redirect_url(current_url: str, location: str) -> str:
    """Resolve an HTTP redirect while preserving SSRF validation on the target server base URL."""
    target = urljoin(current_url, location)
    parsed = urlparse(target)
    base = f"{parsed.scheme}://{parsed.netloc}"
    validate_ntfy_server_url(base)
    return target


def _strip_secret_lines(message: str) -> str:
    """Strip any 'secret:...' authentication lines before returning notification previews."""
    kept = [ln for ln in (message or "").splitlines() if not ln.strip().lower().startswith("secret:")]
    return "\n".join(kept).strip()


def _build_ntfy_sample(
    *,
    topic: str,
    title: str,
    message: str,
    tags: list[str],
    timestamp: str | None = None,
) -> NtfyTopicNotificationSample:
    clean_title = _decode_rfc2047(title).strip()[:200]
    clean_msg = _strip_secret_lines(message)[:500]
    clean_tags = [t.strip()[:32] for t in tags if t.strip() and not t.strip().lower().startswith("secret:")]
    first_line = next((ln.strip() for ln in clean_msg.splitlines() if ln.strip()), "")
    suggested = (clean_title or first_line)[:128]
    evt = NtfyIncomingEvent(topic=topic, title=clean_title, message=clean_msg, tags=clean_tags)
    state = detect_ntfy_notification_state(evt)
    return NtfyTopicNotificationSample(
        topic=topic,
        title=clean_title,
        message=clean_msg,
        suggested_keyword=suggested,
        tags=clean_tags[:10],
        state=state,  # type: ignore[arg-type]
        timestamp=timestamp,
    )


def _dedupe_ntfy_samples(
    samples: list[NtfyTopicNotificationSample],
    limit: int = 150,
    *,
    include_topic_in_key: bool = False,
) -> list[NtfyTopicNotificationSample]:
    """Deduplicate notifications by normalized (title, first message line), preserving newest order."""
    unique: list[NtfyTopicNotificationSample] = []
    seen: set[tuple[str, ...]] = set()
    for s in samples:
        if not s.suggested_keyword:
            continue
        first_line = next((ln.strip().lower() for ln in s.message.splitlines() if ln.strip()), "")
        key: tuple[str, ...] = (
            (s.topic.strip().lower(), s.title.strip().lower(), first_line)
            if include_topic_in_key
            else (s.title.strip().lower(), first_line)
        )
        if key in seen:
            continue
        seen.add(key)
        unique.append(s)
        if len(unique) >= limit:
            break
    return unique


class WorkflowService:
    """Manages structured automation workflows, manual/alert/NTFY triggers, and NTFY stream listener."""

    def __init__(
        self,
        *,
        settings: Settings,
        ntfy_service: NtfyService,
        docker_service: DockerService,
        libvirt_service: LibvirtService,
        smart_service: SmartService,
        host_service: HostMetricsService,
        container_updates_service: ContainerUpdatesService,
    ) -> None:
        self.settings = settings
        self.ntfy_service = ntfy_service
        self.docker_service = docker_service
        self.libvirt_service = libvirt_service
        self.smart_service = smart_service
        self.host_service = host_service
        self.container_updates_service = container_updates_service

        self._file = Path(settings.data_dir) / "workflows.json"
        self._workflows: dict[str, WorkflowDefinition] = {}
        self._runs: list[WorkflowRunRecord] = []
        self._recent_ntfy_samples: list[NtfyTopicNotificationSample] = []
        self._lock = asyncio.Lock()
        self._listener_task: asyncio.Task[None] | None = None
        self._listener_topics: list[str] = []
        self._listener_signature: tuple | None = None
        self._listener_ready_event: asyncio.Event | None = None
        self._seen_ntfy_ids: deque[str] = deque(maxlen=500)
        self._dispatch_tasks: set[asyncio.Task[None]] = set()
        self._on_workflow_executed: Callable[[], Awaitable[None]] | None = None
        self._alert_cooldowns: dict[str, float] = {}

        self._load()
        if not self._workflows and settings.mock_mode:
            self._seed_demo_workflows()
        if settings.mock_mode and not self._recent_ntfy_samples:
            self._seed_demo_ntfy_samples()

    def set_on_workflow_executed(self, callback: Callable[[], Awaitable[None]] | None) -> None:
        self._on_workflow_executed = callback

    def _seed_demo_workflows(self) -> None:
        now = datetime.now(timezone.utc)
        wf1 = WorkflowDefinition(
            id="wf-ntfy-restart-traefik",
            name="Redémarrage Traefik sur alerte NTFY",
            description="Redémarre le conteneur traefik-edge-proxy dès qu'une alerte NTFY contient 'restart-traefik' et confirme par notification.",
            enabled=True,
            trigger={
                "type": "ntfy",
                "ntfy_topic": "",
                "ntfy_state": "down",
                "match_text": "restart-traefik",
                "match_tag": "",
            },
            retry_count=2,
            retry_delay_seconds=15,
            steps=[
                WorkflowStep(action_type="container_action", target="traefik-edge-proxy", params={"action": "restart"}),
                WorkflowStep(
                    action_type="ntfy_notify",
                    target="",
                    params={
                        "title": "IronDock — Traefik redémarré",
                        "message": "Le workflow automatique a redémarré traefik-edge-proxy avec succès.",
                        "priority": "default",
                    },
                ),
            ],
            created_at=(now - timedelta(days=5)).isoformat(),
            last_run_at=(now - timedelta(hours=8)).isoformat(),
            last_status="success",
            last_summary="2/2 étape(s) exécutée(s) avec succès.",
            run_count=3,
        )
        wf2 = WorkflowDefinition(
            id="wf-check-docker-updates",
            name="Audit mises à jour Docker + Notification",
            description="Vérifie les registres OCI/Docker pour détecter de nouvelles images et envoie un rapport NTFY.",
            enabled=True,
            trigger={
                "type": "ntfy",
                "ntfy_topic": "",
                "match_text": "check-updates",
                "match_tag": "ops",
            },
            steps=[
                WorkflowStep(action_type="check_container_updates", target="", params={"notify_ntfy": True}),
            ],
            created_at=(now - timedelta(days=4)).isoformat(),
            last_run_at=(now - timedelta(hours=3)).isoformat(),
            last_status="success",
            last_summary="5 conteneurs vérifiés : 2 mise(s) à jour disponible(s).",
            run_count=6,
        )
        wf3 = WorkflowDefinition(
            id="wf-critical-alert-flush",
            name="Sauvegarde RAM & Relecture SMART sur alerte critique",
            description="Flushe immédiatement l'historique RAM sur disque et rafraîchit SMART en cas d'alerte critique hôte/SMART.",
            enabled=True,
            trigger={
                "type": "alert",
                "alert_source": "any",
                "alert_severity": "critical",
            },
            steps=[
                WorkflowStep(action_type="telemetry_flush", target="", params={}),
                WorkflowStep(action_type="smart_refresh", target="", params={}),
            ],
            created_at=(now - timedelta(days=2)).isoformat(),
            last_status="never",
            run_count=0,
        )
        self._workflows = {wf1.id: wf1, wf2.id: wf2, wf3.id: wf3}
        self._runs = [
            WorkflowRunRecord(
                id="wfrun-demo-1",
                workflow_id=wf2.id,
                workflow_name=wf2.name,
                triggered_by="ntfy:irondock-ops",
                trigger_detail="Message reçu : 'check-updates'",
                started_at=(now - timedelta(hours=3, seconds=4)).isoformat(),
                finished_at=(now - timedelta(hours=3)).isoformat(),
                status="success",
                summary="1/1 étape réussie — 2 mise(s) à jour Docker détectée(s).",
                step_results=[
                    WorkflowStepResult(
                        step_index=0,
                        action_type="check_container_updates",
                        status="success",
                        message="5 conteneurs vérifiés : 2 mise(s) à jour disponible(s).",
                    )
                ],
            )
        ]

    def _seed_demo_ntfy_samples(self) -> None:
        now = datetime.now(timezone.utc)
        demo_rows = [
            ("irondock-ops", "[DOWN] traefik-edge-proxy", "Service traefik-edge-proxy est hors ligne (HTTP 502) — restart-traefik", ["red_circle", "ops"], 12),
            ("irondock-ops", "[UP] traefik-edge-proxy", "Service traefik-edge-proxy rétabli et en ligne (HTTP 200)", ["green_circle", "ops"], 10),
            ("irondock-ops", "[DOWN] redis-session-cache", "Redis ne répond plus sur le port 6379", ["rotating_light", "cache"], 45),
            ("irondock-ops", "[UP] redis-session-cache", "Redis est de nouveau healthy", ["white_check_mark", "cache"], 40),
            ("irondock-ops", "Audit Docker — check-updates", "Lancer check-updates sur les conteneurs", ["package", "ops"], 180),
            ("irondock-ops", "Sauvegarde Restic échouée", "Backup nightly failed on /mnt/backup", ["warning", "backup"], 320),
        ]
        self._recent_ntfy_samples = [
            _build_ntfy_sample(
                topic=t,
                title=ti,
                message=msg,
                tags=tags,
                timestamp=(now - timedelta(minutes=mins)).isoformat(),
            )
            for t, ti, msg, tags, mins in demo_rows
        ]

    def _load(self) -> None:
        if self.settings.irondock_env == "test" or not self._file.exists():
            return
        try:
            raw = json.loads(self._file.read_text(encoding="utf-8"))
            for item in raw.get("workflows", []):
                wf = WorkflowDefinition.model_validate(item)
                self._workflows[wf.id] = wf
            for run in raw.get("runs", []):
                self._runs.append(WorkflowRunRecord.model_validate(run))
            for sample in raw.get("ntfy_samples", [])[:MAX_STORED_NTFY_SAMPLES]:
                try:
                    self._recent_ntfy_samples.append(NtfyTopicNotificationSample.model_validate(sample))
                except Exception:
                    continue
        except Exception as exc:
            logger.warning("Could not load workflows from %s: %s", self._file, exc)

    def _save(self) -> None:
        if self.settings.irondock_env == "test":
            return
        try:
            self._file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._file.with_suffix(".tmp")
            payload = {
                "workflows": [w.model_dump() for w in self._workflows.values()],
                "runs": [r.model_dump() for r in self._runs[:MAX_RUN_HISTORY]],
                "ntfy_samples": [s.model_dump() for s in self._recent_ntfy_samples[:MAX_STORED_NTFY_SAMPLES]],
            }
            tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
            try:
                tmp.chmod(0o600)
            except OSError:
                pass
            os.replace(tmp, self._file)
        except OSError as exc:
            logger.debug("Skipping workflows persistence: %s", exc)

    def _remember_ntfy_samples(self, new_samples: list[NtfyTopicNotificationSample], *, persist: bool = True) -> None:
        if not new_samples:
            return
        before_len = len(self._recent_ntfy_samples)
        before_head = self._recent_ntfy_samples[0].model_dump() if self._recent_ntfy_samples else None
        self._recent_ntfy_samples = _dedupe_ntfy_samples(
            new_samples + self._recent_ntfy_samples,
            limit=MAX_STORED_NTFY_SAMPLES,
            include_topic_in_key=True,
        )
        after_head = self._recent_ntfy_samples[0].model_dump() if self._recent_ntfy_samples else None
        if persist and (len(self._recent_ntfy_samples) != before_len or after_head != before_head):
            self._save()

    def _validate_steps(self, steps: list[WorkflowStep]) -> None:
        if not steps or len(steps) > 10:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Un workflow doit contenir entre 1 et 10 étapes.")
        for idx, step in enumerate(steps):
            if step.action_type == "container_action":
                if not step.target.strip():
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : cible conteneur requise.")
                act = str(step.params.get("action", "restart")).lower()
                if act not in ALLOWED_CONTAINER_ACTIONS:
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : action conteneur invalide ({act}).")
            elif step.action_type == "vm_action":
                if not step.target.strip():
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : cible VM requise.")
                act = str(step.params.get("action", "reboot")).lower()
                if act not in ALLOWED_VM_ACTIONS:
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : action VM invalide ({act}).")
            elif step.action_type == "vm_snapshot":
                if not step.target.strip():
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : cible VM requise pour snapshot.")
                prefix = str(step.params.get("name_prefix", "wf-snap")).strip()
                if not SAFE_SNAP_PREFIX_RE.match(prefix):
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : préfixe de snapshot invalide.")
            elif step.action_type == "ntfy_notify":
                if not str(step.params.get("message", "")).strip():
                    raise HTTPException(status_code=400, detail=f"Étape {idx + 1} : message NTFY requis.")

    def _validate_trigger_topic(self, topic: str) -> str:
        try:
            return validate_ntfy_topic(topic, allow_empty=True)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    def list_all(self) -> WorkflowListResponse:
        return WorkflowListResponse(
            workflows=sorted(self._workflows.values(), key=lambda w: w.created_at, reverse=True),
            recent_runs=self._runs[:40],
            ntfy_listener=self.ntfy_service.get_listener_status(),
        )

    def create_workflow(self, payload: WorkflowCreate) -> WorkflowDefinition:
        if len(self._workflows) >= MAX_WORKFLOWS:
            raise HTTPException(status_code=400, detail=f"Limite de {MAX_WORKFLOWS} workflows atteinte.")
        self._validate_steps(payload.steps)
        payload.trigger.ntfy_topic = self._validate_trigger_topic(payload.trigger.ntfy_topic)
        wf = WorkflowDefinition(
            id=f"wf-{uuid.uuid4().hex[:10]}",
            name=payload.name.strip(),
            description=payload.description.strip(),
            enabled=payload.enabled,
            trigger=payload.trigger,
            steps=payload.steps,
            retry_count=payload.retry_count,
            retry_delay_seconds=payload.retry_delay_seconds,
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        self._workflows[wf.id] = wf
        self._save()
        return wf

    def update_workflow(self, workflow_id: str, payload: WorkflowUpdate) -> WorkflowDefinition:
        wf = self._workflows.get(workflow_id)
        if not wf:
            raise HTTPException(status_code=404, detail=f"Workflow '{workflow_id}' introuvable.")
        if payload.steps is not None:
            self._validate_steps(payload.steps)
            wf.steps = payload.steps
        if payload.trigger is not None:
            payload.trigger.ntfy_topic = self._validate_trigger_topic(payload.trigger.ntfy_topic)
            wf.trigger = payload.trigger
        if payload.name is not None:
            wf.name = payload.name.strip()
        if payload.description is not None:
            wf.description = payload.description.strip()
        if payload.enabled is not None:
            wf.enabled = payload.enabled
        if payload.retry_count is not None:
            wf.retry_count = payload.retry_count
        if payload.retry_delay_seconds is not None:
            wf.retry_delay_seconds = payload.retry_delay_seconds
        self._save()
        return wf

    def delete_workflow(self, workflow_id: str) -> None:
        if workflow_id not in self._workflows:
            raise HTTPException(status_code=404, detail=f"Workflow '{workflow_id}' introuvable.")
        del self._workflows[workflow_id]
        self._save()

    async def _resolve_container_id(self, target: str) -> str:
        listing = await self.docker_service.list_containers(include_stats=False)
        for c in listing.items:
            if c.id == target or c.short_id == target or c.name == target:
                return c.id
        return target

    async def _resolve_vm_id(self, target: str) -> str:
        listing = await self.libvirt_service.list_vms()
        for vm in listing.items:
            if vm.id == target or vm.name == target:
                return vm.id
        return target

    async def _execute_step(self, idx: int, step: WorkflowStep, trigger_context: str) -> WorkflowStepResult:
        try:
            if step.action_type == "container_action":
                act = str(step.params.get("action", "restart")).lower()
                if act not in ALLOWED_CONTAINER_ACTIONS:
                    raise ValueError(f"Action conteneur non autorisée : {act}")
                cid = await self._resolve_container_id(step.target.strip())
                c = await self.docker_service.perform_action(cid, act)  # type: ignore[arg-type]
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    target=c.name,
                    status="success",
                    message=f"Action '{act}' exécutée sur le conteneur {c.name} (état : {c.status}).",
                )

            if step.action_type == "vm_action":
                act = str(step.params.get("action", "reboot")).lower()
                if act not in ALLOWED_VM_ACTIONS:
                    raise ValueError(f"Action VM non autorisée : {act}")
                vid = await self._resolve_vm_id(step.target.strip())
                vm = await self.libvirt_service.perform_action(vid, act)  # type: ignore[arg-type]
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    target=vm.name,
                    status="success",
                    message=f"Action '{act}' exécutée sur la VM {vm.name} (état : {vm.status}).",
                )

            if step.action_type == "vm_snapshot":
                prefix = str(step.params.get("name_prefix", "wf-snap")).strip()
                if not SAFE_SNAP_PREFIX_RE.match(prefix):
                    raise ValueError("Préfixe snapshot invalide.")
                disk_only = bool(step.params.get("disk_only", False))
                vid = await self._resolve_vm_id(step.target.strip())
                snap_name = f"{prefix}-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}"
                _, _, snap = await self.libvirt_service.create_snapshot(
                    vid,
                    name=snap_name,
                    description=f"Créé par workflow IronDock ({trigger_context})"[:240],
                    disk_only=disk_only,
                )
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    target=step.target,
                    status="success",
                    message=f"Snapshot '{snap.name}' créé sur la VM {step.target}.",
                )

            if step.action_type == "smart_refresh":
                res = await self.smart_service.get_smart_data(force_refresh=True)
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    status="success",
                    message=f"Sondes SMART rafraîchies ({len(res.disks)} disques analysés).",
                )

            if step.action_type == "telemetry_flush":
                await asyncio.to_thread(self.host_service._persist_24h_history, True)
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    status="success",
                    message="Historique télémétrie RAM sauvegardé sur disque.",
                )

            if step.action_type == "check_container_updates":
                notify = bool(step.params.get("notify_ntfy", True))
                res = await self.container_updates_service.check_updates(notify_ntfy=notify)
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    status="success",
                    message=f"{res.total} conteneurs vérifiés : {res.updates_available} mise(s) à jour disponible(s).",
                )

            if step.action_type == "ntfy_notify":
                title = str(step.params.get("title") or "IronDock Workflow")
                msg = str(step.params.get("message") or "")
                prio = str(step.params.get("priority") or "default")
                if prio not in {"min", "low", "default", "high", "urgent"}:
                    prio = "default"
                ok, detail = await self.ntfy_service.send_notification(
                    title=title,
                    message=msg,
                    priority=prio,  # type: ignore[arg-type]
                    tags=["robot", "irondock"],
                    topic_override=step.target.strip() or None,
                    force=bool(step.target.strip()),
                )
                return WorkflowStepResult(
                    step_index=idx,
                    action_type=step.action_type,
                    target=step.target.strip(),
                    status="success" if ok else "error",
                    message=detail,
                )

            return WorkflowStepResult(
                step_index=idx,
                action_type=step.action_type,
                status="error",
                message=f"Type d'action non supporté : {step.action_type}",
            )
        except Exception as exc:
            detail = getattr(exc, "detail", str(exc))
            return WorkflowStepResult(
                step_index=idx,
                action_type=step.action_type,
                target=step.target,
                status="error",
                message=str(detail),
            )

    async def execute_workflow(
        self,
        workflow_id: str,
        *,
        triggered_by: str,
        trigger_detail: str = "",
    ) -> WorkflowRunRecord:
        wf = self._workflows.get(workflow_id)
        if not wf:
            raise HTTPException(status_code=404, detail=f"Workflow '{workflow_id}' introuvable.")

        started = datetime.now(timezone.utc).isoformat()
        max_attempts = 1 + max(0, int(wf.retry_count))
        delay_sec = max(0, int(wf.retry_delay_seconds))
        steps_snapshot = list(wf.steps)

        results: list[WorkflowStepResult] = []
        attempts = 0
        for attempt_num in range(1, max_attempts + 1):
            attempts = attempt_num
            attempt_results: list[WorkflowStepResult] = []
            for idx, step in enumerate(steps_snapshot):
                res = await self._execute_step(
                    idx,
                    step,
                    f"{triggered_by} {trigger_detail} (tentative {attempt_num}/{max_attempts})".strip(),
                )
                attempt_results.append(res)
            results = attempt_results
            if all(r.status == "success" for r in results):
                break
            if attempt_num < max_attempts and delay_sec > 0:
                logger.info(
                    "Workflow '%s' attempt %d/%d failed; retrying in %ds",
                    wf.name,
                    attempt_num,
                    max_attempts,
                    delay_sec,
                )
                await asyncio.sleep(delay_sec)

        async with self._lock:
            finished = datetime.now(timezone.utc).isoformat()
            failed = [r for r in results if r.status == "error"]
            overall = "error" if failed else "success"
            attempt_note = f" (tentative {attempts}/{max_attempts})" if max_attempts > 1 else ""
            summary = (
                f"{len(results) - len(failed)}/{len(results)} étape(s) réussie(s){attempt_note}"
                + (f" — échec : {failed[0].message}" if failed else " avec succès.")
            )
            record = WorkflowRunRecord(
                id=f"wfrun-{uuid.uuid4().hex[:10]}",
                workflow_id=wf.id,
                workflow_name=wf.name,
                triggered_by=triggered_by,
                trigger_detail=trigger_detail[:240],
                started_at=started,
                finished_at=finished,
                status=overall,
                attempts=attempts,
                summary=summary,
                step_results=results,
            )
            wf.last_run_at = finished
            wf.last_status = overall
            wf.last_summary = summary
            wf.run_count += 1
            self._runs.insert(0, record)
            self._runs = self._runs[:MAX_RUN_HISTORY]
            self._save()

        record_audit_event(
            actor=triggered_by,
            role="workflow",
            action="workflow.execute",
            target=f"{wf.name} ({wf.id})",
            outcome=overall,
            details=summary[:200],
        )

        if self.ntfy_service.notify_on_workflow_runs and not any(s.action_type == "ntfy_notify" for s in wf.steps):
            await self.ntfy_service.send_notification(
                title=f"[IronDock • Workflow] {wf.name} — {'OK' if overall == 'success' else 'ERREUR'}",
                message=f"Déclencheur : {triggered_by}\n{summary}",
                priority="high" if overall == "error" else "default",
                tags=["white_check_mark" if overall == "success" else "x", "irondock"],
                topic_override=self.ntfy_service.resolve_topic_override("workflows"),
            )

        return record

    def _check_ntfy_workflow_match(
        self,
        wf: WorkflowDefinition,
        event: NtfyIncomingEvent,
        global_topics: list[str],
    ) -> tuple[bool, str | None]:
        if not wf.enabled:
            return False, "workflow en pause"
        if wf.trigger.type != "ntfy":
            return False, None

        wf_topic = wf.trigger.ntfy_topic.strip().strip("/")
        evt_topic = event.topic.strip().strip("/")
        if wf_topic:
            if evt_topic and evt_topic != wf_topic:
                return False, f"topic reçu '{evt_topic}' ≠ '{wf_topic}'"
        elif global_topics and evt_topic and evt_topic not in global_topics:
            return False, f"topic '{evt_topic}' hors topics globaux ({', '.join(global_topics)})"

        decoded_title = _decode_rfc2047(event.title)
        clean_message = _strip_secret_lines(event.message)
        needle_raw, needle_folded = _normalize_match_text(wf.trigger.match_text)
        if needle_raw:
            candidates = [
                _normalize_match_text(decoded_title),
                _normalize_match_text(clean_message),
                _normalize_match_text(event.message),
                _normalize_match_text(f"{decoded_title} {clean_message}"),
                _normalize_match_text(f"{decoded_title} {event.message}"),
            ]
            if not any((needle_raw in raw_c or needle_folded in folded_c) for raw_c, folded_c in candidates):
                return False, f"mot-clé '{wf.trigger.match_text.strip()}' absent du titre/message"

        raw_tag_filter = wf.trigger.match_tag.strip()
        if raw_tag_filter:
            required_tags = [t.strip().lstrip("#").lower() for t in raw_tag_filter.split(",") if t.strip().lstrip("#")]
            event_tags = {t.strip().lstrip("#").lower() for t in event.tags if t.strip()}
            missing = [rt for rt in required_tags if rt not in event_tags]
            if missing:
                return False, f"tag requis '#{missing[0]}' absent"

        req_state = wf.trigger.ntfy_state
        if req_state in {"up", "down"}:
            detected = detect_ntfy_notification_state(event)
            if detected != req_state:
                return False, f"état détecté '{detected.upper()}' ≠ attendu '{req_state.upper()}'"

        return True, None

    def _matches_ntfy_workflow(self, wf: WorkflowDefinition, event: NtfyIncomingEvent, global_topics: list[str]) -> bool:
        matched, _ = self._check_ntfy_workflow_match(wf, event, global_topics)
        return matched

    async def ingest_ntfy_event(
        self,
        event: NtfyIncomingEvent,
        *,
        triggered_by: str,
    ) -> NtfyIngestResponse:
        decoded_title = _decode_rfc2047(event.title)
        normalized_event = event.model_copy(
            update={
                "topic": event.topic.strip().strip("/"),
                "title": decoded_title[:200],
            }
        )
        global_topics = self.ntfy_service.get_settings().incoming_topics
        sample_topic = normalized_event.topic or (global_topics[0] if global_topics else "direct")
        detected_state = detect_ntfy_notification_state(normalized_event)
        self._remember_ntfy_samples(
            [
                _build_ntfy_sample(
                    topic=sample_topic,
                    title=normalized_event.title,
                    message=normalized_event.message,
                    tags=normalized_event.tags,
                    timestamp=datetime.now(timezone.utc).isoformat(),
                )
            ],
            persist=True,
        )

        matched: list[WorkflowDefinition] = []
        topic_mismatch_reasons: list[str] = []
        other_mismatch_reasons: list[str] = []
        for wf in self._workflows.values():
            if wf.trigger.type != "ntfy":
                continue
            ok, reason = self._check_ntfy_workflow_match(wf, normalized_event, global_topics)
            if ok:
                matched.append(wf)
            elif reason and wf.enabled:
                entry = f"« {wf.name} » ({reason})"
                if reason.startswith("topic "):
                    other_mismatch_reasons.append(entry)
                else:
                    topic_mismatch_reasons.append(entry)
        mismatch_reasons = topic_mismatch_reasons + other_mismatch_reasons

        preview_text = (normalized_event.title or _strip_secret_lines(normalized_event.message))[:80]
        event_summary = f"[{sample_topic}] {preview_text or '(vide)'} — état: {detected_state.upper()}"

        # Update listener stats
        st = self.ntfy_service.get_listener_status()
        st.last_event_at = datetime.now(timezone.utc).isoformat()
        st.last_event_summary = event_summary[:200]
        st.events_received += 1

        if not matched:
            if mismatch_reasons:
                diag = "; ".join(mismatch_reasons[:3])
                msg = f"Aucun workflow NTFY actif ne correspond à cette alerte — {diag}."
            else:
                msg = "Aucun workflow NTFY actif configuré."
            st.last_match_result = msg[:240]
            self.ntfy_service.set_listener_status(st)
            return NtfyIngestResponse(
                status="ignored",
                matched_workflows=0,
                runs=[],
                message=msg,
            )

        names = ", ".join(wf.name for wf in matched[:3])
        st.last_match_result = f"{len(matched)} workflow(s) déclenché(s) : {names}"[:240]
        self.ntfy_service.set_listener_status(st)

        fallback_topic = global_topics[0] if global_topics else "direct"
        detail = f"Topic={normalized_event.topic or fallback_topic} | {normalized_event.title or normalized_event.message[:80]}"
        runs: list[WorkflowRunRecord] = []
        for wf in matched:
            run = await self.execute_workflow(
                wf.id,
                triggered_by=triggered_by,
                trigger_detail=detail,
            )
            runs.append(run)

        if self._on_workflow_executed:
            try:
                await self._on_workflow_executed()
            except Exception as exc:
                logger.debug("Post-workflow telemetry broadcast failed: %s", exc)

        return NtfyIngestResponse(
            status="ok",
            matched_workflows=len(matched),
            runs=runs,
            message=f"{len(matched)} workflow(s) déclenché(s) suite à l'alerte NTFY ({names}).",
        )

    async def fetch_ntfy_topic_samples(
        self,
        topic: str | None = None,
        *,
        limit: int = 150,
        since: str = "all",
    ) -> NtfyTopicSamplesResponse:
        """Fetch distinct recent notifications for a given NTFY topic (NTFY poll=1 + persisted local cache)."""
        cfg = self.ntfy_service.get_settings()
        raw_topic = (topic or "").strip() or (cfg.incoming_topics[0] if cfg.incoming_topics else "")
        try:
            clean_topic = validate_ntfy_topic(raw_topic, allow_empty=False)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        clean_since = (since or "all").strip().lower()
        if not NTFY_SINCE_RE.match(clean_since):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Paramètre 'since' invalide (ex: 'all', '24h', '7d', '30d').",
            )
        safe_limit = max(10, min(MAX_STORED_NTFY_SAMPLES, int(limit)))

        local_matching = [s for s in self._recent_ntfy_samples if s.topic == clean_topic]
        if self.settings.mock_mode:
            pool = local_matching or list(self._recent_ntfy_samples)
            relabelled = [s.model_copy(update={"topic": clean_topic}) for s in pool]
            all_unique = _dedupe_ntfy_samples(relabelled, limit=MAX_STORED_NTFY_SAMPLES)
            return NtfyTopicSamplesResponse(
                topic=clean_topic,
                source="mock",
                items=all_unique[:safe_limit],
                total_available=len(all_unique),
                limit=safe_limit,
                has_more=len(all_unique) > safe_limit,
            )

        if self.settings.irondock_env == "test":
            all_unique = _dedupe_ntfy_samples(local_matching, limit=MAX_STORED_NTFY_SAMPLES)
            return NtfyTopicSamplesResponse(
                topic=clean_topic,
                source="local_cache",
                items=all_unique[:safe_limit],
                total_available=len(all_unique),
                limit=safe_limit,
                has_more=len(all_unique) > safe_limit,
            )

        try:
            server_url = validate_ntfy_server_url(cfg.server_url)
        except ValueError as exc:
            all_unique = _dedupe_ntfy_samples(local_matching, limit=MAX_STORED_NTFY_SAMPLES)
            return NtfyTopicSamplesResponse(
                topic=clean_topic,
                source="local_cache",
                items=all_unique[:safe_limit],
                total_available=len(all_unique),
                limit=safe_limit,
                has_more=len(all_unique) > safe_limit,
                warning=str(exc),
            )

        poll_url = f"{server_url}/{clean_topic}/json?poll=1&since={clean_since}"
        auth_headers = {**self.ntfy_service.build_auth_headers(), "Accept-Encoding": "identity"}
        remote_samples: list[NtfyTopicNotificationSample] = []
        warning: str | None = None
        try:
            async with httpx.AsyncClient(
                timeout=12.0,
                verify=cfg.verify_ssl,
                follow_redirects=False,
            ) as client:
                target_url = poll_url
                resp = await client.get(target_url, headers=auth_headers)
                for _ in range(2):
                    if resp.status_code in {301, 302, 307, 308} and resp.headers.get("location"):
                        target_url = _resolve_safe_redirect_url(target_url, resp.headers["location"])
                        resp = await client.get(target_url, headers=auth_headers)
                    else:
                        break
            if 200 <= resp.status_code < 300:
                raw_bytes = resp.content
                if len(raw_bytes) > MAX_NTFY_POLL_BYTES:
                    # Keep the newest 4 MiB tail and advance past the first partial newline
                    tail = raw_bytes[-MAX_NTFY_POLL_BYTES:]
                    nl_idx = tail.find(b"\n")
                    raw_bytes = tail[nl_idx + 1 :] if nl_idx != -1 else tail
                raw_text = raw_bytes.decode("utf-8", errors="ignore")
                for line in reversed(raw_text.splitlines()):
                    if not line.strip():
                        continue
                    try:
                        frame = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if frame.get("event") != "message":
                        continue
                    ts_val = frame.get("time")
                    iso_ts = (
                        datetime.fromtimestamp(int(ts_val), tz=timezone.utc).isoformat()
                        if isinstance(ts_val, (int, float))
                        else None
                    )
                    remote_samples.append(
                        _build_ntfy_sample(
                            topic=str(frame.get("topic") or clean_topic),
                            title=str(frame.get("title") or ""),
                            message=str(frame.get("message") or ""),
                            tags=[str(t) for t in (frame.get("tags") or []) if isinstance(t, str)],
                            timestamp=iso_ts,
                        )
                    )
            else:
                warning = f"Serveur NTFY a répondu HTTP {resp.status_code} pour le topic '{clean_topic}'."
        except Exception as exc:
            warning = f"Impossible d'interroger le cache NTFY ({exc})."

        if remote_samples:
            self._remember_ntfy_samples(remote_samples, persist=True)

        all_unique = _dedupe_ntfy_samples(remote_samples + local_matching, limit=MAX_STORED_NTFY_SAMPLES)
        return NtfyTopicSamplesResponse(
            topic=clean_topic,
            source="ntfy_server" if remote_samples else "local_cache",
            items=all_unique[:safe_limit],
            total_available=len(all_unique),
            limit=safe_limit,
            has_more=len(all_unique) > safe_limit,
            warning=warning,
        )

    async def handle_alerts(self, alerts: list[HostAlert]) -> None:
        if not alerts:
            return
        now = time.monotonic()
        self._alert_cooldowns = {
            k: ts for k, ts in self._alert_cooldowns.items() if (now - ts) < ALERT_TRIGGER_COOLDOWN_SECONDS
        }
        for wf in list(self._workflows.values()):
            if not wf.enabled or wf.trigger.type != "alert":
                continue
            for alert in alerts:
                if wf.trigger.alert_source != "any" and alert.source != wf.trigger.alert_source:
                    continue
                if wf.trigger.alert_severity != "any" and alert.severity != wf.trigger.alert_severity:
                    continue
                key = f"{wf.id}:{alert.id}:{alert.severity}"
                if key in self._alert_cooldowns:
                    continue
                self._alert_cooldowns[key] = now
                await self.execute_workflow(
                    wf.id,
                    triggered_by=f"alert:{alert.source}",
                    trigger_detail=f"{alert.title} ({alert.severity})",
                )

    def _effective_listener_topics(self, configured_topics: list[str]) -> list[str]:
        """Combine NTFY Settings incoming topics with explicit topics defined on enabled NTFY workflows."""
        merged: list[str] = []
        seen: set[str] = set()
        for raw in configured_topics:
            clean = raw.strip().strip("/")
            if clean and clean not in seen:
                seen.add(clean)
                merged.append(clean)
        for wf in self._workflows.values():
            if wf.enabled and wf.trigger.type == "ntfy":
                clean = wf.trigger.ntfy_topic.strip().strip("/")
                if clean and clean not in seen:
                    seen.add(clean)
                    merged.append(clean)
            if len(merged) >= 20:
                break
        return merged

    async def sync_listener_if_topics_changed(self) -> None:
        """Restart the NTFY incoming listener when workflow CRUD adds/removes subscribed topics."""
        enabled, _server_url, configured_topics, _verify_ssl, _auth_headers = self.ntfy_service.get_incoming_stream_config()
        if not enabled:
            return
        effective = self._effective_listener_topics(configured_topics)
        if effective != self._listener_topics:
            await self.restart_listener()

    async def start(self) -> None:
        await self.restart_listener()

    async def stop(self) -> None:
        if self._listener_task and not self._listener_task.done():
            self._listener_task.cancel()
            try:
                await self._listener_task
            except asyncio.CancelledError:
                pass
        self._listener_task = None
        self._listener_signature = None
        self._listener_ready_event = None
        for task in list(self._dispatch_tasks):
            if not task.done():
                task.cancel()
        self._dispatch_tasks.clear()
        st = self.ntfy_service.get_listener_status()
        st.connected = False
        self.ntfy_service.set_listener_status(st)

    async def wait_listener_ready(self, timeout: float = 2.5) -> bool:
        """Wait until the live NTFY listener stream has confirmed subscription (avoids test-push race)."""
        ev = self._listener_ready_event
        if ev is None:
            return self.ntfy_service.get_listener_status().connected
        if ev.is_set():
            return True
        try:
            await asyncio.wait_for(ev.wait(), timeout=timeout)
            return True
        except asyncio.TimeoutError:
            return self.ntfy_service.get_listener_status().connected

    async def restart_listener(self, *, force: bool = False) -> None:
        enabled, server_url, configured_topics, verify_ssl, auth_headers = self.ntfy_service.get_incoming_stream_config()
        clean_server = server_url.rstrip("/")
        topics = self._effective_listener_topics(configured_topics)
        signature = (
            bool(enabled and topics),
            clean_server,
            tuple(topics),
            bool(verify_ssl),
            tuple(sorted(auth_headers.items())),
        )

        # Keep existing live stream untouched when config has not changed and listener is already connected
        if (
            not force
            and signature == self._listener_signature
            and signature[0]
            and (
                self.settings.mock_mode
                or self.settings.irondock_env == "test"
                or (
                    self._listener_task is not None
                    and not self._listener_task.done()
                    and self.ntfy_service.get_listener_status().connected
                )
            )
        ):
            return

        await self.stop()
        self._listener_topics = list(topics)
        self._listener_signature = signature
        prev = self.ntfy_service.get_listener_status()
        joined_topics = ", ".join(topics)
        st = NtfyListenerStatus(
            enabled=enabled and bool(topics),
            connected=False,
            topic=joined_topics,
            topics=topics,
            events_received=prev.events_received,
            last_event_at=prev.last_event_at,
            last_event_summary=prev.last_event_summary,
            last_match_result=prev.last_match_result,
        )
        if not enabled or not topics:
            self.ntfy_service.set_listener_status(st)
            return

        ready_event = asyncio.Event()
        self._listener_ready_event = ready_event

        if self.settings.mock_mode or self.settings.irondock_env == "test":
            st.connected = True
            self.ntfy_service.set_listener_status(st)
            ready_event.set()
            return

        self.ntfy_service.set_listener_status(st)
        self._listener_task = asyncio.create_task(
            self._ntfy_listener_loop(clean_server, topics, verify_ssl, auth_headers, ready_event),
            name="irondock-ntfy-listener",
        )
        # Wait briefly so NTFY confirms subscription ('open' event) before callers send test notifications
        await self.wait_listener_ready(timeout=3.0)

    def _spawn_stream_ingest(self, event: NtfyIncomingEvent) -> None:
        async def _runner() -> None:
            try:
                await self.ingest_ntfy_event(event, triggered_by=f"ntfy:{event.topic}")
            except Exception as exc:
                logger.warning("Error ingesting NTFY event on topic '%s': %s", event.topic, exc)

        task = asyncio.create_task(_runner(), name=f"irondock-ntfy-dispatch-{event.topic}")
        self._dispatch_tasks.add(task)
        task.add_done_callback(self._dispatch_tasks.discard)

    async def _ntfy_listener_loop(
        self,
        server_url: str,
        topics: list[str],
        verify_ssl: bool,
        auth_headers: dict[str, str],
        ready_event: asyncio.Event | None = None,
    ) -> None:
        backoff = 2.0
        topics_path = ",".join(topics)
        base_stream_url = f"{server_url}/{topics_path}/json"
        default_topic = topics[0] if topics else ""
        # Disable compression & caching so reverse proxies (Nginx/Traefik/Cloudflare) never buffer NDJSON lines
        stream_headers = {
            **auth_headers,
            "Accept-Encoding": "identity",
            "Cache-Control": "no-cache",
        }
        while True:
            try:
                async with httpx.AsyncClient(
                    # NTFY emits keepalive frames every ~30-45s; a 120s read timeout detects silently dropped TCP sockets
                    timeout=httpx.Timeout(connect=10.0, read=120.0, write=10.0, pool=10.0),
                    verify=verify_ssl,
                    follow_redirects=False,
                ) as client:
                    stream_url = base_stream_url
                    for _ in range(3):
                        async with client.stream("GET", stream_url, headers=stream_headers) as resp:
                            if resp.status_code in {301, 302, 307, 308} and resp.headers.get("location"):
                                stream_url = _resolve_safe_redirect_url(stream_url, resp.headers["location"])
                                continue
                            if resp.status_code != 200:
                                raise RuntimeError(f"HTTP {resp.status_code} sur {stream_url}")
                            backoff = 2.0
                            st = self.ntfy_service.get_listener_status()
                            st.connected = True
                            st.last_error = None
                            self.ntfy_service.set_listener_status(st)
                            logger.info("Connected to NTFY incoming stream: %s", stream_url)

                            async for line in resp.aiter_lines():
                                if not line.strip():
                                    continue
                                try:
                                    frame = json.loads(line)
                                except json.JSONDecodeError:
                                    continue
                                event_kind = frame.get("event")
                                if event_kind == "open":
                                    if ready_event is not None:
                                        ready_event.set()
                                    continue
                                if event_kind != "message":
                                    if ready_event is not None:
                                        ready_event.set()
                                    continue
                                if ready_event is not None:
                                    ready_event.set()

                                frame_id = str(frame.get("id") or "").strip()
                                if frame_id:
                                    if frame_id in self._seen_ntfy_ids:
                                        continue
                                    self._seen_ntfy_ids.append(frame_id)
                                # Optional shared-secret validation inside incoming NTFY messages
                                raw_msg = str(frame.get("message") or "")
                                raw_title = _decode_rfc2047(str(frame.get("title") or ""))
                                raw_tags = [str(t) for t in (frame.get("tags") or []) if isinstance(t, str)]
                                evt_topic = str(frame.get("topic") or default_topic).strip().strip("/")
                                if self.ntfy_service.has_incoming_secret(topic=evt_topic):
                                    # Accept secret via line "secret:<val>" or tag "secret:<val>"
                                    provided = None
                                    for t in raw_tags:
                                        if t.lower().startswith("secret:"):
                                            provided = t.split(":", 1)[1].strip()
                                            break
                                    if not provided:
                                        for msg_line in raw_msg.splitlines():
                                            if msg_line.strip().lower().startswith("secret:"):
                                                provided = msg_line.split(":", 1)[1].strip()
                                                break
                                    if not self.ntfy_service.verify_incoming_secret(provided, topic=evt_topic):
                                        scope_label = (
                                            f"secret dédié au topic '{evt_topic}'"
                                            if self.ntfy_service.has_dedicated_topic_secret(evt_topic)
                                            else "secret partagé global"
                                        )
                                        st = self.ntfy_service.get_listener_status()
                                        st.last_event_at = datetime.now(timezone.utc).isoformat()
                                        st.last_event_summary = f"[{evt_topic}] {(raw_title or raw_msg)[:80]}"[:200]
                                        st.last_match_result = (
                                            f"Message ignoré sur '{evt_topic}' : {scope_label} absent ou invalide "
                                            "(ajoutez 'secret:...' dans le message/tag ou ajustez le secret dans Paramètres → NTFY)."
                                        )
                                        self.ntfy_service.set_listener_status(st)
                                        logger.warning(
                                            "Ignored NTFY incoming message on topic '%s' (invalid or missing %s)",
                                            evt_topic,
                                            scope_label,
                                        )
                                        continue

                                event = NtfyIncomingEvent(
                                    topic=evt_topic,
                                    title=raw_title[:200],
                                    message=raw_msg[:2048],
                                    tags=raw_tags[:16],
                                    priority=frame.get("priority"),
                                )
                                self._spawn_stream_ingest(event)
                            break
                await asyncio.sleep(1.0)
            except asyncio.CancelledError:
                break
            except httpx.ReadTimeout:
                logger.debug("NTFY stream keepalive read timeout on %s; reconnecting", base_stream_url)
                await asyncio.sleep(1.0)
            except Exception as exc:
                st = self.ntfy_service.get_listener_status()
                st.connected = False
                st.last_error = str(exc)[:200]
                self.ntfy_service.set_listener_status(st)
                logger.warning("NTFY incoming stream disconnected (%s); retrying in %.0fs", exc, backoff)
                await asyncio.sleep(backoff)
                backoff = min(60.0, backoff * 2)
