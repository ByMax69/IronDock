# Low-Level Design (LLD) — IronDock

**Version :** 1.0.0  
**Références :** [CdC](./cdc.md) | [HLD](./hld.md)

---

## 1. Architecture des Modules

```text
cockpit/
├── backend/
│   ├── app/
│   │   ├── main.py                  # Point d'entrée FastAPI, lifespan, middleware, static SPA
│   │   ├── core/
│   │   │   ├── config.py            # Settings (Pydantic BaseSettings)
│   │   │   ├── security.py          # PBKDF2-SHA256, JWT HS256, tickets WS, RBAC, rate limiter
│   │   │   └── audit.py             # Journalisation d'audit JSON structurée
│   │   ├── models/
│   │   │   └── schemas.py           # Modèles Pydantic v2 (Host, Smart, VM, Docker, Auth, Search)
│   │   ├── services/
│   │   │   ├── host_service.py      # CPU, RAM, disques montés, bande passante RX/TX glissante
│   │   │   ├── smart_service.py     # Collecteur smartctl --json + cache TTL + alertes
│   │   │   ├── libvirt_service.py   # Wrapper libvirt-python asynchrone (cycle de vie + XML)
│   │   │   ├── docker_service.py    # Wrapper docker-py asynchrone (stats + actions + logs)
│   │   │   ├── console_proxy.py     # Proxy WS <-> VNC TCP/Unix & WS <-> Console Série
│   │   │   ├── mock_provider.py     # Simulateur réaliste (MOCK_MODE=true)
│   │   │   └── telemetry_hub.py     # Orchestrateur temps réel & broadcast WebSocket
│   │   └── routers/
│   │       ├── auth.py              # /api/v1/auth/*
│   │       ├── host.py              # /api/v1/host/* & /api/v1/health
│   │       ├── vms.py               # /api/v1/vms/*
│   │       ├── containers.py        # /api/v1/containers/*
│   │       ├── search.py            # /api/v1/search
│   │       └── ws.py                # /ws/metrics, /ws/vms/{id}/vnc, /ws/vms/{id}/serial
│   ├── tests/                       # Suite pytest (auth, RBAC, host, SMART, VMs, Docker, WS)
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/client.ts            # Client HTTP typé, gestion token/cookie, URL WS
│   │   ├── types/index.ts           # Contrats TypeScript alignés avec schemas.py
│   │   ├── context/                 # AuthContext, RealtimeContext, ThemeContext
│   │   ├── components/              # Layout OpenShift, Graphiques, Cartes SMART, Consoles, Modales
│   │   └── pages/                   # Login, Dashboard, VMs, Containers, StorageSmart
│   ├── package.json
│   └── vite.config.ts
├── deploy/
│   ├── nginx.conf                   # Exemple reverse-proxy HTTPS + WSS
│   └── traefik-labels.yml           # Exemple labels Traefik TLS
├── docs/                            # cdc.md, hld.md, lld.md, operations.md
├── Dockerfile                       # Multi-stage amd64/arm64
├── docker-compose.yml               # Déploiement commenté
└── .env.example                     # Variables d'environnement
```

---

## 2. Spécifications Détaillées des Modules Backend

### 2.1. Sécurité, Auth & RBAC (`core/security.py`)
- **Hachage mot de passe** : `PBKDF2-HMAC-SHA256` avec sel aléatoire de 16 octets et `260_000` itérations (`pbkdf2_sha256$<iterations>$<salt_b64>$<hash_b64>`). Comparaison en temps constant via `hmac.compare_digest`.
- **Tokens JWT** : Signés `HS256` avec `JWT_SECRET_KEY`. Claims :
  ```json
  {
    "sub": "admin",
    "role": "admin",
    "type": "access",
    "iat": 1735000000,
    "exp": 1735028800
  }
  ```
