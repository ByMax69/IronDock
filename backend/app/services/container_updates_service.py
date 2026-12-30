"""Docker container image update checker via OCI Distribution / Registry v2 manifest digests."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import os
import platform
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

from app.core.config import Settings
from app.models.schemas import (
    ContainerInfo,
    ContainerUpdateItem,
    ContainerUpdatesResponse,
)
from app.services.docker_service import DockerService
from app.services.ntfy_service import NtfyService

logger = logging.getLogger("irondock.container_updates")

MANIFEST_ACCEPT = ", ".join(
    [
        "application/vnd.oci.image.index.v1+json",
        "application/vnd.docker.distribution.manifest.list.v2+json",
        "application/vnd.oci.image.manifest.v1+json",
        "application/vnd.docker.distribution.manifest.v2+json",
    ]
)

SAFE_REGISTRY_HOST_RE = re.compile(r"^[a-zA-Z0-9.-]+(?::\d{1,5})?$")
SAFE_REPO_RE = re.compile(r"^[a-z0-9]+(?:[._/-][a-z0-9]+)*$")
SAFE_TAG_RE = re.compile(r"^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$")
WWW_AUTH_PARAM_RE = re.compile(r'([a-zA-Z]+)="([^"]*)"')


@dataclass(frozen=True)
class ParsedImageRef:
    registry: str
    repository: str
    tag: str
    pinned_digest: str | None = None


def is_safe_registry_host(registry: str) -> bool:
    """Validate registry host[:port] against SSRF (blocks metadata, link-local, multicast, bad chars)."""
    if not registry or len(registry) > 255 or not SAFE_REGISTRY_HOST_RE.match(registry):
        return False
    host = registry.split(":", 1)[0].lower()
    if host in {"metadata.google.internal", "metadata", "169.254.169.254"}:
        return False
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_link_local or ip.is_unspecified or ip.is_multicast or ip.is_reserved:
            return False
    except ValueError:
        pass
    return True


def is_safe_bearer_realm(url: str) -> bool:
    """Validate OAuth2 Bearer realm URL returned by a registry's WWW-Authenticate header."""
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    if parsed.username or parsed.password:
        return False
    return is_safe_registry_host(parsed.netloc)


def parse_image_reference(image: str) -> ParsedImageRef | None:
    """Parse a Docker image reference into (registry, repository, tag, pinned_digest)."""
    raw = (image or "").strip()
    if not raw or raw == "unknown" or len(raw) > 300:
        return None

    pinned_digest: str | None = None
    if "@sha256:" in raw:
        raw, digest_part = raw.split("@", 1)
        pinned_digest = digest_part.strip()

    # Split tag safely (ignoring port colon in registry)
    last_slash = raw.rfind("/")
    last_colon = raw.rfind(":")
    if last_colon > last_slash:
        repo_part = raw[:last_colon]
        tag = raw[last_colon + 1 :]
    else:
        repo_part = raw
        tag = "latest"

    if not SAFE_TAG_RE.match(tag):
        return None

    parts = repo_part.split("/", 1)
    if len(parts) == 1:
        registry = "registry-1.docker.io"
        repository = f"library/{parts[0].lower()}"
    else:
        first, rest = parts[0], parts[1]
        if "." in first or ":" in first or first == "localhost":
            registry = "registry-1.docker.io" if first in {"docker.io", "index.docker.io"} else first.lower()
            repository = rest.lower()
            if registry == "registry-1.docker.io" and "/" not in repository:
                repository = f"library/{repository}"
        else:
            registry = "registry-1.docker.io"
            repository = repo_part.lower()

    if not is_safe_registry_host(registry) or not SAFE_REPO_RE.match(repository):
        return None

    return ParsedImageRef(
        registry=registry,
        repository=repository,
        tag=tag,
        pinned_digest=pinned_digest,
    )


def _host_oci_arch() -> str:
    machine = platform.machine().lower()
    if machine in {"x86_64", "amd64"}:
        return "amd64"
    if machine in {"aarch64", "arm64"}:
        return "arm64"
    if machine.startswith("armv7"):
        return "arm"
    return machine


