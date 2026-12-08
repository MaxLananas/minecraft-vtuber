# Minecraft VTuber Engine

Suivi du visage et des bras par webcam, qui anime un modèle 3D en voxels construit à partir de n’importe quel skin Minecraft.

L’interface est en **français** par défaut. Pour l’anglais : menu *🌐 Langue / Language* en haut du panneau (ou `?lang=en` dans l’adresse).

*English: the app is in French by default; pick* English *in the* 🌐 Langue / Language *menu at the top of the panel, or add* `?lang=en` *to the address.*

## Aperçu
<img width="92" height="80" alt="image" src="https://github.com/user-attachments/assets/fd60c484-dc3f-41b7-8514-1bd04814c425" />
<img width="120" height="80" alt="image" src="https://github.com/user-attachments/assets/eafa9cbd-6fe8-44a0-8ac4-7f2d9d412561" />
<img width="60" height="80" alt="image" src="https://github.com/user-attachments/assets/b40a3961-f3f7-4953-ab58-ebafadf1cfad" />
<img width="120" height="80" alt="image" src="https://github.com/user-attachments/assets/14dfa413-58ae-456d-98e7-da8efba5872e" />
<img width="120" height="80" alt="image" src="https://github.com/user-attachments/assets/0592ae00-1aea-41c3-95f1-8f397b822f93" />



<img width="2529" height="1350" alt="image" src="https://github.com/user-attachments/assets/a177f481-4ecb-45d1-bc90-542a954ee5c8" />



## Installation

