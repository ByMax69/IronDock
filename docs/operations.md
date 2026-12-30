# Documentation Utilisateur, Exploitation & Sécurité — IronDock

**Version :** 1.0.0  
**Audience :** Administrateurs système, SRE, opérateurs

---

## 1. Prérequis Hôte Linux

Pour exploiter l'ensemble des fonctionnalités de IronDock en production sur un serveur Linux (Debian 12, Ubuntu 22.04/24.04, RHEL 9, Rocky/AlmaLinux 9, Fedora Server) :

### 1.1. Paquets requis sur l'hôte
```bash
# Debian / Ubuntu
sudo apt update && sudo apt install -y \
  qemu-kvm libvirt-daemon-system libvirt-clients \
  smartmontools docker.io docker-compose-plugin

# RHEL / Rocky / Alma / Fedora
sudo dnf install -y \
  qemu-kvm libvirt virt-install \
  smartmontools docker-ce docker-compose-plugin
```

### 1.2. Vérification des services hôtes
```bash
sudo systemctl enable --now libvirtd docker
sudo virsh list --all
sudo docker ps -a
sudo smartctl --scan-open
```

> **Compatibilité Cockpit :** IronDock cohabite parfaitement avec Cockpit (`cockpit-machines`). Les deux outils s'appuient sur le même démon `libvirtd` (`qemu:///system`) ; toute VM démarrée ou arrêtée dans Cockpit apparaît immédiatement à jour dans IronDock et inversement.

---

## 2. Installation et Déploiement Docker

