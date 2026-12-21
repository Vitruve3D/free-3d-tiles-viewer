# Free 3D Tiles Viewer

**[Essayer la démonstration en ligne](https://demo.tegula.io)** · *[Read this guide in English](README.md)*

Un viewer web pour les modèles 3D massifs : **3D Tiles** (1.0 et 1.1), fichiers
**GLB PBR** et nuages de points **COPC**, en WebGPU avec repli sur WebGL. Il décide en continu quelles tuiles
charger et dessiner, selon la vue, la machine et la fluidité mesurée.

C'est le cœur libre de [Tegula](https://tegula.io), un service d'hébergement de
relevés 3D.

## Installer

Il faut [Node.js](https://nodejs.org) 20 ou plus récent, et un navigateur récent.

```sh
git clone https://github.com/Vitruve3D/free-3d-tiles-viewer.git
cd free-3d-tiles-viewer
npm install
npm run dev
```

La page de démonstration s'ouvre dans le navigateur. La colonne de gauche liste
des modèles lus directement chez leurs éditeurs ; la vue occupe le reste.

## Ouvrir son propre modèle

**À la souris** : choisir *Ouvrir une adresse…*, coller l'adresse d'un fichier
`tileset.json`, `.glb` ou `.copc.laz`, et indiquer comment le modèle est situé.

**Par un lien**, qui se partage :

```
libre.html?tileset=<adresse>&georef=none
```

| paramètre | valeurs | sens |
|---|---|---|
| `tileset` | une adresse | un `tileset.json`, un fichier `.glb` seul ou un nuage `.copc.laz` |
| `georef` | `none`, `local`, `global` | un objet ; un site en repère local ; un modèle placé sur le globe |
| `type` | `mesh`, `pointCloud`, `bim` | facultatif |
| `pbr` | `1`, `0` | facultatif : le modèle porte des matières physiques |
| `renderer` | `webgl` | facultatif : WebGL au lieu de WebGPU |
| `lang` | `fr`, `en` | facultatif |

**Avec un fichier de son ordinateur** : le ranger dans `site/public/models/` et
donner son adresse, par exemple `tileset=/models/eglise/tileset.json`. Une page
web ne peut pas lire un chemin comme `C:\modeles\…`.

### Se déplacer

| geste | souris | doigts |
|---|---|---|
| tourner | glisser | un doigt |
| déplacer | glisser, bouton droit | deux doigts |
| zoomer | molette | pincer |

Un objet (`georef=none`) tourne librement ; un site garde son horizon droit.

## Mettre le viewer dans sa propre page

[`site/minimal.html`](site/minimal.html) est un exemple complet, d'une trentaine
de lignes. Avec `npm run dev`, ouvrir `/minimal.html`. L'essentiel :

```html
<div id="viewer" style="position: relative; width: 100%; height: 600px"></div>
<style>.tg-info-panel { display: none; }</style>

<script type="module">
  import { TegulaViewer } from './js/tegula/TegulaViewer.js';
  import { creerRendererWebGPU } from './js/tegula/core/RendererWebGPU.js';

  // `null` laisse le viewer employer WebGL quand WebGPU manque.
  const renderer = await creerRendererWebGPU('webgpu').catch(() => null);

  const viewer = new TegulaViewer(document.getElementById('viewer'));
  const moteur = viewer.charger(
    { source: 'https://exemple.org/eglise/tileset.json', georef: 'local' },
    { renderer, userFeatures: [] },
  );

  moteur.on('modelReady', () => console.log('Modèle à l\'écran'));
  moteur.on('modelLoadFailed', () => console.error('Le modèle ne s\'ouvre pas'));
</script>
```

| nom | rôle |
|---|---|
| `new TegulaViewer(element)` | un viewer pour un élément, qui doit avoir une taille |
| `viewer.charger(modele, options)` | ouvre un modèle et rend le moteur ; un nouvel appel remplace le modèle |
| `viewer.moteur` | le moteur en cours, ou `null` |
| `viewer.dispose()` | ferme tout et libère la mémoire graphique |

### Décrire le modèle

| clé | obligatoire | contenu |
|---|---|---|
| `source` | oui | adresse du `tileset.json`, du `.glb` ou du `.copc.laz` |
| `georef` | oui | `'none'`, `'local'` ou `'global'` |
| `type` | | `'mesh'`, `'pointCloud'` ou `'bim'` |
| `pbr` | | `true` ou `false` ; un `.glb` seul est reconnu automatiquement |
| `fond` | | couleur de fond, par exemple `0x1f3640` |
| `camera` | | vue d'ouverture |
| `eclairage` | | lumières et exposition |
| `boussole` | | `true` montre la boussole, sur un modèle géoréférencé |

`camera` et `eclairage` sont illustrés dans
[`site/js/libre/jeuxDeDonnees.js`](site/js/libre/jeuxDeDonnees.js).

### Options

| clé | contenu |
|---|---|
| `renderer` | le moteur WebGPU préparé ; passer le même pour tous les modèles |
| `userFeatures` | `[]` ne montre aucun panneau ; `['panel_settings']` montre les réglages, qui demandent les styles de `site/css/libre.css` |

## Reprendre les fenêtres et les barres d'outils

Les fenêtres et les boutons de la démonstration viennent de deux petites
bibliothèques, utilisables sans le viewer dans n'importe quelle page :
**[le guide](WIDGETS.fr.md)** et
**[les exemples à essayer](https://demo.tegula.io/widgets.html)**.

## Publier sa page

```sh
npm run build
```

`dist/` contient alors des fichiers statiques que tout serveur web sait
délivrer : ni base de données, ni programme sur le serveur. Placer son contenu
**à la racine** d'un domaine ou d'un sous-domaine : les décodeurs et les
environnements lumineux sont lus à `/libs/` et `/hdri/`.

Le serveur qui délivre les **modèles** doit :

- autoriser les requêtes venues du domaine de la page (CORS), s'il est différent ;
- accepter les requêtes partielles (`Range`) : de préférence pour les `.glb`,
  obligatoirement pour les `.copc.laz` ;
- être en HTTPS : les navigateurs n'activent WebGPU que sur une page sécurisée
  (ou sur `localhost`).

## Préparer un modèle qui s'affiche bien

Le viewer montre ce qu'on lui donne. Pour un résultat rapide et net :

- 3D Tiles 1.1 avec des contenus `.glb`, compressés en `EXT_meshopt_compression`
  et `KHR_mesh_quantization` (Draco est lu aussi) ;
- des textures en **KTX2** (`KHR_texture_basisu`) plutôt qu'en JPEG ou PNG, qui
  occupent plusieurs fois plus de mémoire graphique ;
- un `geometricError` proche de **la taille de la tuile divisée par 16**, divisé
  par deux à chaque niveau. Certains exports déclarent des erreurs bien plus
  petites, et le modèle ne s'affine alors que de très près.

Un `.glb` seul n'a pas de niveaux de détail : il est téléchargé et dessiné entier.

Un nuage **COPC** (`.copc.laz`) est lu directement, par morceaux, chez celui qui
le publie : seuls les points utiles à la vue sont téléchargés. Avec
`georef=global`, il est posé sur le globe d'après la projection inscrite dans le
fichier. Il est affiché dans ses couleurs s'il en porte, sinon selon la classe de
ses points (sol, végétation, bâtiment, eau…). Les dalles du LiDAR HD de l'IGN
s'ouvrent ainsi par leur adresse, une à la fois.

## En cas de problème

| ce qu'on voit | cause probable |
|---|---|
| « Le modèle ne peut pas être ouvert » | adresse fausse, ou serveur qui refuse les autres origines (CORS) : la console du navigateur le dit |
| une vue vide | l'élément n'a pas de hauteur, ou `georef` ne correspond pas au modèle |
| le modèle reste grossier | ses `geometricError` sont trop petits (voir ci-dessus) |
| une vue figée ou noire | essayer `renderer=webgl`, et mettre à jour le pilote graphique |

## Licence et nom

Le code est distribué sous **Mozilla Public License 2.0** (`LICENSE`) : il peut
entrer dans un produit commercial ; si ce produit est distribué, le code source
de ces fichiers, modifications comprises, doit être mis à disposition. Les composants de tiers sont listés dans `NOTICE`. Les
modèles de la démonstration appartiennent à leurs éditeurs, chacun sous ses
propres conditions.

La licence ne donne aucun droit sur le nom et le logo **Tegula**, marque de
Vitruve 3D : un projet dérivé ne peut pas se présenter sous ce nom. Des classes
comme `TegulaViewer` le portent pour indiquer l'origine du code.