### Prérequis
- **[Node.js](https://nodejs.org/) 20 ou plus récent.** Il sert uniquement à installer les bibliothèques et à faire tourner un petit serveur web local. Prenez l’installateur LTS, puis vérifiez avec `node --version`.
- **Google Chrome ou Microsoft Edge.** Les autres navigateurs n’ont pas été testés.
- **Une webcam.** Un **micro** est facultatif (pour les mouvements de bouche).
- **Une connexion Internet au premier lancement**, pour télécharger les bibliothèques et, sauf si vous les téléchargez vous-même (voir plus bas), les modèles de suivi.

### Étapes
1. **Récupérer le code.** Clonez le dépôt, ou téléchargez-le en ZIP et décompressez-le, par exemple dans `Documents\Minecraft VTuber`.
   ```
   git clone <adresse-du-dépôt> "Minecraft VTuber"
   cd "Minecraft VTuber"
   ```
2. **Installer les bibliothèques** (three.js, MediaPipe et lil-gui vont dans `node_modules/`) :
   ```
   npm install
   ```
   Sous Windows, vous pouvez sauter cette étape : `start.bat` la lance automatiquement à chaque démarrage.
3. **Facultatif : télécharger les modèles de suivi pour un usage hors ligne.** Sans eux, l’application les télécharge chez Google à chaque démarrage. Depuis le dossier du projet :
   ```
   mkdir models
   curl -L -o models/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
   curl -L -o models/pose_landmarker_lite.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task
   curl -L -o models/pose_landmarker_full.task https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task
   curl -L -o models/hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
   ```
   Dans Windows PowerShell (le terminal par défaut de Windows 10 et 11), tapez `curl.exe` au lieu de `curl` : là-bas, `curl` lance une autre commande. L’invite de commandes, macOS et Linux utilisent `curl` tel quel.

### Lancement
- **Windows :** double-cliquez sur **`start.bat`**. Il démarre le serveur et ouvre l’application dans sa propre fenêtre Chrome ou Edge. Cette fenêtre continue à pleine vitesse même quand un jeu en plein écran la recouvre (voir *Jeux en plein écran* plus bas). Elle utilise son propre profil de navigateur, rangé dans `data/browser` : la première fois, elle redemande l’autorisation pour la caméra et le micro.
- **Tout système :** lancez `npm start`, puis ouvrez http://localhost:8417.

Gardez la fenêtre du terminal ouverte pendant l’utilisation ; Ctrl+C dans cette fenêtre arrête l’application. La première fois que vous démarrez la webcam et le micro, le navigateur demande l’autorisation : cliquez sur **Autoriser**.

Il faut ouvrir la page via le serveur. Ouvrir `index.html` directement ne marche pas : les navigateurs n’autorisent la webcam que sur `localhost` ou en `https`.

### Mise à jour
Récupérez la nouvelle version, relancez `npm install`, puis redémarrez. Vos réglages, votre skin, vos visages peints et votre arrière-plan sont enregistrés dans le navigateur : ils sont conservés.

### Dépannage
- **Erreur `EADDRINUSE` au démarrage :** une autre copie tourne sans doute déjà ; fermez cette fenêtre de terminal. Ou utilisez un autre port : `PORT=9000 npm start` (macOS/Linux) ou `set PORT=9000 && npm start` (invite de commandes Windows).
- **Accès à la webcam refusé :** cliquez sur l’icône de caméra dans la barre d’adresse, autorisez la caméra et le micro, puis rechargez.
- **« Nom d’hôte inconnu » (erreur 421) :** le serveur ne répond qu’à `localhost` et aux adresses IP, ce qui empêche des sites web de l’atteindre par une technique appelée *DNS rebinding*. Si vous l’ouvrez depuis un autre appareil avec un nom d’ordinateur, lancez-le avec `ALLOWED_HOSTS=mon-pc npm start`.
- **Utilisation depuis un autre appareil du réseau :** lancez avec `HOST=0.0.0.0 npm start` et ouvrez `http://<IP de ce PC>:8417`. Les navigateurs n’autorisant la webcam que sur `localhost` ou `https://`, la page avec la webcam doit rester sur ce PC.
- **« Ce navigateur ne peut pas afficher la 3D » :** l’accélération matérielle est désactivée dans le navigateur, ou le pilote graphique est bloqué. Activez-la (Chrome/Edge : Paramètres → Système) et redémarrez le navigateur.
- **Webcam noire ou qui ne démarre pas :** une autre application (OBS, Discord, Zoom, Teams) l’utilise peut-être. Fermez-la, ou dans OBS capturez la fenêtre du navigateur plutôt que la webcam directement.
- **« Le suivi du visage n’a pas pu se charger » :** vous êtes hors ligne et les modèles ne sont pas dans `models/`. Connectez-vous une fois à Internet, ou téléchargez-les (étape 3).
- **Les jeux en plein écran (Minecraft par exemple) arrêtent le suivi :** quand une fenêtre est recouverte, Windows signale au navigateur qu’elle est masquée, et le navigateur ralentit ou met en pause la page, webcam comprise. Ouvrez l’application avec `start.bat`, dont la fenêtre est lancée sans ce mécanisme. Dans un onglet normal, mettez-la sur un second écran, ou jouez en mode fenêtré ou fenêtré sans bordure. Si Windows ou une autre application coupe quand même la webcam, l’application s’y reconnecte toute seule.
- **Images/s trop basses :** voir *Performances* dans *Utilisation*, et vérifiez que l’accélération matérielle est activée.

## Utilisation
- **Skin :** glissez un skin PNG sur la page, utilisez *Importer un skin PNG*, ou tapez un pseudo et cliquez sur *Charger le skin de ce pseudo*. Les skins 64×64, les anciens 64×32 et les skins HD fonctionnent. Les bras fins sont détectés automatiquement.
- **Suivi :** *Suivi du visage → Démarrer la webcam*, regardez la caméra bien en face, puis cliquez sur *Calibrer* (ou touche **C**). L’aperçu webcam montre ce que voit le suivi : des points blancs le long du contour du visage, des yeux, des sourcils et des lèvres, et une flèche rouge pour la direction de la tête. Les points deviennent orange quand le visage est perdu.
- **Bras et mains :** les bras ont un faux coude (*Modèle → Coudes pliables*). Une ligne de pixels du bras s’étire sur le pli, et *Ligne du coude* choisit laquelle. Le suivi du corps oriente le bras de l’épaule vers le coude et plie l’avant-bras vers le poignet. Tourner la main fait pivoter l’avant-bras. Sans coudes, le bras entier est un bloc rigide qui vise le poignet. Quand un bras sort du cadre, il revient doucement à sa pose de repos : reculez assez pour que vos bras soient visibles si vous voulez les utiliser. Les bras suivis sont dessinés en bleu sur l’aperçu webcam.
- **Visage perdu** (par exemple en tournant trop la tête) : le modèle garde sa dernière pose jusqu’au retour du suivi, puis revient en douceur. Les erreurs de suivi d’une seule image sont ignorées, et *Vitesse max de rotation de la tête* limite la vitesse de la tête. Réglez *Visage perdu : recentrer* si vous préférez qu’elle revienne au centre après quelques secondes.
- **Visages :** *Expressions → Ouvrir l’éditeur de visages* permet de peindre l’avant de la tête pour chaque état : **Normal**, **Yeux fermés**, **Parle** et **Fort**. Les cases peintes remplacent le skin, les cases vides laissent voir le skin. Des visages de départ sont devinés à partir de votre skin, et le modèle montre le visage en cours d’édition. Chaque trait, *Effacer*, *Copier depuis* et *Générer automatiquement* peut être annulé (↶ / Ctrl+Z).
- **Bouche :** dans *Bouche (micro + visage)*, choisissez une *Source de la bouche* : micro seulement, suivi du visage seulement, **micro ou visage** (l’un suffit à l’ouvrir, par défaut) ou **micro et visage ensemble** (elle ne s’ouvre que si le micro vous entend *et* que votre bouche est ouverte : bruits de fond et clics de clavier sont ignorés). Si une des deux sources manque, par exemple quand votre visage sort du cadre, l’autre est utilisée. La jauge montre une barre micro et une barre visage, chacune avec des repères blanc et rouge pour ses seuils *parle* et *fort*. Placez le repère de parole du micro juste au-dessus de votre bruit de fond.
- **Clignements :** ils viennent de la webcam. Activez *Yeux séparés (clins d’œil)* pour que chaque moitié du visage *Yeux fermés* se ferme séparément. *Calibrez* les yeux ouverts, pour que des yeux naturellement plissés ne passent pas pour à moitié fermés. Quand vous tournez la tête, l’œil le plus éloigné est difficile à voir et copie l’œil visible (*Tête tournée : œil caché = œil visible*).
- **Lissage et réactivité :** *Lissage (à l’arrêt)* supprime les tremblements quand vous restez immobile ; *Réactivité (gestes vifs)* décide à quelle vitesse le lissage lâche prise quand vous bougez vite. La même paire existe pour les bras.
- **Rotation du corps :** avec le suivi des bras, le corps tourne et penche avec vos épaules (*Corps tourné/penché par les épaules*) ; la tête reste orientée comme votre visage.
- **Mains précises :** *Mains précises* ajoute le Hand Landmarker de MediaPipe pour la torsion de la main. Il est bien plus précis que les points de main approximatifs du modèle du corps (sur une photo de test, le modèle du corps plaçait un poignet à 16 cm de sa vraie position), mais coûte en performances.
- **Apparence :** *Modèle* règle la taille des voxels, le style et l’épaisseur de la couche externe, et l’ombrage. *Éclairage* règle l’exposition, la lumière ambiante et celle du ciel, et permet d’ajouter ou de retirer des lumières (couleur, intensité, position, ombres).
- **Performances :** activez *Performances → Afficher le compteur d’images/s* pour voir les images/s du rendu et du suivi, ce que votre webcam fournit réellement, et combien de millisecondes prennent les suivis du visage et du corps. *Préréglage rapide* applique les options économes en un clic. Vous pouvez aussi demander une webcam à 60 im/s, suivre les bras une image sur 2 ou 3, baisser la résolution du rendu, limiter ses images/s et régler la qualité des ombres. Gardez la fenêtre du navigateur visible pendant le stream : les navigateurs ralentissent les fenêtres masquées.
- **Arrière-plan :** *Scène et caméra → Arrière-plan → Image / vidéo*. Importez une image (PNG, JPG, GIF, WebP) ou une vidéo en boucle, ou collez le lien d’une image. Ajustement : remplir, ajuster, étirer, centrer ou mosaïque, avec flou et assombrissement. Vous pouvez aussi déposer un fichier sur la page : les PNG de taille skin (64×64 ou 64×32) deviennent le skin, tout le reste devient l’arrière-plan. L’arrière-plan est enregistré dans le navigateur et inclus dans les fichiers de réglages exportés.
- **Raccourcis clavier :** **H** masque/affiche toute l’interface, **C** calibre, **W** allume/éteint la webcam, **M** le micro, **Échap** ferme l’éditeur de visages, **?** affiche cette liste. Dans l’éditeur de visages : **Ctrl+Z** / **Ctrl+Y** annulent et rétablissent, et la grille se peint au clavier (flèches, Espace/Entrée pour peindre, Suppr pour revenir au skin, P pour prélever une couleur).
- **Souris :** glisser pour tourner autour, molette pour zoomer, clic droit + glisser pour déplacer.
- **Langue :** *🌐 Langue / Language* en haut du panneau (la page se recharge, tout est conservé). `?lang=en` ou `?lang=fr` dans l’adresse force une langue sans changer le choix enregistré.

## Streamer avec OBS

### Source navigateur (recommandé)
L’application a deux pages, synchronisées par le serveur local :
- **Page de contrôle**, http://localhost:8417, dans Chrome ou Edge. Elle fait tourner la webcam, le micro et le suivi, et contient tous les réglages.
- **Page pour OBS**, http://localhost:8417/overlay, dans OBS. Elle n’affiche que le modèle, sur fond transparent, et suit la page de contrôle en direct.

Mise en place :
1. Lancez l’application et ouvrez la page de contrôle. Démarrez la webcam (et le micro) et faites tous vos réglages là.
2. Dans OBS : **Sources → + → Navigateur**.
   - **URL :** `http://localhost:8417/overlay`. Le bouton *OBS (source navigateur) → Copier l’adresse pour OBS* la copie pour vous.
   - **Largeur/Hauteur :** la taille de votre scène, par exemple `1920` × `1080`.
   - Laissez **Arrêter la source quand elle n’est pas visible** et **Actualiser le navigateur quand la scène devient active** décochés.
3. La section *OBS* de la page de contrôle doit maintenant afficher **1 connectée(s) ✔**.

Remarques :
- **Laissez la page de contrôle ouverte pendant le stream.** C’est elle qui fait le suivi. Ouvrez-la avec `start.bat` pour qu’elle continue sous un jeu en plein écran. Réduite ou recouverte, elle suit à environ 30 im/s.
- **Les changements s’appliquent en direct :** skin, visages, éclairage, angle de caméra, arrière-plan, etc. Faites glisser la caméra dans la page de contrôle pour cadrer.
- **Arrière-plan :** OBS reçoit un fond transparent par défaut, votre scène OBS apparaît donc derrière le modèle. Décochez *Fond transparent dans OBS* pour utiliser la couleur ou l’image de fond de l’application.
- **Pas d’accès webcam dans OBS :** OBS ne touche jamais à votre webcam pour cela, il ne la dispute donc pas à Discord ou Zoom.
- **Stockage partagé :** réglages, skin, visages peints et arrière-plan sont aussi enregistrés par le serveur dans `data/`. C’est ainsi qu’OBS, qui a son propre stockage de navigateur, les reçoit.
- **Langue :** la page pour OBS n’affiche aucun texte ; rien à régler.

### Capture de fenêtre (alternative)
Réglez l’arrière-plan sur **Fond vert** (ou une image), appuyez sur **H** pour masquer l’interface, et ajoutez dans OBS une **Capture de fenêtre** du navigateur. Avec le fond vert, ajoutez un filtre **Clé de chrominance**.

La webcam et le micro se rallument automatiquement s’ils étaient allumés la dernière fois. *Enregistrer / charger les réglages* exporte tout dans un fichier, skin et arrière-plan compris.

## Fonctionnement du suivi
Pour chaque image de la webcam (MediaPipe Face/Pose/Hand Landmarker, sur GPU avec repli automatique sur le processeur) :
- **Tête :** angles tirés de la matrice de transformation du visage → rejet des valeurs aberrantes (un saut plus grand que tout vrai mouvement de tête doit durer 3 images) → [filtre 1€](https://gery.casiez.net/1euro/) à l’horodatage propre de l’image, avec une petite zone morte de vitesse pour que le bruit de mesure ne rouvre pas le filtre quand vous êtes immobile → à chaque image affichée : adoucissement + limite de vitesse de rotation (60/144 im/s fluides à partir d’un suivi à 30 im/s).
- **Clignements :** le score de clignement du modèle *et* la forme mesurée de l’œil (rapport d’aspect de l’œil) sont combinés, relativement à vos yeux ouverts calibrés, avec deux seuils (hystérésis). Sur des photos de test, le score seul ratait un clin d’œil évident (0,49) que la forme de l’œil montrait clairement (0,10 contre 0,30 ouvert).
- **Bouche (visage) :** ouverture de la mâchoire combinée avec l’écart mesuré des lèvres, qui détecte les petites ouvertures de la parole normale que le score de mâchoire remarque à peine.
- **Synchronisation :** chaque filtre utilise l’instant où la webcam a *capturé* l’image (quand le navigateur le fournit), pas celui où la page l’a traitée : un traitement irrégulier ne se transforme pas en tremblement.
- **Bras :** un bras ne compte que si l’épaule, le coude et le poignet sont fiables *et* dans l’image (le modèle annonce des coudes fiables hors cadre), confirmé sur 2 images. Bras levé (pour saluer), le coude peut dépasser légèrement de l’image tant que l’épaule et le poignet y sont bien. Les images où un os change brusquement de longueur ou où le bras fait un bond invraisemblable sont rejetées *avant* le filtrage : une erreur n’entraîne jamais le lissage. Les mains du Hand Landmarker sont associées aux bras par leur position (l’étiquette gauche/droite ne sert qu’à départager).
- **Page pour OBS :** les poses sont mises en mémoire tampon et rejouées avec un léger retard, interpolées, pour que le mouvement reste régulier même si elles arrivent irrégulièrement ; le tampon s’adapte à la gigue mesurée (~20 ms en local).

Idées empruntées à : XR Animator (filtre 1€, modèles visage/corps/mains séparés, correction des étiquettes de main), Kalidokit (stabilisation du clignement de l’œil caché) et les fiches techniques des modèles MediaPipe.

### Limites connues
- **Un grand sourire en regardant vers le bas peut passer pour un clignement.** Sur une photo de test d’une personne souriant devant un portable, toutes les mesures (score de clignement 0,77, forme de l’œil 0,05, plissement, regard) correspondaient à de vrais yeux fermés. Calibrer ou augmenter le *Seuil de clignement* aide un peu ; aucun réglage ne sépare les deux de façon fiable.
- **De profil (au-delà de ~70°)**, le modèle du visage se dégrade ; l’application garde la dernière bonne pose plutôt que de suivre des mesures fausses.
- **Les doigts** ne sont pas animés (le bras Minecraft n’a pas de doigts) ; la main ne fait que tourner le bras.

## Développement
```
npm install
npm run check          # lint + vérification des types (tsc sur les types JSDoc) + tests unitaires
npm run test:coverage  # tests unitaires avec rapport de couverture
npm run test:browser   # bout en bout dans Chrome sans interface (puppeteer requis : npm i --no-save puppeteer)
node test/browser/smoke.mjs chemin/vers/webcam.y4m   # pareil, avec une vraie vidéo de visage en fausse webcam
```
Les tests unitaires couvrent les filtres, les mesures de clignement et de bouche (avec des valeurs mesurées sur de vraies photos), le filtrage de la tête et des bras (bruit, erreurs, NaN, suivi perdu), l’association des mains, la validation des réglages, l’interpolation des poses pour OBS, l’historique d’annulation, les menus de périphériques, les pannes d’IndexedDB, les horodatages d’images, les traductions et le serveur (adresses malformées, envois simultanés, contrôles d’origine et d’hôte, plages d’octets et cache, relais WebSocket et limites, arrêt propre, port occupé).

Le code est en JavaScript simple avec des types JSDoc ; `npm run typecheck` les vérifie avec TypeScript (`jsconfig.json`), sans étape de compilation.

### Traductions
Les textes de l’interface sont écrits en anglais dans le code, entourés de `T('…')`, et traduits dans `src/i18n-fr.js` (le texte anglais sert de clé). `test/i18n.test.js` échoue si un texte affiché n’a pas de traduction française, si une traduction n’est plus utilisée, ou si les `{paramètres}` diffèrent. Les espaces insécables avant `: ; ? ! »` sont ajoutées automatiquement. Pour ajouter une langue : un fichier `src/i18n-xx.js` sur le même modèle, puis l’ajouter à `LANGUAGES` et `DICTS` dans `src/i18n.js` et au menu de langue dans `src/ui.js`.

## Fichiers
- `src/model.js` : transforme le skin en géométrie de voxels et la rige. La tête est reconstruite pour chaque expression
- `src/faces.js` / `src/editor.js` : visages d’expression et éditeur de pixels
- `src/audio.js` : niveau du micro et ouverture de la bouche (parle/fort)
- `src/tracking.js` : webcam et Face, Pose et Hand Landmarkers de MediaPipe (repli GPU/processeur, reprise)
- `src/filters.js` : filtre 1€, hystérésis, confirmation et autres outils de signal
- `src/face-metrics.js` : rapport d’aspect de l’œil, écart des lèvres, fusion clignement et bouche
- `src/head.js` : pose de la tête, clignements, comportement quand le visage est perdu
- `src/hands.js` : association des mains du Hand Landmarker aux bras
- `src/arms.js` : points du corps → rotations des bras (bras, charnière du coude, torsion de la main) et rotation du corps
- `src/settings.js` / `src/settings-io.js` : valeurs par défaut, validation et migration des réglages ; fichiers d’export/import
- `src/remote.js` : lecture des poses de la page pour OBS (tampon, interpolation)
- `src/hud.js` : ligne d’état, notifications, compteur d’images/s et jauge de la bouche
- `src/i18n.js` / `src/i18n-fr.js` : choix de la langue et textes français
- `src/skin.js` : chargement des skins, conversion des anciens formats, détection des bras fins et skin intégré
- `src/scene.js` : rendu, caméra, arrière-plan et lumières
- `src/background.js` : image/vidéo de fond, enregistrée dans IndexedDB
- `src/idb.js` : le petit stockage IndexedDB utilisé pour l’arrière-plan et le skin
- `src/errors.js`, `src/devices.js`, `src/undo.js`, `src/timing.js` : types d’erreurs partagés, menus caméra/micro, historique d’annulation de l’éditeur, horodatages d’images
- `src/sync.js` : état partagé et lien en direct entre la page de contrôle et les pages pour OBS
- `server.js` : serveur web local ; enregistre l’état partagé dans `data/` et relaie le suivi vers OBS par WebSocket
- `src/ui.js` : le panneau de réglages
- `test/` : tests unitaires et test de bout en bout dans un navigateur sans interface
- `models/*.task` : modèles de suivi du visage, du corps et des mains. Ils ne sont pas dans git ; s’ils manquent, l’application les télécharge chez Google
