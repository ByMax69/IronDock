# High-Level Design (HLD) — IronDock

**Version :** 1.0.0  
**Audience :** Architectes, développeurs, administrateurs système, équipes sécurité  
**Référence :** [Cahier des Charges (cdc.md)](./cdc.md)

---

## 1. Vue d'Ensemble du Système

**IronDock** adopte une architecture **monolithique modulaire conteneurisée** (« Single Deployable Container ») optimisée pour l'administration d'un hôte Linux unique. Un seul conteneur embarque :
- Un **serveur applicatif asynchrone** (FastAPI + Uvicorn) exposant les API REST, les flux temps réel WebSocket/SSE et le proxy de consoles VM.
- Les **actifs statiques compilés** de l'interface React/TypeScript (servis par FastAPI ou par un reverse-proxy frontal).
- Un ensemble d'**adaptateurs d'infrastructure découplés** communicant avec l'hôte Linux via sockets UNIX, pseudo-systèmes de fichiers (`/proc`, `/sys`) et outils système (`smartctl`).

```mermaid
flowchart TB
    subgraph Client["Navigateur Utilisateur"]
        UI["Frontend SPA React / TypeScript\n(Design OpenShift / PatternFly)"]
        NoVNC["Client VNC intégré\n(noVNC / RFB)"]
        XTerm["Terminal intégré\n(xterm.js : Série VM & Logs Docker)"]
    end

    subgraph Edge["Reverse Proxy Optionnel (TLS/HTTPS)"]
        RP["Nginx / Traefik / Caddy\nHTTPS (443) + WSS Upgrade"]
    end

    subgraph Container["Conteneur IronDock (amd64 / arm64)"]
        API["FastAPI Core\nAuth JWT + RBAC + Audit"]
        WS["Hub Temps Réel\nWS Métriques & SSE Logs"]
        Proxy["Console Proxy Engine\nWS ↔ VNC TCP/Unix & Libvirt Stream"]
        
        subgraph Adapters["Couche Adaptateurs"]
            HostAdp["HostMetricsService\n(psutil / /proc / /sys)"]
            SmartAdp["SmartService\n(smartctl --json + cache)"]
            LibvirtAdp["LibvirtService\n(libvirt-python)"]
            DockerAdp["DockerService\n(docker-py)"]
        end
    end

    subgraph Host["Hôte Linux (KVM + Docker)"]
        ProcSys["/proc & /sys (ro)"]
        Devs["/dev/sd*, /dev/nvme*"]
        LibvirtD["libvirtd / virtqemud\n(/var/run/libvirt/libvirt-sock)"]
        QEMU["Processus QEMU/KVM\n(VNC 127.0.0.1:59xx / PTY)"]
        DockerD["dockerd\n(/var/run/docker.sock)"]
    end

    UI & NoVNC & XTerm -->|HTTPS / WSS| RP
    RP -->|HTTP / WS :8000| API
    RP -->|WS Upgrade| WS
    RP -->|WS Upgrade| Proxy

    API --> HostAdp & SmartAdp & LibvirtAdp & DockerAdp
    WS --> HostAdp & SmartAdp & LibvirtAdp & DockerAdp
    Proxy --> LibvirtAdp
    Proxy -.->|TCP/Unix RFB| QEMU

    HostAdp -->|ro| ProcSys
    SmartAdp -->|CAP_SYS_RAWIO| Devs
    LibvirtAdp -->|UNIX Socket| LibvirtD
    LibvirtD --> QEMU
    DockerAdp -->|UNIX Socket| DockerD
```

---

## 2. Choix Technologiques et Justification

