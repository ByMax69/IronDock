"""Modular UI settings service (enabled modules, layout ordering, themes and shape styles)."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

from app.core.config import Settings
from app.models.schemas import (
    DashboardSectionId,
    NavSectionId,
    UiSettings,
)

logger = logging.getLogger("irondock.ui_settings")

BUILTIN_THEME_IDS = {
    "default",
    "matrix",
    "ocean",
    "apple",
    "debian",
    "suse",
    "fma",
    "dmc",
    "ff7_cloud",
    "ff7_sephiroth",
    "star_wars",
}
DEFAULT_DASHBOARD_ORDER: list[DashboardSectionId] = ["resources", "network", "mounts", "smart"]
DEFAULT_NAV_ORDER: list[NavSectionId] = ["dashboard", "vms", "containers", "storage"]


def _normalize_order(order: list, canonical: list) -> list:
    """Deduplicate an ordering list and append any missing canonical entries."""
    seen: set = set()
    result = []
    for item in order:
        if item in canonical and item not in seen:
            seen.add(item)
            result.append(item)
    for item in canonical:
        if item not in seen:
            result.append(item)
    return result


def sanitize_ui_settings(candidate: UiSettings) -> UiSettings:
    """Validate and normalize UI settings (deduplicated orders, valid theme_id, reserved IDs)."""
    dash_order = _normalize_order(list(candidate.dashboard_order), DEFAULT_DASHBOARD_ORDER)
    nav_order = _normalize_order(list(candidate.nav_order), DEFAULT_NAV_ORDER)

    # Deduplicate custom themes and prevent overriding built-in theme IDs
    custom_themes = []
    seen_ids: set[str] = set()
    for theme in candidate.custom_themes:
        if theme.id in BUILTIN_THEME_IDS or theme.id in seen_ids:
            continue
        seen_ids.add(theme.id)
        custom_themes.append(theme)

    allowed_theme_ids = BUILTIN_THEME_IDS | seen_ids
    theme_id = candidate.theme_id if candidate.theme_id in allowed_theme_ids else "default"

    return UiSettings(
        modules=candidate.modules,
        dashboard_order=dash_order,
        nav_order=nav_order,
        theme_id=theme_id,
        shape_style=candidate.shape_style,
        matrix_rain_enabled=candidate.matrix_rain_enabled,
        custom_themes=custom_themes[:10],
    )


class UiSettingsService:
    """Loads, validates and persists modular UI configuration in /data/ui_settings.json."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._file = Path(settings.data_dir) / "ui_settings.json"
        self._current = UiSettings()
        self._load()

    def _load(self) -> None:
        if self.settings.irondock_env == "test" or not self._file.exists():
            return
        try:
            raw = json.loads(self._file.read_text(encoding="utf-8"))
            self._current = sanitize_ui_settings(UiSettings.model_validate(raw))
        except Exception as exc:
            logger.warning("Could not load UI settings (%s): %s", self._file, exc)

    def _save(self) -> None:
        if self.settings.irondock_env == "test":
            return
        try:
            self._file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._file.with_suffix(".tmp")
            tmp.write_text(self._current.model_dump_json(indent=2), encoding="utf-8")
            try:
                tmp.chmod(0o600)
            except OSError:
                pass
            os.replace(tmp, self._file)
        except OSError as exc:
            logger.debug("Skipping UI settings persistence: %s", exc)

    def get_settings(self) -> UiSettings:
        return self._current.model_copy(deep=True)

    def update_settings(self, new_settings: UiSettings) -> UiSettings:
        self._current = sanitize_ui_settings(new_settings)
        self._save()
        return self.get_settings()