- **Tickets WebSocket éphémères** : Avant d'ouvrir une console VM ou un flux WS, le frontend peut demander `POST /api/v1/auth/ws-ticket` (retourne un jeton aléatoire de 32 octets stocké en mémoire avec TTL de 30 s, consommé à usage unique lors du handshake WS). Le cookie `HttpOnly` `irondock_session` est également accepté directement sur le handshake WS.
- **Matrice RBAC** :
  | Rôle | Lecture métriques / inventaire | Logs Docker | Actions Start/Stop/Restart | Consoles VM (VNC/Série) |
  | :--- | :---: | :---: | :---: | :---: |
  | `viewer` | ✅ | ✅ | ❌ (`403`) | ❌ (`403`) |
  | `operator` | ✅ | ✅ | ✅ | ✅ |
  | `admin` | ✅ | ✅ | ✅ | ✅ |
- **Rate Limiting** : Fenêtre glissante en mémoire sur `/api/v1/auth/login` : max `10` tentatives échouées par IP sur `300 s`, retour `HTTP 429 Too Many Requests`.

### 2.2. Collecteur Métriques Hôte & Réseau (`services/host_service.py`)
- **CPU** : Lecture via `psutil.cpu_percent(interval=None)`, `psutil.cpu_count(logical=True)`, `os.getloadavg()`. Si `HOST_PROC` est configuré, lecture de `/host/proc/stat` et `/host/proc/loadavg` pour refléter l'hôte réel.
- **RAM & Stockage** : `mem_total_bytes`, `mem_used_bytes`, `mem_available_bytes`, `mem_percent`, partitions montées (filtrage des pseudo-FS `tmpfs`, `squashfs`, `overlay`).
- **Réseau temps réel (RX/TX) sans doublons** :
  - Lecture de `{HOST_PROC}/1/net/dev` (namespace réseau hôte) et inspection de `/host/sys/class/net/<nic>` (`master`, `bridge`, `operstate`).
  - Lorsqu'un bridge hôte (ex. `br0`) porte les interfaces de la machine, son débit et son cumul effectifs sont `max(br0, sum(esclaves uplink))`, et le calcul global (`total_interfaces`, `total_rx_bytes_per_sec`, `total_tx_bytes_per_sec`, `total_rx_bytes`, `total_tx_bytes`) ne compte **que `br0`** (+ éventuelles NIC physiques `UP` indépendantes non rattachées à un bridge) — sans ré-additionner les esclaves physiques, `virbr0`, `docker0` ni `veth*`.
  - Le trafic `containers` (`veth*` + bridges Docker), `virbr0`, `upnp_box` et `sfr_box` restent consultables et comparables individuellement sans gonfler le total serveur.

### 2.3. Collecteur Santé Disques SMART (`services/smart_service.py`)
- **Découverte** : `smartctl --scan-open -j` (timeout `10 s`).
- **Collecte par disque** : `smartctl -a -j <device>` (timeout `10 s`).
- **Extraction normalisée** (compatible SATA/SAS et NVMe) :
  - `smart_status`: `PASSED` si `smart_status.passed == true`, `FAILED` si `false`, sinon `UNKNOWN`.
  - `temperature_c`: `temperature.current` ou attribut ATA ID `194`/`190` ou `nvme_smart_health_information_log.temperature`.
  - `power_on_hours`: `power_on_time.hours` ou attribut ATA ID `9` ou `nvme_smart_health_information_log.power_on_hours`.
  - `wear_level_pct`: pour NVMe `percentage_used` (0 = neuf, 100 = fin de vie) ; pour SSD SATA attributs `Media_Wearout_Indicator` / `Wear_Leveling_Count` (`100 - value` si inversé) ou `Percent_Lifetime_Remain`.
  - `reallocated_sectors`: attribut ATA ID `5` ou `nvme_smart_health_information_log.media_errors`.
- **Règles d'alertes** :
  - `critical` : `smart_status == FAILED`, `temperature_c >= 65`, `wear_level_pct >= 90`.
  - `warning` : `temperature_c >= 50`, `wear_level_pct >= 75`, `reallocated_sectors > 0`.
- **Cache** : TTL configurable (`SMART_CACHE_TTL_SECONDS=60`), avec rafraîchissement manuel forcé via `POST /api/v1/host/smart/refresh`.