| Couche | Technologie choisie | Justification |
| :--- | :--- | :--- |
| **Backend** | Python 3.12 + FastAPI + Uvicorn | Asynchrone natif (`asyncio`) idéal pour les WebSockets, SSE et proxies binaires ; bindings officiels et matures pour `libvirt-python` et `docker` ; validation Pydantic v2 ; écosystème léger et lisible. |
| **Frontend** | React 18 + TypeScript + Vite + Tailwind CSS | Écosystème standard, performances SPA, typage bout-en-bout, facile à styler fidèlement selon les guidelines OpenShift / PatternFly 5. |
| **Console Graphique** | `@novnc/novnc` (protocole RFB sur WebSocket) | Standard éprouvé (utilisé par Cockpit, OpenStack, Proxmox) ; fonctionne sans plugin navigateur. |
| **Console Série & Logs** | `@xterm/xterm` | Émulateur de terminal VT100/ANSI fidèle pour les consoles série VM et l'affichage fluide de logs ANSI. |
| **Visualisation** | Composants SVG/Canvas réactifs (Recharts / SVG) | Rendu temps réel fluide des courbes upload/download et jauges de ressources sans surcharge mémoire. |
| **Packaging** | Docker multi-stage (`node:22-alpine` → `python:3.12-slim`) | Build reproductible, image finale optimisée, support natif `linux/amd64` et `linux/arm64`. |

---

## 3. Découpage des Composants

