<p align="center"><img src="logo.png" alt="Logo Musipart" width="128"></p>

<h1 align="center">Musipart</h1>

<p align="center">
  <strong>Extrayez votre partie d'un PDF de partitions d'orchestre.</strong><br>
  Application web, 100 % locale : votre fichier ne quitte jamais votre ordinateur.
</p>

<p align="center">
  <a href="https://ralba62.github.io/musipart/"><strong>Ouvrir Musipart</strong></a>
</p>

---

On reçoit souvent un seul PDF (souvent scanné) qui contient toutes les parties d'un morceau : piccolo, flûtes, clarinettes, cuivres, percussions… Musipart lit l'en-tête de chaque page, retrouve les instruments présents et crée le PDF de la partie que vous choisissez.

- **Détection automatique** des instruments, du nom du morceau et du compositeur (ou de l'arrangeur), même sur un scan ou une photo (reconnaissance de texte dans le navigateur).
- **Noms en français** (« Cor 1 en fa », « Clarinette 2 »…), avec le nom écrit sur la partition toujours affiché dessous.
- **Aperçu avant téléchargement** : toutes les pages de la partie, dans l'ordre.
- **Signaler un problème** : ouvre la messagerie avec un message prérempli (rien n'est envoyé sans l'utilisateur).
- **Deux mises en page reconnues** : parties classiques (« 1st Flute », « 2nd Clarinet »…) et arrangements flexibles (« Part 1 : Flute », « Part 2 : Alto Saxophone »…).
- **Recherche en français** : tapez « clarinette », « cor » ou « hautbois » pour filtrer la liste.
- **Nom de fichier clair** : `nom du morceau - compositeur - partie.pdf`, par exemple `A Christmas Festival - Leroy Anderson - 1st Bb Clarinet.pdf`.
- **Tout l'orchestre d'un coup** : le bouton « Tout télécharger (ZIP) » crée un PDF par partie.
- **Plusieurs morceaux d'un coup** : déposez plusieurs PDF, chaque morceau garde ses propres fichiers.
- **Mon instrument** : un clic sur l'étoile ☆ retient votre instrument sur l'appareil (jamais automatiquement) ; ensuite, un bouton télécharge votre partie de chaque morceau.
- **Retouches** : rotation de pages, pages à retirer, contraste renforcé, format A4.
- **Hors ligne** : après une première visite, Musipart fonctionne sans Internet et peut s'installer comme une appli.
- **Tout se corrige** : nom du morceau, compositeur, nom et pages de chaque partie avant le téléchargement.

## Mode conducteur

La page `conducteur.html` part d'un conducteur d'orchestre (même scanné) : elle redresse les pages, repère les portées, lit les noms d'instruments sur la première page, puis recolle la portée de chaque instrument sur des pages A4. Le découpage se vérifie et se corrige avant le téléchargement.

Limites : pas de transposition (un conducteur en sons réels donne des parties en sons réels), les portées de percussion à une seule ligne ne sont pas détectées, et les portées masquées obligent à attribuer les instruments à la main sur les pages concernées.

## Utilisation

1. Ouvrez [ralba62.github.io/musipart](https://ralba62.github.io/musipart/).
2. Glissez le PDF du morceau dans la zone prévue.
3. Patientez pendant la lecture des pages (environ une demi-minute pour 80 pages).
4. Cliquez sur « Télécharger » à côté de votre partie.

Une partie dont le nom est surligné en jaune n'a pas été reconnue avec certitude : vérifiez-la grâce à l'aperçu de l'en-tête (cliquez sur l'image pour l'agrandir).

## Comment ça marche

Pour chaque page, Musipart lit uniquement le haut de la page :

- la **première page** d'une partie porte le grand titre du morceau, le nom de l'instrument à gauche et « By Compositeur » à droite ;
- les **pages suivantes** portent un petit en-tête centré du type « 1st Clarinet - 2 ».

Une nouvelle partie commence à chaque première page. Les pages qui suivent lui sont rattachées.

**Livrets scannés à plat** : quand une page en paysage contient deux pages côte à côte (feuille A3 pliée, bande blanche au milieu), Musipart la coupe en deux pages A4. Les en-têtes du type « 4 PICCOLO C » ou « PICCOLO C 3 » sont reconnus, les moitiés vides et les couvertures sont écartées, et les pages de chaque partie sont remises dans l'ordre de lecture (dans un livret, la dernière page est souvent scannée avant la première).

## Confidentialité

Le PDF est lu par votre navigateur et n'est envoyé nulle part. Toutes les bibliothèques sont hébergées avec le site (dossier `lib/`), aucun autre service n'est contacté :

- [PDF.js](https://mozilla.github.io/pdf.js/) pour afficher les pages,
- [Tesseract.js](https://tesseract.projectnaptha.com/) pour la reconnaissance de texte,
- [pdf-lib](https://pdf-lib.js.org/) pour créer le PDF de la partie,
- [JSZip](https://stuk.github.io/jszip/) pour l'archive ZIP.

## Fichiers

- `index.html` : l'application.
- `analyse.js` : la détection des parties à partir du texte des en-têtes, et les familles d'instruments.
- `sw.js` et `manifest.webmanifest` : fonctionnement hors ligne et installation.
- `lib/` : PDF.js, Tesseract.js (moteur et dictionnaires français/anglais), pdf-lib, JSZip (versions dans `lib/VERSIONS.txt`).

À chaque mise en ligne, changer `VERSION` dans `sw.js` pour que les appareils récupèrent la nouvelle version.

## Licence

- **Code** : licence MIT, © 2026 R. ALBA (voir [LICENSE](LICENSE)). Vous pouvez le réutiliser, le modifier et le redistribuer en gardant la mention de copyright.
- **Textes de l'aide et logo** : licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.fr), © 2026 R. ALBA. Réutilisation libre en citant l'auteur.
- **Bibliothèques intégrées** (`lib/`) : chacune garde sa licence (Apache 2.0 pour PDF.js et Tesseract.js, MIT pour pdf-lib et JSZip), voir [lib/LICENSES.md](lib/LICENSES.md).