### 2.1. Démarrage express (Zéro configuration requise)
IronDock démarre en **une seule commande** sans même créer de fichier `.env` (la clé JWT est générée et persistée automatiquement dans le volume `irondock-data:/data` avec l'historique réseau 24h et les planifications SMART) :

```bash
# Option A : compose principal (recommandé, inclut tmpfs + SMART + Docker + KVM)
docker compose up -d --build

# Option B : compose ultra-minimaliste
docker compose -f docker-compose.simple.yml up -d --build

# Personnaliser le port ou le mot de passe en une ligne :
PORT=8080 IRONDOCK_ADMIN_PASSWORD='MonMotDePasseFort!' docker compose up -d
```

### 2.2. Durcissement production (optionnel)
1. Copier `.env.example` en `.env` et générer un hash PBKDF2-SHA256 pour le compte admin :
   ```bash
   cp .env.example .env
   python3 -c '
   import hashlib, os, base64, getpass
   pwd = getpass.getpass("Mot de passe admin : ")
   salt = os.urandom(16)
   dk = hashlib.pbkdf2_hmac("sha256", pwd.encode(), salt, 260000)
   h = f"pbkdf2_sha256$260000${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"
   print(f"IRONDOCK_ADMIN_PASSWORD_HASH='\''{h}'\''")
   '
   ```
   *(Conserver les guillemets simples `'...'` autour du hash dans `.env` afin que Docker Compose n'interprète pas les `$`.)*
2. Pour un déploiement isolé avec proxy filtrant Docker (`docker-socket-proxy`), utiliser `deploy/docker-compose.hardened.yml`.

### 2.3. Disques RAM (`tmpfs`), Copier-coller Console VM (VNC/SPICE/Série), Box UPnP & Mode RAM anti-usure
- **Disques RAM (`tmpfs`)** : IronDock crée et démonte les volumes RAM exclusivement sous `/mnt/irondock-tmpfs` (propagation `rshared` pour que le montage soit visible sur l'hôte) et refuse toute taille dépassant 70% de la RAM disponible. Cette action est réservée au rôle **`admin`** et nécessite la capacité `CAP_SYS_ADMIN` (déjà incluse dans `docker-compose.yml`).
- **Copier-coller Hôte ↔ VM (VNC, SPICE et Série)** :
  - Activable/désactivable directement dans la barre d'outils de la console (`Presse-papiers ON/OFF`).
  - Sur **VNC** et **SPICE**, le bouton **« Coller »** envoie le texte vers la VM par injection clavier synthétique (et synchronisation RFB sur VNC) : fonctionne même sans `qemu-guest-agent` ou sur console HAOS/TTY/GRUB.
  - En accès **HTTP local** ou sur **iOS**, utilisez le bouton **« Zone collage »** (`Ctrl+V` dans le champ puis *Envoyer vers la VM*).
  - Sur **Console Série**, utilisez `Ctrl+Shift+C` / `Ctrl+Shift+V` ou les boutons Copier/Coller.
- **Calcul de la bande passante globale sans doublons (`br0`)** :
  - Lorsqu'un bridge hôte (ex. `br0`) porte les interfaces de la machine, IronDock comptabilise uniquement `br0` (et d'éventuelles cartes physiques `UP` indépendantes non rattachées à un bridge) dans le calcul **Serveur Global (`br0`)** — sans ré-additionner les cartes esclaves, `virbr0`, `docker0` ni `veth*`.
  - Le trafic des conteneurs (`containers`), `virbr0`, `docker0`, `upnp_box` et `sfr_box` reste consultable et comparable individuellement.
- **Box SFR NB6VAC / Neufbox (style Home Assistant `sfr_box`)** :
  - Dans **Paramètres → Télémétrie, RAM & UPnP → Box SFR NB6VAC**, activez la supervision et vérifiez l'IP LAN de la box (`192.168.1.1` par défaut), puis cliquez sur **Tester la box SFR**.
  - IronDock interroge l'API XML locale publique (`/api/1.0/?method=system.getInfo`, `wan.getInfo`, `dsl.getInfo`, `ftth.getInfo`) sans mot de passe requis pour afficher modèle (`NB6VAC-FXC-*`), firmware, température interne, IP WAN, état FTTH (`wanfibre=in`) ou débits de synchronisation DSL (`rate_down` / `rate_up`).
  - Pour les **débits temps réel Upload / Download en octets/s (Fibre FTTH et DSL)**, IronDock sonde directement le service `miniupnpd` de la NB6VAC (`/gatedesc.xml`, `/rootDesc.xml` sur ports `49152`/`5000`...) — cela fonctionne même en mode Docker bridge. Vérifiez simplement dans l'interface de la NB6VAC (`http://192.168.1.1` → *Réseau V4 → NAT*) que **UPnP est sur ON**. Un filtre anti-pic protège l'historique 24h–7j contre les réinitialisations de compteurs 32 bits propres au firmware NB6VAC.
- **Box Internet UPnP IGD & Comparaison de graphiques** :
  - IronDock découvre automatiquement la box Internet sur le réseau local via SSDP (`InternetGatewayDevice:1/2` → `WANCommonInterfaceConfig:1`, comme Home Assistant) lorsque le conteneur tourne en `network_mode: host`.
  - Si vous utilisez un réseau Docker bridge ou si la découverte multicast est filtrée, renseignez l'URL XML locale de la box dans **Paramètres → Télémétrie, RAM & UPnP** (ex. `http://192.168.1.1:49152/gatedesc.xml`). Seules les adresses LAN privées sont acceptées (protection anti-SSRF).
  - La bande passante de la box est historisée au même titre que les interfaces hôte (`upnp_box`) et peut être superposée au trafic serveur via le bouton **« Comparer »** ou **« Comparer Box vs Serveur »** sur le Dashboard.
- **Rétention configurable & Mode RAM anti-usure SSD** :
  - Dans **Paramètres → Télémétrie, RAM & UPnP**, choisissez la période de rétention (`1h` à `7 jours` / `168h`) et la politique d'écriture disque :
    - **Mode RAM uniquement** (`METRICS_FLUSH_INTERVAL_MINUTES=0`) : aucune écriture disque périodique (zéro usure SSD/SD).
    - **Écriture différée** (`60` min, `6h`, `1 fois/jour`, etc.) : les points restent en RAM et ne sont écrits qu'à la cadence choisie (plus optionnellement à l'arrêt propre du conteneur).
    - Bouton **« Sauvegarder sur disque maintenant »** pour un flush manuel immédiat.
- **Snapshots VM (libvirt / QEMU / KVM)** :
  - Depuis l'onglet **Machines Virtuelles**, cliquez sur **Snapshots** pour lister, créer, restaurer ou supprimer les snapshots d'une VM.
  - Les snapshots internes complets (RAM + disque) requièrent des disques au format `qcow2`. Pour les VMs **UEFI/OVMF** (ex. Home Assistant OS) ou disques non-internes, cochez **« Disque uniquement (`--disk-only`) »**.
- **Modularité, Organisations d'interface, Ordre d'affichage, Thèmes (dont Matrix) & Styles de formes** :
  - Cliquez sur l'icône **Palette** dans la barre supérieure (ou **Paramètres → Modules, Affichage & Thèmes**) :
    - **Organisation du Dashboard** : basculez entre l'*Organisation Classique (OpenShift)* et l'*Organisation Control Plane (Vue Unifiée)* (bandeau 5 KPI avec sparklines & jauge VMs, courbe duale CPU/RAM ou Réseau avec **glissement au doigt sur mobile sans cliquer**, anneaux de distribution, tableau *Live Instances* unifié VMs + Docker avec 5 actions directes et panneau d'alertes/actions rapides).
    - **Modules (Admin)** : activez ou désactivez indépendamment *VMs*, *Docker*, *Mises à jour Docker*, *Workflows & NTFY*, *Réseau*, *Points de montage*, *SMART* et *Disques RAM `tmpfs`*. Un module désactivé fait automatiquement disparaître ses cadres (KPI, graphiques, tableau *Live Instances*, lignes stockage/SMART et boutons associés) sur les vues *Classique* et *Control Plane* avec réajustement automatique de la grille, et n'est plus interrogé par le serveur.
- **Notifications Push NTFY & Workflows déclenchés par NTFY** :
  - Configurez NTFY dans **Paramètres → Notifications NTFY** (serveur `https://ntfy.sh` ou instance LAN auto-hébergée, ajout/suppression de plusieurs topics sortants, **activation et routage vers un topic dédié par module** : *Hôte CPU/RAM*, *SMART*, *fstab*, *Connecteurs Docker/KVM*, *Mises à jour Docker*, *Workflows*, token/basic auth, bouton **Tester NTFY** global ou par topic).
  - Pour déclencher des traitements automatiques à la réception d'alertes NTFY, activez la **Réception d'alertes NTFY entrantes**, ajoutez ou supprimez vos **topics entrants**, définissez un **secret partagé** (fortement recommandé), enregistrez directement depuis la carte, puis créez ou **éditez** vos règles dans l'onglet **Workflows & NTFY** (une fois le topic renseigné, cliquez dans le champ **Mot-clé** pour sélectionner directement la bonne notification parmi les alertes distinctes du topic ; configurez aussi le filtre **UP / DOWN**, le nombre de **retry** et le **délai en secondes** avant répétition).
  - La **durée de rétention des graphiques** (CPU/RAM et Réseau) est saisissable **en jours** (1 à 30 jours) directement dans l'en-tête des graphiques (rôle `admin`) ou dans **Paramètres → Télémétrie, RAM & Box**.
- **Vérification des mises à jour d'images Docker** :
  - Ouvrez l'onglet **Mises à jour Docker** et cliquez sur **Vérifier toutes les images** (ou par conteneur) pour comparer les digests locaux aux registres OCI/Docker Hub/GHCR et être notifié sur NTFY lorsqu'une image plus récente est disponible.
    - **Ordre d'affichage** : réorganisez en direct par **glisser-déposer à la souris** (ou au doigt sur smartphone) les blocs du Dashboard et les onglets du menu (sauvegardé localement par utilisateur ou globalement sur le serveur par l'admin).
    - **Thèmes, logos & animations** : conservez **IronDock (Base OpenShift Clair/Sombre)** ou activez **Matrix Terminal** (pluie numérique), **Apple Liquid Glass** (verre translucide flouté + orbes pastel), **Debian Linux** (logo spirale), **SUSE Linux** (logo caméléon Geeko), **Fullmetal Alchemist: Brotherhood** (Croix de Flamel + cercle de transmutation rotatif), **Devil May Cry** (épées Rebellion/Yamato + braises/entailles animées + rang `SSS`), **Ocean Deep**, ou créez vos propres thèmes personnalisés. Une case permet d'activer/désactiver à tout moment les animations d'arrière-plan.
    - **Styles de formes** : choisissez entre *Rectangle (Base)*, *Arrondi doux*, *Rond / Pill*, *Strict (90°)* et *Verre (Glass)*.

### 2.4. Démarrage en mode Démonstration (sans KVM/Docker/SMART)
Idéal pour tester l'UX, les graphiques, les alertes SMART et les consoles interactives simulées sur n'importe quelle machine :
```bash
MOCK_MODE=true docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build
```
Ou en définissant `MOCK_MODE=true` dans `.env`.

### 2.5. Authentification Linux Native (OS), Keycloak SSO & Désactivation du compte local

Vous pouvez activer **un ou plusieurs fournisseurs** simultanément et **désactiver le compte local** soit via l'onglet **Authentification** dans l'interface Web (rôle `admin`), soit via la variable `AUTH_METHODS` dans `.env` :
- `AUTH_METHODS=local` *(défaut)*
- `AUTH_METHODS=linux` *(comptes Linux OS uniquement — compte local désactivé)*
- `AUTH_METHODS=keycloak` *(Keycloak SSO uniquement — compte local désactivé)*
- `AUTH_METHODS=linux,keycloak` ou `AUTH_METHODS=local,linux,keycloak` *(plusieurs modes actifs)*

Un garde-fou anti-lockout empêche de désactiver simultanément les 3 fournisseurs.

#### Activer les utilisateurs natifs de l'hôte Linux
1. **Obligatoire dans `docker-compose.yml` (ou `docker-compose.simple.yml`)** : décommentez les 3 montages en **lecture seule (`:ro`)** vers `/host/etc/*` (le fichier `/etc/shadow` de l'hôte est nécessaire pour vérifier les hashes de mots de passe Linux via `libcrypt`, sans jamais écraser le `/etc` interne du conteneur) :
   ```yaml
   - /etc/passwd:/host/etc/passwd:ro
   - /etc/group:/host/etc/group:ro
   - /etc/shadow:/host/etc/shadow:ro
   ```
   *(La capacité `DAC_OVERRIDE`, déjà présente dans `docker-compose.yml` et `docker-compose.simple.yml`, permet la lecture seule de `/host/etc/shadow`.)*
2. Définissez `AUTH_METHODS=linux` (ou `local,linux`) ou activez **Utilisateurs natifs Linux (OS)** depuis la page *Authentification* de l'UI.
3. Par sécurité, `root`, les UID < 1000, les comptes verrouillés/expirés et les shells `nologin` sont bloqués par défaut.

#### Activer Keycloak (OIDC + PKCE S256)
1. Dans Keycloak, créez un client `irondock` (Standard Flow activé, PKCE `S256` recommandé) avec Valid Redirect URI **en HTTPS** : `https://votre-domaine/api/v1/auth/keycloak/callback`.
2. Créez les rôles `irondock-admin`, `irondock-operator` et/ou `irondock-viewer` et assignez-les à vos utilisateurs.
3. Configurez URL / Realm / Client ID dans la page **Authentification** de l'UI (ou dans `.env` avec `AUTH_METHODS=keycloak` / `linux,keycloak`).
4. **Derrière un reverse-proxy HTTPS (Nginx, Traefik, Caddy, NPM)** : assurez-vous que le proxy transmet `X-Forwarded-Proto: https` et `X-Forwarded-Host`. IronDock accepte par défaut les en-têtes proxy depuis loopback et réseaux privés RFC 1918 (`127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,::1`) et génère automatiquement la `redirect_uri` en `https://`. Vous pouvez aussi forcer explicitement la `Redirect URI personnalisée` dans l'UI *Authentification* (ou via `KEYCLOAK_REDIRECT_URI`).

#### Installer et mettre à jour la WebApp (PWA) sur Smartphone / Desktop
- **Android (Chrome / Edge)** : ouvrir IronDock en HTTPS → cliquer sur **« Installer l'app »** dans la barre supérieure (ou menu navigateur → *Installer l'application*).
- **iOS (Safari)** : ouvrir IronDock → bouton *Partager* → *Sur l'écran d'accueil*. La barre d'état iOS est configurée en mode solide (`black`) avec marge `safe-area-inset-top` pour préserver l'accès complet à la barre supérieure et aux contrôles de console VNC.
- **Mises à jour automatiques de la WebApp** : lors de chaque nouveau déploiement Docker, l'empreinte `build_id` dans `/api/v1/health` change automatiquement et le Service Worker vérifie les mises à jour au retour au premier plan et toutes les 5 minutes. Un bandeau **« Nouvelle version d'IronDock disponible — Mettre à jour maintenant »** s'affiche alors en haut de l'écran (un bouton manuel **MàJ** est aussi disponible en bas du menu latéral) : un clic purge les anciens caches PWA et recharge la nouvelle version proprement.

#### Surveillance des points de montage (`/etc/fstab` & `/dev/sd*`, `nvme*`) & Inhibition de FS
- [docker-compose.yml](../docker-compose.yml) monte `/etc/fstab` en lecture seule sur `/host/etc/fstab:ro` ainsi que `/` sur `/host/root:ro` (`rslave`).
- IronDock croise `/host/etc/fstab` et `/host/proc/mounts` pour remonter l'occupation réelle et alerter immédiatement si un montage `fstab` (`/`, `/dev/sda1`, `/dev/sdb1`, etc.) est **non monté**, basculé en **lecture seule (`ro`)** ou à ≥ 80% / ≥ 90% d'occupation.
- Dans **Stockage & SMART**, chaque point de montage dispose d'un bouton **Inhiber** (`operator+`) permettant de masquer un FS volontairement non surveillé (ex. disque de sauvegarde amovible ou partition `/boot/efi`), de couper ses alertes et de le réactiver à tout moment depuis le filtre **Inhibés**.

#### Visibilité et ouverture des URLs Traefik & Recherche active (Conteneurs Docker)
- Pour tout conteneur disposant de labels Traefik (`traefik.http.routers.<nom>.rule=Host(\`...\`)` sans `traefik.enable=false`), IronDock détecte automatiquement le protocole (`https://` si `tls=true`, `tls.certresolver` ou entrypoint `websecure`/`https`, sinon `http://`) ainsi que l'éventuel `PathPrefix(...)`.
- Les URLs apparaissent en badges cliquables dans les vues **Cartes** et **Tableau** de la page **Conteneurs**, sont indexées dans la recherche globale (`Ctrl+K`) et s'ouvrent dans un nouvel onglet (`noopener noreferrer`).
- Depuis la **recherche globale (`Ctrl+K`)**, les rôles `operator+` peuvent directement **Démarrer**, **Redémarrer**, **Arrêter** ou consulter les **Logs** des conteneurs filtrés sans quitter la modale.

### 2.6. Build Multi-Architecture (`amd64` / `arm64`)
```bash
docker buildx create --use --name irondock-builder
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t ghcr.io/votre-org/irondock:1.0.0 \
  --push .
```

---

## 3. Variables d'Environnement

| Variable | Défaut | Description |
| :--- | :--- | :--- |
| `IRONDOCK_ENV` | `production` | `production` ou `development` (active reload/logs verbeux). |
| `MOCK_MODE` | `false` | Active le fournisseur simulé complet (VMs, Docker, SMART, consoles). |
| `JWT_SECRET_KEY` | *(requis en prod)* | Clé secrète HS256 (≥ 32 caractères aléatoires). |
| `JWT_EXPIRE_MINUTES` | `480` | Durée de validité d'une session (8 h par défaut). |
| `COOKIE_SECURE` | `true` | Active l'attribut `Secure` sur le cookie de session (mettre `false` uniquement en HTTP local). |
| `CORS_ORIGINS` | `http://localhost:5173` | Liste CSV d'origines autorisées. |
| `IRONDOCK_ADMIN_USER` | `admin` | Identifiant administrateur par défaut. |
| `IRONDOCK_ADMIN_PASSWORD_HASH` | *(vide)* | Hash PBKDF2-SHA256 du compte admin (prioritaire sur le mot de passe en clair de dev). |
| `IRONDOCK_USERS_JSON` | *(vide)* | Liste JSON de comptes additionnels `[{"username","password_hash","role","display_name"}]`. |
| `DOCKER_HOST` | `unix:///var/run/docker.sock` | URI du démon Docker ou `http://docker-proxy:2375`. |
| `LIBVIRT_URI` | `qemu:///system` | URI libvirt (`qemu:///system`, `qemu+tls://...`). |
| `HOST_PROC` | `/host/proc` | Chemin vers le `/proc` hôte monté en lecture seule. |
| `HOST_SYS` | `/host/sys` | Chemin vers le `/sys` hôte monté en lecture seule. |
| `SMART_ENABLED` | `true` | Active/désactive la collecte `smartctl`. |
| `SMART_CACHE_TTL_SECONDS` | `60` | Durée du cache SMART en secondes. |
| `TELEMETRY_INTERVAL_SECONDS` | `2` | Intervalle de rafraîchissement des métriques temps réel. |
| `NETWORK_RETENTION_HOURS` | `24` | Durée de rétention de l'historique **Réseau, CPU & RAM** (`1` à `168` heures). Modifiable à chaud dans l'UI *Paramètres*. |
| `METRICS_FLUSH_INTERVAL_MINUTES` | `60` | Fréquence d'écriture RAM → disque pour **bande passante, CPU & RAM** (`0` = RAM uniquement, `60` = horaire, `1440` = 1 fois/jour). Modifiable dans l'UI. |
| `METRICS_FLUSH_ON_SHUTDOWN` | `true` | Écrit l'historique RAM sur disque à l'arrêt propre (ignoré en mode RAM uniquement). |
| `UPNP_ENABLED` | `true` | Active la collecte de bande passante WAN de la box Internet via UPnP IGD. |
| `UPNP_LOCATION_URL` | *(vide)* | URL XML optionnelle du routeur UPnP (si la découverte SSDP automatique ne passe pas). |
| `SFR_BOX_ENABLED` | `false` | Active la supervision dédiée **SFR Box NB6VAC** (`/api/1.0/` + `miniupnpd`). Modifiable dans l'UI. |
| `SFR_BOX_HOST` | `192.168.1.1` | Adresse IP LAN privée de la box SFR NB6VAC (protection anti-SSRF stricte). |
| `SFR_BOX_USERNAME` / `SFR_BOX_PASSWORD` | `admin` / *(vide)* | Identifiants optionnels (non requis pour les métriques publiques et UPnP). |
| `VNC_HOST_OVERRIDE` | *(vide)* | Permet de rediriger `127.0.0.1` des VMs VNC (ex. `host.docker.internal` ou IP du bridge hôte). |

---

## 4. Checklist des Permissions Hôte & Sécurité

Avant toute mise en production, valider chaque point ci-dessous :

- [ ] **HTTPS / WSS obligatoire** : IronDock n'est pas exposé en clair sur un réseau non fiable ; déployer derrière Nginx ([deploy/nginx.conf](../deploy/nginx.conf)) ou Traefik ([deploy/traefik-labels.yml](../deploy/traefik-labels.yml)) avec certificat TLS valide.
- [ ] **Clé JWT unique** : `JWT_SECRET_KEY` remplacée par une chaîne aléatoire ≥ 32 octets ; `COOKIE_SECURE=true`.
- [ ] **Mots de passe hachés** : Aucun mot de passe en clair dans `.env` ; utiliser `IRONDOCK_ADMIN_PASSWORD_HASH` et créer des comptes `viewer` pour les profils supervision.
- [ ] **Socket Docker maîtrisé** : Vérifier le GID du groupe `docker` ou déployer le sidecar `docker-socket-proxy` pour restreindre l'API Docker aux endpoints `CONTAINERS`, `INFO`, `VERSION`.
- [ ] **Socket libvirt maîtrisé** : Vérifier les permissions de `/var/run/libvirt/libvirt-sock` (groupe `libvirt` / `unix_sock_rw_perms = "0770"` dans `/etc/libvirt/libvirtd.conf`).
- [ ] **Accès SMART minimal** : Préférer déclarer les périphériques bloc explicites sous `devices:` dans `docker-compose.yml` (`/dev/sda:/dev/sda:ro`, `/dev/nvme0n1:/dev/nvme0n1:ro`) avec `cap_add: [SYS_RAWIO]` plutôt que `privileged: true`.
- [ ] **Ports VNC non exposés publiquement** : Vérifier que QEMU écoute sur `127.0.0.1` ou un socket UNIX (jamais `0.0.0.0` sans pare-feu strict).
- [ ] **Rotation des logs d'audit** : Collecter `stdout` du conteneur (driver `json-file` avec `max-size`/`max-file` ou forwarding syslog/Loki).

---

## 5. Procédures de Dépannage (Troubleshooting)

### 5.1. `libvirt` affiche « Indisponible » ou « Permission denied »
1. Vérifier que le socket existe sur l'hôte : `ls -la /var/run/libvirt/libvirt-sock`.
2. Sur Debian/RHEL récents (architecture modulaire `virtqemud`), vérifier `systemctl status virtqemud.socket libvirtd.socket`.
3. Vérifier que le conteneur a accès en lecture/écriture au socket (soit exécution avec le GID `libvirt`, soit `unix_sock_group = "libvirt"`).

### 5.2. Aucun disque SMART détecté (`smartctl` vide)
1. Vérifier les périphériques exposés au conteneur : `docker exec irondock smartctl --scan-open -j`.
2. S'assurer que `cap_add: [SYS_RAWIO]` est bien présent et que les périphériques (`/dev/nvme0`, `/dev/nvme0n1`, `/dev/sda`) sont mappés. Pour les NVMe, mapper aussi le contrôleur `/dev/nvme0` en plus du namespace `/dev/nvme0n1`.
3. Les disques derrière certains contrôleurs RAID matériels (MegaRAID, HP SmartArray) nécessitent un type `-d megaraid,N` spécifique.

### 5.3. La console VNC ou SPICE (ex. HAOS) affiche un diagnostic ou ne se connecte pas
1. IronDock détecte automatiquement le protocole configuré (`VNC`, `SPICE` ou `Série`) et s'appuie sur la chaîne **Socket UNIX → TCP (`127.0.0.1` / `::1`) → `virDomainOpenGraphicsFD`** via `/var/run/libvirt/libvirt-sock` (le même mécanisme natif que Cockpit : fonctionne même sans port TCP ouvert ou avec `<listen type='none'/>`).
2. Vérifier la configuration graphique de la VM sur l'hôte :
   ```bash
   virsh domdisplay <nom-vm>
   virsh dumpxml <nom-vm> | grep -A 5 "<graphics"
   ```
3. **Cas particulier SPICE + OpenGL (`<gl enable='yes'/>`)** : le client navigateur `spice-html5` ne décode pas les flux DMA-BUF GPU locaux. Sur une VM HAOS/KVM avec OpenGL forcé, désactivez `<gl enable='yes'/>` (ou ajoutez `<graphics type='vnc' autoport='yes' listen='127.0.0.1'/>`) pour l'affichage web, ou basculez sur l'onglet **Série** (`ha >`).
4. **Mot de passe VNC / SPICE** : si la VM définit un `passwd` dans libvirt, IronDock affiche automatiquement une invite de déverrouillage dans la console.
5. Vérifier dans le reverse-proxy Nginx que `proxy_http_version 1.1`, `Upgrade`, `Connection "upgrade"` et `proxy_read_timeout 3600s` sont actifs sur `/ws/`.

### 5.3b. Utilisation de la console VNC / SPICE sur smartphone (iOS / Android) & WebApp dédiée par VM
1. **Clavier sur iPhone / iPad (iOS Safari / PWA) & disposition AZERTY / QWERTY** : touchez le bouton **Clavier** (en haut ou dans la barre inférieure tactile) pour ouvrir le clavier natif iOS directement sur VNC, SPICE ou Série. Un sélecteur **`AZERTY` / `QWERTY`** (par défaut **`AZERTY`** si le navigateur est en français) traduit automatiquement chaque caractère (lettres, chiffres, symboles, accents, `@`, `!`, `#`, etc. + guillemets courbes iOS) en véritable **scancode physique XT/AT** (QEMU Extended Key Event sur VNC & AT scancode sur SPICE) pour que les VMs invitées en AZERTY reçoivent les caractères exacts (saisie mobile et collage). La fenêtre s'ajuste automatiquement au-dessus du clavier (`visualViewport`) et la barre inférieure donne accès aux touches `Ctrl` / `Alt` (rémanentes : touchez `Ctrl` puis `c` sur le clavier), `Esc`, `Tab`, `Entrée`, `⌫`, flèches, `Suppr`, `Ctrl+C` et `Ctrl+Alt+Del`.
2. **Souris tactile & précision** : en mode **Tactile** (par défaut), un appui court fait un clic gauche, un appui long (0,5 s) ou un tap à 2 doigts fait un clic droit et un glisser à 2 doigts fait défiler la molette (y compris sur SPICE). Activez **Pavé** pour piloter le curseur comme un trackpad de PC portable avec boutons `Clic G`, `Clic D`, `2×Clic` et zoom jusqu'à `250%`.
3. **WebApp dédiée à une VM spécifique** : cliquez sur **WebApp VNC / SPICE** à côté d'une VM (ou **WebApp VM → Ouvrir la page WebApp** dans la console) pour ouvrir `/console/<vm_id>?proto=vnc` (ou `spice`/`serial`). Le serveur injecte directement dans le HTML son propre manifeste PWA (`scope: /console/<vm_id>`, `start_url: /console/<vm_id>?proto=...`) et sa propre icône **VNC** afin que l'installation crée bien la WebApp de cette VM (distincte de la WebApp IronDock). Sur **iOS Safari**, ouvrez cette URL dédiée dans Safari puis touchez *Partager (↑) → Sur l'écran d'accueil* ; sur **Android / Chrome**, utilisez le bouton *Installer WebApp*.

### 5.4. La console série reste noire après connexion
La VM invitée doit exposer un terminal `ttyS0` au noyau Linux :
```bash
# Dans la VM invitée (/etc/default/grub)
GRUB_CMDLINE_LINUX="console=tty0 console=ttyS0,115200n8"
sudo update-grub && sudo systemctl enable --now serial-getty@ttyS0.service
```

### 5.5. Store de thèmes Git (`Theme/`), import et suppression
- Tous les thèmes additionnels (Matrix, Apple Liquid Glass, Debian, SUSE, FMA, Devil May Cry, Final Fantasy VII Cloud/Sephiroth, Star Wars, Ocean) sont versionnés dans le dossier [`Theme/`](../Theme/README.md) du dépôt Git.
- Dans **Paramètres → Modules, Affichage & Thèmes → Store de thèmes Git**, renseignez l'URL d'un dépôt GitHub / GitLab (par défaut `https://github.com/ByMax69/IronDock`, branche `main`) ou `local` pour un serveur hors-ligne, puis cliquez sur **Importer & Activer**.
- Tout thème importé ou créé peut être **supprimé** en 1 clic (le thème de base `IronDock` reste toujours protégé et sert de repli automatique). Les images téléchargées sont stockées dans `/data/themes/<id>/` après validation des *magic bytes* (PNG/JPEG/WebP uniquement, max 2 Mo) et protection anti-SSRF.

### 5.6. Un workflow NTFY ne se déclenche pas à la réception d'une notification
1. **Vérifier le bandeau « Réception NTFY entrante »** en haut de la page **Workflows** :
   - La case **Activer la réception d'alertes NTFY pour déclencher les Workflows** dans *Paramètres → Notifications NTFY* doit être cochée.
   - Les topics définis directement sur les workflows actifs sont automatiquement ajoutés à l'abonnement en direct (en plus des topics entrants globaux).
2. **Lire la ligne « Dernière notif reçue » & « Diagnostic »** dans le bandeau Workflows (ou dans *Paramètres → Notifications NTFY*) :
   - **Secret partagé actif (par topic ou global)** : chaque topic entrant peut disposer de son **propre secret dédié** dans *Paramètres → Notifications NTFY* (isolé par topic : le secret d'un topic A est refusé sur un topic B), avec un secret global optionnel en repli pour les topics sans secret dédié. Si un secret est défini pour le topic, toute notification reçue sur le flux NTFY sans ligne/tag `secret:<votre_secret>` est ignorée (indiqué explicitement dans le diagnostic). Effacez le secret du topic (et laissez le secret global vide) si un outil tiers (ex. Uptime Kuma) ne peut pas l'inclure.
   - **État UP / DOWN** : vérifiez l'état détecté (`UP`, `DOWN` ou `UNKNOWN`) face au filtre du workflow (`Toute notification`, `DOWN uniquement` ou `UP uniquement`).
   - **Mot-clé** : utilisez la partie stable du titre/message (ex. le nom du service plutôt qu'une ligne contenant un horodatage changeant). La comparaison ignore la casse, les accents et les espaces multiples, et le préfixe `#` sur les tags est normalisé automatiquement.
3. **Tester en 1 clic** : utilisez le bouton **Tester notif** sur la carte du workflow pour pré-remplir et exécuter une simulation ciblée avec diagnostic immédiat.

---

## 6. Limites Connues & Points de Vigilance

1. **Accès `/dev` et sécurité SMART** : L'accès aux ioctl SMART requiert `CAP_SYS_RAWIO` et la visibilité des nœuds `/dev`. Ne jamais utiliser `privileged: true` si le montage ciblé de `devices:` suffit ; en environnement haute sécurité, envisager un service hôte en lecture seule exposant les métriques SMART.
2. **Arrêt propre (`shutdown`) vs Arrêt forcé (`destroy`)** :
   - `shutdown` envoie un signal ACPI à la VM : si l'OS invité est figé, ne dispose pas d'ACPI/agent ou attend une confirmation interactive, la VM peut rester `UP`.
   - `destroy` coupe immédiatement le processus QEMU (risque de corruption du système de fichiers invité, équivalent à débrancher l'alimentation) — protégé dans l'UI par une boîte de dialogue de confirmation explicite.
3. **Adresses IP des VMs** : Si la VM utilise un bridge réseau externe (sans DHCP géré par libvirt) et que `qemu-guest-agent` n'est pas installé dans l'invité, libvirt peut ne pas remonter son IP. Installer `qemu-guest-agent` dans les VMs invitées pour une remontée fiable.
4. **Pare-feu & VNC** : Ne jamais exposer les ports 5900-5999 sur l'interface publique de l'hôte. IronDock proxifie tout via le port HTTPS/WSS unique du reverse-proxy.
5. **Protocole SPICE (ex. HAOS)** : Pris en charge nativement dans l'onglet **SPICE** via `@spice-project/spice-html5` et le proxy `/ws/vms/{id}/spice` (multi-canaux + `openGraphicsFD`). Seul le rendu OpenGL DMA-BUF local (`<gl enable='yes'/>`) n'est pas décodable par un client web.

---

## 7. FAQ Sécurité

**Q : Monter `/var/run/docker.sock` donne-t-il des privilèges root sur l'hôte ?**  
R : Oui, par conception de Docker, tout processus ayant accès en écriture à `docker.sock` peut créer des conteneurs privilégiés. Pour durcir le déploiement, IronDock supporte `DOCKER_HOST=http://docker-proxy:2375` avec `tecnativa/docker-socket-proxy` (exemple fourni en commentaire dans `docker-compose.yml`).

**Q : Le mot de passe VNC de la VM est-il transmis en clair ?**  
R : Le flux entre le navigateur et IronDock est chiffré par TLS (`WSS`). Entre IronDock et QEMU, la communication reste strictement locale (`127.0.0.1` ou socket UNIX). Si une VM a un mot de passe VNC défini dans libvirt, noVNC le demandera de manière interactive.

**Q : Peut-on donner un accès lecture seule à une équipe support ?**  
R : Oui, en créant un compte avec le rôle `viewer` dans `IRONDOCK_USERS_JSON`. Ce rôle voit les tableaux de bord, la santé SMART, l'inventaire et les logs Docker, mais toute tentative d'action (`start`/`stop`/`destroy`) ou d'ouverture de console VM est rejetée côté backend (`HTTP 403`).
