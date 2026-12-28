# Rapport d'Audit de Sécurité — IronDock

**Version :** 1.2.0  
**Date :** 2026-12-25  
**Périmètre :** Backend FastAPI, authentification multi-fournisseurs (Local / Linux OS / Keycloak OIDC), proxies WebSocket VNC/SPICE/Série, `smartctl`, `tmpfs`, snapshots VM, box réseau UPnP IGD & **SFR Box NB6VAC**, Frontend React + PWA Service Worker, Dockerfile & Docker Compose.

---

## 1. Vulnérabilités Identifiées et Corrigées lors de l'Audit

| ID | Gravité | Constat initial | Correctif appliqué |
| :--- | :---: | :--- | :--- |
| **SEC-01** | Élevée | `--forwarded-allow-ips '*'` dans le `Dockerfile` permettait à un client direct d'usurper `X-Forwarded-For` et de contourner le rate limiter de login. | Remplacé par `--forwarded-allow-ips "${FORWARDED_ALLOW_IPS:-127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1}"` (restreint au loopback et aux reverse-proxies privés RFC 1918, tout en permettant la détection correcte de `X-Forwarded-Proto: https` pour Keycloak). |
| **SEC-02** | Moyenne | Les requêtes mutantes (`POST`/`PATCH`/`DELETE`) authentifiées uniquement par cookie `HttpOnly` ne vérifiaient pas les en-têtes `Origin`/`Referer` en complément de `SameSite=Lax`. | Ajout d'un middleware anti-CSRF vérifiant strictement `Origin` et `Referer` contre la liste d'origines autorisées (`403 CSRF_ORIGIN_MISMATCH`). |
| **SEC-03** | Moyenne | Le paramètre de requête `?ticket=` (destiné aux WebSockets et SSE) était accepté par `get_current_user` sur l'ensemble des endpoints REST. | Isolation stricte : `get_current_user` n'accepte plus `?ticket=`. Seuls les handshakes WebSocket et la dépendance dédiée `get_sse_user` (`/logs/stream`) consomment ces tickets à usage unique (TTL 30 s). |
| **SEC-04** | Moyenne | En-tête `Content-Security-Policy` et `Cache-Control: no-store` absents sur les réponses `/api/*`. | Ajout d'une CSP stricte (`default-src 'self'`, `script-src 'self'`, `frame-ancestors 'self'`, `form-action 'self'`) et `Cache-Control: no-store` sur toutes les routes `/api/*`. |
| **SEC-05** | Moyenne | Risque de mise en cache de données sensibles ou de sessions par le Service Worker PWA. | Le Service Worker (`sw.js`) ignore explicitement toute URL `/api/*` et `/ws/*` ainsi que toute méthode non-`GET`, et ne met en cache que les actifs statiques publics de l'App Shell. |
| **SEC-06** | Élevée | Risque SSRF / XXE / fuite de secret sur les sondes réseau Box UPnP IGD & **SFR Box NB6VAC**. | Validation LAN stricte (`is_safe_lan_url` & `normalize_and_validate_sfr_host` bloquant IP publiques, `169.254.0.0/16` metadata cloud, `0.0.0.0`, multicast, userinfo, chemins) ; `follow_redirects=False` sur tous les appels `httpx` ; validation anti-SSRF de `controlURL` issu du XML ; rejet `<!DOCTYPE`/`<!ENTITY` et plafond `256 KiB` sur le parsing XML ; mot de passe SFR en écriture seule (`0600` sur `telemetry_settings.json`, jamais renvoyé ni loggué). |

---

## 2. Contrôles de Sécurité Vérifiés par Module

### 2.1. Authentification Multi-Fournisseurs & RBAC
- **Local** : hachage `PBKDF2-HMAC-SHA256` (260 000 itérations, sel 16 octets), comparaison en temps constant `hmac.compare_digest`, JWT signé `HS256` avec clé ≥ 32 octets auto-persistée (`chmod 0600`) dans `/data/.jwt_secret`, rate-limiting 10 échecs / 300 s par IP.
- **Utilisateurs natifs Linux (OS)** :
  - Vérification `libcrypt` (`crypt_r` thread-safe supportant `yescrypt`, `SHA-512`, `bcrypt`) sur `/host/etc/shadow` monté en lecture seule (`:ro`) et/ou `libpam.so.0`.
  - Politique **deny-by-default** : blocage par défaut de `root` (`AUTH_LINUX_ALLOW_ROOT=false`), blocage des comptes système (`UID < 1000`), blocage des shells non interactifs (`/usr/sbin/nologin`, `/bin/false`), blocage des comptes verrouillés (`!`, `*`) ou expirés, blocage si l'utilisateur n'appartient à aucun groupe autorisé (`sudo`, `wheel`, `docker`, `libvirt`, etc.).
