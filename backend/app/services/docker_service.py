"""Docker Engine adapter for container inventory, stats, lifecycle actions and logs."""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import AsyncIterator
from typing import Any

from fastapi import HTTPException, status

from app.core.config import Settings
from app.models.schemas import (
    ContainerInfo,
    ContainerListResponse,
    ContainerPort,
    UnifiedStatus,
)
from app.services.mock_provider import MockInfrastructureState

logger = logging.getLogger("irondock.docker")

try:
    import docker  # type: ignore
    from docker.errors import APIError, DockerException, NotFound  # type: ignore
except ImportError:
    docker = None
    DockerException = Exception
    NotFound = Exception
    APIError = Exception


TRAEFIK_ROUTER_RULE_RE = re.compile(r"^traefik\.http\.routers\.([^.]+)\.rule$")
TRAEFIK_HOST_CALL_RE = re.compile(r"Host\(([^)]+)\)")
TRAEFIK_PATH_CALL_RE = re.compile(r"PathPrefix\(([^)]+)\)")
TRAEFIK_QUOTED_ARG_RE = re.compile(r"[`'\"]([^`'\"]+)[`'\"]")
SAFE_HOSTNAME_RE = re.compile(
    r"^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$"
)
SAFE_PATH_RE = re.compile(r"^/[a-zA-Z0-9._~:@!$&'()*+,;=%/-]*$")


def extract_traefik_urls(labels: dict[str, str]) -> list[str]:
    """Extract safe clickable http(s) URLs from Traefik Docker router labels.

    Respects `traefik.enable=false`, parses `Host(...)` and optional `PathPrefix(...)`,
    infers https from `tls*` labels or `websecure`/`https`/`443` entrypoints,
    and strictly validates hostnames and paths against XSS / URL injection.
    """
    if not labels:
        return []
    enable_val = str(labels.get("traefik.enable", "")).strip().lower()
    if enable_val == "false":
        return []

    found_https: list[str] = []
    found_http: list[str] = []
    seen: set[str] = set()

    for key, rule in labels.items():
        m = TRAEFIK_ROUTER_RULE_RE.match(key)
        if not m or not isinstance(rule, str):
            continue
        router_name = m.group(1)
        prefix = f"traefik.http.routers.{router_name}."

        # Infer TLS / HTTPS scheme from router labels
        tls_flag = str(labels.get(f"{prefix}tls", "")).strip().lower()
        has_tls_subkey = any(k.startswith(f"{prefix}tls.") and str(v).strip() for k, v in labels.items())
        entrypoints = {
            ep.strip().lower()
            for ep in str(labels.get(f"{prefix}entrypoints", "")).split(",")
            if ep.strip()
        }
        is_https = (
            tls_flag == "true"
            or has_tls_subkey
            or any(ep in {"websecure", "https", "ssl", "tls", "443"} or "https" in ep or "secure" in ep for ep in entrypoints)
        )
        scheme = "https" if is_https else "http"

        # Extract optional PathPrefix(`/foo`)
        path_suffix = ""
        path_match = TRAEFIK_PATH_CALL_RE.search(rule)
        if path_match:
            path_args = TRAEFIK_QUOTED_ARG_RE.findall(path_match.group(1))
            if path_args:
                cand_path = path_args[0].strip()
                if SAFE_PATH_RE.match(cand_path) and ".." not in cand_path:
                    path_suffix = "" if cand_path == "/" else cand_path.rstrip("/")

        # Extract all Host(`...`) clauses
        for host_call in TRAEFIK_HOST_CALL_RE.findall(rule):
            for raw_host in TRAEFIK_QUOTED_ARG_RE.findall(host_call):
                host = raw_host.strip().lower()
                if not host or len(host) > 253 or not SAFE_HOSTNAME_RE.match(host):
                    continue
                url = f"{scheme}://{host}{path_suffix}"
                if url in seen:
                    continue
                seen.add(url)
                if is_https:
                    found_https.append(url)
                else:
                    found_http.append(url)

    return sorted(found_https) + sorted(found_http)


def _compute_docker_cpu_mem(stats: dict[str, Any]) -> tuple[float | None, int | None, int | None]:
    """Compute CPU% and memory usage identical to `docker stats`."""
    cpu_percent: float | None = None
    try:
        cpu_stats = stats.get("cpu_stats") or {}
        precpu_stats = stats.get("precpu_stats") or {}
        cpu_delta = (cpu_stats.get("cpu_usage") or {}).get("total_usage", 0) - (
            precpu_stats.get("cpu_usage") or {}
        ).get("total_usage", 0)
        sys_delta = cpu_stats.get("system_cpu_usage", 0) - precpu_stats.get("system_cpu_usage", 0)
        online_cpus = cpu_stats.get("online_cpus") or len(
            (cpu_stats.get("cpu_usage") or {}).get("percpu_usage") or [1]
        )
        if sys_delta > 0 and cpu_delta >= 0:
            cpu_percent = round((cpu_delta / sys_delta) * online_cpus * 100.0, 2)
    except Exception:
        cpu_percent = None

    mem_used: int | None = None
    mem_limit: int | None = None
    try:
        mem_stats = stats.get("memory_stats") or {}
        if "usage" in mem_stats:
            cache = (mem_stats.get("stats") or {}).get("cache", 0)
            mem_used = max(0, int(mem_stats["usage"]) - int(cache))
        if "limit" in mem_stats:
            mem_limit = int(mem_stats["limit"])
    except Exception:
        pass
    return cpu_percent, mem_used, mem_limit


