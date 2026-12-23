"""Keycloak / OpenID Connect (OIDC) Authorization Code + PKCE S256 integration."""

from __future__ import annotations

import base64
import hashlib
import logging
import secrets
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt
from fastapi import HTTPException, status
from jwt import PyJWKClient

from app.core.config import Settings

logger = logging.getLogger("irondock.auth.keycloak")

OIDC_STATE_TTL_SECONDS = 300
DISCOVERY_CACHE_TTL_SECONDS = 600


@dataclass
class PendingOidcAuth:
    code_verifier: str
    nonce: str
    redirect_uri: str
    expires_at: float


class KeycloakOidcClient:
    """Secure OIDC client with PKCE S256, state/nonce validation and JWKS signature verification."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._pending: dict[str, PendingOidcAuth] = {}
        self._discovery_cache: dict[str, Any] | None = None
        self._discovery_ts: float = 0.0
        self._jwk_client: PyJWKClient | None = None

    @property
    def is_configured(self) -> bool:
        return bool(
            self.settings.auth_keycloak_enabled
            and self.settings.keycloak_url.strip()
            and self.settings.keycloak_realm.strip()
            and self.settings.keycloak_client_id.strip()
        )

    @property
    def discovery_url(self) -> str:
        base = self.settings.keycloak_url.rstrip("/")
        realm = self.settings.keycloak_realm.strip("/")
        return f"{base}/realms/{realm}/.well-known/openid-configuration"

    def _prune_pending(self) -> None:
        now = time.monotonic()
        expired = [k for k, v in self._pending.items() if now > v.expires_at]
        for k in expired:
            self._pending.pop(k, None)

    async def get_discovery(self) -> dict[str, Any]:
        now = time.monotonic()
        if self._discovery_cache and (now - self._discovery_ts) < DISCOVERY_CACHE_TTL_SECONDS:
            return self._discovery_cache
        try:
            async with httpx.AsyncClient(verify=self.settings.keycloak_verify_ssl, timeout=8.0) as client:
                resp = await client.get(self.discovery_url)
                resp.raise_for_status()
                doc = resp.json()
        except Exception as exc:
            logger.error("Keycloak OIDC discovery failed (%s): %s", self.discovery_url, exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Serveur Keycloak injoignable (échec découverte OIDC).",
            ) from exc

        for required in ("authorization_endpoint", "token_endpoint", "jwks_uri", "issuer"):
            if required not in doc:
                raise HTTPException(status_code=503, detail=f"Configuration OIDC Keycloak incomplète ({required}).")

        self._discovery_cache = doc
        self._discovery_ts = now
        self._jwk_client = PyJWKClient(doc["jwks_uri"])
        return doc

    def resolve_redirect_uri(self, request_base_url: str) -> str:
        if self.settings.keycloak_redirect_uri.strip():
            return self.settings.keycloak_redirect_uri.strip()
        return f"{request_base_url.rstrip('/')}/api/v1/auth/keycloak/callback"

    async def build_authorization_url(self, request_base_url: str) -> str:
        if not self.is_configured:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="L'authentification Keycloak (OIDC) n'est pas activée.",
            )

        self._prune_pending()
        doc = await self.get_discovery()
        state = secrets.token_urlsafe(32)
        nonce = secrets.token_urlsafe(24)
        code_verifier = secrets.token_urlsafe(48)
        digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
        code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
        redirect_uri = self.resolve_redirect_uri(request_base_url)

        self._pending[state] = PendingOidcAuth(
            code_verifier=code_verifier,
            nonce=nonce,
            redirect_uri=redirect_uri,
            expires_at=time.monotonic() + OIDC_STATE_TTL_SECONDS,
        )

        params = {
            "client_id": self.settings.keycloak_client_id,
            "response_type": "code",
            "scope": "openid profile email",
            "redirect_uri": redirect_uri,
            "state": state,
            "nonce": nonce,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        return f"{doc['authorization_endpoint']}?{urlencode(params)}"

    def _extract_roles(self, claims: dict[str, Any]) -> set[str]:
        roles: set[str] = set()
        realm_roles = (claims.get("realm_access") or {}).get("roles")
        if isinstance(realm_roles, list):
            roles.update(str(r) for r in realm_roles)
        resource_access = claims.get("resource_access") or {}
        if isinstance(resource_access, dict):
            client_roles = (resource_access.get(self.settings.keycloak_client_id) or {}).get("roles")
            if isinstance(client_roles, list):
                roles.update(str(r) for r in client_roles)
        # Also support flat `roles` or `groups` claim mappers
        for flat_key in ("roles", "groups"):
            val = claims.get(flat_key)
            if isinstance(val, list):
                roles.update(str(r).lstrip("/") for r in val)
        return roles

    def map_keycloak_role(self, claims: dict[str, Any]) -> str | None:
        roles = self._extract_roles(claims)
        if self.settings.keycloak_admin_role in roles:
            return "admin"
        if self.settings.keycloak_operator_role in roles:
            return "operator"
        if self.settings.keycloak_viewer_role in roles:
            return "viewer"
        if self.settings.keycloak_default_role in {"viewer", "operator"}:
            return self.settings.keycloak_default_role
        return None

    async def exchange_code(self, code: str, state: str) -> tuple[str, str, str]:
        """Validate OIDC state, exchange authorization code with PKCE and verify JWT signature."""
        if not self.is_configured:
            raise HTTPException(status_code=403, detail="Keycloak non activé.")

        self._prune_pending()
        pending = self._pending.pop(state, None)
        if pending is None or time.monotonic() > pending.expires_at:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Session OIDC expirée ou état CSRF invalide. Veuillez réessayer.",
            )

        doc = await self.get_discovery()
        token_data: dict[str, str] = {
            "grant_type": "authorization_code",
            "client_id": self.settings.keycloak_client_id,
            "code": code,
            "redirect_uri": pending.redirect_uri,
            "code_verifier": pending.code_verifier,
        }
        if self.settings.keycloak_client_secret.strip():
            token_data["client_secret"] = self.settings.keycloak_client_secret.strip()

        try:
            async with httpx.AsyncClient(verify=self.settings.keycloak_verify_ssl, timeout=10.0) as client:
                resp = await client.post(doc["token_endpoint"], data=token_data)
                resp.raise_for_status()
                tokens = resp.json()
        except Exception as exc:
            logger.error("Keycloak token exchange failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Échec de l'échange de jeton avec Keycloak.",
            ) from exc

        id_token = tokens.get("id_token")
        access_token = tokens.get("access_token")
        if not id_token:
            raise HTTPException(status_code=401, detail="Jeton OIDC id_token manquant dans la réponse Keycloak.")

        try:
            assert self._jwk_client is not None
            signing_key = self._jwk_client.get_signing_key_from_jwt(id_token)
            id_claims = jwt.decode(
                id_token,
                signing_key.key,
                algorithms=["RS256", "RS384", "RS512", "ES256", "ES384"],
                audience=self.settings.keycloak_client_id,
                issuer=doc["issuer"],
            )
        except jwt.PyJWTError as exc:
            logger.warning("Keycloak id_token signature/claims validation failed: %s", exc)
            raise HTTPException(status_code=401, detail="Signature du jeton Keycloak invalide.") from exc

        if id_claims.get("nonce") != pending.nonce:
            raise HTTPException(status_code=401, detail="Nonce OIDC invalide (rejeu bloqué).")

        # Merge roles from verified access_token if present (Keycloak often places realm_access there)
        merged_claims = dict(id_claims)
        if access_token:
            try:
                ak = self._jwk_client.get_signing_key_from_jwt(access_token)
                acc_claims = jwt.decode(
                    access_token,
                    ak.key,
                    algorithms=["RS256", "RS384", "RS512", "ES256", "ES384"],
                    issuer=doc["issuer"],
                    options={"verify_aud": False},
                )
                for k in ("realm_access", "resource_access", "roles", "groups"):
                    if k in acc_claims and k not in merged_claims:
                        merged_claims[k] = acc_claims[k]
            except jwt.PyJWTError:
                pass

        role = self.map_keycloak_role(merged_claims)
        if role is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Compte Keycloak authentifié mais sans rôle IronDock autorisé.",
            )

        username = str(
            merged_claims.get("preferred_username")
            or merged_claims.get("email")
            or merged_claims.get("sub")
            or "keycloak-user"
        )
        display_name = str(merged_claims.get("name") or username)
        return username, role, f"{display_name} (Keycloak)"