### 2.4. Service Libvirt / KVM (`services/libvirt_service.py`)
- **Connexion** : `libvirt.open(settings.libvirt_uri)` maintenue avec reconnexion automatique (`conn.isAlive()`).
- **Normalisation des états libvirt** :
  | État libvirt (`VIR_DOMAIN_*`) | État unifié (`status`) | Détail (`raw_state`) |
  | :--- | :--- | :--- |
  | `RUNNING` (1) | `UP` | `running` |
  | `PAUSED` (3) | `PAUSED` | `paused` |
  | `SHUTDOWN` (4), `SHUTOFF` (5), `PMSUSPENDED` (7) | `DOWN` | `shutoff` / `shutdown` |
  | `CRASHED` (6) | `DOWN` | `crashed` |
  | `NOSTATE` (0) | `UNKNOWN` | `nostate` |
- **Résolution des adresses IP** :
  1. `domain.interfaceAddresses(VIR_DOMAIN_INTERFACE_ADDRESSES_SRC_AGENT)` (si `qemu-guest-agent` actif).
  2. Fallback `VIR_DOMAIN_INTERFACE_ADDRESSES_SRC_LEASE` (baux DHCP libvirt).
  3. Fallback `VIR_DOMAIN_INTERFACE_ADDRESSES_SRC_ARP`.
- **Extraction Console (XML)** : Parsing sécurisé (`xml.etree.ElementTree`) de `domain.XMLDesc(0)` :
  - Recherche `<graphics type="vnc" port="..." listen="..." socket="..."/>`.
  - Recherche `<graphics type="spice" .../>`.
  - Recherche `<serial type="pty"><source path="/dev/pts/..."/></serial>` ou `<console type="pty">`.
- **Actions** :
  - `start` → `dom.create()`
  - `shutdown` → `dom.shutdown()` (ACPI gracieux)
  - `destroy` → `dom.destroy()` (arrêt brutal équivalent coupure électrique)
  - `reboot` → `dom.reboot(0)` (ACPI)
  - `reset` → `dom.reset(0)` (reset matériel)

### 2.5. Service Docker (`services/docker_service.py`)
- **Connexion** : `docker.DockerClient(base_url=settings.docker_host, timeout=10)`.
- **Normalisation d'état** : `running` → `UP` ; `exited`, `created`, `dead`, `paused`, `restarting` → `DOWN` (avec `raw_state` conservé pour le détail).
- **Calcul CPU / RAM** (identique à `docker stats`) :
  - `cpu_delta = cpu_stats.cpu_usage.total_usage - precpu_stats.cpu_usage.total_usage`
  - `sys_delta = cpu_stats.system_cpu_usage - precpu_stats.system_cpu_usage`
  - `cpu_percent = (cpu_delta / sys_delta) * online_cpus * 100.0`
  - `mem_used = memory_stats.usage - memory_stats.stats.get("cache", 0)`
- **Actions** : `start()`, `stop(timeout=10)`, `restart(timeout=10)`.
- **Logs** : `container.logs(tail=tail, timestamps=True, stream=follow)` encapsulé en flux asynchrone SSE (`text/event-stream`).

### 2.6. Moteur Proxy Console (`services/console_proxy.py`)
1. **Proxy VNC (`WS /ws/vms/{vm_id}/vnc`)** :
   - Vérifie le JWT/ticket + rôle `operator`/`admin`.
   - Récupère la cible VNC directement depuis `libvirt_service.get_console_target(vm_id)` (empêche tout SSRF).
   - Ouvre `asyncio.open_connection(host, port)` ou `asyncio.open_unix_connection(socket_path)`.
   - Lance deux coroutines `ws_to_vnc` et `vnc_to_ws` avec `asyncio.wait(..., return_when=FIRST_COMPLETED)` et fermeture propre garantie dans le bloc `finally`.
   - Supporte le sous-protocole WebSocket `binary` requis par `noVNC`.
2. **Proxy Série (`WS /ws/vms/{vm_id}/serial`)** :
   - En mode réel : ouvre un flux libvirt `conn.newStream(VIR_STREAM_NONBLOCK)` + `dom.openConsole(None, stream, VIR_DOMAIN_CONSOLE_FORCE)` (ou ouverture du PTY si accessible) et relaye UTF-8/bytes bidirectionnellement avec `xterm.js`.
   - En mode `MOCK_MODE=true` : fournit un mini-shell Linux simulé interactif (commandes `help`, `uname -a`, `uptime`, `ip a`, `free -h`, `top`, `clear`) ainsi qu'un serveur RFB/VNC minimal en mémoire pour valider la chaîne bout-en-bout !

