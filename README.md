# IronDock - Unified Linux Host Control Plane

**IronDock** est une console web unifiée d'administration d'infrastructure Linux inspirée de **Red Hat OpenShift Console (PatternFly)** et de **Cockpit**, packagée en un seul conteneur Docker multi-architecture (`linux/amd64`, `linux/arm64`).

## Fonctionnalités Clés

- **Supervision Hôte, Historique CPU/RAM & Réseau configurable (1 à 30 jours), Box Internet UPnP & Mode RAM anti-usure disque** :
  - CPU, RAM, partitions, **historique complet CPU & RAM (Temps réel, 1h, 6h, 24h, 48h, 7j, 14j, 30j)** conservé en RAM et sauvegardé sur disque **au même intervalle que la bande passante** avec **saisie directe de la durée de rétention en jours directement sur les graphiques** (et dans les paramètres), bande passante temps réel (`br0`, interfaces physiques, **trafic conteneurs Docker `veth*`**), **box Internet générique via UPnP IGD** et **prise en charge dédiée SFR Box NB6VAC** (API XML locale `/api/1.0/` façon Home Assistant `sfr_box` + compteurs temps réel Upload/Download `miniupnpd` avec protection anti-pic/rollover 32 bits).
  - **Comparaison de graphiques réseau** : superposition de 2 sources (ex. *SFR Box NB6VAC* ou *Box Internet UPnP* vs *Serveur Global* / *Conteneurs*) avec ratio B/A et statistiques pic/moyenne/volume.
  - **Mode RAM / écriture différée anti-usure SSD** configurable depuis l'interface Web (*Paramètres* et directement sur les graphiques) : choix de la durée de rétention **en jours** (1 à 30 jours) pour **Réseau, CPU et RAM**, option *RAM uniquement* (0 écriture disque automatique) ou sauvegarde périodique synchronisée (toutes les heures, 6h, 1 fois/jour, etc.) + bouton *Sauvegarder sur disque maintenant*.
- **Stockage, Surveillance `fstab`, SMART, Planification & Disques RAM (`tmpfs`)** :
  - **Surveillance des points de montage `/etc/fstab` & disques physiques** (`/`, `/dev/sda*`, `/dev/sdb*`, `/dev/nvme*`) : statut monté/non monté, détection lecture seule (`ro`), barres d'occupation, alertes automatiques et **possibilité d'inhiber / réactiver des systèmes de fichiers** (persistant, masque le FS du Dashboard et coupe ses alertes).
  - État SMART des disques HDD/SSD/NVMe (température, `PASSED`/`FAILED`, usure SSD, heures, alertes).
  - **Planificateur de vérifications SMART** intégré (horaire, quotidien, hebdomadaire, intervalle personnalisé ; scan santé, self-test `short` ou `long`, déclenchement manuel et historique persisté).
  - **Création et gestion de disques RAM (`tmpfs`)** sécurisés sous `/mnt/irondock-tmpfs` avec garde-fou mémoire et choix des permissions/options (`noexec`, `nosuid`, `nodev`).
