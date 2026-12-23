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

### 2.1. Configuration initiale
1. Cloner le dépôt et créer le fichier `.env` :
   ```bash
   cp .env.example .env
   ```
2. Générer une clé JWT forte et un hash de mot de passe sécurisé :
   ```bash
   # Clé secrète JWT (64 caractères hex)
   openssl rand -hex 32

   # Hash mot de passe PBKDF2-SHA256 (sans dépendance externe)
   docker run --rm python:3.12-slim python -c '
   import hashlib, os, base64, getpass
   pwd = getpass.getpass("Mot de passe admin: ")
   salt = os.urandom(16)
   dk = hashlib.pbkdf2_hmac("sha256", pwd.encode(), salt, 260000)
   print(f"pbkdf2_sha256$260000${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}")
   '
   ```
3. Renseigner `JWT_SECRET_KEY` et `IRONDOCK_ADMIN_PASSWORD_HASH` (ou `IRONDOCK_USERS_JSON`) dans `.env`.

### 2.2. Démarrage en production (Hôte Linux réel)
```bash
docker compose up -d --build
docker compose logs -f irondock
```
L'interface est accessible par défaut sur `http://127.0.0.1:8000` (à exposer en HTTPS via reverse-proxy).

### 2.3. Démarrage en mode Démonstration (sans KVM/Docker/SMART)
Idéal pour tester l'UX, les graphiques, les alertes SMART et les consoles interactives simulées sur n'importe quelle machine :
```bash
MOCK_MODE=true docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build
```
Ou en définissant `MOCK_MODE=true` dans `.env`.

### 2.4. Build Multi-Architecture (`amd64` / `arm64`)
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

### 5.3. La console VNC ne se connecte pas (`WebSocket closed 1006`)
1. Vérifier que la VM possède bien un périphérique `<graphics type='vnc'/>` :
   ```bash
   virsh domdisplay <nom-vm>
   ```
   Si la VM est uniquement en `spice://`, ajouter un affichage VNC ou utiliser la console série (`virsh console`).
2. Si IronDock tourne en mode `bridge` (et non `network_mode: host`), `127.0.0.1:5901` à l'intérieur du conteneur ne correspond pas au `127.0.0.1` de l'hôte ! Solutions :
   - Utiliser `network_mode: host` (et bind IronDock sur `127.0.0.1:8000` derrière Nginx), **ou**
   - Configurer QEMU pour écouter sur un socket UNIX ou sur l'IP du bridge Docker et définir `VNC_HOST_OVERRIDE`.
3. Vérifier dans le reverse-proxy Nginx que `proxy_http_version 1.1`, `Upgrade` et `Connection "upgrade"` sont configurés et que `proxy_read_timeout` est élevé (ex. `3600s`).

### 5.4. La console série reste noire après connexion
La VM invitée doit exposer un terminal `ttyS0` au noyau Linux :
```bash
# Dans la VM invitée (/etc/default/grub)
GRUB_CMDLINE_LINUX="console=tty0 console=ttyS0,115200n8"
sudo update-grub && sudo systemctl enable --now serial-getty@ttyS0.service
```

---

## 6. Limites Connues & Points de Vigilance

1. **Accès `/dev` et sécurité SMART** : L'accès aux ioctl SMART requiert `CAP_SYS_RAWIO` et la visibilité des nœuds `/dev`. Ne jamais utiliser `privileged: true` si le montage ciblé de `devices:` suffit ; en environnement haute sécurité, envisager un service hôte en lecture seule exposant les métriques SMART.
2. **Arrêt propre (`shutdown`) vs Arrêt forcé (`destroy`)** :
   - `shutdown` envoie un signal ACPI à la VM : si l'OS invité est figé, ne dispose pas d'ACPI/agent ou attend une confirmation interactive, la VM peut rester `UP`.
   - `destroy` coupe immédiatement le processus QEMU (risque de corruption du système de fichiers invité, équivalent à débrancher l'alimentation) — protégé dans l'UI par une boîte de dialogue de confirmation explicite.
3. **Adresses IP des VMs** : Si la VM utilise un bridge réseau externe (sans DHCP géré par libvirt) et que `qemu-guest-agent` n'est pas installé dans l'invité, libvirt peut ne pas remonter son IP. Installer `qemu-guest-agent` dans les VMs invitées pour une remontée fiable.
4. **Pare-feu & VNC** : Ne jamais exposer les ports 5900-5999 sur l'interface publique de l'hôte. IronDock proxifie tout via le port HTTPS/WSS unique du reverse-proxy.
5. **Protocole SPICE** : L'interface détecte les VMs SPICE et invite à utiliser la console série ou à activer un listener VNC pour l'affichage graphique embarqué.

---

## 7. FAQ Sécurité

**Q : Monter `/var/run/docker.sock` donne-t-il des privilèges root sur l'hôte ?**  
R : Oui, par conception de Docker, tout processus ayant accès en écriture à `docker.sock` peut créer des conteneurs privilégiés. Pour durcir le déploiement, IronDock supporte `DOCKER_HOST=http://docker-proxy:2375` avec `tecnativa/docker-socket-proxy` (exemple fourni en commentaire dans `docker-compose.yml`).

**Q : Le mot de passe VNC de la VM est-il transmis en clair ?**  
R : Le flux entre le navigateur et IronDock est chiffré par TLS (`WSS`). Entre IronDock et QEMU, la communication reste strictement locale (`127.0.0.1` ou socket UNIX). Si une VM a un mot de passe VNC défini dans libvirt, noVNC le demandera de manière interactive.

**Q : Peut-on donner un accès lecture seule à une équipe support ?**  
R : Oui, en créant un compte avec le rôle `viewer` dans `IRONDOCK_USERS_JSON`. Ce rôle voit les tableaux de bord, la santé SMART, l'inventaire et les logs Docker, mais toute tentative d'action (`start`/`stop`/`destroy`) ou d'ouverture de console VM est rejetée côté backend (`HTTP 403`).
