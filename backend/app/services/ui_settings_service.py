"""Modular UI settings service (enabled modules, layout ordering, installed themes, Git store config & shapes)."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

from app.core.config import Settings
from app.models.schemas import (
    CustomThemeDefinition,
    DashboardSectionId,
    NavSectionId,
    UiSettings,
)

logger = logging.getLogger("irondock.ui_settings")

# Only the core base OpenShift theme ("default") is permanently built-in and non-deletable.
# All other themes live in Git (Theme/) and are imported/deleted dynamically via the Theme Store.
BUILTIN_THEME_IDS = {"default"}
DEFAULT_THEME_STORE_REPO_URL = "https://github.com/ByMax69/IronDock"
DEFAULT_THEME_STORE_BRANCH = "main"

DEFAULT_DASHBOARD_ORDER: list[DashboardSectionId] = ["resources", "network", "mounts", "smart"]
DEFAULT_NAV_ORDER: list[NavSectionId] = ["dashboard", "vms", "containers", "updates", "workflows", "storage"]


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


def _sanitize_repo_url(raw: str) -> str:
    clean = (raw or "").strip()
    if not clean:
        return DEFAULT_THEME_STORE_REPO_URL
    if clean.lower() == "local":
        return "local"
    if clean.startswith(("https://", "http://")):
        return clean.rstrip("/")
    return DEFAULT_THEME_STORE_REPO_URL


def sanitize_ui_settings(candidate: UiSettings) -> UiSettings:
    """Validate and normalize UI settings (deduplicated orders, valid theme_id, reserved default ID)."""
    dash_order = _normalize_order(list(candidate.dashboard_order), DEFAULT_DASHBOARD_ORDER)
    nav_order = _normalize_order(list(candidate.nav_order), DEFAULT_NAV_ORDER)

    # Deduplicate installed/custom themes and prevent shadowing the protected "default" base theme
    custom_themes: list[CustomThemeDefinition] = []
    seen_ids: set[str] = set()
    for theme in candidate.custom_themes:
        if theme.id in BUILTIN_THEME_IDS or theme.id in seen_ids:
            continue
        seen_ids.add(theme.id)
        custom_themes.append(theme)

    allowed_theme_ids = BUILTIN_THEME_IDS | seen_ids
    theme_id = candidate.theme_id if candidate.theme_id in allowed_theme_ids else "default"

    branch = (candidate.theme_store_branch or DEFAULT_THEME_STORE_BRANCH).strip().strip("/")
    if not branch or ".." in branch:
        branch = DEFAULT_THEME_STORE_BRANCH

    return UiSettings(
        modules=candidate.modules,
        dashboard_order=dash_order,
        nav_order=nav_order,
        theme_id=theme_id,
        layout_preset=candidate.layout_preset,
        shape_style=candidate.shape_style,
        matrix_rain_enabled=candidate.matrix_rain_enabled,
        theme_store_repo_url=_sanitize_repo_url(candidate.theme_store_repo_url),
        theme_store_branch=branch,
        custom_themes=custom_themes[:32],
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

    def update_store_config(self, repo_url: str, branch: str) -> UiSettings:
        cur = self.get_settings()
        cur.theme_store_repo_url = _sanitize_repo_url(repo_url)
        cur.theme_store_branch = (branch or DEFAULT_THEME_STORE_BRANCH).strip().strip("/") or DEFAULT_THEME_STORE_BRANCH
        return self.update_settings(cur)

    def upsert_theme(self, theme: CustomThemeDefinition, activate: bool = True) -> UiSettings:
        if theme.id in BUILTIN_THEME_IDS:
            raise ValueError("L'identifiant 'default' est réservé au thème de base.")
        cur = self.get_settings()
        remaining = [t for t in cur.custom_themes if t.id != theme.id]
        remaining.append(theme)
        cur.custom_themes = remaining
        if activate:
            cur.theme_id = theme.id
        return self.update_settings(cur)

    def delete_theme(self, theme_id: str) -> UiSettings:
        if theme_id in BUILTIN_THEME_IDS:
            raise ValueError("Le thème de base IronDock ('default') ne peut pas être supprimé.")
        cur = self.get_settings()
        before = len(cur.custom_themes)
        cur.custom_themes = [t for t in cur.custom_themes if t.id != theme_id]
        if len(cur.custom_themes) == before:
            raise KeyError(f"Thème '{theme_id}' introuvable.")
        if cur.theme_id == theme_id:
            cur.theme_id = "default"
        return self.update_settings(cur)