### 3.1. Composants Backend (`backend/app/`)
- **`core/`** : Configuration centralisée (`config.py`), authentification multi-fournisseurs (`security.py` Local PBKDF2/JWT/RBAC + `linux_auth.py` shadow `libcrypt`/PAM + `keycloak.py` OIDC PKCE S256 + JWKS), middleware anti-CSRF & CSP, journal d'audit structuré et rate limiter.
- **`services/host_service.py`, `upnp_service.py` & `sfr_box_service.py`** : Collecte CPU, RAM, swap, systèmes de fichiers, **historique CPU & RAM en RAM (`live`, `1h`–`7j`, persisté dans `/data/resources_history.json` au même intervalle que la bande passante)**, compteurs réseau temps réel **dédupliqués** (`br0` / uplinks actifs sans ré-additionner les esclaves physiques, `virbr0`, `docker0` ni `veth*`, tout en gardant `containers` isolable), **box Internet WAN via UPnP IGD** (`SSDP` + SOAP `WANCommonInterfaceConfig:1`) et **adaptateur dédié SFR Box NB6VAC** (API XML locale `/api/1.0/` + sonde directe `miniupnpd`), historique en RAM configurable de **1h à 168h (7 jours)** et **écriture différée / mode RAM pur** (`/data/bandwidth_24h.json`, `/data/resources_history.json`, `/data/telemetry_settings.json` `0600`).
- **`services/smart_service.py` & `smart_scheduler.py`** : Inventaire SMART (`smartctl -a -j`, cache TTL 60 s, alertes) et **ordonnanceur persistant** (`/data/smart_schedules.json`) déclenchant des scans santé ou self-tests `short`/`long` (`smartctl -t`).
- **`services/tmpfs_service.py`** : Création, supervision et démontage sécurisés de volumes **RAM `tmpfs`** confinés sous `TMPFS_BASE_DIR` (`/mnt/irondock-tmpfs`) avec plafond de sécurité mémoire (`70%` de la RAM disponible).
- **`services/libvirt_service.py`** : Abstraction du cycle de vie KVM (`list`, `start`, `shutdown`, `destroy`, `reboot`, `reset`), **gestion des snapshots** (`list`, `create` interne ou `disk-only`, `revert`, `delete`), extraction XML des endpoints graphiques (VNC/SPICE) et résolution IP multi-sources.
- **`services/docker_service.py`** : Inventaire conteneurs, agrégation stats CPU/RAM, **extraction sécurisée des URLs Traefik** (`traefik.http.routers.*.rule` `Host`/`PathPrefix` + inférence `https`/`http`), actions `start`/`stop`/`restart` et générateur asynchrone de logs.
- **`services/fstab_service.py`** : Surveillance des points de montage `/etc/fstab` & disques bloc avec **inhibition / réactivation persistée** (`/data/ignored_mounts.json`) excluant les FS inhibés des alertes et du Dashboard.
- **`services/ui_settings_service.py` & `theme_store_service.py`** : Persistance sécurisée (`/data/ui_settings.json` `0600`) des modules activés, de l'ordre d'affichage, du lien Git du Store de thèmes (`theme_store_repo_url`/`theme_store_branch`), des thèmes importés/personnalisés (`^#[0-9a-fA-F]{6}$`, seul `default` est non-supprimable) et des assets téléchargés (`/data/themes/<id>/`) validés par *magic bytes* (PNG/JPEG/WebP uniquement, protection anti-SSRF sur les dépôts Git distants et secours sur le dossier local `Theme/`).
- **`services/ntfy_service.py`** : Persistance sécurisée (`/data/ntfy_settings.json` `0600`, secrets write-only `token`/`password`/`incoming_secret`), support **multi-topics** sortants (`topics`) et entrants (`incoming_topics`, jusqu'à 20 chacun avec rétrocompatibilité `topic`/`incoming_topic`), **séparation par module** (`notify_on_host_alerts`, `notify_on_smart_alerts`, `notify_on_fstab_alerts`, `notify_on_connector_alerts`, `notify_on_container_updates`, `notify_on_workflow_runs`) avec **routage de topic dédié par module** (`topic_routes`), validation anti-SSRF des URLs NTFY (`follow_redirects=False`, blocage metadata `169.254.0.0/16` / `0.0.0.0`), encodage RFC 2047 UTF-8 Base64 de l'en-tête `Title`, `Content-Type: text/plain; charset=utf-8` et anti-spam 15 min.
- **`services/workflow_service.py`** : Moteur d'automatisation persistant (`/data/workflows.json` `0600`) exécutant exclusivement des actions structurées en liste blanche (zéro shell) déclenchées manuellement, par alertes système ou par **alertes NTFY entrantes** (abonnement NDJSON multi-topics `/<topic1>,<topic2>/json` + webhook signé `X-IronDock-Secret`), avec **filtrage sur état UP / DOWN**, **découverte des notifications distinctes par topic (`?poll=1` + cache local nettoyé des lignes `secret:`)**, **édition complète**, **politique de retry configurable (`retry_count`, `retry_delay_seconds`)** et suivi du nombre de tentatives.
- **`services/container_updates_service.py`** : Vérification asynchrone des mises à jour d'images Docker via l'API OCI Distribution / Registry v2 (`HEAD`/`GET /v2/<repo>/manifests/<tag>`, négociation Bearer OAuth2 validée anti-SSRF, gestion multi-arch et cache `/data/container_updates.json`).
- **`services/console_proxy.py`** : Pont bidirectionnel fiabilisé (`TCP_NODELAY`, `SO_KEEPALIVE`, chunking série anti-overflow, keepalive WS) entre `WebSocket ↔ VNC` (noVNC + clipboard hôte) et `WebSocket ↔ Console série` (xterm.js).
- **`services/mock_provider.py`** : Fournisseur de données réalistes et interactives lorsque `MOCK_MODE=true` (incluant 24h d'historique réseau simulé, planifications SMART, tmpfs et consoles).
- **`routers/`** : Contrôleurs REST (`/api/v1/*`) et endpoints temps réel (`/ws/metrics`, `/ws/vms/{id}/vnc`, `/ws/vms/{id}/serial`).

### 3.2. Composants Frontend (`frontend/src/`)
- **Layout OpenShift** : Barre supérieure (`Masthead`) affichant **IronDock - Unified Linux Host Control Plane**, recherche globale (`Ctrl+K`), sélecteur de thème, statut temps réel WebSocket et profil utilisateur ; barre latérale gauche (`NavSidebar`).
- **Store Temps Réel (`RealtimeContext`)** : Maintient une unique connexion WebSocket `/ws/metrics` avec reconnexion exponentielle et réinitialise les données des modules désactivés (`null`) dès réception d'un nouveau snapshot serveur.
- **Composants métiers** :
  - `ResourceHistoryChart` & `ControlPlaneDashboard` : Graphique historique dual **CPU (%) & RAM (%)** lumineux (`Live`, `1h`–`30j`, **saisie directe de la durée de rétention en jours**, séries activables, infobulle horodatée + **suivi tactile continu au doigt sur mobile `touch-pan-y` sans clic**) partagé entre les deux organisations, et vue **Control Plane (Vue Unifiée)** reproduisant le cockpit modulaire jusqu'à 5 KPI (sparklines + jauge arc VMs, grille adaptative masquant les cartes Docker/VMs/Réseau désactivées), anneaux de distribution multi-lignes (hôte + partitions/SMART actifs uniquement), tableau unifié *Live Instances* (masqué si Docker et VMs sont désactivés, filtres/titre adaptés sinon), panneau d'alertes/actions rapides adaptatif et `AppErrorBoundary` de récupération d'erreur React.
  - `NetworkChart` : Courbes RX/TX temps réel, historique **`1h` / `6h` / `24h` / `48h` / `7j` / `14j` / `30j`**, **saisie directe de la durée de rétention en jours**, suivi tactile au doigt sur mobile (`touch-pan-y`), bandeaux **SFR Box NB6VAC** & **Box Internet UPnP** et **mode Comparaison** superposant deux courbes (ex. SFR NB6VAC / Box UPnP vs Serveur Global) avec ratio B/A et survol horodaté.
  - `SettingsPage`, `AppearanceSettingsPanel`, `NtfySettingsPanel`, `ThemeBackdropAndEmblem` & `themes/soundEffects.ts` : Interface d'administration quadruple onglet (**Modules, Affichage & Thèmes** ; **Notifications NTFY** : serveur, topic, authentification, test push et écouteur entrant ; **Télémétrie, RAM & Box** ; **Authentification & SSO**).
  - `WorkflowsPage` & `ContainerUpdatesPage` : Modules activables dédiés à la création/exécution de workflows déclenchés par alertes NTFY et à l'inspection des mises à jour d'images Docker sur les registres distants.
  - `UiConfigContext` & `themes/registry.ts` : Registre de thèmes extensible pilotant les variables CSS RGB `--pf-*`, `data-theme` et `data-shape` sur `<html>`, avec fusion propre des réglages serveur et des préférences locales utilisateur.
  - `SmartHealthGrid` & `StoragePage` : Cartes SMART, **planificateur SMART** (CRUD + historique des exécutions), **gestionnaire de disques RAM `tmpfs`** et surveillance `/etc/fstab` avec **inhibition/réactivation de FS** (onglet *Inhibés*).
  - `ContainersPage` : Bandeau KPI agrégé, **vue Cartes / Tableau**, **badges URLs Traefik cliquables** (`target="_blank" rel="noopener noreferrer"`), tri par état/nom/CPU/RAM et tiroir de logs SSE (`ContainerLogsDrawer`).
  - `useAppUpdate` & `sw.js` : Gestion du cycle de vie PWA (`updateViaCache: "none"`, comparaison de `build_id` via `/api/v1/health`, bannière *Mettre à jour maintenant*, purge des caches et `SKIP_WAITING`).
  - `VmConsoleDrawer` & `VmSnapshotsDrawer` : Console VM 3 protocoles (**noVNC**, **SPICE HTML5**, **xterm.js**) avec **copier-coller hôte sur VNC, SPICE et Série**, **pont clavier virtuel iOS/Android** (`font-size: 16px`, sentinelle Backspace, `visualViewport`, touches spéciales + `Ctrl`/`Alt` rémanents), **pont tactile SPICE + mode Pavé tactile & zoom** pour VNC/SPICE, **mode WebApp dédiée par VM** (`/console/<vm_id>?proto=...` + manifeste PWA dynamique), plus gestion complète des **snapshots VM** (créer, restaurer, supprimer).
  - `GlobalSearchModal` : Palette de recherche unifiée multi-critères (`Ctrl+K`, incluant les URLs Traefik) avec **actions directes sur conteneurs** (Démarrer, Redémarrer, Arrêter, Logs, ouverture URL Traefik) et ouverture console VM.

---

## 4. Flux de Données Principaux

### 4.1. Flux Métriques Temps Réel (Hôte + Réseau + Inventaire)
Un collecteur d'arrière-plan (`TelemetryHub`) échantillonne périodiquement les métriques et diffuse un snapshot JSON consolidé à tous les clients WebSocket authentifiés :
- **Toutes les 2 secondes** : CPU, RAM, bande passante RX/TX (calculée par différentiel $\Delta \text{bytes} / \Delta t$) et mise à jour du buffer glissant (60 échantillons = 2 minutes par défaut).
- **Toutes les 5 secondes** : rafraîchissement des listes VMs et conteneurs pour maintenir les badges `UP`/`DOWN` à jour même si une action est exécutée hors de IronDock (ex. en CLI).
- **Toutes les 60 secondes** (ou sur demande manuelle) : rafraîchissement SMART afin d'éviter toute sollicitation excessive des contrôleurs NVMe/SATA.

### 4.2. Flux Libvirt / KVM
- Connexion via `LIBVIRT_URI` (par défaut `qemu:///system` sur le socket UNIX `/var/run/libvirt/libvirt-sock`, ou distant `qemu+ssh://` / `qemu+tls://`).
- Les appels bloquants de `libvirt-python` sont isolés dans un `ThreadPoolExecutor` (`asyncio.to_thread`) avec timeouts stricts pour ne jamais bloquer la boucle événementielle FastAPI.

### 4.3. Flux Docker
- Connexion via `DOCKER_HOST` (par défaut `unix:///var/run/docker.sock`, compatible avec un `docker-socket-proxy` HTTP interne).
- Les statistiques conteneurs sont collectées en parallèle avec borne de concurrence (`asyncio.Semaphore`) pour garantir un temps de réponse constant même avec des dizaines de conteneurs.

### 4.4. Flux SMART
- Exécution non-shell (`asyncio.create_subprocess_exec`, sans `/bin/sh`) de `smartctl --scan-open -j` puis `smartctl -a -j <device>` uniquement sur des chemins validés par expression régulière stricte (`^/dev/(sd[a-z]+|nvme\d+n\d+|hd[a-z]+|vd[a-z]+)$`).

### 4.5. Flux Console VM (noVNC & Série)

```mermaid
sequenceDiagram
    participant Browser as Navigateur (noVNC / xterm.js)
    participant Proxy as Reverse Proxy (HTTPS/WSS)
    participant Backend as IronDock ConsoleProxy
    participant Libvirt as libvirtd
    participant QEMU as QEMU VNC / PTY

    Browser->>Proxy: WSS /ws/vms/{vm_id}/vnc (Cookie JWT ou ticket court)
    Proxy->>Backend: WS Upgrade + Validation JWT & RBAC (operator/admin)
    Backend->>Libvirt: Inspecte XML domaine -> host/port VNC ou unix socket
    Libvirt-->>Backend: 127.0.0.1:5901 (ou /var/run/libvirt/qemu/vm.vnc)
    Backend->>QEMU: Ouvre connexion TCP/UNIX locale
    Backend-->>Browser: WebSocket Accepted (subprotocol: binary)
    par Flux bidirectionnel temps réel
        Browser->>Backend: Trames binaires RFB (clavier/souris)
        Backend->>QEMU: Forwarding brut TCP/UNIX
    and
        QEMU->>Backend: Trames framebuffer RFB
        Backend->>Browser: Forwarding binaire WebSocket
    end
```

---

## 5. Stratégie Réseau & Reverse-Proxy

IronDock est conçu pour être exposé **exclusivement derrière un reverse-proxy TLS** (Nginx, Traefik ou Caddy) en production :
- Le conteneur IronDock écoute sur le port interne `8000` (HTTP/WS).
- Pour accéder aux ports VNC locaux (`127.0.0.1:5900+`) des VMs QEMU, deux topologies sont supportées et documentées :
  1. **Mode Bridge avec sockets UNIX / VNC bindé sur bridge** (recommandé en sécurité stricte) : QEMU écoute sur un socket UNIX monté dans le conteneur (ou sur l'IP du bridge Docker `172.17.0.1`), permettant au conteneur de rester dans son propre namespace réseau.
  2. **Mode `network_mode: host`** (le plus simple pour les hôtes KVM existants où QEMU écoute sur `127.0.0.1:59xx` et pour lire toutes les interfaces réseau hôte via `psutil`) : IronDock bind alors sur `127.0.0.1:8000` et le reverse-proxy (Nginx/Caddy sur l'hôte) termine TLS sur `:443`.

---

## 6. Modèle de Sécurité & Analyse des Menaces (STRIDE)

| Menace | Vecteur potentiel | Mesure d'atténuation dans IronDock |
| :--- | :--- | :--- |
| **Spoofing** | Usurpation de session ou accès non authentifié aux WebSockets | Authentification JWT obligatoire (HTTP + WS), cookies `HttpOnly; SameSite=Lax; Secure`, rate-limiting sur `/auth/login`, tickets WebSocket à usage unique (TTL 30 s) évitant l'exposition du JWT dans les logs d'URL. |
| **Tampering** | Injection de commandes via nom de disque/VM ou détournement du proxy VNC (SSRF) | Aucune invocation shell (`exec` direct), validation stricte par regex des devices, le proxy VNC résout la cible uniquement depuis le XML libvirt autorisé (jamais fournie par le client). |
| **Repudiation** | Action destructive non tracée (arrêt forcé VM) | Audit log JSON horodaté incluant utilisateur, rôle, IP source, ressource cible, action et résultat. |
| **Information Disclosure** | Exposition des ports VNC en clair ou fuite d'informations hôte | Consoles uniquement proxifiées via WSS authentifié ; en-têtes `X-Content-Type-Options`, `X-Frame-Options`, `CSP` ; pas de stack traces exposées en production. |
| **Denial of Service** | Saturation par polling SMART ou ouverture massive de consoles | Cache SMART (60 s), limite de connexions WebSocket concurrentes, timeouts stricts sur Docker/libvirt. |
| **Elevation of Privilege** | Escalade via `docker.sock` ou `CAP_SYS_RAWIO` | Principe du moindre privilège documenté : possibilité de `docker-socket-proxy`, accès `/proc` et `/sys` en `:ro`, utilisateurs RBAC `viewer` bloqués côté serveur avant tout appel adaptateur. |

---

## 7. Scalabilité, Portabilité et Compromis d'Architecture (ADR)

### ADR-01 : Monolithe modulaire (Backend + Frontend servis par un seul conteneur) vs Microservices
- **Décision** : Un seul conteneur par défaut.
- **Compromis** : Déploiement trivial (`docker compose up -d`), latence nulle entre proxy et API, consommation RAM minimale (~80-150 Mo). Le découplage interne par adaptateurs permet néanmoins d'extraire ultérieurement les agents de collecte pour un mode multi-hôtes.

### ADR-02 : Authentification Stateless (JWT + comptes configurés) vs Base de données externe
- **Décision** : Zéro base de données externe en v1 (comptes hachés PBKDF2-SHA256 via configuration sécurisée / fichier monté).
- **Compromis** : Aucune dépendance Postgres/Redis à administrer sur l'hyperviseur ; en contrepartie, la gestion dynamique d'utilisateurs et le SSO OIDC/LDAP sont reportés en v2.

### ADR-03 : Accès métriques réseau hôte (`network_mode: host` vs `/proc/net/dev` monté)
- **Décision** : Lecture prioritaire depuis `HOST_PROC` (`/host/proc/net/dev`) si monté, avec repli sur `/proc/net/dev`.
- **Compromis** : Permet de lire le trafic réel des interfaces de l'hôte même lorsque le conteneur fonctionne en mode bridge isolé. En revanche, pour les VMs dont VNC écoute sur `127.0.0.1` de l'hôte, `network_mode: host` ou un socket UNIX VNC reste nécessaire.

### ADR-04 : Consoles Graphiques (VNC noVNC + SPICE HTML5) & Mécanisme `virDomainOpenGraphicsFD`
- **Décision** : Prise en charge native des **3 protocoles** directement dans le navigateur : **VNC** (`@novnc/novnc`), **SPICE** (`@spice-project/spice-html5`, indispensable pour Home Assistant OS / HAOS et les VMs créées via virt-manager/Cockpit) et **Série TTY** (`@xterm/xterm`).
- **Transport backend** : Chaîne de connexion résiliente : socket UNIX → TCP (`127.0.0.1` / `::1` / `VNC_HOST_OVERRIDE`) → **`virDomainOpenGraphicsFD`** (passage de descripteur de fichier natif via `libvirtd`, identique à Cockpit : fonctionne même avec `<listen type='none'/>`, en mode Docker bridge, ou avec des sockets UNIX non montés).
- **Authentification multi-canaux** : `GET /api/v1/vms/{id}/console-info` délivre un `console_token` éphémère (TTL 60 s) strictement scopé à une seule VM afin que SPICE puisse ouvrir ses canaux multiples (Main, Display, Inputs, Cursor) sans échec `4403`.