class DockerService:
    """Async wrapper over docker-py with bounded concurrency for container stats."""

    def __init__(self, settings: Settings, mock_state: MockInfrastructureState | None = None) -> None:
        self.settings = settings
        self.mock_state = mock_state
        self._client: Any = None
        self._stats_semaphore = asyncio.Semaphore(8)

    def _get_client(self) -> Any:
        if docker is None:
            return None
        if self._client is not None:
            try:
                self._client.ping()
                return self._client
            except Exception:
                self._client = None
        try:
            self._client = docker.DockerClient(base_url=self.settings.docker_host, timeout=10)
            self._client.ping()
            return self._client
        except Exception as exc:
            logger.warning("Docker connection unavailable (%s): %s", self.settings.docker_host, exc)
            self._client = None
            return None

    def is_available(self) -> bool:
        if self.settings.mock_mode:
            return True
        return self._get_client() is not None

    def _extract_ports(self, attrs: dict[str, Any]) -> list[ContainerPort]:
        ports: list[ContainerPort] = []
        raw_ports = (attrs.get("NetworkSettings") or {}).get("Ports") or {}
        for port_proto, bindings in raw_ports.items():
            try:
                priv_str, proto = port_proto.split("/", 1)
                priv_port = int(priv_str)
            except ValueError:
                continue
            if not bindings:
                ports.append(ContainerPort(private_port=priv_port, protocol=proto))
                continue
            for b in bindings:
                pub_str = b.get("HostPort")
                ports.append(
                    ContainerPort(
                        private_port=priv_port,
                        public_port=int(pub_str) if pub_str and pub_str.isdigit() else None,
                        protocol=proto,
                        host_ip=b.get("HostIp") or None,
                    )
                )
        return ports

    def _container_to_schema(self, container: Any, include_stats: bool = True) -> ContainerInfo:
        attrs = container.attrs or {}
        state_obj = attrs.get("State") or {}
        raw_state = str(container.status or state_obj.get("Status") or "unknown").lower()
        unified: UnifiedStatus = "UP" if raw_state == "running" else "DOWN"

        image_name = ""
        if container.image and container.image.tags:
            image_name = container.image.tags[0]
        else:
            image_name = str((attrs.get("Config") or {}).get("Image") or "unknown")

        labels = dict((attrs.get("Config") or {}).get("Labels") or {})
        tags = list({v for k, v in labels.items() if k in {"env", "tier", "app", "com.docker.compose.service"}})
        if ":" in image_name:
            tags.append(image_name.rsplit(":", 1)[1])

        cpu_pct: float | None = 0.0 if unified == "DOWN" else None
        mem_used: int | None = 0 if unified == "DOWN" else None
        mem_limit: int | None = None

        if include_stats and unified == "UP":
            try:
                raw_stats = container.stats(stream=False)
                cpu_pct, mem_used, mem_limit = _compute_docker_cpu_mem(raw_stats)
            except Exception:
                pass

        return ContainerInfo(
            id=container.id,
            short_id=container.short_id,
            name=container.name.lstrip("/"),
            image=image_name,
            status=unified,
            raw_state=raw_state,
            state_detail=str(state_obj.get("Status") or raw_state),
            created_at=str(attrs.get("Created") or ""),
            ports=self._extract_ports(attrs),
            cpu_percent=cpu_pct,
            mem_used_bytes=mem_used,
            mem_limit_bytes=mem_limit,
            labels=labels,
            tags=tags,
            traefik_urls=extract_traefik_urls(labels),
        )

    async def list_containers(self, include_stats: bool = True) -> ContainerListResponse:
        if self.settings.mock_mode and self.mock_state:
            return ContainerListResponse(
                available=True,
                docker_host="unix:///var/run/docker.sock (mock)",
                items=sorted(self.mock_state.containers.values(), key=lambda c: c.name.lower()),
            )

        client = await asyncio.to_thread(self._get_client)
        if client is None:
            return ContainerListResponse(
                available=False,
                docker_host=self.settings.docker_host,
                message=f"Démon Docker indisponible ({self.settings.docker_host}).",
                items=[],
            )

        try:
            raw_containers = await asyncio.to_thread(client.containers.list, all=True)
        except Exception as exc:
            return ContainerListResponse(
                available=False,
                docker_host=self.settings.docker_host,
                message=f"Erreur Docker : {exc}",
                items=[],
            )

        async def _build(c: Any) -> ContainerInfo:
            async with self._stats_semaphore:
                return await asyncio.to_thread(self._container_to_schema, c, include_stats)

        items = await asyncio.gather(*[_build(c) for c in raw_containers])
        items.sort(key=lambda c: c.name.lower())
        return ContainerListResponse(
            available=True,
            docker_host=self.settings.docker_host,
            items=items,
        )

    async def get_container(self, container_id: str) -> ContainerInfo:
        if self.settings.mock_mode and self.mock_state:
            c = self.mock_state._find_container(container_id)
            if not c:
                raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.")
            return c

        def _get() -> ContainerInfo:
            client = self._get_client()
            if client is None:
                raise HTTPException(status_code=503, detail="Service Docker indisponible.")
            try:
                container = client.containers.get(container_id)
                return self._container_to_schema(container, include_stats=True)
            except NotFound as exc:
                raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.") from exc
            except APIError as exc:
                raise HTTPException(status_code=500, detail=f"Erreur API Docker : {exc}") from exc

        return await asyncio.to_thread(_get)

    async def perform_action(self, container_id: str, action: str) -> ContainerInfo:
        if self.settings.mock_mode and self.mock_state:
            try:
                return self.mock_state.perform_container_action(container_id, action)
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.") from exc

        def _exec() -> ContainerInfo:
            client = self._get_client()
            if client is None:
                raise HTTPException(status_code=503, detail="Service Docker indisponible.")
            try:
                container = client.containers.get(container_id)
                if action == "start":
                    container.start()
                elif action == "stop":
                    container.stop(timeout=10)
                elif action == "restart":
                    container.restart(timeout=10)
                else:
                    raise HTTPException(status_code=400, detail=f"Action inconnue : {action}")
                container.reload()
                return self._container_to_schema(container, include_stats=False)
            except HTTPException:
                raise
            except NotFound as exc:
                raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.") from exc
            except APIError as exc:
                raise HTTPException(status_code=500, detail=f"Action Docker '{action}' échouée : {exc}") from exc

        return await asyncio.to_thread(_exec)

    async def get_logs(self, container_id: str, tail: int = 200) -> tuple[str, list[str]]:
        tail = max(1, min(2000, tail))
        if self.settings.mock_mode and self.mock_state:
            try:
                c, lines = self.mock_state.get_container_logs(container_id, tail=tail)
                return c.name, lines
            except KeyError as exc:
                raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.") from exc

        def _read() -> tuple[str, list[str]]:
            client = self._get_client()
            if client is None:
                raise HTTPException(status_code=503, detail="Service Docker indisponible.")
            try:
                container = client.containers.get(container_id)
                raw = container.logs(tail=tail, timestamps=True)
                text = raw.decode("utf-8", errors="replace")
                return container.name.lstrip("/"), text.splitlines()
            except NotFound as exc:
                raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.") from exc

        return await asyncio.to_thread(_read)

    async def stream_logs(self, container_id: str, tail: int = 100) -> AsyncIterator[str]:
        """Yield log lines as an async iterator suitable for SSE streaming."""
        if self.settings.mock_mode and self.mock_state:
            _, lines = await self.get_logs(container_id, tail=tail)
            for line in lines:
                yield line
            counter = 1
            while True:
                await asyncio.sleep(2.5)
                yield f"[LIVE #{counter}] Heartbeat OK - active connections healthy"
                counter += 1

        client = await asyncio.to_thread(self._get_client)
        if client is None:
            raise HTTPException(status_code=503, detail="Service Docker indisponible.")
        try:
            container = await asyncio.to_thread(client.containers.get, container_id)
        except NotFound as exc:
            raise HTTPException(status_code=404, detail=f"Conteneur '{container_id}' introuvable.") from exc

        queue: asyncio.Queue[str | None] = asyncio.Queue(maxsize=256)
        loop = asyncio.get_running_loop()
        stop_flag = False

        def _reader() -> None:
            try:
                stream = container.logs(stream=True, follow=True, tail=min(tail, 500), timestamps=True)
                for chunk in stream:
                    if stop_flag:
                        break
                    line = chunk.decode("utf-8", errors="replace").rstrip("\r\n")
                    loop.call_soon_threadsafe(queue.put_nowait, line)
            except Exception:
                pass
            finally:
                loop.call_soon_threadsafe(queue.put_nowait, None)

        reader_task = asyncio.create_task(asyncio.to_thread(_reader))
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                yield item
        finally:
            stop_flag = True
            reader_task.cancel()
