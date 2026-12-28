# Cahier des Charges (CdC) — IronDock

**Projet :** IronDock — Console unifiée d'administration Linux (Hôte, KVM/libvirt & Docker)  
**Version :** 1.0.0  
**Statut :** Consolidé et versionné  
**Inspiration UX :** Red Hat OpenShift Console / PatternFly 5 & Cockpit

---

## 1. Contexte et Objectifs du Produit

Les administrateurs système et équipes DevOps exploitant des serveurs Linux hybrides (machines virtuelles KVM/QEMU via `libvirt` + conteneurs via `Docker`) doivent habituellement jongler entre plusieurs outils disparates : Cockpit ou `virt-manager` pour les VMs, Portainer ou la CLI pour Docker, `smartctl` / `htop` / `nload` pour la santé matérielle et le réseau.

**IronDock** répond à ce besoin en fournissant une **interface web unifiée, moderne, réactive et portable**, packagée en conteneur Docker, permettant de superviser et piloter depuis un point unique :
1. **L'état global de l'hôte Linux** : CPU, RAM, stockage, bande passante réseau temps réel et santé matérielle SMART des disques.
2. **Les machines virtuelles (libvirt / QEMU / KVM)** : inventaire, cycle de vie et **console interactive intégrée** (VNC graphique via noVNC et console série via xterm.js) sans quitter l'application.
3. **Les conteneurs Docker** : inventaire, consommation de ressources, cycle de vie et consultation des logs en direct.

---

## 2. Périmètre Fonctionnel

### 2.1. Tableau de bord principal (Dashboard)

| ID | Exigence | Description détaillée | Priorité |
| :--- | :--- | :--- | :--- |
| **F-DASH-01** | Synthèse des ressources globales | Affichage en temps réel de l'utilisation CPU (pourcentage global, nombre de cœurs, load average 1/5/15 min), mémoire vive (utilisée, totale, cache/disponible), stockage système (taux d'occupation des montages) et compteurs rapides (VMs UP/DOWN, conteneurs UP/DOWN). | Must |
| **F-DASH-02** | Santé matérielle & SMART | Découverte et affichage de l'état SMART de tous les disques HDD, SSD SATA/SAS et NVMe : périphérique (`/dev/sda`, `/dev/nvme0n1`), modèle, numéro de série, statut (`PASSED` / `FAILED` / `UNKNOWN`), température (°C), pourcentage d'usure (`wear_level_pct`), heures de fonctionnement (`power_on_hours`), secteurs réalloués/erreurs média et alertes proactives (seuil température / usure / statut FAILED). | Must |
| **F-DASH-03** | Réseau, Box UPnP & SFR NB6VAC, comparaison & mode RAM différé | Mesure et affichage des débits instantanés RX/TX (incluant bridges `br0`, trafic conteneurs `veth*`, **box Internet via UPnP IGD** et **box SFR NB6VAC** via API `/api/1.0/` + `miniupnpd` façon Home Assistant `sfr_box`), historique configurable de `1h` à `7 jours` (`Temps réel`, `1h`, `6h`, `24h`, `48h`, `7j`), **comparaison visuelle de 2 graphiques** (ex. SFR NB6VAC / Box UPnP vs Serveur) avec ratio %, et **mode RAM / sauvegarde disque différée** (jamais, horaire, quotidienne ou personnalisée) pour éviter l'usure SSD. | Must |
| **F-DASH-04** | Alertes et synthèse de santé | Bandeau ou carte synthétisant les alertes actives (disque SMART en échec, température > seuil, CPU/RAM critiques, services hôtes déconnectés). | Should |
| **F-STOR-01** | Planification des vérifications SMART | Création, activation/pause, suppression et exécution à la demande de vérifications SMART planifiées (scan santé, self-test court `short` ou étendu `long`, fréquence horaire/quotidienne/hebdomadaire/intervalle personnalisé) avec historique des exécutions persisté. | Must |
| **F-STOR-02** | Disques RAM (`tmpfs`) | Création et démontage encadrés de volumes `tmpfs` en mémoire vive depuis la section Stockage, avec contrôle du plafond RAM de sécurité, confinement dans un répertoire dédié (`TMPFS_BASE_DIR`), choix des permissions et options (`noexec`, `nosuid`, `nodev`). | Must |
| **F-STOR-03** | Surveillance `fstab` & inhibition de FS | Croisement `/etc/fstab` et `/proc/mounts` avec détection des montages absents / `ro` / pleins, et **possibilité d'inhiber ou réactiver des systèmes de fichiers** (persistant, retire le FS du Dashboard et supprime ses alertes). | Must |

