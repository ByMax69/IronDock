"""Structured JSON audit logging for sensitive actions."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any

audit_logger = logging.getLogger("irondock.audit")


def configure_logging(level: str = "INFO") -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )


def record_audit_event(
    *,
    actor: str,
    role: str,
    action: str,
    target: str,
    outcome: str = "success",
    client_ip: str = "unknown",
    details: dict[str, Any] | None = None,
) -> None:
    """Emit a structured JSON audit record to stdout/log stream."""
    payload = {
        "event": "audit",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "actor": actor,
        "role": role,
        "action": action,
        "target": target,
        "outcome": outcome,
        "client_ip": client_ip,
        "details": details or {},
    }
    audit_logger.info(json.dumps(payload, ensure_ascii=False))
