# IronDock - Unified Linux Host Control Plane

**IronDock** est une application web d'administration d'infrastructure Linux inspirée de **Red Hat OpenShift Console (PatternFly)** et de **Cockpit**, packagée en un conteneur Docker multi-architecture (`linux/amd64`, `linux/arm64`).

Elle centralise en temps réel sur un point d'entrée unique :
- **La supervision hôte & matérielle** : CPU, RAM, systèmes de fichiers, **bande passante réseau temps réel (Upload/Download)** par interface ou global, et **santé SMART des disques** HDD/SSD/NVMe (température, `PASSED`/`FAILED`, usure SSD, heures de fonctionnement, alertes).
- **Les machines virtuelles (libvirt / QEMU / KVM)** : inventaire `UP`/`DOWN`, vCPU/RAM/IP, actions (`Démarrer`, `Arrêter ACPI`, `Forcer destroy`, `Redémarrer`) et **console interactive intégrée dans la page** (**noVNC** graphique + **xterm.js** console série).
- **Les conteneurs Docker** : inventaire `UP`/`DOWN`, images, ports, consommation CPU/RAM, actions (`Démarrer`, `Arrêter`, `Redémarrer`) et **logs en direct (SSE)**.
- **La recherche unifiée globale (`Ctrl+K`)** : filtrage instantané sur VMs et conteneurs par nom, ID, image, tag/label, IP ou état (`UP`/`DOWN`).

---

## Documentation d'Architecture & Exploitation

L'ensemble du dossier documentaire est versionné dans [`docs/`](./docs/) :