### 2.2. Gestion des Machines Virtuelles (libvirt / QEMU / KVM)

| ID | Exigence | Description détaillée | Priorité |
| :--- | :--- | :--- | :--- |
| **F-VM-01** | Inventaire temps réel des VMs | Liste complète des domaines libvirt avec nom, UUID, état normalisé (`UP`, `DOWN`, `PAUSED`, `CRASHED`, `UNKNOWN`), état natif libvirt, vCPU alloués, RAM allouée/utilisée, adresses IP détectées (via guest-agent, baux DHCP ou ARP) et type de console configuré (VNC, SPICE, Série). | Must |
| **F-VM-02** | Actions de cycle de vie | Actions unitaires accessibles par ligne et dans la vue détail : **Démarrer** (`start`), **Arrêter proprement** (`shutdown` via signal ACPI), **Forcer l'arrêt** (`destroy` avec confirmation explicite), **Redémarrer** (`reboot` ACPI ou `reset` forcé). | Must |
| **F-VM-03** | Console interactive intégrée, ergonomie iOS/Smartphone & WebApp par VM | Ouverture de la console d'une VM active directement dans l'application sans client externe : support **VNC** (`noVNC`), **SPICE** (`@spice-project/spice-html5`, ex. HAOS) et **console série** (`xterm.js`), **copier-coller autorisable depuis l'hôte sur les 3 protocoles**, **support smartphone & iOS complet** (clavier natif iOS/Android déclenchable sur VNC/SPICE/Série sans zoom Safari, adaptation `visualViewport`, barre touches spéciales avec `Ctrl`/`Alt` rémanents, pont tactile SPICE + mode Pavé tactile précis + zoom 100–250 %) et **WebApp autonome dédiée par VM** (`/console/<vm_id>?proto=vnc|spice|serial`, manifeste PWA dynamique par VM). | Must |
| **F-VM-04** | Gestion des Snapshots VM | Lister les snapshots existants (avec indicateur « Actuel », parent, état et date), **créer un snapshot** (complet ou `--disk-only` pour UEFI/HAOS), **restaurer** (`revert`) un snapshot avec confirmation et **supprimer** un snapshot (avec option de suppression des enfants). | Must |
| **F-VM-05** | Diagnostic & métadonnées VM | Affichage de l'hyperviseur, de l'autostart, des disques/interfaces attachés et de l'état de la connexion libvirt. | Should |

### 2.3. Gestion des Conteneurs Docker

| ID | Exigence | Description détaillée | Priorité |
| :--- | :--- | :--- | :--- |
| **F-DKR-01** | Inventaire enrichi des conteneurs & URLs Traefik | Présentation moderne avec bandeau KPI (total, UP/DOWN, CPU et RAM cumulés), **double vue Cartes / Tableau**, **extraction et affichage de liens cliquables pour les URLs Traefik** (`Host`/`PathPrefix`/TLS) validées contre XSS, tri (état, nom, CPU, RAM), badges `UP`/`DOWN`, image & tag, ports, jauges CPU/RAM et labels. | Must |
| **F-DKR-02** | Actions de cycle de vie | Actions unitaires avec retour visuel immédiat : **Démarrer** (`start`), **Arrêter** (`stop` avec timeout gracieux), **Redémarrer** (`restart`). | Must |
| **F-DKR-03** | Consultation des logs | Ouverture rapide d'un tiroir de logs affichant les dernières lignes (ex. 200 lignes configurables) avec suivi temps réel (streaming SSE/WebSocket), recherche textuelle dans les logs et bouton de téléchargement/copie. | Should |