class ContainerUpdatesService:
    """Checks running/stopped Docker containers against remote OCI registries for newer images."""

    def __init__(
        self,
        settings: Settings,
        docker_service: DockerService,
        ntfy_service: NtfyService | None = None,
    ) -> None:
        self.settings = settings
        self.docker_service = docker_service
        self.ntfy_service = ntfy_service
        self._cache_file = Path(settings.data_dir) / "container_updates.json"
        self._latest = ContainerUpdatesResponse()
        self._checking = False
        self._lock = asyncio.Lock()
        self._load_cache()
        if not self._latest.items and settings.mock_mode:
            self._seed_mock_cache()

    def _seed_mock_cache(self) -> None:
        now = datetime.now(timezone.utc).isoformat()
        mock_items = [
            ContainerUpdateItem(
                container_id="c10a9f4b218e99d1000000000000000000000000000000000000000000000001",
                short_id="c10a9f4b218e",
                container_name="traefik-edge-proxy",
                container_status="UP",
                image="traefik:v3.2",
                registry="registry-1.docker.io",
                repository="library/traefik",
                tag="v3.2",
                local_digest="sha256:9b1c2d3e4f5061728394a5b6c7d8e9f00112233445566778899aabbccddeef01",
                remote_digest="sha256:9b1c2d3e4f5061728394a5b6c7d8e9f00112233445566778899aabbccddeef01",
                status="up_to_date",
                message="Image à jour avec le registre.",
                checked_at=now,
            ),
            ContainerUpdateItem(
                container_id="d42e77ab883c11f2000000000000000000000000000000000000000000000002",
                short_id="d42e77ab883c",
                container_name="prometheus-metrics",
                container_status="UP",
                image="prom/prometheus:v2.55.1",
                registry="registry-1.docker.io",
                repository="prom/prometheus",
                tag="v2.55.1",
                local_digest="sha256:1a2b3c4d5e6f708192a3b4c5d6e7f809102132435465768798a9bacbdcedfe02",
                remote_digest="sha256:ff99887766554433221100aabbccddeeff11223344556677889900aabbccdd99",
                status="update_available",
                message="Une image plus récente existe sur registry-1.docker.io pour le tag v2.55.1.",
                checked_at=now,
            ),
            ContainerUpdateItem(
                container_id="a90d33fc112e55b5000000000000000000000000000000000000000000000005",
                short_id="a90d33fc112e",
                container_name="grafana-dashboards",
                container_status="UP",
                image="grafana/grafana-oss:11.4.0",
                registry="registry-1.docker.io",
                repository="grafana/grafana-oss",
                tag="11.4.0",
                local_digest="sha256:2233445566778899aabbccddeeff00112233445566778899aabbccddeeff0011",
                remote_digest="sha256:778899aabbccddeeff00112233445566778899aabbccddeeff00112233445566",
                status="update_available",
                message="Une image plus récente existe sur registry-1.docker.io pour le tag 11.4.0.",
                checked_at=now,
            ),
            ContainerUpdateItem(
                container_id="e89b12cd440a77e3000000000000000000000000000000000000000000000003",
                short_id="e89b12cd440a",
                container_name="redis-session-cache",
                container_status="UP",
                image="redis:7.4-alpine",
                registry="registry-1.docker.io",
                repository="library/redis",
                tag="7.4-alpine",
                local_digest="sha256:445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233",
                remote_digest="sha256:445566778899aabbccddeeff00112233445566778899aabbccddeeff00112233",
                status="up_to_date",
                message="Image à jour avec le registre.",
                checked_at=now,
            ),
            ContainerUpdateItem(
                container_id="f51c88ea991b22d4000000000000000000000000000000000000000000000004",
                short_id="f51c88ea991b",
                container_name="backup-restic-worker",
                container_status="DOWN",
                image="restic/restic:0.17.3",
                registry="registry-1.docker.io",
                repository="restic/restic",
                tag="0.17.3",
                local_digest="sha256:aa11bb22cc33dd44ee55ff6600112233445566778899aabbccddeeff00112233",
                remote_digest="sha256:aa11bb22cc33dd44ee55ff6600112233445566778899aabbccddeeff00112233",
                status="up_to_date",
                message="Image à jour avec le registre.",
                checked_at=now,
            ),
        ]
        self._latest = self._build_response(mock_items, checked_at=now)

    def _load_cache(self) -> None:
        if self.settings.irondock_env == "test" or not self._cache_file.exists():
            return
        try:
            raw = json.loads(self._cache_file.read_text(encoding="utf-8"))
            self._latest = ContainerUpdatesResponse.model_validate(raw)
        except Exception as exc:
            logger.debug("Could not load container updates cache: %s", exc)

    def _save_cache(self) -> None:
        if self.settings.irondock_env == "test":
            return
        try:
            self._cache_file.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._cache_file.with_suffix(".tmp")
            tmp.write_text(self._latest.model_dump_json(indent=2), encoding="utf-8")
            try:
                tmp.chmod(0o600)
            except OSError:
                pass
            os.replace(tmp, self._cache_file)
        except OSError as exc:
            logger.debug("Skipping container updates cache write: %s", exc)

    def _build_response(self, items: list[ContainerUpdateItem], checked_at: str) -> ContainerUpdatesResponse:
        return ContainerUpdatesResponse(
            checked_at=checked_at,
            checking=False,
            total=len(items),
            updates_available=sum(1 for i in items if i.status == "update_available"),
            up_to_date=sum(1 for i in items if i.status == "up_to_date"),
            local_only=sum(1 for i in items if i.status == "local_only"),
            errors=sum(1 for i in items if i.status == "error"),
            items=sorted(
                items,
                key=lambda x: (
                    0 if x.status == "update_available" else 1 if x.status == "error" else 2,
                    x.container_name.lower(),
                ),
            ),
        )

    def get_cached(self) -> ContainerUpdatesResponse:
        res = self._latest.model_copy(deep=True)
        res.checking = self._checking
        return res

    def _inspect_local_digests(self, container_id: str) -> list[str]:
        """Read local RepoDigests for a container's image from Docker Engine."""
        client = self.docker_service._get_client()
        if client is None:
            return []
        try:
            c = client.containers.get(container_id)
            img = c.image
            if not img:
                return []
            repo_digests = (img.attrs or {}).get("RepoDigests") or []
            digests: list[str] = []
            for rd in repo_digests:
                if isinstance(rd, str) and "@sha256:" in rd:
                    digests.append(rd.split("@", 1)[1].strip().lower())
            return digests
        except Exception as exc:
            logger.debug("Could not inspect local image digests for %s: %s", container_id, exc)
            return []

    async def _fetch_remote_digests(
        self,
        http: httpx.AsyncClient,
        ref: ParsedImageRef,
    ) -> tuple[set[str], str | None, str | None]:
        """Query OCI Distribution / Registry v2 for remote manifest digest(s).

        Returns (matching_digest_set, primary_remote_digest, error_message).
        """
        scheme = "http" if ref.registry.startswith(("localhost", "127.0.0.1")) else "https"
        manifest_url = f"{scheme}://{ref.registry}/v2/{ref.repository}/manifests/{ref.tag}"
        headers = {"Accept": MANIFEST_ACCEPT}

        try:
            resp = await http.head(manifest_url, headers=headers)
            if resp.status_code == 401:
                www_auth = resp.headers.get("www-authenticate", "")
                token = await self._obtain_bearer_token(http, www_auth)
                if not token:
                    return set(), None, "Authentification registre requise (image privée ou jeton refusé)."
                headers["Authorization"] = f"Bearer {token}"
                resp = await http.head(manifest_url, headers=headers)

            if resp.status_code in {405, 501} or (resp.status_code == 200 and not resp.headers.get("docker-content-digest")):
                resp = await http.get(manifest_url, headers=headers)

            if resp.status_code == 429:
                return set(), None, "Limite de requêtes atteinte sur le registre (HTTP 429)."
            if resp.status_code != 200:
                return set(), None, f"Registre {ref.registry} a répondu HTTP {resp.status_code}."

            primary_digest = (resp.headers.get("docker-content-digest") or "").strip().lower()
            digests: set[str] = set()
            if primary_digest:
                digests.add(primary_digest)

            # For multi-arch manifest indexes, also collect the matching linux/<arch> child digest
            ctype = (resp.headers.get("content-type") or "").lower()
            if "manifest.list" in ctype or "image.index" in ctype:
                get_resp = resp if resp.request.method == "GET" else await http.get(manifest_url, headers=headers)
                if get_resp.status_code == 200:
                    try:
                        body = get_resp.json()
                        target_arch = _host_oci_arch()
                        for entry in body.get("manifests", []):
                            plat = entry.get("platform") or {}
                            if plat.get("os") == "linux" and plat.get("architecture") == target_arch:
                                child_digest = str(entry.get("digest") or "").strip().lower()
                                if child_digest:
                                    digests.add(child_digest)
                    except Exception:
                        pass

            if not digests:
                return set(), None, "Digest distant absent de la réponse du registre."
            return digests, primary_digest or next(iter(digests)), None
        except httpx.TimeoutException:
            return set(), None, f"Timeout lors de l'interrogation de {ref.registry}."
        except Exception as exc:
            return set(), None, f"Erreur réseau registre {ref.registry} : {exc}"

    async def _obtain_bearer_token(self, http: httpx.AsyncClient, www_auth: str) -> str | None:
        if not www_auth.lower().startswith("bearer "):
            return None
        params = dict(WWW_AUTH_PARAM_RE.findall(www_auth))
        realm = params.get("realm", "")
        if not is_safe_bearer_realm(realm):
            logger.warning("Rejected unsafe registry bearer realm: %s", realm)
            return None
        query: dict[str, str] = {}
        if params.get("service"):
            query["service"] = params["service"]
        if params.get("scope"):
            query["scope"] = params["scope"]
        try:
            tok_resp = await http.get(realm, params=query, follow_redirects=False)
            if tok_resp.status_code != 200:
                return None
            data = tok_resp.json()
            return data.get("token") or data.get("access_token")
        except Exception:
            return None

    async def _check_single_container(
        self,
        container: ContainerInfo,
        http: httpx.AsyncClient,
        sem: asyncio.Semaphore,
        checked_at: str,
    ) -> ContainerUpdateItem:
        ref = parse_image_reference(container.image)
        if not ref:
            return ContainerUpdateItem(
                container_id=container.id,
                short_id=container.short_id,
                container_name=container.name,
                container_status=container.status,
                image=container.image,
                registry="local",
                repository=container.image,
                tag="—",
                status="local_only",
                message="Référence d'image locale ou non standard.",
                checked_at=checked_at,
            )

        if ref.pinned_digest:
            return ContainerUpdateItem(
                container_id=container.id,
                short_id=container.short_id,
                container_name=container.name,
                container_status=container.status,
                image=container.image,
                registry=ref.registry,
                repository=ref.repository,
                tag=ref.tag,
                local_digest=ref.pinned_digest,
                remote_digest=ref.pinned_digest,
                status="local_only",
                message="Image épinglée sur un digest immuable (@sha256).",
                checked_at=checked_at,
            )

        if self.settings.mock_mode:
            # Deterministic realistic demo results matching current mock containers
            existing = next((i for i in self._latest.items if i.container_id == container.id), None)
            has_update = any(k in container.name.lower() for k in ("prometheus", "grafana", "postgres", "nginx"))
            local_d = existing.local_digest if existing and existing.local_digest else f"sha256:{container.short_id.ljust(64, 'a')[:64]}"
            remote_d = (
                f"sha256:{container.short_id.ljust(64, 'f')[:64]}"
                if has_update
                else local_d
            )
            return ContainerUpdateItem(
                container_id=container.id,
                short_id=container.short_id,
                container_name=container.name,
                container_status=container.status,
                image=container.image,
                registry=ref.registry,
                repository=ref.repository,
                tag=ref.tag,
                local_digest=local_d,
                remote_digest=remote_d,
                status="update_available" if has_update else "up_to_date",
                message=(
                    f"Une image plus récente existe sur {ref.registry} pour le tag {ref.tag}."
                    if has_update
                    else "Image à jour avec le registre."
                ),
                checked_at=checked_at,
            )

        local_digests = await asyncio.to_thread(self._inspect_local_digests, container.id)
        if not local_digests:
            return ContainerUpdateItem(
                container_id=container.id,
                short_id=container.short_id,
                container_name=container.name,
                container_status=container.status,
                image=container.image,
                registry=ref.registry,
                repository=ref.repository,
                tag=ref.tag,
                status="local_only",
                message="Aucun RepoDigest local (image construite localement sans push registre).",
                checked_at=checked_at,
            )

        async with sem:
            remote_digests, primary_remote, err = await self._fetch_remote_digests(http, ref)

        if err:
            return ContainerUpdateItem(
                container_id=container.id,
                short_id=container.short_id,
                container_name=container.name,
                container_status=container.status,
                image=container.image,
                registry=ref.registry,
                repository=ref.repository,
                tag=ref.tag,
                local_digest=local_digests[0],
                status="error",
                message=err,
                checked_at=checked_at,
            )

        is_same = any(ld in remote_digests for ld in local_digests)
        return ContainerUpdateItem(
            container_id=container.id,
            short_id=container.short_id,
            container_name=container.name,
            container_status=container.status,
            image=container.image,
            registry=ref.registry,
            repository=ref.repository,
            tag=ref.tag,
            local_digest=local_digests[0],
            remote_digest=primary_remote,
            status="up_to_date" if is_same else "update_available",
            message=(
                "Image à jour avec le registre."
                if is_same
                else f"Une image plus récente existe sur {ref.registry} pour le tag {ref.tag}."
            ),
            checked_at=checked_at,
        )

    async def check_updates(
        self,
        *,
        container_id: str | None = None,
        notify_ntfy: bool = True,
    ) -> ContainerUpdatesResponse:
        async with self._lock:
            self._checking = True
            try:
                listing = await self.docker_service.list_containers(include_stats=False)
                containers = listing.items
                if container_id:
                    containers = [
                        c for c in containers if c.id == container_id or c.short_id == container_id or c.name == container_id
                    ]

                checked_at = datetime.now(timezone.utc).isoformat()
                sem = asyncio.Semaphore(4)
                async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as http:
                    results = await asyncio.gather(
                        *(self._check_single_container(c, http, sem, checked_at) for c in containers)
                    )

                if container_id and self._latest.items:
                    # Merge single-container refresh into existing cache
                    by_id = {item.container_id: item for item in self._latest.items}
                    for r in results:
                        by_id[r.container_id] = r
                    merged = list(by_id.values())
                    self._latest = self._build_response(merged, checked_at=checked_at)
                else:
                    self._latest = self._build_response(list(results), checked_at=checked_at)

                self._save_cache()

                if notify_ntfy and self.ntfy_service and self.ntfy_service.notify_on_container_updates:
                    outdated = [i for i in results if i.status == "update_available"]
                    if outdated:
                        names = ", ".join(f"{i.container_name} ({i.image})" for i in outdated[:6])
                        suffix = f" (+{len(outdated) - 6} autres)" if len(outdated) > 6 else ""
                        await self.ntfy_service.send_notification(
                            title=f"[IronDock • Docker] {len(outdated)} mise(s) à jour disponible(s)",
                            message=f"Des images plus récentes ont été détectées : {names}{suffix}.",
                            priority="default",
                            tags=["package", "whale", "irondock"],
                            topic_override=self.ntfy_service.resolve_topic_override("container_updates"),
                        )

                return self.get_cached()
            finally:
                self._checking = False