---

## 3. Contrats d'API REST

Préfixe global : `/api/v1`  
Format : `application/json` (UTF-8)

### 3.1. Authentification Multi-Fournisseurs (Local, Linux OS, Keycloak OIDC)
| Méthode | Endpoint | Rôle | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/auth/providers` | Public | Retourne les modes d'authentification actifs (`local_enabled`, `linux_enabled`, `keycloak_enabled`, libellé SSO). |
| `POST` | `/auth/login` | Public | Authentifie `{username, password, auth_method: "local" \| "linux"}`, retourne `{access_token, token_type, user}` et pose le cookie `HttpOnly` `irondock_session`. |
| `GET` | `/auth/keycloak/login` | Public | Démarre le flux OIDC Authorization Code + PKCE (`S256`) + `state` + `nonce` vers Keycloak. |
| `GET` | `/auth/keycloak/callback` | Public | Vérifie `state`/`nonce`/signature JWKS (RS256/ES256), mappe les rôles Keycloak → RBAC, pose le cookie `HttpOnly` et redirige vers `/`. |
| `POST` | `/auth/logout` | Authentifié | Supprime le cookie de session. |
| `GET` | `/auth/me` | Authentifié | Retourne le profil courant `{username, role, display_name}`. |
| `POST` | `/auth/ws-ticket` | Authentifié | Génère un ticket WebSocket/SSE à usage unique `{ticket, expires_in: 30}` (rejeté sur les routes REST standard). |
| `GET` | `/auth/settings` | `admin` | Lit la configuration active des fournisseurs d'authentification (sans jamais exposer `keycloak_client_secret`). |
| `PUT` | `/auth/settings` | `admin` | Active/désactive Local, Linux OS et/ou Keycloak (avec garde-fou anti-lockout et persistance `/data/auth_settings.json` `0600`). |

### 3.2. Santé, Hôte, Bande passante 24h, Planification SMART & Disques RAM (`tmpfs`)
| Méthode | Endpoint | Rôle | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Santé du service, `version`, `build_id` (empreinte SPA pour la détection de mise à jour PWA) et état des connecteurs (`docker`, `libvirt`, `smart`, `mock_mode`). |
| `GET` | `/host/summary` | `viewer+` | Snapshot complet hôte (CPU, RAM, disques, compteurs VMs/Docker). |
| `GET` | `/host/network` | `viewer+` | Débits temps réel, trafic conteneurs `veth*`, box Internet UPnP (`upnp_box`), **SFR Box NB6VAC (`sfr_box`)** et historique live par interface. |
| `GET` | `/host/network/history` | `viewer+` | Historique bande passante (`?window=live\|1h\|6h\|24h\|48h\|7d\|14d\|30d&interface=all\|sfr_box\|upnp_box\|<nic>`) + `retention_days` / `retention_hours` + synthèse (moyenne, pic, volume transféré). |
| `GET` | `/host/resources/history` | `viewer+` | Historique **CPU (%) & RAM (% + octets)** (`?window=live\|1h\|6h\|24h\|48h\|7d\|14d\|30d`), stocké en RAM et flushé sur disque (`/data/resources_history.json`) au même intervalle que la bande passante + `retention_days` + synthèse (moyenne/pic CPU & RAM). |
| `GET` | `/host/telemetry/settings` | `viewer+` | Lit la politique de rétention (`retention_days` 1–30 j / `retention_hours`), le mode RAM / fréquence d'écriture disque, la config UPnP et la config **SFR Box NB6VAC** (`sfr_box_password_set` uniquement, jamais le secret). |
| `PUT` | `/host/telemetry/settings` | `admin` | Met à jour la rétention (1–30 jours / 1–720h, redimensionne les buffers RAM à chaud), le mode RAM/flush différé, la config UPnP et **SFR Box NB6VAC** (validation anti-SSRF stricte sur IP/URL LAN, écriture `0600`). |
| `POST` | `/host/telemetry/flush` | `operator+` | Force l'écriture immédiate sur disque (`/data/bandwidth_24h.json`, écriture atomique `.tmp` → `os.replace`) des métriques en RAM. |
| `POST` | `/host/upnp/discover` | `operator+` | Déclenche une découverte SSDP (`239.255.255.250:1900`) ou interroge l'URL XML manuelle pour détecter la box UPnP IGD. |
| `POST` | `/host/sfr-box/test` | `operator+` | Teste la connexion à la **SFR Box NB6VAC** (`/api/1.0/` `system.getInfo`/`wan.getInfo`/`dsl.getInfo`/`ftth.getInfo` + sonde `miniupnpd`) et retourne le diagnostic complet. |
| `GET` | `/host/mounts` | `viewer+` | Surveillance des points de montage `/etc/fstab` et des disques physiques `/dev/sd*`, `/dev/nvme*` (état `OK`/`WARNING`/`CRITICAL`/`UNMOUNTED`, `ignored`, `ignored_count`). |
| `POST` | `/host/mounts/ignore` | `operator+` | Inhibe un point de montage (`{"mountpoint": "/mnt/..."}`) : persisté dans `/data/ignored_mounts.json`, retiré du Dashboard et exclu des alertes. |
| `DELETE` | `/host/mounts/ignore` | `operator+` | Réactive un point de montage inhibé (`?mountpoint=/mnt/...`). |
| `GET` | `/host/smart` | `viewer+` | État SMART de tous les disques détectés + alertes. |
| `POST` | `/host/smart/refresh` | `operator+` | Invalide le cache SMART et force une relecture immédiate. |
| `GET` | `/host/smart/schedules` | `viewer+` | Liste les vérifications SMART planifiées et les 30 dernières exécutions. |
| `POST` | `/host/smart/schedules` | `operator+` | Crée une planification SMART (`health_scan`, `short`, `long` ; `hourly`, `daily`, `weekly`, `custom`). |
| `PATCH` | `/host/smart/schedules/{id}` | `operator+` | Met à jour ou active/met en pause une planification. |
| `DELETE` | `/host/smart/schedules/{id}` | `operator+` | Supprime une planification SMART. |
| `POST` | `/host/smart/schedules/{id}/run` | `operator+` | Déclenche immédiatement la vérification SMART planifiée. |
| `GET` | `/host/tmpfs` | `viewer+` | Liste les volumes RAM `tmpfs` (gérés + système visibles) et le plafond RAM recommandé. |
| `POST` | `/host/tmpfs` | `admin` | Monte un nouveau `tmpfs` RAM sous `TMPFS_BASE_DIR` (`name`, `size_mb`, `mode`, `noexec`, `nosuid`, `nodev`). |
| `DELETE` | `/host/tmpfs/{name}` | `admin` | Démonte proprement un `tmpfs` géré sous `TMPFS_BASE_DIR`. |
| `GET` | `/ui/settings` | `viewer+` | Lit la configuration modulaire (`modules`, `dashboard_order`, `nav_order`, `theme_id`, `layout_preset` parmi `classic`/`control_plane`, `shape_style`, `matrix_rain_enabled`, `theme_store_repo_url`, `theme_store_branch`, `custom_themes`). |
| `PUT` | `/ui/settings` | `admin` | Met à jour et persiste (`/data/ui_settings.json` `0600`) les modules actifs, l'ordre, le thème actif (validation stricte `#RRGGBB` anti-injection CSS, protection du thème de base `default`) et le style de formes. |
| `GET` | `/ui/themes/store` | `viewer+` | Charge le catalogue `Theme/catalog.json` depuis le dépôt Git configuré (`GitHub`/`GitLab`/URL brute avec garde anti-SSRF) ou le catalogue local embarqué (`?source=auto\|git\|local`). |
| `PUT` | `/ui/themes/store/config` | `admin` | Enregistre et valide (anti-SSRF) le lien du dépôt Git (`repo_url`) et la branche (`branch`) du Store de thèmes. |
| `POST` | `/ui/themes/import` | `admin` | Importe un thème depuis le Store Git (`store_theme_id`, téléchargement validé par *magic bytes* PNG/JPEG/WebP dans `/data/themes/<id>/`) ou par manifeste JSON direct (`theme_definition`). |
| `DELETE` | `/ui/themes/{theme_id}` | `admin` | Supprime un thème installé et nettoie ses assets locaux (rejet `400` sur `default`, bascule auto sur `default` si le thème supprimé était actif). |
| `GET` | `/ui/themes/{theme_id}/assets/{filename}` | `viewer+` | Sert en same-origin (`'self'`) une image validée (`.png`/`.webp`/`.jpg`/`.jpeg`) d'un thème importé (anti-path-traversal, `X-Content-Type-Options: nosniff`). |

