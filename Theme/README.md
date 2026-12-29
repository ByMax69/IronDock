# IronDock Theme Store (`Theme/`)

Ce dossier contient le catalogue officiel des thèmes importables pour **IronDock**, directement exploitable depuis le **Store de thèmes Git** intégré dans l'application (*Paramètres → Modules, Affichage & Thèmes → Store de thèmes Git*).

## Structure du catalogue

```text
Theme/
├── catalog.json              # Index du Store lu par IronDock
├── <theme_id>/
│   ├── theme.json            # Manifeste du thème (palette #RRGGBB, effet, son, assets)
│   └── assets/               # Images optionnelles (.png, .webp, .jpg, .jpeg — max 2 Mo)
```

## Thèmes disponibles

| Identifiant | Nom | Catégorie | Animations & Son |
| :--- | :--- | :--- | :--- |
| `matrix` | Matrix Terminal | Tech & Terminal | Pluie numérique Matrix, monospace |
| `apple` | Apple Liquid Glass | OS & Systèmes | Verre translucide flouté, logo Apple, orbes pastel |
| `debian` | Debian Linux | OS & Systèmes | Vrai logo officiel Debian en emblème & filigrane |
| `suse` | SUSE Linux (Chameleon) | OS & Systèmes | Vrai logo caméléon SUSE en emblème & filigrane |
| `fma` | Fullmetal Alchemist: Brotherhood | Anime & Pop Culture | Croix de Flamel + cercle de transmutation humaine rotatif |
| `dmc` | Devil May Cry | Jeux Vidéo | Rebellion/Yamato, braises, entailles, rang `SSS` |
| `ff7_cloud` | Final Fantasy VII — Cloud | Jeux Vidéo | Artwork Midgar/Buster Sword, particules Mako + **son FF7** |
| `ff7_sephiroth` | Final Fantasy VII — Sephiroth | Jeux Vidéo | Sephiroth de face animé + Masamune, braises, plumes + **son FF7** |
| `star_wars` | Star Wars (Sabre Laser & Force) | Cinéma & Sci-Fi | Sabre laser capturant des éclairs de Force + **son sabre laser** |
| `ocean` | Ocean Deep | Tech & Terminal | Palette bleu nuit / cyan haute lisibilité 24/7 |

## Créer votre propre Store Git de thèmes

1. Créez un dépôt GitHub / GitLab public (ou auto-hébergé HTTPS) contenant un dossier `Theme/catalog.json` suivant le même schéma.
2. Pour chaque thème, ajoutez `Theme/<id>/theme.json` avec des couleurs `#RRGGBB` et des images `.png` / `.webp` / `.jpg` (pour un thème communautaire avec fond d'écran personnalisé, définissez `"effect": "image_bg"` et `"background_asset": "mon-fond.webp"`).
3. Dans IronDock (*Paramètres → Modules, Affichage & Thèmes → Store de thèmes Git*), collez simplement l'URL de votre dépôt Git et cliquez sur **Actualiser le Store**.

> **Sécurité :** IronDock valide strictement les couleurs hexadécimales (`#RRGGBB`), les extensions et les *magic bytes* réels des images (PNG/JPEG/WebP uniquement, aucun SVG/JS externe) ainsi que les adresses distantes (protection anti-SSRF).