### 2.4. Recherche & Filtrage Unifiés

| ID | Exigence | Description détaillée | Priorité |
| :--- | :--- | :--- | :--- |
| **F-SRC-01** | Recherche globale unifiée & actions directes | Barre de recherche omniprésente dans l'en-tête (raccourci clavier `Ctrl+K`) permettant de filtrer instantanément VMs et conteneurs par **nom**, **ID/UUID**, **image**, **tag/label**, **URL Traefik** ou **état** (`UP` / `DOWN`), avec actions directes (**Démarrer / Redémarrer / Arrêter / Logs / URL Traefik** sur les conteneurs ; **Console** sur les VMs). | Must |
| **F-SRC-02** | Filtrage contextuel par vue | Filtres rapides par statut (`Tous`, `UP`, `DOWN`) et champ de recherche dédié dans les onglets VMs et Conteneurs. | Must |

### 2.5. Authentification Multi-Fournisseurs, RBAC & PWA Mobile

| ID | Exigence | Description détaillée | Priorité |
| :--- | :--- | :--- | :--- |
| **F-SEC-01** | Authentification multi-modes | Choix activable entre : **Comptes locaux** (PBKDF2-SHA256), **Utilisateurs natifs de l'OS Linux** (shadow `libcrypt`/PAM avec mapping de groupes Linux → rôles RBAC) et **Keycloak SSO** (OpenID Connect Authorization Code + PKCE S256 + vérification JWKS). Session JWT `HttpOnly`, protection CSRF et rate limiting. | Must |
| **F-SEC-02** | Gestion des rôles (RBAC) | Trois profils : `admin` (accès complet + gestion `tmpfs`), `operator` (consultation, actions VMs/conteneurs, consoles, planification SMART), `viewer` (lecture seule strictement). | Must |
| **F-SEC-03** | Journalisation d'audit | Trace structurée (JSON) de chaque connexion (local/Linux/Keycloak), échec, action sur VM/conteneur, planification SMART, opération `tmpfs` et ouverture de session console. | Should |
| **F-MOB-01** | Smartphone, WebApp installable (PWA) & mises à jour | Interface responsive mobile-first (tiroir latéral mobile, barre de navigation inférieure tactile, vue cartes VMs/conteneurs), **WebApp PWA** installable (`manifest.webmanifest`, icônes 192/512/iOS, Service Worker App Shell sans cache `/api/*`) et **notification + mise à jour en 1 clic** lorsqu'une nouvelle version est déployée (`build_id` + Service Worker `SKIP_WAITING`). | Must |
| **F-UX-01** | Modularité, ordre d'affichage, thèmes & formes | Activation/désactivation indépendante des modules (`vms`, `docker`, `network`, `storage_mounts`, `smart`, `tmpfs`) avec coupure du polling backend ; **réordonnancement par glisser-déposer fluide à la souris (et tactile)** des blocs Dashboard et du menu ; **moteur de thèmes extensible avec vrais logos, artworks, animations et effets sonores** (Base OpenShift, **Matrix Terminal** + pluie numérique, **Apple Liquid Glass**, **Debian** + vrai logo officiel, **SUSE Linux** + vrai logo caméléon, **Fullmetal Alchemist: Brotherhood** + Croix de Flamel et véritable cercle de transmutation humaine rotatif, **Devil May Cry** + Rebellion/Yamato, braises/entailles et rang `SSS`, **Final Fantasy VII** avec **Option Cloud** Midgar/Mako, **Option Sephiroth** de face animé avec Masamune/braises/plumes + **bruit de validation FF7**, **Star Wars** avec **sabre laser animé capturant des éclairs de Force** + **bruit de validation sabre laser**, **Ocean** et créateur de thèmes personnalisés validés `#RRGGBB`) ; **5 styles de formes** (*Rectangle*, *Arrondi*, *Rond/Pill*, *Strict 90°*, *Verre*). | Must |