**Exemple de payload `GET /api/v1/host/smart`** :
```json
{
  "available": true,
  "collected_at": "2026-12-23T16:20:00Z",
  "disks": [
    {
      "device": "/dev/nvme0n1",
      "model": "Samsung SSD 990 PRO 2TB",
      "serial": "S73WNJ0W123456",
      "protocol": "NVMe",
      "capacity_bytes": 2000398934016,
      "smart_status": "PASSED",
      "temperature_c": 41,
      "wear_level_pct": 4,
      "power_on_hours": 3412,
      "reallocated_sectors": 0,
      "alert_level": "ok",
      "alerts": []
    }
  ]
}
```

### 3.3. Machines Virtuelles (libvirt / KVM)
| Méthode | Endpoint | Rôle | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/vms` | `viewer+` | Liste des VMs (filtres `?q=&status=UP\|DOWN`). |
| `GET` | `/vms/{vm_id}` | `viewer+` | Détail d'une VM (ressources, IPs, consoles disponibles). |
| `POST` | `/vms/{vm_id}/action` | `operator+` | Corps `{"action": "start" \| "shutdown" \| "destroy" \| "reboot" \| "reset"}`. |
| `GET` | `/vms/{vm_id}/console-info` | `operator+` | Retourne les protocoles disponibles (`vnc`, `serial`, `spice`), le token console multi-canaux scopé à la VM et les URLs WS. |
| `GET` | `/vms/{vm_id}/manifest.webmanifest` | Public / Cookie | Génère un manifeste PWA dédié isolé (`scope: /console/{vm_id}`, `start_url: /console/{vm_id}?proto=...`, icônes VNC `/console-icon-*.png`) et injecté côté serveur dans le HTML de `/console/{vm_id}` (évite toute collision avec la WebApp IronDock `/` ; ne personnalise le nom qu'avec un cookie `HttpOnly` valide). |
| `GET` | `/vms/{vm_id}/snapshots` | `viewer+` | Liste les snapshots libvirt de la VM (nom, description, date, état, parent, indicateur `is_current`). |
| `POST` | `/vms/{vm_id}/snapshots` | `operator+` | Crée un snapshot (`name` validé par regex `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$`, `description` échappée XML, `disk_only`). |
| `POST` | `/vms/{vm_id}/snapshots/{snap_name}/revert` | `operator+` | Restaure la VM à l'état du snapshot spécifié (`VIR_DOMAIN_SNAPSHOT_REVERT_FORCE`). |
| `DELETE` | `/vms/{vm_id}/snapshots/{snap_name}` | `operator+` | Supprime un snapshot (`?delete_children=true\|false`). |

**Exemple de payload `GET /api/v1/vms`** :
```json
{
  "available": true,
  "libvirt_uri": "qemu:///system",
  "items": [
    {
      "id": "a4f8c2d0-1b3e-4e9a-9c71-001122334455",
      "name": "rhel9-prod-app01",
      "status": "UP",
      "raw_state": "running",
      "vcpus": 4,
      "memory_mb": 8192,
      "memory_used_mb": 5420,
      "cpu_percent": 18.4,
      "ip_addresses": ["192.168.122.41"],
      "autostart": true,
      "os_variant": "Red Hat Enterprise Linux 9",
      "tags": ["prod", "web"],
      "console": {
        "vnc_available": true,
        "spice_available": false,
        "serial_available": true,
        "vnc_port": 5901
      }
    }
  ]
}
```

### 3.4. Conteneurs Docker
| Méthode | Endpoint | Rôle | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/containers` | `viewer+` | Liste des conteneurs avec `traefik_urls` extraits et validés depuis les labels Traefik (filtres `?q=&status=UP\|DOWN`). |
| `GET` | `/containers/updates` | `viewer+` | Retourne le dernier état mis en cache des mises à jour d'images Docker (`up_to_date`, `update_available`, `local_only`, `error`, digests local/distant). |
| `POST` | `/containers/updates/check` | `operator+` | Interroge les registres OCI/Docker v2 (global ou `?container_id`) pour détecter des images plus récentes et notifie optionnellement via NTFY. |
| `GET` | `/containers/{container_id}` | `viewer+` | Détail d'un conteneur. |
| `POST` | `/containers/{container_id}/action` | `operator+` | Corps `{"action": "start" \| "stop" \| "restart"}`. |
| `GET` | `/containers/{container_id}/logs` | `viewer+` | Logs récents (`?tail=200`). |
| `GET` | `/containers/{container_id}/logs/stream` | `viewer+` | Flux SSE (`text/event-stream`) des logs en direct. |

