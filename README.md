# IronDock - Unified Linux Host Control Plane

**IronDock** est une console web unifiée d'administration d'infrastructure Linux inspirée de **Red Hat OpenShift Console (PatternFly)** et de **Cockpit**, packagée en un seul conteneur Docker multi-architecture (`linux/amd64`, `linux/arm64`).

## Fonctionnalités Clés

- **Supervision Hôte & Réseau 24h** : CPU, RAM, partitions, **bande passante réseau temps réel (RX/TX)** et **historique persistant sur 24 heures** (`Temps réel`, `1h`, `6h`, `24h`) avec statistiques moyenne/pic/volume et survol horodaté.
- **Stockage, Surveillance `fstab`, SMART, Planification & Disques RAM (`tmpfs`)** :
  - **Surveillance des points de montage `/etc/fstab` & disques physiques** (`/`, `/dev/sda*`, `/dev/sdb*`, `/dev/nvme*`) : statut monté/non monté, détection lecture seule (`ro`), barres d'occupation et alertes automatiques.
  - État SMART des disques HDD/SSD/NVMe (température, `PASSED`/`FAILED`, usure SSD, heures, alertes).
  - **Planificateur de vérifications SMART** intégré (horaire, quotidien, hebdomadaire, intervalle personnalisé ; scan santé, self-test `short` ou `long`, déclenchement manuel et historique persisté).
  - **Création et gestion de disques RAM (`tmpfs`)** sécurisés sous `/mnt/irondock-tmpfs` avec garde-fou mémoire et choix des permissions/options (`noexec`, `nosuid`, `nodev`).
