/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/pageWidgets.js , la page d'exemples des widgets (site/widgets.html)
 * ============================================================================
 *
 *  Rôle : pour chaque exemple, poser une zone d'essai, y lancer l'exemple et
 *  montrer son code à côté. Un exemple est un fichier de js/libre/exemples/
 *  exportant `essayer(zone)` ; il est importé deux fois, comme programme et
 *  comme texte (`?raw`), pour que le code lu soit celui qui tourne.
 *
 *  Ajouter un exemple : son fichier, ses textes (textesWidgets.js), une ligne
 *  dans `EXEMPLES`, et son nom dans la liste de vite.libre.config.js.
 *
 *  Dépendances : js/widgets/, libre/{textes,textesWidgets,codeAffiche}.js,
 *  gabarit `#gabarit-exemple` de widgets.html, css/libre.css, css/widgets.css.
 * ==========================================================================*/

import { LANGUE, ajouterTextes, brancherLesTextes, texte, traduireFragment } from './textes.js';
import { TEXTES_WIDGETS } from './textesWidgets.js';
import { codeAffiche } from './codeAffiche.js';

import * as fenetreSimple from './exemples/fenetreSimple.js';
import * as fenetreModale from './exemples/fenetreModale.js';
import * as fenetreOnglets from './exemples/fenetreOnglets.js';
import * as menuAncre from './exemples/menuAncre.js';
import * as panneaux from './exemples/panneaux.js';
import * as barreOutils from './exemples/barreOutils.js';
import * as barreGroupes from './exemples/barreGroupes.js';
import * as outilEtFenetre from './exemples/outilEtFenetre.js';

import sourceSimple from './exemples/fenetreSimple.js?raw';
import sourceModale from './exemples/fenetreModale.js?raw';
import sourceOnglets from './exemples/fenetreOnglets.js?raw';
import sourceMenu from './exemples/menuAncre.js?raw';
import sourcePanneaux from './exemples/panneaux.js?raw';
import sourceBarre from './exemples/barreOutils.js?raw';
import sourceGroupes from './exemples/barreGroupes.js?raw';
import sourceDuo from './exemples/outilEtFenetre.js?raw';
import sourceApparence from './exemples/apparence.js?raw';

/** Durée d'affichage de « Copié », en millisecondes. */
const DUREE_COPIE = 1600;

/**
 * Les exemples, dans l'ordre de la page.
 *   liste  : l'élément de widgets.html qui les reçoit ;
 *   cle    : préfixe de ses textes (`ex.<cle>.nom`, `ex.<cle>.aide`) ;
 *   bouton : la zone porte un bouton (texte `ex.<cle>.bouton`) ;
 *   sortie : la zone porte une ligne où l'exemple écrit.
 */
const EXEMPLES = [
    { liste: 'exemples-fenetre', cle: 'simple', module: fenetreSimple, source: sourceSimple, bouton: true },
    { liste: 'exemples-fenetre', cle: 'modale', module: fenetreModale, source: sourceModale, bouton: true, sortie: true },
    { liste: 'exemples-fenetre', cle: 'onglets', module: fenetreOnglets, source: sourceOnglets, bouton: true },
    { liste: 'exemples-fenetre', cle: 'menu', module: menuAncre, source: sourceMenu, bouton: true, sortie: true },
    { liste: 'exemples-fenetre', cle: 'panneaux', module: panneaux, source: sourcePanneaux },
    { liste: 'exemples-outils', cle: 'barre', module: barreOutils, source: sourceBarre, sortie: true },
    { liste: 'exemples-outils', cle: 'groupes', module: barreGroupes, source: sourceGroupes, sortie: true },
    { liste: 'exemples-outils', cle: 'duo', module: outilEtFenetre, source: sourceDuo },
];

/** Écrit un code dans un élément `.code` et branche son bouton de copie. */
function montrerLeCode(bloc, source) {
    const code = codeAffiche(source, texte);
    bloc.querySelector('code').textContent = code;

    const bouton = bloc.querySelector('.copier');
    bouton.addEventListener('click', async () => {
        await navigator.clipboard.writeText(code);
        bouton.textContent = texte('widgets.copie');
        setTimeout(() => { bouton.textContent = texte('widgets.copier'); }, DUREE_COPIE);
    });
}

/** Pose un exemple dans la page et le lance. */
function poserExemple({ liste, cle, module, source, bouton, sortie }) {
    const gabarit = document.getElementById('gabarit-exemple').content.cloneNode(true);
    const article = traduireFragment(gabarit).querySelector('article');
    article.id = `ex-${cle}`;
    article.querySelector('h3').textContent = texte(`ex.${cle}.nom`);
    article.querySelector('.exemple-aide').textContent = texte(`ex.${cle}.aide`);

    // 1. La zone d'essai, avec seulement ce que l'exemple emploie.
    const zone = article.querySelector('.zone');
    if (bouton) zone.querySelector('button').textContent = texte(`ex.${cle}.bouton`);
    else zone.querySelector('button').remove();
    if (!sortie) zone.querySelector('output').remove();

    // 2. Le code.
    montrerLeCode(article.querySelector('.code'), source);

    // 3. ⚠️ Dans le document AVANT de lancer : un exemple mesure sa zone.
    document.getElementById(liste).append(article);
    module.essayer(zone);
}

ajouterTextes(TEXTES_WIDGETS);
brancherLesTextes();
document.title = texte('widgets.titre');

EXEMPLES.forEach(poserExemple);
montrerLeCode(document.querySelector('#couleurs .code'), sourceApparence);

// Le guide existe en deux langues ; la page cite la version anglaise par défaut.
if (LANGUE === 'fr') {
    const guide = document.getElementById('guide');
    guide.href = guide.href.replace('WIDGETS.md', 'WIDGETS.fr.md');
}

// La page se recharge dans l'autre langue.
document.getElementById('langue').addEventListener('click', () => {
    location.search = `?lang=${LANGUE === 'fr' ? 'en' : 'fr'}`;
});