---

## 3. Exigences Non Fonctionnelles (NFR)

| Catégorie | Exigence | Cible / Critère mesurable |
| :--- | :--- | :--- |
| **Temps réel & Latence** | Mise à jour des métriques hôte, réseau, VMs et conteneurs via WebSocket (avec fallback polling). | Rafraîchissement métriques CPU/RAM/Réseau toutes les **2 s** ; inventaire VMs/Docker toutes les **5 s** ; données SMART toutes les **60 s** (cache pour éviter le réveil disque). |
| **Performance UI** | Fluidité de l'interface inspirée d'OpenShift. | Temps de chargement initial < 1,5 s sur LAN ; filtrage recherche unifiée < 50 ms pour 500 ressources. |
| **Portabilité** | Packaging conteneurisé standardisé. | Image Docker multi-architecture (`linux/amd64`, `linux/arm64`), déployable via un seul `docker compose up -d`. |
| **Résilience** | Dégradation gracieuse si un sous-système est indisponible. | Si `libvirt` ou `smartctl` est absent/inaccessible, l'application reste fonctionnelle pour les autres modules et affiche un statut explicite par connecteur. |
| **Ergonomie / UX** | Design inspiré d'OpenShift Console (PatternFly). | Navigation latérale fixe et rétractable, badges de statut à fort contraste (`UP` vert, `DOWN` gris/rouge), design responsive desktop/tablette, mode clair & sombre. |
| **Maintenabilité** | Code typé, modulaire et testé. | Typage strict TypeScript (frontend) et Pydantic v2 (backend), couverture de tests automatisés sur les API, l'authentification et les services. |
| **Mode Démonstration** | Exécution autonome sans hyperviseur local. | Un mode `MOCK_MODE=true` permet d'évaluer l'interface complète (y compris consoles simulées, SMART et flux réseau) sur n'importe quel poste. |

---

## 4. Contraintes de Sécurité et Intégration Hôte

1. **Minimisation des privilèges** :
   - Éviter `privileged: true` par défaut dans le `docker-compose.yml` de référence ; privilégier le montage ciblé des sockets (`/var/run/docker.sock`, `/var/run/libvirt/libvirt-sock`), l'ajout minimal de capacités Linux (`SYS_RAWIO` pour SMART) et la documentation explicite des alternatives (proxy Docker socket en lecture/filtrage, `libvirt` via SSH/TLS, exportateur SMART dédié).
2. **Sécurisation des consoles VMs** :
   - Aucune exposition directe des ports VNC (5900+) sur le réseau public : le backend agit en proxy WebSocket authentifié (`JWT` validé avant upgrade WebSocket) vers `127.0.0.1` ou socket UNIX de QEMU.
3. **Transport chiffré** :
   - Prise en charge native derrière reverse-proxy HTTPS/TLS (Nginx, Traefik, Caddy) avec prise en compte des en-têtes `X-Forwarded-For`, `X-Forwarded-Proto` et support `WSS`.