- **Keycloak (OpenID Connect)** :
  - Flux standard **Authorization Code + PKCE (`S256`)**.
  - Protection anti-CSRF et anti-rejeu via `state` aléatoire à usage unique (TTL 5 min) et `nonce` vérifié dans l'`id_token`.
  - **Vérification cryptographique obligatoire** de la signature RS256/ES256 des jetons via `PyJWKClient` (`jwks_uri` découvert dynamiquement), avec contrôle `iss`, `aud` et `exp`.
  - Aucun jeton JWT n'est jamais exposé dans l'URL après le callback : la session est posée exclusivement dans un cookie `HttpOnly; SameSite=Lax`.
  - Mapping explicite des rôles Keycloak (`realm_access` / `resource_access`) avec refus par défaut (`KEYCLOAK_DEFAULT_ROLE=none`).

### 2.2. Injection, SSRF & Isolation Système
- **Aucune invocation shell** (`subprocess_exec` uniquement, jamais `shell=True`) pour `smartctl`, `mount` et `umount`.
- **SMART** : validation stricte par regex `^/dev/(sd[a-z]+|nvme\d+n\d+|nvme\d+|hd[a-z]+|vd[a-z]+|mmcblk\d+)$` avant tout appel `smartctl` ou création de planification.
- **`tmpfs` RAM** : nom validé par regex `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$`, chemin résolu et confiné strictement à l'enfant direct de `TMPFS_BASE_DIR` (protection anti path-traversal `..`), plafond dur à 70% de la RAM disponible, options `nodev,nosuid,noexec` par défaut, action réservée au rôle `admin`.
- **Proxy Console VM (VNC / SPICE / Série)** : aucune cible hôte/port n'est fournie par le client (résolution exclusive depuis le XML libvirt autorisé) → élimination du risque SSRF. Token console scopé à une VM unique, rôle `operator` minimum requis.
- **Snapshots VM** : nom validé par regex stricte `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$`, description échappée XML via `xml.sax.saxutils.escape`, RBAC `operator+`, audit JSON systématique.
- **Box Internet UPnP IGD & SFR Box NB6VAC** : anti-SSRF LAN strict (RFC 1918 / loopback uniquement, blocage `169.254.x.x` / `0.0.0.0` / redirections HTTP), anti-XXE (`<!DOCTYPE`/`<!ENTITY` rejetés, taille XML ≤ `256 KiB`), protection anti-pic/rollover 32 bits, persistance `0600` et secrets write-only.
- **URLs Traefik (Conteneurs)** : validation stricte par regex des hostnames RFC et chemins `PathPrefix` (sans `..` ni caractères de contrôle), schémas restreints à `http://` et `https://` (rejet `javascript:` / `data:` côté backend et frontend), ouverture avec `rel="noopener noreferrer"` (anti-tabnabbing).
- **Inhibition de File Systems (`fstab`)** : validation stricte du chemin (`/` absolu, sans caractères de contrôle, ≤ 256 car.), réservé aux rôles `operator+`, journalisé dans l'audit JSON.
- **Mise à jour WebApp (PWA)** : Service Worker enregistré avec `updateViaCache: "none"`, ne mettant jamais en cache `/api/*`, `/ws/*` ni `/sw.js`, et purge complète des caches statiques lors de l'application d'une mise à jour.
- **Modularité & Thèmes personnalisés (`/api/v1/ui/settings`)** : aucune feuille CSS arbitraire ni HTML n'est acceptée ; les thèmes personnalisés sont restreints à des couleurs hexadécimales strictes (`^#[0-9a-fA-F]{6}$`, converties en triplets RGB numériques via `parseInt`), des slugs alphanumériques (`^[a-z0-9][a-z0-9_-]{1,31}$`) ne pouvant pas écraser les thèmes natifs, max 10 thèmes, persistance `chmod 0600` et écriture serveur réservée au rôle `admin` (avec audit JSON).
- **Audit log** : chaque connexion (locale, Linux, Keycloak), échec, action VM/Docker, planification SMART, création/démontage `tmpfs` et ouverture de console émet un événement JSON horodaté incluant acteur, rôle et IP.

---

## 3. Points de Vigilance en Déploiement Production

1. **HTTPS obligatoire** : activer `COOKIE_SECURE=true` derrière Nginx/Traefik/Caddy TLS (obligatoire aussi pour la PWA sur smartphone et l'API presse-papiers navigateur).
2. **Durcissement des privilèges** :
   - Si vous n'utilisez pas la création de `tmpfs`, retirez `SYS_ADMIN` du `docker-compose.yml` (ou utilisez `deploy/docker-compose.hardened.yml`).
   - Si vous activez l'authentification Linux OS, montez `/etc/passwd`, `/etc/group` et `/etc/shadow` strictement en `:ro`.
   - Définissez `IRONDOCK_ADMIN_PASSWORD_HASH` (PBKDF2) ou désactivez l'auth locale (`AUTH_LOCAL_ENABLED=false`) lorsque Keycloak ou Linux OS est configuré.
3. **Suite de tests sécurité** : exécutable en continu via `pytest -v backend/tests/test_security_and_auth.py`.
