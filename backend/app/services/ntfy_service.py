"""NTFY push notification service with SSRF guardrails, alert deduplication, and secure persistence."""

from __future__ import annotations

import base64
import hmac
import ipaddress
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException, status

from app.core.config import Settings
from app.models.schemas import (
    HostAlert,
    NtfyAuthMode,
    NtfyListenerStatus,
    NtfyPriority,
    NtfySettings,
    NtfySettingsUpdate,
    NtfyTestResponse,
    NtfyTopicRoutes,
)

logger = logging.getLogger("irondock.ntfy")

NTFY_TOPIC_RE = re.compile(r"^[a-zA-Z0-9._-]{1,64}$")
SAFE_HEADER_RE = re.compile(r"[\r\n\x00]")
ALERT_COOLDOWN_SECONDS = 900.0


def validate_ntfy_server_url(raw_url: str) -> str:
    """Validate an NTFY server base URL (anti-SSRF against cloud metadata / invalid schemes)."""
    clean = (raw_url or "").strip().rstrip("/")
    if not clean:
        return "https://ntfy.sh"
    if SAFE_HEADER_RE.search(clean) or len(clean) > 256:
        raise ValueError("URL serveur NTFY invalide.")
    try:
        parsed = urlparse(clean)
    except ValueError as exc:
        raise ValueError("URL serveur NTFY malformée.") from exc

    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Le serveur NTFY doit utiliser http:// ou https://.")
    if parsed.username or parsed.password:
        raise ValueError("Ne placez pas d'identifiants dans l'URL NTFY : utilisez les champs d'authentification dédiés.")
    if parsed.query or parsed.fragment:
        raise ValueError("L'URL de base NTFY ne doit pas contenir de paramètres ou d'ancre.")

    host = parsed.hostname.lower()
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_unspecified or ip.is_multicast or ip.is_reserved:
            raise ValueError("Adresse IP NTFY interdite (metadata, link-local, multicast ou non spécifiée).")
    except ValueError as exc:
        if "interdite" in str(exc):
            raise
        if host in {"metadata.google.internal", "metadata", "169.254.169.254"}:
            raise ValueError("Hôte NTFY interdit (protection anti-SSRF).")

    return clean


def validate_ntfy_topic(raw_topic: str, *, allow_empty: bool = True) -> str:
    clean = (raw_topic or "").strip().strip("/")
    if not clean:
        if allow_empty:
            return ""
        raise ValueError("Le topic NTFY est requis.")
    if not NTFY_TOPIC_RE.match(clean):
        raise ValueError("Topic NTFY invalide (autorisé : lettres, chiffres, '.', '_', '-', 1 à 64 caractères).")
    return clean


def validate_ntfy_topics(raw_topics: list[str], *, allow_empty: bool = True) -> list[str]:
    """Validate and deduplicate a list of up to 20 NTFY topic names."""
    result: list[str] = []
    seen: set[str] = set()
    for raw in raw_topics:
        clean = validate_ntfy_topic(raw, allow_empty=True)
        if not clean or clean in seen:
            continue
        seen.add(clean)
        result.append(clean)
        if len(result) > 20:
            raise ValueError("Maximum 20 topics NTFY autorisés.")
    if not result and not allow_empty:
        raise ValueError("Au moins un topic NTFY est requis.")
    return result


def _sanitize_header_value(val: str, max_len: int = 200) -> str:
    return SAFE_HEADER_RE.sub(" ", val or "").strip()[:max_len]


def _encode_ntfy_header(val: str, max_len: int = 200) -> str:
    """Return an ASCII-safe HTTP header value using RFC 2047 UTF-8 Base64 when non-ASCII characters are present."""
    clean = _sanitize_header_value(val, max_len)
    if not clean or clean.isascii():
        return clean
    b64 = base64.b64encode(clean.encode("utf-8")).decode("ascii")
    return f"=?UTF-8?B?{b64}?="