### 3.4b. Notifications NTFY & Module Workflows
| Méthode | Endpoint | Rôle | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/ntfy/settings` | `admin` | Lit la configuration NTFY sortante/entrante (`topics`, `incoming_topics`, filtres d'alertes séparés par module `host`/`smart`/`fstab`/`connectors`/`container_updates`/`workflows`, `topic_routes`, secrets write-only via `*_set`, statut live de l'écouteur multi-topics). |
| `PUT` | `/ntfy/settings` | `admin` | Valide (anti-SSRF, format topics et `topic_routes`), persiste (`/data/ntfy_settings.json` `0600`) et redémarre l'écouteur NTFY entrant multi-topics. |
| `POST` | `/ntfy/test` | `admin` | Envoie une notification push NTFY de test sur tous les topics configurés ou sur un `topic` ciblé (en-tête `Title` encodé RFC 2047 UTF-8 Base64 si non-ASCII, corps UTF-8). |
| `GET` | `/workflows` | `viewer+` | Liste les workflows configurés, les 40 dernières exécutions et le statut de l'écouteur NTFY. |
| `GET` | `/workflows/ntfy-samples` | `operator+` | Retourne la liste dédupliquée des notifications distinctes récentes d'un `?topic=` NTFY (`?poll=1` + cache local, sans jamais exposer les lignes/tags `secret:`) avec état `up`/`down`/`unknown` et mot-clé suggéré. |
| `POST` | `/workflows` | `operator+` | Crée un workflow (`manual` / `ntfy` avec filtre `ntfy_state` `any\|down\|up` / `alert`, `retry_count` 0–10, `retry_delay_seconds` 0–3600 et 1 à 10 étapes structurées validées). |
| `PUT` / `PATCH` | `/workflows/{id}` | `operator+` | Édite complètement un workflow existant (nom, déclencheur UP/DOWN, retries, délai, étapes) ou active/met en pause. |
| `DELETE` | `/workflows/{id}` | `operator+` | Supprime un workflow. |
| `POST` | `/workflows/{id}/run` | `operator+` | Exécute immédiatement un workflow et journalise les résultats étape par étape. |
| `POST` | `/workflows/ntfy-ingest` | `operator+` ou `X-IronDock-Secret` | Reçoit une alerte NTFY (webhook signé ou test UI) et exécute tous les workflows `ntfy` correspondants. |

### 3.5. Recherche Unifiée
| Méthode | Endpoint | Rôle | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/search` | `viewer+` | Recherche multi-ressources `?q=<terme>&status=ALL\|UP\|DOWN&type=ALL\|vm\|container`. |