- **Machines Virtuelles (libvirt / QEMU / KVM)** : inventaire `UP`/`DOWN`, vCPU/RAM/IP, actions (`Démarrer`, `Arrêter ACPI`, `Forcer destroy`, `Redémarrer`) et **console interactive intégrée 3 protocoles** (**VNC / noVNC**, **SPICE HTML5** pour HAOS/desktop KVM, **Série / xterm.js**), connexion résiliente via Unix/TCP/`virDomainOpenGraphicsFD` (style Cockpit), mot de passe VNC/SPICE intégré, **copier-coller autorisé depuis l'hôte** et diagnostic explicite.
- **Conteneurs Docker** : présentation enrichie avec bandeau KPI (CPU/RAM cumulés), **double vue Cartes / Tableau**, tri multi-critères, actions (`Démarrer`, `Arrêter`, `Redémarrer`) et **logs en direct (SSE)**.
- **WebApp Installable (PWA) & Smartphone** : interface responsive mobile-first (tiroir latéral mobile, barre de navigation inférieure tactile, cartes VMs/conteneurs, bouton *Installer l'app* Android/Desktop, support iOS Safari, Service Worker sécurisé sans cache `/api/*`).
- **Authentification au choix** : **Comptes locaux** (PBKDF2), **Utilisateurs natifs de l'OS Linux** (`/etc/shadow` `libcrypt` / PAM avec mapping de groupes `sudo`/`docker`/`libvirt` → RBAC) et **Keycloak SSO** (OpenID Connect Authorization Code + PKCE `S256` + vérification cryptographique JWKS).
- **Sécurité auditée** : JWT `HttpOnly`, protection anti-CSRF (`Origin`/`Referer`), CSP stricte, `Cache-Control: no-store` sur `/api/*`, `FORWARDED_ALLOW_IPS` restreint, zéro appel shell et rapport d'audit complet dans [`docs/security-audit.md`](./docs/security-audit.md).

---

## Démarrage Ultra-Rapide (1 seule commande, sans `.env` obligatoire)

### Lancement standard sur hôte Linux
```bash
docker compose up -d --build
```
*(Ou version encore plus épurée : `docker compose -f docker-compose.simple.yml up -d --build`.)*

Changer le port ou le mot de passe admin sans éditer aucun fichier :
```bash
PORT=8080 IRONDOCK_ADMIN_PASSWORD='MonMotDePasseFort!' docker compose up -d
```

- Interface web : **http://localhost:8000** (ou le `PORT` choisi)
- Identifiants par défaut : `admin` / `admin123!`
- La clé JWT, l'historique réseau 24h et les planifications SMART sont automatiquement persistés dans le volume Docker `irondock-data`.

### Mode Démonstration (sans KVM, Docker ni disques physiques)
```bash
docker compose -f docker-compose.yml -f docker-compose.demo.yml up -d --build
```
Comptes démo : `admin` / `admin123!`, `operator` / `operator123!`, `viewer` / `viewer123!`.

### Variante Production Durcie (proxy Docker filtrant)
```bash
docker compose -f deploy/docker-compose.hardened.yml up -d --build
```

---

## Documentation d'Architecture & Exploitation

| Document | Contenu |
| :--- | :--- |
| [**Cahier des Charges (`docs/cdc.md`)**](./docs/cdc.md) | Périmètre fonctionnel, exigences non fonctionnelles, critères d'acceptation et sécurité. |
| [**High-Level Design (`docs/hld.md`)**](./docs/hld.md) | Architecture globale (Mermaid), flux temps réel & 24h, sécurité STRIDE et ADR. |
| [**Low-Level Design (`docs/lld.md`)**](./docs/lld.md) | Modules, contrats API REST/WS/SSE, planificateur SMART, `tmpfs`, proxy console et séquences. |
| [**Guide d'Exploitation (`docs/operations.md`)**](./docs/operations.md) | Prérequis hôte, Auth Linux/Keycloak, PWA mobile, checklist sécurité et troubleshooting. |
| [**Audit de Sécurité (`docs/security-audit.md`)**](./docs/security-audit.md) | Synthèse des contrôles OWASP/STRIDE, correctifs appliqués et recommandations production. |

---

## Arborescence du Projet

```text
cockpit/
├── docs/                            # cdc.md, hld.md, lld.md, operations.md
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI + lifespan (TelemetryHub + SmartScheduler) + SPA
│   │   ├── core/                    # config.py, security.py (JWT auto-persisté, RBAC), audit.py
│   │   ├── models/schemas.py        # Modèles Pydantic v2
│   │   ├── services/                # host (24h), smart, smart_scheduler, tmpfs, libvirt, docker, console_proxy
│   │   └── routers/                 # auth, host, vms, containers, search, ws
│   └── tests/                       # Tests unitaires & E2E (pytest)
├── frontend/
│   └── src/                         # React 18 / TypeScript / Tailwind (OpenShift UI)
├── deploy/
│   ├── docker-compose.hardened.yml  # Variante durcie (docker-socket-proxy + bridge)
│   ├── nginx.conf                   # Reverse-proxy HTTPS + WSS + SSE
│   └── traefik-labels.yml           # Labels Traefik TLS
├── Dockerfile                       # Build multi-stage (amd64/arm64)
├── docker-compose.yml               # Déploiement principal simplifié (prêt sans .env)
├── docker-compose.simple.yml        # Déploiement express minimaliste
├── docker-compose.demo.yml          # Mode démo simulé (MOCK_MODE=true)
└── .env.example                     # Variables optionnelles
```

---

## Variables d'Environnement Essentielles

Voir [`.env.example`](./.env.example). Aucune variable n'est obligatoire pour démarrer.

| Variable | Défaut | Rôle |
| :--- | :--- | :--- |
| `PORT` | `8000` | Port d'écoute (en `network_mode: host`). |
| `AUTH_METHODS` | `local` | Modes actifs (`local`, `linux`, `keycloak`, ou combinés ex. `linux,keycloak`). Aussi réglable dans l'UI (*Authentification*). |
| `IRONDOCK_ADMIN_USER` | `admin` | Identifiant administrateur local (si `local` actif). |
| `IRONDOCK_ADMIN_PASSWORD` | `admin123!` | Mot de passe démarrage rapide (si `local` actif). |
| `IRONDOCK_ADMIN_PASSWORD_HASH` | *(vide)* | Hash PBKDF2-SHA256 recommandé en production (`'...'` dans `.env`). |
| `COOKIE_SECURE` | `false` | Passer à `true` derrière HTTPS en production. |