def _sanitize_ascii_header_value(val: str, max_len: int = 512) -> str:
    return _sanitize_header_value(val, max_len).encode("ascii", "ignore").decode("ascii").strip()


class NtfyService:
    """Manages NTFY push settings, outbound notifications, and incoming listener credentials."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._file = Path(settings.data_dir) / "ntfy_settings.json"
        self._state: dict[str, Any] = {
            "enabled": False,
            "server_url": "https://ntfy.sh",
            "topic": "",
            "topics": [],
            "auth_mode": "none",
            "username": "",
            "token": "",
            "password": "",
            "priority": "default",
            "verify_ssl": True,
            "notify_on_alerts": True,
            "notify_on_host_alerts": True,
            "notify_on_smart_alerts": True,
            "notify_on_fstab_alerts": True,
            "notify_on_connector_alerts": True,
            "notify_on_container_updates": True,
            "notify_on_workflow_runs": False,
            "topic_routes": {
                "host": "",
                "smart": "",
                "fstab": "",
                "connectors": "",
                "container_updates": "",
                "workflows": "",
            },
            "incoming_enabled": False,
            "incoming_topic": "",
            "incoming_topics": [],
            "incoming_secret": "",
            "incoming_topic_secrets": {},
        }
        self._listener_status = NtfyListenerStatus()
        self._alert_sent_ts: dict[str, float] = {}
        self._load()

    def _load(self) -> None:
        if self.settings.irondock_env == "test" or not self._file.exists():
            return
        try:
            raw = json.loads(self._file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                self._state.update(raw)
                # Backward compatibility migration from single topic / bundled alerts -> per-module alerts & routes
                if not self._state.get("topics") and self._state.get("topic"):
                    self._state["topics"] = [str(self._state["topic"])]
                if not self._state.get("incoming_topics") and self._state.get("incoming_topic"):
                    self._state["incoming_topics"] = [str(self._state["incoming_topic"])]
                legacy_alerts = bool(raw.get("notify_on_alerts", True))
                for k in (
                    "notify_on_host_alerts",
                    "notify_on_smart_alerts",
                    "notify_on_fstab_alerts",
                    "notify_on_connector_alerts",
                ):
                    if k not in raw:
                        self._state[k] = legacy_alerts
                if not isinstance(self._state.get("topic_routes"), dict):
                    self._state["topic_routes"] = NtfyTopicRoutes().model_dump()
                if not isinstance(self._state.get("incoming_topic_secrets"), dict):
                    self._state["incoming_topic_secrets"] = {}
        except Exception as exc:
            logger.warning("Could not load NTFY settings (%s): %s", self._file, exc)

    def _save(self) -> None:
        if self.settings.irondock_env == "test":
            return
        try:
            self._file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._file.with_suffix(".tmp")
            tmp.write_text(json.dumps(self._state, indent=2, ensure_ascii=False), encoding="utf-8")
            try:
                tmp.chmod(0o600)
            except OSError:
                pass
            os.replace(tmp, self._file)
        except OSError as exc:
            logger.debug("Skipping NTFY settings persistence: %s", exc)

    def set_listener_status(self, st: NtfyListenerStatus) -> None:
        self._listener_status = st

    def get_listener_status(self) -> NtfyListenerStatus:
        return self._listener_status.model_copy(deep=True)

    def get_settings(self) -> NtfySettings:
        topics = [str(t) for t in (self._state.get("topics") or []) if str(t).strip()]
        if not topics and self._state.get("topic"):
            topics = [str(self._state["topic"])]
        incoming_topics = [str(t) for t in (self._state.get("incoming_topics") or []) if str(t).strip()]
        if not incoming_topics and self._state.get("incoming_topic"):
            incoming_topics = [str(self._state["incoming_topic"])]

        host_al = bool(self._state.get("notify_on_host_alerts", True))
        smart_al = bool(self._state.get("notify_on_smart_alerts", True))
        fstab_al = bool(self._state.get("notify_on_fstab_alerts", True))
        conn_al = bool(self._state.get("notify_on_connector_alerts", True))
        routes = NtfyTopicRoutes.model_validate(self._state.get("topic_routes") or {})

        topic_secrets_raw = self._state.get("incoming_topic_secrets") or {}
        topic_secrets_set = sorted(
            str(k).strip()
            for k, v in topic_secrets_raw.items()
            if str(k).strip() and str(v or "").strip()
        )

        return NtfySettings(
            enabled=bool(self._state["enabled"]),
            server_url=str(self._state["server_url"]),
            topic=topics[0] if topics else "",
            topics=topics,
            auth_mode=self._state["auth_mode"],
            username=str(self._state["username"]),
            token_set=bool(self._state["token"]),
            password_set=bool(self._state["password"]),
            priority=self._state["priority"],
            verify_ssl=bool(self._state["verify_ssl"]),
            notify_on_alerts=host_al or smart_al or fstab_al or conn_al,
            notify_on_host_alerts=host_al,
            notify_on_smart_alerts=smart_al,
            notify_on_fstab_alerts=fstab_al,
            notify_on_connector_alerts=conn_al,
            notify_on_container_updates=bool(self._state["notify_on_container_updates"]),
            notify_on_workflow_runs=bool(self._state["notify_on_workflow_runs"]),
            topic_routes=routes,
            incoming_enabled=bool(self._state["incoming_enabled"]),
            incoming_topic=incoming_topics[0] if incoming_topics else "",
            incoming_topics=incoming_topics,
            incoming_secret_set=bool(self._state["incoming_secret"]),
            incoming_topic_secrets_set=topic_secrets_set,
            listener_status=self.get_listener_status(),
        )

    def update_settings(self, payload: NtfySettingsUpdate) -> NtfySettings:
        try:
            server_url = validate_ntfy_server_url(payload.server_url)
            raw_out = payload.topics if payload.topics is not None else ([payload.topic] if payload.topic else [])
            topics = validate_ntfy_topics(raw_out, allow_empty=not payload.enabled)
            raw_in = (
                payload.incoming_topics
                if payload.incoming_topics is not None
                else ([payload.incoming_topic] if payload.incoming_topic else [])
            )
            incoming_topics = validate_ntfy_topics(raw_in, allow_empty=not payload.incoming_enabled)
            raw_routes = payload.topic_routes or NtfyTopicRoutes.model_validate(self._state.get("topic_routes") or {})
            validated_routes = NtfyTopicRoutes(
                host=validate_ntfy_topic(raw_routes.host, allow_empty=True),
                smart=validate_ntfy_topic(raw_routes.smart, allow_empty=True),
                fstab=validate_ntfy_topic(raw_routes.fstab, allow_empty=True),
                connectors=validate_ntfy_topic(raw_routes.connectors, allow_empty=True),
                container_updates=validate_ntfy_topic(raw_routes.container_updates, allow_empty=True),
                workflows=validate_ntfy_topic(raw_routes.workflows, allow_empty=True),
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

        host_al = bool(payload.notify_on_alerts if payload.notify_on_host_alerts is None else payload.notify_on_host_alerts)
        smart_al = bool(payload.notify_on_alerts if payload.notify_on_smart_alerts is None else payload.notify_on_smart_alerts)
        fstab_al = bool(payload.notify_on_alerts if payload.notify_on_fstab_alerts is None else payload.notify_on_fstab_alerts)
        conn_al = bool(
            payload.notify_on_alerts if payload.notify_on_connector_alerts is None else payload.notify_on_connector_alerts
        )

        self._state["enabled"] = bool(payload.enabled)
        self._state["server_url"] = server_url
        self._state["topics"] = topics
        self._state["topic"] = topics[0] if topics else ""
        self._state["auth_mode"] = payload.auth_mode
        self._state["username"] = (payload.username or "").strip()[:128]
        self._state["priority"] = payload.priority
        self._state["verify_ssl"] = bool(payload.verify_ssl)
        self._state["notify_on_host_alerts"] = host_al
        self._state["notify_on_smart_alerts"] = smart_al
        self._state["notify_on_fstab_alerts"] = fstab_al
        self._state["notify_on_connector_alerts"] = conn_al
        self._state["notify_on_alerts"] = host_al or smart_al or fstab_al or conn_al
        self._state["notify_on_container_updates"] = bool(payload.notify_on_container_updates)
        self._state["notify_on_workflow_runs"] = bool(payload.notify_on_workflow_runs)
        self._state["topic_routes"] = validated_routes.model_dump()
        self._state["incoming_enabled"] = bool(payload.incoming_enabled)
        self._state["incoming_topics"] = incoming_topics
        self._state["incoming_topic"] = incoming_topics[0] if incoming_topics else ""

        if payload.clear_token:
            self._state["token"] = ""
        elif payload.token is not None and payload.token.strip():
            self._state["token"] = payload.token.strip()

        if payload.clear_password:
            self._state["password"] = ""
        elif payload.password is not None and payload.password.strip():
            self._state["password"] = payload.password.strip()

        if payload.clear_incoming_secret:
            self._state["incoming_secret"] = ""
        elif payload.incoming_secret is not None and payload.incoming_secret.strip():
            self._state["incoming_secret"] = payload.incoming_secret.strip()

        existing_topic_secrets: dict[str, str] = {
            str(k).strip(): str(v).strip()
            for k, v in (self._state.get("incoming_topic_secrets") or {}).items()
            if str(k).strip() and str(v or "").strip()
        }
        for raw_clear_topic in payload.clear_incoming_topic_secrets:
            clean_t = raw_clear_topic.strip().strip("/")
            if clean_t:
                existing_topic_secrets.pop(clean_t, None)
        if payload.incoming_topic_secrets is not None:
            for raw_t, raw_sec in payload.incoming_topic_secrets.items():
                try:
                    clean_t = validate_ntfy_topic(raw_t, allow_empty=False)
                except ValueError as exc:
                    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
                clean_sec = (raw_sec or "").strip()[:256]
                if clean_sec:
                    existing_topic_secrets[clean_t] = clean_sec
        if len(existing_topic_secrets) > 40:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Maximum 40 secrets par topic autorisés.",
            )
        self._state["incoming_topic_secrets"] = existing_topic_secrets

        self._save()
        return self.get_settings()

    def build_auth_headers(self) -> dict[str, str]:
        mode: NtfyAuthMode = self._state.get("auth_mode", "none")
        if mode == "token" and self._state.get("token"):
            return {"Authorization": f"Bearer {_sanitize_ascii_header_value(str(self._state['token']), 512)}"}
        if mode == "basic" and self._state.get("username") and self._state.get("password"):
            raw = f"{self._state['username']}:{self._state['password']}".encode("utf-8")
            return {"Authorization": f"Basic {base64.b64encode(raw).decode('ascii')}"}
        return {}

    def resolve_incoming_secret(self, topic: str | None = None) -> str:
        """Return the effective shared secret for a topic (dedicated topic secret first, else global default)."""
        clean_topic = (topic or "").strip().strip("/")
        topic_secrets = self._state.get("incoming_topic_secrets") or {}
        if clean_topic and isinstance(topic_secrets, dict):
            per_topic = str(topic_secrets.get(clean_topic) or "").strip()
            if per_topic:
                return per_topic
        return str(self._state.get("incoming_secret") or "").strip()

    def verify_incoming_secret(self, provided: str | None, *, topic: str | None = None) -> bool:
        expected = self.resolve_incoming_secret(topic)
        if not expected:
            return True
        if not provided:
            return False
        return hmac.compare_digest(expected, provided.strip())

    def has_incoming_secret(self, *, topic: str | None = None) -> bool:
        return bool(self.resolve_incoming_secret(topic))

    def has_dedicated_topic_secret(self, topic: str | None) -> bool:
        clean_topic = (topic or "").strip().strip("/")
        topic_secrets = self._state.get("incoming_topic_secrets") or {}
        return bool(clean_topic and isinstance(topic_secrets, dict) and str(topic_secrets.get(clean_topic) or "").strip())

    def get_incoming_stream_config(self) -> tuple[bool, str, list[str], bool, dict[str, str]]:
        incoming_topics = [str(t) for t in (self._state.get("incoming_topics") or []) if str(t).strip()]
        if not incoming_topics and self._state.get("incoming_topic"):
            incoming_topics = [str(self._state["incoming_topic"])]
        return (
            bool(self._state.get("incoming_enabled")),
            str(self._state.get("server_url") or "https://ntfy.sh"),
            incoming_topics,
            bool(self._state.get("verify_ssl", True)),
            self.build_auth_headers(),
        )

    @property
    def notify_on_alerts(self) -> bool:
        return bool(self._state.get("enabled")) and bool(self._state.get("notify_on_alerts"))

    @property
    def notify_on_container_updates(self) -> bool:
        return bool(self._state.get("enabled")) and bool(self._state.get("notify_on_container_updates"))

    @property
    def notify_on_workflow_runs(self) -> bool:
        return bool(self._state.get("enabled")) and bool(self._state.get("notify_on_workflow_runs"))

    async def send_notification(
        self,
        *,
        title: str,
        message: str,
        priority: NtfyPriority | None = None,
        tags: list[str] | None = None,
        topic_override: str | None = None,
        force: bool = False,
    ) -> tuple[bool, str]:
        if not force and not self._state.get("enabled"):
            return False, "Notifications NTFY désactivées."

        try:
            server_url = validate_ntfy_server_url(str(self._state.get("server_url") or ""))
            if topic_override:
                target_topics = [validate_ntfy_topic(topic_override, allow_empty=False)]
            else:
                configured = [str(t) for t in (self._state.get("topics") or []) if str(t).strip()]
                if not configured and self._state.get("topic"):
                    configured = [str(self._state["topic"])]
                target_topics = validate_ntfy_topics(configured, allow_empty=False)
        except ValueError as exc:
            return False, str(exc)

        clean_title = _sanitize_header_value(title or "IronDock", 120)
        clean_priority = priority or self._state.get("priority", "default")
        clean_tags = ",".join(
            _sanitize_ascii_header_value(t, 32) for t in (tags or []) if _sanitize_ascii_header_value(t, 32)
        )

        if self.settings.mock_mode or self.settings.irondock_env == "test":
            joined = ", ".join(target_topics)
            logger.info("NTFY simulated push [%s/%s] (%s): %s", server_url, joined, clean_priority, clean_title)
            return True, f"Notification NTFY envoyée (mode démo/test) vers {server_url} ({joined})."

        headers = self.build_auth_headers()
        headers["Content-Type"] = "text/plain; charset=utf-8"
        headers["Title"] = _encode_ntfy_header(clean_title, 120)
        headers["Priority"] = str(clean_priority)
        if clean_tags:
            headers["Tags"] = clean_tags

        delivered: list[str] = []
        errors: list[str] = []
        try:
            async with httpx.AsyncClient(
                timeout=10.0,
                verify=bool(self._state.get("verify_ssl", True)),
                follow_redirects=False,
            ) as client:
                for topic in target_topics:
                    url = f"{server_url}/{topic}"
                    try:
                        resp = await client.post(url, content=(message or "").encode("utf-8"), headers=headers)
                        if 200 <= resp.status_code < 300:
                            delivered.append(topic)
                        else:
                            errors.append(f"{topic}: HTTP {resp.status_code}")
                    except Exception as exc:
                        errors.append(f"{topic}: {exc}")
        except Exception as exc:
            logger.warning("Failed to push NTFY notification to %s: %s", server_url, exc)
            return False, f"Impossible de joindre le serveur NTFY : {exc}"

        if delivered and not errors:
            return True, f"Notification NTFY délivrée sur {', '.join(delivered)} ({server_url})."
        if delivered and errors:
            return True, f"Délivrée sur {', '.join(delivered)} ; erreurs sur {', '.join(errors)}."
        return False, f"Échec de l'envoi NTFY ({'; '.join(errors)})."

    async def send_test(
        self,
        title: str,
        message: str,
        priority: NtfyPriority | None = None,
        topic: str | None = None,
    ) -> NtfyTestResponse:
        server_url = str(self._state.get("server_url") or "")
        configured = [str(t) for t in (self._state.get("topics") or []) if str(t).strip()]
        if not configured and self._state.get("topic"):
            configured = [str(self._state["topic"])]
        target_topics = [topic.strip()] if (topic and topic.strip()) else configured
        if not target_topics:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Configurez d'abord au moins un topic NTFY avant d'envoyer une notification de test.",
            )
        ok, detail = await self.send_notification(
            title=title,
            message=message,
            priority=priority,
            tags=["white_check_mark", "irondock"],
            topic_override=topic.strip() if (topic and topic.strip()) else None,
            force=True,
        )
        return NtfyTestResponse(
            status="ok" if ok else "error",
            message=detail,
            topic=target_topics[0],
            topics=target_topics,
            server_url=server_url,
        )

    @staticmethod
    def classify_alert_category(alert: HostAlert) -> str:
        if alert.source == "smart":
            return "smart"
        if alert.source == "fstab" or alert.id.startswith("mount-"):
            return "fstab"
        if alert.source in {"libvirt", "docker"}:
            return "connectors"
        return "host"

    def is_category_enabled(self, category: str) -> bool:
        if not self._state.get("enabled"):
            return False
        mapping = {
            "host": "notify_on_host_alerts",
            "smart": "notify_on_smart_alerts",
            "fstab": "notify_on_fstab_alerts",
            "connectors": "notify_on_connector_alerts",
            "container_updates": "notify_on_container_updates",
            "workflows": "notify_on_workflow_runs",
        }
        key = mapping.get(category)
        return bool(self._state.get(key, False)) if key else False

    def resolve_topic_override(self, category: str) -> str | None:
        routes = self._state.get("topic_routes") or {}
        if isinstance(routes, dict):
            val = str(routes.get(category) or "").strip()
            if val:
                return val
        return None

    async def notify_alerts(self, alerts: list[HostAlert]) -> None:
        if not self._state.get("enabled") or not alerts:
            return
        now = time.monotonic()
        # Clean stale cooldown records
        self._alert_sent_ts = {
            k: ts for k, ts in self._alert_sent_ts.items() if (now - ts) < ALERT_COOLDOWN_SECONDS
        }
        category_labels = {
            "host": "Hôte",
            "smart": "SMART",
            "fstab": "fstab",
            "connectors": "Connecteur",
        }
        for alert in alerts:
            if alert.severity not in {"warning", "critical"}:
                continue
            category = self.classify_alert_category(alert)
            if not self.is_category_enabled(category):
                continue
            fingerprint = f"{category}:{alert.id}:{alert.severity}:{alert.message}"
            if fingerprint in self._alert_sent_ts:
                continue
            self._alert_sent_ts[fingerprint] = now
            prio: NtfyPriority = "high" if alert.severity == "critical" else "default"
            tags = ["rotating_light" if alert.severity == "critical" else "warning", category, "irondock"]
            label = category_labels.get(category, alert.source)
            await self.send_notification(
                title=f"[IronDock • {label}] {alert.title}",
                message=f"{alert.message}\nModule : {label} • Niveau : {alert.severity.upper()} • {datetime.now(timezone.utc).strftime('%H:%M UTC')}",
                priority=prio,
                tags=tags,
                topic_override=self.resolve_topic_override(category),
            )
