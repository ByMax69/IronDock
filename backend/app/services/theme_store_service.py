"""Git Theme Store service: browse, import & delete themes from Git (Theme/) or bundled local catalog.

Security hardening:
- Anti-SSRF validation on all remote Git/raw URLs (rejects loopback, link-local/cloud metadata,
  unspecified, multicast, reserved IPs, non-HTTP(S) schemes and blind redirects).
- Zero CSS injection: all theme definitions pass Pydantic strict #RRGGBB + closed-enum validation.
- Strict binary asset validation: allows ONLY .png/.webp/.jpg/.jpeg (max 2 MB) verified by real
  magic bytes — blocks SVG/HTML/JS uploads/downloads from untrusted Git repositories.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import re
import shutil
import socket
from pathlib import Path
from urllib.parse import urlparse

import httpx

from app.core.config import Settings
from app.models.schemas import (
    CustomThemeDefinition,
    ThemeStoreCatalogResponse,
    ThemeStoreItem,
    UiSettings,
)
from app.services.ui_settings_service import BUILTIN_THEME_IDS, UiSettingsService

logger = logging.getLogger("irondock.theme_store")

_SAFE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{1,31}$")
_SAFE_ASSET_RE = re.compile(r"^[a-zA-Z0-9._-]{1,64}\.(png|webp|jpg|jpeg)$")
_SAFE_REL_PATH_RE = re.compile(r"^[a-zA-Z0-9._/-]{1,128}$")
_SAFE_BRANCH_RE = re.compile(r"^[a-zA-Z0-9._/-]{1,64}$")

MAX_JSON_BYTES = 256 * 1024
MAX_ASSET_BYTES = 2 * 1024 * 1024

MIME_BY_EXT = {
    ".png": "image/png",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
}


def validate_remote_store_url(url: str) -> str:
    """Validate a remote HTTP(S) URL against SSRF (blocks loopback, link-local, metadata & private IPs)."""
    clean = (url or "").strip()
    parsed = urlparse(clean)
    if parsed.scheme not in {"https", "http"}:
        raise ValueError("Seuls les liens https:// ou http:// (ou 'local') sont autorisés.")
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("URL de dépôt Git invalide.")

    host = parsed.hostname.strip().lower()
    if host in {"localhost", "localhost.localdomain", "metadata.google.internal"}:
        raise ValueError("Hôte interdit pour le Store de thèmes (protection anti-SSRF).")

    # Check direct IP literal first
    try:
        ip_obj = ipaddress.ip_address(host)
        if (
            ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_unspecified
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_private
        ):
            raise ValueError("Adresse IP privée/locale interdite pour le Store Git (protection anti-SSRF).")
    except ValueError as exc:
        if "interdite" in str(exc):
            raise
        # Hostname: resolve DNS and ensure no resolved address points to loopback/link-local/metadata/private
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
        except OSError as dns_exc:
            raise ValueError(f"Impossible de résoudre l'hôte '{host}' : {dns_exc}") from dns_exc
        for info in infos:
            resolved_ip = ipaddress.ip_address(info[4][0])
            if (
                resolved_ip.is_loopback
                or resolved_ip.is_link_local
                or resolved_ip.is_unspecified
                or resolved_ip.is_multicast
                or resolved_ip.is_reserved
                or resolved_ip.is_private
            ):
                raise ValueError(
                    f"L'hôte '{host}' pointe vers une adresse interne interdite (protection anti-SSRF)."
                )

    return clean.rstrip("/")


def resolve_git_theme_base_url(repo_url: str, branch: str = "main") -> str:
    """Resolve a GitHub, GitLab or raw HTTP(S) repository URL to its raw Theme/ directory base URL."""
    clean_url = (repo_url or "").strip().rstrip("/")
    clean_branch = (branch or "main").strip().strip("/")
    if not _SAFE_BRANCH_RE.match(clean_branch) or ".." in clean_branch:
        raise ValueError("Nom de branche Git invalide.")

    parsed = urlparse(clean_url)
    host = (parsed.hostname or "").lower()
    path_parts = [p for p in parsed.path.strip("/").split("/") if p]

    # GitHub repository URL -> raw.githubusercontent.com/<owner>/<repo>/<branch>/Theme
    if host in {"github.com", "www.github.com"} and len(path_parts) >= 2:
        owner = path_parts[0]
        repo = path_parts[1].removesuffix(".git")
        if len(path_parts) >= 4 and path_parts[2] == "tree":
            clean_branch = path_parts[3]
            sub = "/".join(path_parts[4:])
            suffix = f"/{sub}" if sub else "/Theme"
        else:
            suffix = "/Theme"
        return f"https://raw.githubusercontent.com/{owner}/{repo}/{clean_branch}{suffix}".rstrip("/")

    # GitLab repository URL -> https://gitlab.com/<owner>/<repo>/-/raw/<branch>/Theme
    if host in {"gitlab.com", "www.gitlab.com"} and len(path_parts) >= 2:
        owner = path_parts[0]
        repo = path_parts[1].removesuffix(".git")
        return f"https://gitlab.com/{owner}/{repo}/-/raw/{clean_branch}/Theme"

    # Already a raw Theme base URL (e.g. raw.githubusercontent.com/.../Theme or self-hosted raw URL)
    if clean_url.endswith("/catalog.json"):
        return clean_url[: -len("/catalog.json")]
    if clean_url.endswith("/Theme") or clean_url.endswith("/theme"):
        return clean_url
    return f"{clean_url}/Theme"


def validate_image_asset_bytes(filename: str, data: bytes) -> str:
    """Verify safe image filename, size limit and real magic bytes (PNG, JPEG or WebP only)."""
    if not _SAFE_ASSET_RE.match(filename):
        raise ValueError(f"Nom d'image invalide : '{filename}' (seuls PNG, WebP et JPEG sont autorisés).")
    if not data or len(data) > MAX_ASSET_BYTES:
        raise ValueError(f"Taille d'image invalide pour '{filename}' (max {MAX_ASSET_BYTES // (1024 * 1024)} Mo).")

    ext = Path(filename).suffix.lower()
    if ext == ".png" and not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"Le fichier '{filename}' n'est pas un PNG valide.")
    if ext in {".jpg", ".jpeg"} and not data.startswith(b"\xff\xd8\xff"):
        raise ValueError(f"Le fichier '{filename}' n'est pas un JPEG valide.")
    if ext == ".webp" and not (len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"):
        raise ValueError(f"Le fichier '{filename}' n'est pas un WebP valide.")

    return MIME_BY_EXT[ext]


def _validate_rel_path(rel_path: str) -> str:
    clean = (rel_path or "").strip().lstrip("/")
    if not clean or not _SAFE_REL_PATH_RE.match(clean) or ".." in clean.split("/"):
        raise ValueError(f"Chemin relatif de thème invalide : '{rel_path}'.")
    return clean


class ThemeStoreService:
    """Manages browsing the Git/local Theme/ catalog, importing themes + assets, and deleting themes."""

    def __init__(self, settings: Settings, ui_settings_service: UiSettingsService) -> None:
        self.settings = settings
        self.ui_settings_service = ui_settings_service
        self._assets_root = Path(settings.data_dir) / "themes"
        self._local_theme_dir = self._detect_local_theme_dir()

    @staticmethod
    def _detect_local_theme_dir() -> Path:
        candidates = [
            Path("/app/Theme"),
            Path(__file__).resolve().parents[3] / "Theme",
            Path.cwd() / "Theme",
        ]
        for cand in candidates:
            if (cand / "catalog.json").is_file():
                return cand
        return candidates[0]

    def _installed_ids(self) -> set[str]:
        cfg = self.ui_settings_service.get_settings()
        return {t.id for t in cfg.custom_themes}

    async def _http_get_bytes(self, url: str, max_bytes: int) -> bytes:
        safe_url = validate_remote_store_url(url)
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            resp = await client.get(
                safe_url,
                headers={"User-Agent": "IronDock-ThemeStore/1.0"},
            )
            # Handle single safe redirect if needed (re-validated against SSRF!)
            if resp.status_code in {301, 302, 307, 308} and resp.headers.get("location"):
                next_url = validate_remote_store_url(resp.headers["location"])
                resp = await client.get(next_url, headers={"User-Agent": "IronDock-ThemeStore/1.0"})
            if resp.status_code != 200:
                raise ValueError(f"Téléchargement impossible ({resp.status_code}) depuis {safe_url}")
            content = resp.content
            if len(content) > max_bytes:
                raise ValueError(f"Réponse trop volumineuse ({len(content)} octets, max {max_bytes}).")
            return content

    def _load_local_catalog(self, repo_url: str, branch: str, warning: str | None = None) -> ThemeStoreCatalogResponse:
        cat_file = self._local_theme_dir / "catalog.json"
        if not cat_file.is_file():
            raise ValueError("Catalogue local Theme/catalog.json introuvable.")
        raw = json.loads(cat_file.read_text(encoding="utf-8"))
        installed = self._installed_ids()
        items: list[ThemeStoreItem] = []
        for entry in raw.get("themes", []):
            item = ThemeStoreItem.model_validate({**entry, "installed": entry.get("id") in installed})
            if item.id not in BUILTIN_THEME_IDS:
                items.append(item)
        return ThemeStoreCatalogResponse(
            store_name=str(raw.get("store_name") or "IronDock Theme Store (Local)"),
            description=str(raw.get("description") or ""),
            repo_url=repo_url,
            branch=branch,
            source_used="local",
            resolved_catalog_url="local://Theme/catalog.json",
            warning=warning,
            items=items,
        )

    async def fetch_catalog(
        self,
        repo_url: str | None = None,
        branch: str | None = None,
        source: str = "auto",
    ) -> ThemeStoreCatalogResponse:
        cfg = self.ui_settings_service.get_settings()
        eff_repo = (repo_url if repo_url is not None else cfg.theme_store_repo_url).strip() or "local"
        eff_branch = (branch if branch is not None else cfg.theme_store_branch).strip() or "main"

        if source == "local" or eff_repo.lower() == "local":
            return self._load_local_catalog(eff_repo, eff_branch)

        try:
            base_url = resolve_git_theme_base_url(eff_repo, eff_branch)
            catalog_url = f"{base_url}/catalog.json"
            data = await self._http_get_bytes(catalog_url, MAX_JSON_BYTES)
            raw = json.loads(data.decode("utf-8"))
            installed = self._installed_ids()
            items: list[ThemeStoreItem] = []
            for entry in raw.get("themes", []):
                item = ThemeStoreItem.model_validate({**entry, "installed": entry.get("id") in installed})
                if item.id not in BUILTIN_THEME_IDS:
                    items.append(item)
            return ThemeStoreCatalogResponse(
                store_name=str(raw.get("store_name") or "IronDock Git Theme Store"),
                description=str(raw.get("description") or ""),
                repo_url=eff_repo,
                branch=eff_branch,
                source_used="git",
                resolved_catalog_url=catalog_url,
                warning=None,
                items=items,
            )
        except Exception as exc:
            if source == "git":
                raise ValueError(f"Impossible de lire le Store Git ({eff_repo}) : {exc}") from exc
            logger.info("Git Theme Store unreachable (%s), falling back to bundled local Theme/ catalog.", exc)
            return self._load_local_catalog(
                eff_repo,
                eff_branch,
                warning=f"Dépôt Git distant inaccessible ({exc}) — affichage du catalogue local embarqué (Theme/).",
            )

    def _write_theme_asset(self, theme_id: str, filename: str, data: bytes) -> None:
        if not _SAFE_ID_RE.match(theme_id):
            raise ValueError("Identifiant de thème invalide.")
        validate_image_asset_bytes(filename, data)
        if self.settings.irondock_env == "test":
            return
        dest_dir = (self._assets_root / theme_id).resolve()
        if not dest_dir.is_relative_to(self._assets_root.resolve()):
            raise ValueError("Chemin d'asset interdit.")
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest_file = (dest_dir / filename).resolve()
        if not dest_file.is_relative_to(dest_dir):
            raise ValueError("Chemin de fichier asset interdit.")
        dest_file.write_bytes(data)

    async def import_from_store(
        self,
        store_theme_id: str,
        repo_url: str | None = None,
        branch: str | None = None,
        source: str = "auto",
        activate: bool = True,
    ) -> UiSettings:
        if not _SAFE_ID_RE.match(store_theme_id) or store_theme_id in BUILTIN_THEME_IDS:
            raise ValueError("Identifiant de thème invalide ou réservé.")

        catalog = await self.fetch_catalog(repo_url=repo_url, branch=branch, source=source)
        entry = next((it for it in catalog.items if it.id == store_theme_id), None)
        if not entry:
            raise KeyError(f"Thème '{store_theme_id}' introuvable dans le Store.")

        manifest_rel = _validate_rel_path(entry.manifest_path)
        assets_rel = _validate_rel_path(entry.assets_path) if entry.assets_path else ""

        if catalog.source_used == "local":
            manifest_file = (self._local_theme_dir / manifest_rel).resolve()
            if not manifest_file.is_relative_to(self._local_theme_dir.resolve()) or not manifest_file.is_file():
                raise ValueError("Manifeste theme.json introuvable dans le catalogue local.")
            raw_theme = json.loads(manifest_file.read_text(encoding="utf-8"))
        else:
            base_url = resolve_git_theme_base_url(catalog.repo_url, catalog.branch)
            raw_bytes = await self._http_get_bytes(f"{base_url}/{manifest_rel}", MAX_JSON_BYTES)
            raw_theme = json.loads(raw_bytes.decode("utf-8"))

        # Enforce catalog ID consistency & mark source="store"
        raw_theme["id"] = entry.id
        raw_theme["source"] = "store"
        theme_def = CustomThemeDefinition.model_validate(raw_theme)

        # Download / copy all declared unique image assets with strict magic-byte validation
        declared_assets = {
            fname
            for fname in (theme_def.emblem_asset, theme_def.background_asset, theme_def.watermark_asset)
            if fname
        }
        if declared_assets:
            asset_prefix = assets_rel or f"{entry.id}/assets"
            for fname in declared_assets:
                if not _SAFE_ASSET_RE.match(fname):
                    raise ValueError(f"Asset invalide : '{fname}'.")
                if catalog.source_used == "local":
                    src_file = (self._local_theme_dir / asset_prefix / fname).resolve()
                    if not src_file.is_relative_to(self._local_theme_dir.resolve()) or not src_file.is_file():
                        raise ValueError(f"Asset local '{fname}' introuvable.")
                    data = src_file.read_bytes()
                else:
                    base_url = resolve_git_theme_base_url(catalog.repo_url, catalog.branch)
                    data = await self._http_get_bytes(f"{base_url}/{asset_prefix}/{fname}", MAX_ASSET_BYTES)
                self._write_theme_asset(theme_def.id, fname, data)

        return self.ui_settings_service.upsert_theme(theme_def, activate=activate)

    def import_from_json(self, theme_def: CustomThemeDefinition, activate: bool = True) -> UiSettings:
        clean = theme_def.model_copy(update={"source": "json"})
        return self.ui_settings_service.upsert_theme(clean, activate=activate)

    def delete_theme(self, theme_id: str) -> UiSettings:
        if not _SAFE_ID_RE.match(theme_id):
            raise ValueError("Identifiant de thème invalide.")
        updated = self.ui_settings_service.delete_theme(theme_id)
        if self.settings.irondock_env != "test":
            target_dir = (self._assets_root / theme_id).resolve()
            if target_dir.exists() and target_dir.is_relative_to(self._assets_root.resolve()):
                shutil.rmtree(target_dir, ignore_errors=True)
        return updated

    def resolve_asset_file(self, theme_id: str, filename: str) -> tuple[Path, str]:
        if not _SAFE_ID_RE.match(theme_id) or not _SAFE_ASSET_RE.match(filename):
            raise ValueError("Paramètres d'asset de thème invalides.")
        ext = Path(filename).suffix.lower()
        media_type = MIME_BY_EXT[ext]

        # Primary: imported theme asset in /data/themes/<id>/<filename>
        data_candidate = (self._assets_root / theme_id / filename).resolve()
        if data_candidate.is_relative_to(self._assets_root.resolve()) and data_candidate.is_file():
            return data_candidate, media_type

        # Fallback (test/dev or pre-migration): bundled local Theme/<id>/assets/<filename>
        local_candidate = (self._local_theme_dir / theme_id / "assets" / filename).resolve()
        if local_candidate.is_relative_to(self._local_theme_dir.resolve()) and local_candidate.is_file():
            return local_candidate, media_type

        raise FileNotFoundError(f"Asset '{filename}' introuvable pour le thème '{theme_id}'.")