4. **Validation des entrées** :
   - Validation stricte des identifiants de VM, conteneurs et périphériques (protection contre l'injection de commandes lors des appels `smartctl` et contre le SSRF dans le proxy console).

---

## 5. Critères d'Acceptation

| # | Critère | Méthode de vérification |
| :--- | :--- | :--- |
| **CA-01** | L'utilisateur s'authentifie et accède au Dashboard affichant CPU, RAM, stockage, compteurs VMs/Conteneurs, cartes SMART et graphique réseau RX/TX temps réel. | Test fonctionnel E2E + vérification flux WebSocket `/ws/metrics`. |
| **CA-02** | Les disques SMART affichent modèle, température, statut `PASSED`/`FAILED`, usure (%) et heures de fonctionnement ; un disque en défaut remonte une alerte visuelle claire. | Test unitaire du parseur `smartctl --json` + vérification UI. |
| **CA-03** | Une VM KVM peut être démarrée, arrêtée proprement (ACPI), arrêtée de force et redémarrée ; son badge passe dynamiquement de `DOWN` à `UP`. | Test API `/api/v1/vms/{id}/action` + vérification d'état libvirt. |
| **CA-04** | La console VNC (noVNC) et la console série (xterm.js) s'ouvrent dans la page sans quitter IronDock et relayent les flux bidirectionnels via WebSocket authentifié. | Test intégration proxy WebSocket RFB/PTY + test visuel navigateur. |
| **CA-05** | Un conteneur Docker peut être démarré, arrêté, redémarré et ses logs peuvent être consultés en direct dans l'interface. | Test API `/api/v1/containers/{id}/action` & `/logs`. |
| **CA-06** | La recherche globale (`Ctrl+K`) filtre instantanément VMs et conteneurs par nom, ID, image, tag ou état (`UP`/`DOWN`). | Test unitaire filtre + test UI. |
| **CA-07** | Un utilisateur `viewer` reçoit `HTTP 403 Forbidden` sur toute tentative d'action de cycle de vie ou d'ouverture de console. | Test automatisé RBAC (`pytest`). |
| **CA-08** | L'application démarre via `docker compose up -d` avec le `Dockerfile` fourni (build multi-stage sans intervention manuelle). | Build Docker + contrôle `/api/v1/health`. |

---

## 6. Périmètre Hors-Scope (v1.0)

Les fonctionnalités suivantes sont explicitement exclues de la v1.0 (envisageables en v2) :
- **Provisionnement avancé** : création/édition complète de XML libvirt, déploiement de stacks Docker Compose ou orchestration multi-nœuds (Kubernetes/Swarm).
- **Gestion du stockage bas niveau** : création/formatage de pools LVM, ZFS, RAID logiciel ou partitionnement disque.
- **Administration réseau hôte** : création/modification de bridges, VLANs ou règles pare-feu (`nftables`/`firewalld`).
- **Multi-hôtes natif** : agrégation de plusieurs hyperviseurs dans une seule instance (v1 cible un hôte Linux unique, bien que l'architecture par connecteurs prépare l'extension multi-nœuds).
- **Gestion complète des utilisateurs en base de données** : la v1 utilise des comptes configurés via fichier/variables d'environnement (hachés) afin de rester stateless et zéro-BDD.

---

## 7. Matrice de Traçabilité

| Exigence | Document HLD | Document LLD | Implémentation |
| :--- | :--- | :--- | :--- |
| F-DASH-01..04 | §3.1, §4.1, §4.4 | §2.2, §2.3, §3.2, §4.1 | `backend/app/services/host_service.py`, `smart_service.py`, `DashboardPage.tsx` |
| F-VM-01..04 | §3.1, §4.2, §4.5 | §2.4, §2.6, §3.3, §4.2 | `backend/app/services/libvirt_service.py`, `console_proxy.py`, `VmsPage.tsx`, `VmConsoleDrawer.tsx` |
| F-DKR-01..03 | §3.1, §4.3 | §2.5, §3.4, §4.3 | `backend/app/services/docker_service.py`, `ContainersPage.tsx`, `ContainerLogsDrawer.tsx` |
| F-SRC-01..02 | §3.2 | §3.5, §7.2 | `backend/app/routers/search.py`, `GlobalSearchModal.tsx` |
| F-SEC-01..03 | §6 | §2.1, §3.1, §6 | `backend/app/core/security.py`, `routers/auth.py` |
