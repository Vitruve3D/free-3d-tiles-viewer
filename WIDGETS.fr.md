# Fenêtres et barres d'outils

**[Voir les exemples en ligne](https://demo.tegula.io/widgets.html)** · *[Read this guide in English](WIDGETS.md)*

L'interface du viewer repose sur deux petites bibliothèques JavaScript. Elles
s'emploient dans n'importe quelle page web : aucune dépendance, aucun outil de
construction obligatoire.

| | à quoi elle sert | fichiers |
|---|---|---|
| **Inca window** | des fenêtres : fiche à déplacer, question, onglets, menu, panneaux qui se partagent l'écran | `inca.window.js`, `inca.window.css` |
| **Inca tools** | des barres d'outils posées sur une carte, un dessin ou une vue 3D, où un seul outil est en service à la fois | `inca.tools.js`, `inca.tools.css` |

## Installer

Copier les fichiers voulus depuis [`site/js/widgets/`](site/js/widgets) et
[`site/css/`](site/css), puis les charger :

```html
<link rel="stylesheet" href="inca.window.css">
<link rel="stylesheet" href="inca.tools.css">
<script type="module" src="ma-page.js"></script>
```

`inca.window.css` cite deux fichiers voisins, `../fonts/jost-*.woff2` (la police)
et `images/resize.png` (la poignée) : les copier aussi, ou retirer ces lignes.

La page doit être servie par un serveur web, même local (`npx vite`) : un
navigateur ne charge pas de module JavaScript depuis un fichier ouvert par un
double clic.

## Inca window

```js
import { IncaPopup } from './inca.window.js';

const fenetre = new IncaPopup(document.body, {
    id: 'fiche',
    title: 'Chapelle romane',
    width: '360px',
    draggable: true,
    autoOpen: false,
});
fenetre.setContent('<p>Relevé de 2026.</p>');

document.querySelector('#ouvrir').addEventListener('click', () => fenetre.openPopup());
```

| option | effet |
|---|---|
| `id` | identifiant, unique dans la page |
| `title` | le titre ; sans lui, pas d'en-tête |
| `width`, `height` | taille, en CSS (`'360px'`, `'50%'`) |
| `left`, `top`, `right`, `bottom` | position ; centrée par défaut |
| `autoOpen` | `true` par défaut : s'ouvre dès sa création |
| `draggable`, `resizable` | se déplace, s'étire |
| `modal` | assombrit la page et garde le clavier dans la fenêtre |
| `closeOnEscape`, `closeOnOverlayClick` | se ferme par Échap (oui par défaut), par un clic à côté (non par défaut) |
| `displayFooter`, `buttons` | un pied de fenêtre, et ses boutons : `[{ text, onClick }]` |
| `tabs` | des onglets : `[{ label, content }]` |
| `template` | l'adresse d'un fichier HTML à charger comme contenu |
| `anchorTo`, `anchorPosition` | s'accroche à un élément, comme un menu |
| `layout` | se place dans une disposition de panneaux |
| `animation` | `'fade'`, `'zoom'` ou `'slide-down'` |
| `onOpen`, `onClose`, `onContentLoad` | fonctions appelées à l'ouverture, à la fermeture, quand `template` est chargé |

| méthode | effet |
|---|---|
| `openPopup()`, `closePopup()`, `isOpen()` | ouvrir, fermer, savoir |
| `setTitle(texte)`, `setContent(html ou élément)`, `getContent()` | le titre et le contenu |
| `switchTab(numéro)` | montrer un onglet, à partir de 0 |
| `destroy()` | retirer la fenêtre pour de bon |
| `IncaPopup.getById(id)` | retrouver une fenêtre |

**Des panneaux.** Avec `layout`, chaque bord vaut un nombre de pixels, un
pourcentage, ou le bord d'une autre fenêtre : `{ ref: 'liste', edge: 'right' }`.
Quand on étire la première, la seconde suit. Après un changement de taille de
l'élément qui les contient, appeler
`LayoutManager.forContainer(element).relayout()`.

⚠️ Du texte venu d'un visiteur ne se donne jamais à `setContent` en HTML :
construire un élément et y écrire par `textContent`.

Référence complète : l'en-tête de
[`inca.window.js`](site/js/widgets/inca.window.js).

## Inca tools

```js
import { IncaToolbar, IncaTool } from './inca.tools.js';

const barre = new IncaToolbar({ container: document.querySelector('#carte') });

// Un outil : il se met en service et arrête les autres.
new IncaTool({
    container: barre.getToolbar(),
    type: 'tool',
    name: 'mesurer',
    tooltip: 'Mesurer',
    svg: '<svg viewBox="0 0 24 24">…</svg>',
});

// Un bouton : il agit, sans rien mettre en service.
new IncaTool({
    container: barre.getToolbar(),
    type: 'button',
    name: 'photo',
    tooltip: 'Prendre une photo',
    svg: '<svg viewBox="0 0 24 24">…</svg>',
    action: () => prendreUnePhoto(),
});

barre.getToolManager().on('toolChange', (nom) => console.log('Outil :', nom));
```

⚠️ Sans `type: 'tool'`, un bouton n'est jamais mis en service.

L'élément qui reçoit la barre doit être positionné (`position: relative`).

| option d'un bouton | effet |
|---|---|
| `type` | `'tool'` ou `'button'` |
| `name` | le nom que reçoit votre programme |
| `tooltip`, `svg` | l'infobulle et l'icône |
| `action` | fonction appelée à chaque clic |
| `group`, `groupLabel` | range le bouton dans un groupe |
| `bascule` | `false` : recliquer l'outil ne l'arrête pas (utile quand il a sa propre fenêtre) |

| méthode | effet |
|---|---|
| `barre.setActiveTool(nom)`, `barre.clearActiveTool()` | mettre un outil en service, tout arrêter |
| `barre.getToolManager().getActiveTool()` | l'outil en service, ou `'none'` |
| `barre.disable()`, `barre.enable()` | griser la barre, la rendre |
| `outil.setDisabled(true, raison)` | griser un bouton ; la raison devient son infobulle |
| `barre.dispose()` | retirer la barre |

`layout: 'horizontal'` couche la barre ; `top`, `right`, `bottom` et `left` la
placent. Référence complète : l'en-tête de
[`inca.tools.js`](site/js/widgets/inca.tools.js).

## Les couleurs

Les fenêtres reçoivent leurs couleurs par des options : `themeHeaders`,
`themeHeadersFontColor`, `themeContentBackground`, `themeContentFontColor`,
`themeFontFamily`, `borderRadius`. Les réunir dans un objet partagé évite de les
répéter : voir [`apparence.js`](site/js/libre/exemples/apparence.js).

Les barres d'outils lisent des variables de la feuille de style :

```css
:root {
    --tool-bg: #242a32;
    --tool-border: #353d48;
    --tool-active-bg: rgba(240, 137, 76, .16);
    --tool-active-text: #f0894c;
    --comp-soft: #2e353f;      /* au survol */
    --panel-text: #e9ebe6;     /* les icônes */
    --panel-border: transparent;
}
```

## Les exemples

Avec `npm run dev`, ouvrir `/widgets.html`. Chaque exemple est un fichier court
de [`site/js/libre/exemples/`](site/js/libre/exemples), dont la page montre le
code.

## Licence

Mozilla Public License 2.0, comme le reste du dépôt.
