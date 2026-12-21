/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * libre/textesWidgets.js , les textes de la page d'exemples (site/widgets.html)
 *
 * `widgets.*` : la page. `ex.<exemple>.*` : le nom, l'explication et les textes
 * de chaque exemple (js/libre/exemples/). Les mêmes clés dans les deux langues
 * (tests/coherence/paquet_libre.test.mjs).
 *
 * ⚠️ Les textes `…contenu` sont du HTML, posés par les widgets.
 */
export const TEXTES_WIDGETS = {
    fr: {
        'widgets.titre': 'Fenêtres et barres d\'outils',
        'widgets.intro': 'Deux petites bibliothèques JavaScript servent d\'interface au viewer. Elles s\'emploient dans n\'importe quelle page web, sans rien d\'autre à installer. Chaque exemple ci-dessous fonctionne, avec son code à côté.',
        'widgets.retour': 'Retour au viewer',
        'widgets.guide': 'Guide complet',
        'widgets.fenetre': 'Inca window : des fenêtres',
        'widgets.fenetre.role': 'Ouvrir, par-dessus une page, une fenêtre que l\'on déplace, redimensionne et referme : une fiche, une question, un menu, ou des panneaux qui se partagent l\'écran.',
        'widgets.outils': 'Inca tools : des barres d\'outils',
        'widgets.outils.role': 'Poser des boutons sur une carte, un dessin ou une vue 3D. Un seul outil est en service à la fois, et votre programme sait lequel.',
        'widgets.couleurs': 'Les couleurs',
        'widgets.couleurs.aide': 'Les fenêtres reçoivent leurs couleurs par des options, réunies ici dans apparence.js. Les barres d\'outils les lisent dans des variables de votre feuille de style : --tool-bg, --tool-border, --tool-active-bg, --tool-active-text, --comp-soft et --panel-text.',
        'widgets.zone': 'Dans le code, « zone » est l\'élément de votre page où se trouve l\'exemple, avec son bouton.',
        'widgets.licence': 'Code libre, Mozilla Public License 2.0.',
        'widgets.copier': 'Copier',
        'widgets.copie': 'Copié',

        'ex.simple.nom': 'Une fenêtre à déplacer',
        'ex.simple.aide': 'On la déplace par son titre et on l\'agrandit par ses bords.',
        'ex.simple.bouton': 'Ouvrir la fenêtre',
        'ex.simple.titre': 'Chapelle romane',
        'ex.simple.contenu': '<p>Relevé de 2026, 12 millions de triangles.</p><p>Le contenu est du HTML ordinaire.</p>',

        'ex.modale.nom': 'Une question',
        'ex.modale.aide': 'Le reste de la page s\'assombrit jusqu\'à la réponse. Échap ou un clic à côté referme sans répondre.',
        'ex.modale.bouton': 'Poser la question',
        'ex.modale.titre': 'Archiver ce relevé ?',
        'ex.modale.contenu': '<p>Il quittera la liste, sans être supprimé.</p>',
        'ex.modale.garder': 'Garder',
        'ex.modale.archiver': 'Archiver',
        'ex.modale.garde': 'Réponse : garder',
        'ex.modale.archive': 'Réponse : archiver',

        'ex.onglets.nom': 'Des onglets',
        'ex.onglets.aide': 'Chaque onglet a son contenu, donné à la création.',
        'ex.onglets.bouton': 'Ouvrir la fiche',
        'ex.onglets.titre': 'Fiche du relevé',
        'ex.onglets.a': 'Lieu',
        'ex.onglets.a.contenu': '<p>Vallée de la Dordogne.</p>',
        'ex.onglets.b': 'Mesures',
        'ex.onglets.b.contenu': '<p>18 m de long, 9 m de haut.</p>',
        'ex.onglets.c': 'Photos',
        'ex.onglets.c.contenu': '<p>840 photos.</p>',

        'ex.menu.nom': 'Un menu sous un bouton',
        'ex.menu.aide': 'La fenêtre s\'accroche au bouton et le suit quand la page défile.',
        'ex.menu.bouton': 'Exporter',
        'ex.menu.contenu': '<button type="button">Image PNG</button><button type="button">Document PDF</button><button type="button">Modèle 3D</button>',

        'ex.panneaux.nom': 'Des panneaux côte à côte',
        'ex.panneaux.aide': 'Tirez le bord entre les deux : le panneau de droite est défini par le bord du gauche, il suit.',
        'ex.panneaux.liste': 'Liste',
        'ex.panneaux.liste.contenu': '<p>Chapelle</p><p>Moulin</p><p>Pont</p>',
        'ex.panneaux.fiche': 'Fiche',
        'ex.panneaux.fiche.contenu': '<p>Chapelle romane, relevé de 2026.</p>',

        'ex.barre.nom': 'Des outils et une action',
        'ex.barre.aide': 'Mesurer et annoter s\'excluent ; recliquer un outil l\'arrête. La photo agit sans changer d\'outil.',
        'ex.barre.mesurer': 'Mesurer',
        'ex.barre.annoter': 'Annoter',
        'ex.barre.photo': 'Prendre une photo',
        'ex.barre.photoPrise': 'Photo prise',
        'ex.barre.aucun': 'Aucun outil',

        'ex.groupes.nom': 'Une barre rangée en groupes',
        'ex.groupes.aide': 'Le bouton de partage est grisé ; son infobulle dit pourquoi.',
        'ex.groupes.vue': 'Vue',
        'ex.groupes.plus': 'Rapprocher',
        'ex.groupes.moins': 'Éloigner',
        'ex.groupes.sortie': 'Sortie',
        'ex.groupes.partager': 'Partager',
        'ex.groupes.raison': 'Ce relevé est privé',

        'ex.duo.nom': 'Les deux ensemble',
        'ex.duo.aide': 'L\'outil ouvre sa fenêtre ; fermer la fenêtre arrête l\'outil.',
        'ex.duo.titre': 'Mesurer',
        'ex.duo.contenu': '<p>Cliquez deux points du modèle.</p>',
    },
    en: {
        'widgets.titre': 'Windows and toolbars',
        'widgets.intro': 'Two small JavaScript libraries provide the interface of the viewer. They work in any web page, with nothing else to install. Every example below is live, with its code beside it.',
        'widgets.retour': 'Back to the viewer',
        'widgets.guide': 'Full guide',
        'widgets.fenetre': 'Inca window: windows',
        'widgets.fenetre.role': 'Open, on top of a page, a window that people move, resize and close: a record, a question, a menu, or panels that share the screen.',
        'widgets.outils': 'Inca tools: toolbars',
        'widgets.outils.role': 'Put buttons on a map, a drawing or a 3D view. Only one tool is in use at a time, and your program knows which one.',
        'widgets.couleurs': 'Colours',
        'widgets.couleurs.aide': 'Windows take their colours from options, gathered here in apparence.js. Toolbars read them from variables in your style sheet: --tool-bg, --tool-border, --tool-active-bg, --tool-active-text, --comp-soft and --panel-text.',
        'widgets.zone': 'In the code, "zone" is the element of your page that holds the example, with its button.',
        'widgets.licence': 'Open code, Mozilla Public License 2.0.',
        'widgets.copier': 'Copy',
        'widgets.copie': 'Copied',

        'ex.simple.nom': 'A window you can move',
        'ex.simple.aide': 'Move it by its title and resize it by its edges.',
        'ex.simple.bouton': 'Open the window',
        'ex.simple.titre': 'Romanesque chapel',
        'ex.simple.contenu': '<p>Surveyed in 2026, 12 million triangles.</p><p>The content is ordinary HTML.</p>',

        'ex.modale.nom': 'A question',
        'ex.modale.aide': 'The rest of the page darkens until the answer. Escape or a click outside closes it without answering.',
        'ex.modale.bouton': 'Ask the question',
        'ex.modale.titre': 'Archive this survey?',
        'ex.modale.contenu': '<p>It will leave the list without being deleted.</p>',
        'ex.modale.garder': 'Keep',
        'ex.modale.archiver': 'Archive',
        'ex.modale.garde': 'Answer: keep',
        'ex.modale.archive': 'Answer: archive',

        'ex.onglets.nom': 'Tabs',
        'ex.onglets.aide': 'Each tab has its own content, given at creation.',
        'ex.onglets.bouton': 'Open the record',
        'ex.onglets.titre': 'Survey record',
        'ex.onglets.a': 'Place',
        'ex.onglets.a.contenu': '<p>Dordogne valley.</p>',
        'ex.onglets.b': 'Sizes',
        'ex.onglets.b.contenu': '<p>18 m long, 9 m high.</p>',
        'ex.onglets.c': 'Photos',
        'ex.onglets.c.contenu': '<p>840 photos.</p>',

        'ex.menu.nom': 'A menu under a button',
        'ex.menu.aide': 'The window attaches to the button and follows it when the page scrolls.',
        'ex.menu.bouton': 'Export',
        'ex.menu.contenu': '<button type="button">PNG image</button><button type="button">PDF document</button><button type="button">3D model</button>',

        'ex.panneaux.nom': 'Panels side by side',
        'ex.panneaux.aide': 'Drag the edge between them: the right panel is defined by the edge of the left one, so it follows.',
        'ex.panneaux.liste': 'List',
        'ex.panneaux.liste.contenu': '<p>Chapel</p><p>Mill</p><p>Bridge</p>',
        'ex.panneaux.fiche': 'Record',
        'ex.panneaux.fiche.contenu': '<p>Romanesque chapel, surveyed in 2026.</p>',

        'ex.barre.nom': 'Tools and an action',
        'ex.barre.aide': 'Measure and annotate exclude each other; clicking a tool again stops it. The photo button acts without changing the tool.',
        'ex.barre.mesurer': 'Measure',
        'ex.barre.annoter': 'Annotate',
        'ex.barre.photo': 'Take a photo',
        'ex.barre.photoPrise': 'Photo taken',
        'ex.barre.aucun': 'No tool',

        'ex.groupes.nom': 'A bar arranged in groups',
        'ex.groupes.aide': 'The share button is greyed out; its tooltip says why.',
        'ex.groupes.vue': 'View',
        'ex.groupes.plus': 'Zoom in',
        'ex.groupes.moins': 'Zoom out',
        'ex.groupes.sortie': 'Output',
        'ex.groupes.partager': 'Share',
        'ex.groupes.raison': 'This survey is private',

        'ex.duo.nom': 'Both together',
        'ex.duo.aide': 'The tool opens its window; closing the window stops the tool.',
        'ex.duo.titre': 'Measure',
        'ex.duo.contenu': '<p>Click two points on the model.</p>',
    },
};