---

## 4. Contrats WebSocket & Temps Réel

| Endpoint | Direction | Protocole | Usage |
| :--- | :--- | :--- | :--- |
| `WS /ws/metrics?ticket=<t>` | Serveur → Client (JSON) | Text JSON | Diffuse toutes les 2 s `{type: "telemetry", host, network, smart, mounts, vms, containers, alerts}`. |
| `WS /ws/vms/{vm_id}/vnc?token=<t>` | Bidirectionnel | Binary | Flux RFB brut proxifié pour `noVNC` (Unix → TCP → `openGraphicsFD`). |
| `WS /ws/vms/{vm_id}/spice?token=<t>` | Bidirectionnel (multi-canaux) | Binary (`binary`) | Flux SPICE natif proxifié pour `@spice-project/spice-html5` (ex. HAOS, desktop KVM). |
| `WS /ws/vms/{vm_id}/serial?token=<t>` | Bidirectionnel | Text / Binary | Flux TTY série VM pour `xterm.js` + messages JSON `resize`/`ping`. |

---

## 5. Gestion des Erreurs et Timeouts

Format d'erreur standardisé :
```json
{
  "error": {
    "code": "LIBVIRT_ACTION_FAILED",
    "message": "Impossible d'arrêter la VM : domaine déjà éteint.",
    "details": { "vm_id": "..." }
  }
}
```