- **Machines Virtuelles (libvirt / QEMU / KVM), Snapshots & Consoles Mobile/iOS + WebApp par VM** : inventaire `UP`/`DOWN`, vCPU/RAM/IP, actions (`Démarrer`, `Arrêter ACPI`, `Forcer destroy`, `Redémarrer`), **gestion complète des snapshots** (créer interne ou `--disk-only`, lister avec état actuel/parent, restaurer/revert, supprimer avec ou sans enfants), **console interactive intégrée 3 protocoles** (**VNC / noVNC**, **SPICE HTML5** pour HAOS/desktop KVM, **Série / xterm.js**) avec copier-coller hôte, **support smartphone & iOS complet** (clavier natif iOS/Android sans auto-zoom avec adaptation `visualViewport`, touches spéciales `Ctrl`/`Alt`/`Esc`/`Tab`/flèches/`Ctrl+C`/`Ctrl+Alt+Del`, pont tactile SPICE + mode **Pavé tactile** avec clics G/D/2× et zoom jusqu'à 250 %) et **WebApp dédiée installable par VM** (`/console/<vm_id>?proto=vnc|spice|serial`).
- **Conteneurs Docker, Mises à jour d'images OCI, URLs Traefik & Recherche active** : présentation enrichie avec bandeau KPI (CPU/RAM cumulés), **double vue Cartes / Tableau**, **détection et liens cliquables des URLs Traefik** (`Host`/`PathPrefix`/`TLS` extraits des labels, ouverture dans un nouvel onglet sécurisé), tri multi-critères, actions (`Démarrer`, `Arrêter`, `Redémarrer`) disponibles aussi directement depuis la **recherche globale (`Ctrl+K`)**, **logs en direct (SSE)** et **module dédié de vérification des mises à jour d'images Docker** comparant les digests locaux (`RepoDigests`) aux manifestes distants des registres OCI/Docker Hub/GHCR/privés.
- **Notifications Push NTFY & Module Workflows Automatisés** :
  - **Paramétrage NTFY dans les Paramètres** (serveur `ntfy.sh` ou instance auto-hébergée, **multi-topics sortants et entrants** avec ajout/suppression individuelle jusqu'à 20 topics, **séparation et routage des alertes par module** — *Hôte CPU/RAM*, *SMART*, *Points de montage `fstab`*, *Connecteurs Docker/KVM*, *Mises à jour Docker* et *Workflows* avec activation indépendante et choix du topic par module — authentification *Token* / *Basic*, priorité, bouton de test global ou par topic et anti-spam 15 min).
  - **Module Workflows & Réception d'alertes NTFY entrantes** : écoute en continu un ou plusieurs topics NTFY (`/topic1,topic2/json`) ou accepte un webhook signé (`X-IronDock-Secret` sur `POST /api/v1/workflows/ntfy-ingest`) avec **filtre sur état de notification UP / DOWN**, **sélecteur de notifications distinctes du topic** sur le champ *Mot-clé* (interrogation non bloquante `?poll=1` + cache local dédupliqué), **politique de retry configurable (0 à 10 tentatives + délai en secondes avant répétition)**, **édition complète des workflows existants**, constructeur visuel, simulateur d'alerte et historique détaillé des étapes et tentatives.
- **WebApp Installable (PWA), Mise à jour & Smartphone** : interface responsive mobile-first (tiroir latéral mobile, barre de navigation inférieure tactile, cartes VMs/conteneurs, **glissement au doigt sur les graphiques CPU/RAM et Réseau pour lire les valeurs en direct sans cliquer**, bouton *Installer l'app* Android/Desktop, support iOS Safari, Service Worker sécurisé sans cache `/api/*`) et **détection automatique / manuelle des nouvelles versions** (bannière *Mettre à jour maintenant* + bouton *MàJ* purgeant le cache PWA).
- **Architecture Modulaire, Organisations d'interface, Ordre d'affichage, Store de thèmes Git & Formes** :
  - **Organisations de Dashboard (indépendantes des thèmes)** : basculez entre l'**Organisation Classique (OpenShift)** (blocs modulaires empilés et réordonnables) et l'**Organisation Control Plane (Vue Unifiée)** (bandeau 5 KPI avec sparklines & jauge arc VMs, courbe duale lumineuse CPU & RAM / Réseau alignée sur les anneaux circulaires de distribution des ressources hôte/stockage/SMART, tableau unifié *Live Instances* VMs & Conteneurs avec 5 actions directes dont Snapshots, panneau d'alertes/actions rapides, onglets pilules et indicateur *System Health* dans le menu).
  - **Modules activables/désactivables** (VMs, Docker, Mises à jour Docker, Workflows & NTFY, Réseau, Points de montage, SMART, `tmpfs`) — un module désactivé est masqué de l'ensemble de l'UI (menu, cartes KPI, tableau *Live Instances*, lignes stockage/SMART et raccourcis sur l'overview *Classique* comme *Control Plane* avec réadaptation automatique de la grille) et son polling backend est stoppé.
  - **Ordre personnalisable par glisser-déposer à la souris** (et au doigt sur mobile) des blocs du Dashboard et des onglets de navigation.
  - **Store de thèmes Git (`Theme/`), import & suppression** : seul le thème de base **IronDock (OpenShift Clair/Sombre)** est permanent ; tous les autres thèmes (**Matrix Terminal**, **Apple Liquid Glass**, **Debian**, **SUSE Linux**, **Fullmetal Alchemist: Brotherhood**, **Devil May Cry**, **Final Fantasy VII — Option Cloud & Option Sephiroth de face animé + son FF7**, **Star Wars — Sabre laser capturant les éclairs de Force + son sabre laser**, **Ocean Deep**) sont packagés dans le dossier Git [`Theme/`](./Theme/README.md). Depuis l'application (*Paramètres → Modules, Affichage & Thèmes*), vous pouvez **configurer un lien Git** (GitHub/GitLab/URL brute ou catalogue local hors-ligne), **importer** les thèmes souhaités en 1 clic (ou via fichier JSON / créateur visuel) et **supprimer** à tout moment n'importe quel thème installé.
  - **Styles de formes** : *Rectangle (Base)*, *Arrondi doux*, *Rond / Pill*, *Strict (90°)* et *Verre (Glass)*.
- **Authentification au choix** : **Comptes locaux** (PBKDF2), **Utilisateurs natifs de l'OS Linux** (`/etc/shadow` `libcrypt` / PAM avec mapping de groupes `sudo`/`docker`/`libvirt` → RBAC) et **Keycloak SSO** (OpenID Connect Authorization Code + PKCE `S256` + vérification cryptographique JWKS).
- **Sécurité auditée & CVE vérifiées** : dépendances backend/frontend auditées (`pip-audit` & `npm audit` à 0 CVE, tests automatisés anti-régression CVE dans `test_cve_ntfy_workflows_updates.py`), JWT `HttpOnly`, protection anti-CSRF (`Origin`/`Referer`), CSP stricte, `Cache-Control: no-store` sur `/api/*`, `FORWARDED_ALLOW_IPS` restreint, zéro appel shell et rapport d'audit complet dans [`docs/security-audit.md`](./docs/security-audit.md).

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
├── Theme/                           # Store Git de thèmes importables (catalog.json + packages)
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
| `NETWORK_RETENTION_HOURS` | `24` | Durée de rétention réseau en heures (`1` à `168`). Aussi réglable dans *Paramètres*. |
| `METRICS_FLUSH_INTERVAL_MINUTES` | `60` | Fréquence d'écriture RAM → disque en minutes (`0` = RAM uniquement, `60` = horaire, `1440` = journalier). |
| `UPNP_ENABLED` / `UPNP_LOCATION_URL` | `true` / *(auto)* | Active la collecte WAN de la box Internet via UPnP IGD (SSDP ou URL XML LAN). |
| `SFR_BOX_ENABLED` / `SFR_BOX_HOST` | `false` / `192.168.1.1` | Active l'intégration dédiée **SFR Box NB6VAC** (`/api/1.0/` + `miniupnpd`). Aussi réglable dans *Paramètres*. |
| `COOKIE_SECURE` | `false` | Passer à `true` derrière HTTPS en production. |