| Document | Contenu |
| :--- | :--- |
| [**Cahier des Charges (`docs/cdc.md`)**](./docs/cdc.md) | Périmètre fonctionnel, exigences non fonctionnelles, critères d'acceptation, sécurité et hors-scope. |
| [**High-Level Design (`docs/hld.md`)**](./docs/hld.md) | Architecture globale (Mermaid), découpage des composants, flux de données, stratégie reverse-proxy, modèle STRIDE et ADR. |
| [**Low-Level Design (`docs/lld.md`)**](./docs/lld.md) | Spécifications des modules, contrats API REST/WebSocket/SSE, payloads JSON, proxy console noVNC/TTY, mappings Docker et diagrammes de séquence. |
| [**Guide d'Exploitation (`docs/operations.md`)**](./docs/operations.md) | Prérequis hôte (Cockpit/libvirt/Docker/smartmontools), installation, checklist permissions hôte, troubleshooting, limites connues et FAQ sécurité. |

---

## Arborescence du Projet

```text
cockpit/
├── docs/
│   ├── cdc.md                       # Cahier des charges consolidé
│   ├── hld.md                       # High-Level Design (schémas Mermaid, sécurité, ADR)
│   ├── lld.md                       # Low-Level Design (API, WS, proxy console, séquences)
│   └── operations.md                # Guide d'installation, exploitation, troubleshooting, FAQ
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI + middleware sécurité + service SPA
│   │   ├── core/                    # config.py, security.py (JWT/RBAC/PBKDF2), audit.py
│   │   ├── models/schemas.py        # Modèles Pydantic v2
│   │   ├── services/                # host, smart, libvirt, docker, console_proxy, telemetry_hub, mock
│   │   └── routers/                 # auth, host, vms, containers, search, ws
│   ├── tests/                       # Tests unitaires & E2E (pytest)
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/client.ts            # Client REST + tickets WebSocket éphémères
│   │   ├── context/                 # AuthContext, RealtimeContext (WS auto-reconnect)
│   │   ├── components/              # NetworkChart, SmartDiskCard, VmConsoleDrawer (noVNC+xterm), ContainerLogsDrawer, GlobalSearchModal
│   │   └── pages/                   # Login, Dashboard, VMs, Containers, Storage & SMART
│   ├── package.json
│   └── vite.config.ts
├── deploy/
│   ├── nginx.conf                   # Reverse-proxy HTTPS + WSS + SSE prêt à l'emploi
│   └── traefik-labels.yml           # Exemple labels Traefik TLS
├── Dockerfile                       # Build multi-stage (Node 22 + Python 3.12, amd64/arm64)
├── docker-compose.yml               # Déploiement hôte Linux commenté
├── docker-compose.demo.yml          # Surcharge démo interactive (MOCK_MODE=true)
├── .env.example                     # Modèle des variables d'environnement
├── Makefile                         # Raccourcis build / démo / tests
└── README.md
```

---

## Démarrage Rapide

### Option 1 — Mode Démonstration (immédiat, sans KVM ni privilèges hôte)
Permet de tester l'interface complète (métriques temps réel, alertes SMART, cycle de vie VMs/Docker, console VNC noVNC et terminal série xterm.js simulés) sur n'importe quelle machine :

```bash
docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build
```
Ouvrir **http://localhost:8000** et se connecter avec l'un des comptes démo :
- `admin` / `admin123!` (rôle **admin**)
- `operator` / `operator123!` (rôle **operator**)
- `viewer` / `viewer123!` (rôle **viewer** — lecture seule)

### Option 2 — Déploiement Production sur Hôte Linux (KVM/libvirt + Docker + SMART)

1. Vérifier les prérequis hôte (`libvirtd`, `docker`, `smartmontools`) — voir [`docs/operations.md`](./docs/operations.md#1-prérequis-hôte-linux).
2. Préparer la configuration :
   ```bash
   cp .env.example .env
   # Éditer .env : générer JWT_SECRET_KEY (openssl rand -hex 32) et IRONDOCK_ADMIN_PASSWORD_HASH
   ```
3. Déclarer les disques SMART dans `docker-compose.yml` sous `devices:` (ex. `/dev/nvme0:/dev/nvme0:ro`, `/dev/nvme0n1:/dev/nvme0n1:ro`, `/dev/sda:/dev/sda:ro`).
4. Lancer le conteneur :
   ```bash
   docker compose up -d --build
   ```
5. Placer un reverse-proxy HTTPS/WSS devant `127.0.0.1:8000` (exemples fournis dans [`deploy/nginx.conf`](./deploy/nginx.conf) et [`deploy/traefik-labels.yml`](./deploy/traefik-labels.yml)).

---

## Variables d'Environnement Principales

Voir la liste exhaustive dans [`.env.example`](./.env.example) et [`docs/operations.md`](./docs/operations.md#3-variables-denvironnement).

| Variable | Défaut | Rôle |
| :--- | :--- | :--- |
| `MOCK_MODE` | `false` | Active le simulateur complet sans accès hôte. |
| `JWT_SECRET_KEY` | *(requis)* | Clé secrète HS256 (≥ 32 caractères). |
| `IRONDOCK_ADMIN_PASSWORD_HASH` | *(vide)* | Hash PBKDF2-SHA256 du compte admin. |
| `DOCKER_HOST` | `unix:///var/run/docker.sock` | Socket Docker ou `http://docker-proxy:2375`. |
| `LIBVIRT_URI` | `qemu:///system` | URI libvirt (compatible Cockpit). |
| `SMART_ENABLED` | `true` | Active la supervision SMART via `smartctl --json`. |
| `COOKIE_SECURE` | `false` | Passer à `true` derrière HTTPS en production. |

---

## Limites Connues & Points de Vigilance

1. **Accès `/dev` & SMART** : `smartctl` nécessite `CAP_SYS_RAWIO` et le mapping des périphériques bloc (`devices:`). Éviter `privileged: true` ; pour un NVMe, mapper le contrôleur (`/dev/nvme0`) et le namespace (`/dev/nvme0n1`).
2. **Ports VNC & réseau conteneur** : Si QEMU écoute sur `127.0.0.1:59xx`, utiliser `network_mode: host` (avec écoute IronDock restreinte sur `127.0.0.1:8000` derrière reverse-proxy HTTPS) ou configurer QEMU sur socket UNIX / IP du bridge (`VNC_HOST_OVERRIDE`). Ne jamais exposer les ports 5900+ sur Internet.
3. **Arrêt propre (`shutdown`) vs Arrêt forcé (`destroy`)** : `shutdown` envoie un signal ACPI (peut être ignoré si l'invité est bloqué) ; `destroy` coupe brutalement QEMU (confirmation explicite demandée dans l'UI).
4. **Détection des IPs VM** : Installer `qemu-guest-agent` dans les VMs invitées pour remonter de manière fiable les adresses IP sur les bridges externes.
5. **Protocole SPICE** : L'affichage graphique intégré repose sur `noVNC` (VNC/RFB) + `xterm.js` (série). Les VMs configurées uniquement en SPICE sont détectées et orientées vers la console série ou l'ajout d'un listener VNC.

---

## Développement & Tests Locaux

```bash
# Backend (mode démo)
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pytest -v
MOCK_MODE=true IRONDOCK_ENV=development uvicorn app.main:app --reload --port 8000

# Frontend (dans un autre terminal)
cd frontend
npm install
npm run dev
```