| Code HTTP | Cas d'usage |
| :--- | :--- |
| `400 Bad Request` | Action invalide, transition d'état impossible (ex. démarrer une VM déjà `UP`). |
| `401 Unauthorized` | Token JWT absent, expiré ou invalide. |
| `403 Forbidden` | Rôle RBAC insuffisant (ex. `viewer` tentant une action ou une console). |
| `404 Not Found` | VM, conteneur ou périphérique inexistant. |
| `409 Conflict` | Conflit d'état lors d'une action simultanée. |
| `429 Too Many Requests` | Rate limit atteint sur l'authentification. |
| `503 Service Unavailable` | Socket Docker ou libvirt indisponible. |
| `504 Gateway Timeout` | Timeout dépassé sur un appel système (`smartctl` > 10 s, Docker > 15 s, libvirt > 15 s). |

---

## 6. Mappings Docker, Volumes, Persistance et Capabilities

| Ressource hôte | Montage conteneur | Mode | Nécessité & Alternative sécurisée |
| :--- | :--- | :--- | :--- |
| Volume nommé `irondock-data` | `/data` | `rw` | Persistance automatique de `.jwt_secret`, `smart_schedules.json` et `bandwidth_24h.json`. |
| `/var/run/docker.sock` | `/var/run/docker.sock` | `rw` | Pilotage des conteneurs. *Alternative* : `deploy/docker-compose.hardened.yml` (`docker-socket-proxy`). |
| `/var/run/libvirt` | `/var/run/libvirt` | `rw` | Pilotage libvirt/KVM (survit aux redémarrages de `libvirtd`). |
| `/proc` & `/sys` | `/host/proc` & `/host/sys` | `ro` | Métriques CPU/RAM/Réseau réelles de l'hôte Linux. |
| `/mnt/irondock-tmpfs` | `/mnt/irondock-tmpfs` | `rshared` | Répertoire confiné pour les disques RAM `tmpfs` créés depuis l'UI (requiert `CAP_SYS_ADMIN`). |
| `/dev/sd*`, `/dev/nvme*` | `devices:` ciblés | `ro` | Requis par `smartctl` pour les ioctl ATA/NVMe, combiné à `CAP_SYS_RAWIO`. |

---

## 7. Séquences Clés

### 7.1. Séquence d'action VM (Arrêt propre vs Arrêt forcé)
```mermaid
sequenceDiagram
    participant U as Opérateur (UI)
    participant API as FastAPI /vms/{id}/action
    participant RBAC as Security & Audit
    participant LV as LibvirtService
    participant Hub as TelemetryHub

    U->>API: POST {action: "shutdown"} + JWT
    API->>RBAC: Vérifie JWT + rôle in (admin, operator)
    RBAC-->>API: OK
    API->>LV: perform_action(vm_id, "shutdown")
    LV-->>API: Accepted (ACPI signal envoyé)
    API->>RBAC: audit_log(user, "vm.shutdown", vm_id, "ok")
    API->>Hub: trigger_inventory_refresh()
    API-->>U: 200 OK {status: "accepted", vm}
    Hub-->>U: WS telemetry update (état VM -> DOWN)
```

### 7.2. Séquence Recherche Unifiée
1. L'utilisateur tape `Ctrl+K` dans le navigateur ou saisit dans la barre globale.
2. Filtrage instantané côté client sur le dernier snapshot WebSocket (latence < 5 ms) couvrant `name`, `id`, `image`, `tags`/`labels`, `ip_addresses` et `status` (`UP`/`DOWN`), doublé d'un endpoint serveur `GET /api/v1/search` pour les intégrations API et grands parcs.
