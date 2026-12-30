"""Workflows automation CRUD, manual execution, and NTFY incoming trigger ingestion endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.core.audit import record_audit_event
from app.core.security import AuthenticatedUser, extract_client_ip, require_role
from app.models.schemas import (
    NtfyIncomingEvent,
    NtfyIngestResponse,
    NtfyTopicSamplesResponse,
    WorkflowCreate,
    WorkflowDefinition,
    WorkflowListResponse,
    WorkflowRunRecord,
    WorkflowUpdate,
)
from app.services.container import ServiceContainer, get_services

router = APIRouter(prefix="/api/v1/workflows", tags=["workflows"])


@router.get("", response_model=WorkflowListResponse)
async def list_workflows(
    _user: AuthenticatedUser = Depends(require_role("viewer")),
    services: ServiceContainer = Depends(get_services),
) -> WorkflowListResponse:
    return services.workflow_service.list_all()


@router.get("/ntfy-samples", response_model=NtfyTopicSamplesResponse)
async def get_ntfy_topic_samples(
    topic: str = Query(default="", max_length=64, description="Topic NTFY à inspecter"),
    limit: int = Query(default=150, ge=10, le=500, description="Nombre maximal de notifications distinctes à retourner"),
    since: str = Query(default="all", max_length=16, description="Profondeur temporelle NTFY (all, 24h, 7d, 30d...)"),
    _user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> NtfyTopicSamplesResponse:
    return await services.workflow_service.fetch_ntfy_topic_samples(topic=topic, limit=limit, since=since)


@router.post("", response_model=WorkflowDefinition)
async def create_workflow(
    body: WorkflowCreate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> WorkflowDefinition:
    wf = services.workflow_service.create_workflow(body)
    await services.workflow_service.sync_listener_if_topics_changed()
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="workflow.create",
        target=f"{wf.name} ({wf.id})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return wf


@router.put("/{workflow_id}", response_model=WorkflowDefinition)
async def replace_workflow(
    workflow_id: str,
    body: WorkflowUpdate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> WorkflowDefinition:
    wf = services.workflow_service.update_workflow(workflow_id, body)
    await services.workflow_service.sync_listener_if_topics_changed()
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="workflow.update",
        target=f"{wf.name} ({wf.id})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return wf


@router.patch("/{workflow_id}", response_model=WorkflowDefinition)
async def patch_workflow(
    workflow_id: str,
    body: WorkflowUpdate,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> WorkflowDefinition:
    wf = services.workflow_service.update_workflow(workflow_id, body)
    await services.workflow_service.sync_listener_if_topics_changed()
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="workflow.update",
        target=f"{wf.name} ({wf.id})",
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return wf


@router.delete("/{workflow_id}")
async def delete_workflow(
    workflow_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> dict[str, str]:
    services.workflow_service.delete_workflow(workflow_id)
    await services.workflow_service.sync_listener_if_topics_changed()
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="workflow.delete",
        target=workflow_id,
        outcome="success",
        client_ip=extract_client_ip(request),
    )
    return {"status": "deleted", "id": workflow_id}


@router.post("/{workflow_id}/run", response_model=WorkflowRunRecord)
async def run_workflow_now(
    workflow_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_role("operator")),
    services: ServiceContainer = Depends(get_services),
) -> WorkflowRunRecord:
    rec = await services.workflow_service.execute_workflow(
        workflow_id,
        triggered_by=f"manual:{user.username}",
        trigger_detail="Déclenchement manuel depuis IronDock",
    )
    await services.telemetry_hub.broadcast_now(force_inventory=True)
    record_audit_event(
        actor=user.username,
        role=user.role,
        action="workflow.run",
        target=f"{rec.workflow_name} ({workflow_id})",
        outcome=rec.status,
        client_ip=extract_client_ip(request),
    )
    return rec


@router.post("/ntfy-ingest", response_model=NtfyIngestResponse)
async def ingest_ntfy_alert(
    body: NtfyIncomingEvent,
    request: Request,
    services: ServiceContainer = Depends(get_services),
) -> NtfyIngestResponse:
    """Receive an NTFY alert (via authenticated operator+ session OR valid X-IronDock-Secret webhook header)."""
    actor = ""
    secret_header = request.headers.get("x-irondock-secret")

    if secret_header is not None:
        ntfy_cfg = services.ntfy_service.get_settings()
        if not ntfy_cfg.incoming_enabled:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="La réception d'alertes NTFY entrantes est désactivée.",
            )
        if not services.ntfy_service.has_incoming_secret(topic=body.topic) or not services.ntfy_service.verify_incoming_secret(
            secret_header, topic=body.topic
        ):
            record_audit_event(
                actor="ntfy-webhook",
                role="anonymous",
                action="workflow.ntfy_ingest",
                target=body.topic or "-",
                outcome="denied",
                client_ip=extract_client_ip(request),
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Secret webhook NTFY invalide ou non configuré.",
            )
        actor = f"ntfy-webhook:{body.topic or ntfy_cfg.incoming_topic or 'direct'}"
    else:
        # Authenticate standard operator+ session (Bearer or HttpOnly cookie)
        auth_header = request.headers.get("authorization") or ""
        token = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else request.cookies.get(services.settings.cookie_name)
        if not token:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentification requise.")
        user = request.app.state.auth_store.decode_token(token)
        if user.role not in {"operator", "admin"}:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Rôle operator ou admin requis.")
        actor = f"ntfy-test:{user.username}"

    res = await services.workflow_service.ingest_ntfy_event(body, triggered_by=actor)
    if res.matched_workflows > 0:
        await services.telemetry_hub.broadcast_now(force_inventory=True)
    record_audit_event(
        actor=actor,
        role="workflow",
        action="workflow.ntfy_ingest",
        target=body.topic or "direct",
        outcome="success",
        client_ip=extract_client_ip(request),
        details=f"matched={res.matched_workflows}",
    )
    return res
