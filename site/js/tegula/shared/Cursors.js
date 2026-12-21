/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Cursors.js — curseurs de la zone 3D, par outil actif
 *
 *  PRINCIPE : le curseur dit le GESTE, pas l'identité de l'outil. Lequel est
 *  actif se lit déjà dans la barre d'outils ; le curseur, lui, doit annoncer
 *  ce que le clic va faire.
 *
 *  D'où deux familles seulement :
 *
 *    consulter        → `help`, curseur NATIF (flèche + point d'interrogation)
 *    désigner un point→ la croix, pour la mesure ET pour la création de POI
 *
 *  La croix n'est donc PAS réservée à la mesure : elle ne veut pas dire
 *  « mesurer » mais « désigner un point précis », ce que les deux outils font
 *  également. La création de POI s'en distingue par une pastille, parce qu'elle
 *  ÉCRIT EN BASE là où une mesure est éphémère.
 *
 *  Les curseurs natifs sont préférés partout où ils conviennent : rendus par le
 *  système, ils suivent le thème et la taille choisis par l'utilisateur, et ne
 *  coûtent aucun octet.
 *
 *  Auteur : Olivier Bigot , Tegula
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

/* Le tracé est doublé, une passe noire épaisse puis une passe blanche fine.
   C'est la seule façon de rester lisible sur un relevé photogrammétrique, dont
   le fond va de la pierre claire à l'ombre portée : un curseur d'une seule
   couleur disparaît sur la moitié des modèles.

   Encodé en URI de données, sans fichier externe : la CSP de production
   n'autorise aucune origine tierce, et Vite n'a rien à copier. */
const BRAS = 'M16 3v7M16 22v7M3 16h7M22 16h7';

const CROIX_POI = `<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'>`
    + `<path d='${BRAS}' fill='none' stroke='black' stroke-width='4.5' stroke-linecap='round' opacity='.55'/>`
    + `<path d='${BRAS}' fill='none' stroke='white' stroke-width='2' stroke-linecap='round'/>`
    // Pastille : le marqueur en miniature, qui dit « ceci posera un point ».
    + `<circle cx='25' cy='7' r='5' fill='black' opacity='.55'/>`
    + `<circle cx='25' cy='7' r='4' fill='white'/>`
    + `<circle cx='25' cy='7' r='2' fill='black'/>`
    + `</svg>`;

/* Le point chaud est au CENTRE (16 16) et non en haut à gauche : la croix vise,
   c'est son intersection qui doit tomber sur le point cliqué. Un mot-clé de
   repli suit toujours l'image — un navigateur qui refuse l'URI de données doit
   garder un curseur de désignation, pas retomber sur la flèche. */
const CURSEUR_POI = `url("data:image/svg+xml,${encodeURIComponent(CROIX_POI)}") 16 16, crosshair`;

/**
 * Curseur associé à un outil. Chaîne vide = curseur par défaut de la page.
 *
 * `photo` et `recenter` n'y figurent PAS, volontairement : ils agissent
 * immédiatement sans rien viser dans la scène. Leur donner un curseur de visée
 * annoncerait une désignation qui n'a pas lieu.
 *
 * `lights` est un MODE (glissé : direction de la lumière,
 * molette : intensité). Son geste n'est pas une désignation mais un
 * déplacement : `move`, curseur natif à quatre flèches.
 */
export const CURSEURS_OUTILS = {
    lights:   'move',
    info:     'help',          // natif : flèche + point d'interrogation
    distance: 'crosshair',     // natif : désignation précise, éphémère
    measure:  'crosshair',
    surface:  'crosshair',     // meme geste : designer un point precis
    // Le calage désigne des points précis, exactement comme la mesure, et
    // sans rien écrire dans la scène de l'utilisateur : la croix nue, donc,
    // pas celle du POI qui annonce une écriture en base.
    calage:   'crosshair',
    poi:      CURSEUR_POI,     // désignation précise, mais qui écrit en base
};

/**
 * Curseur de la PAUSE DE MESURE, tant que la barre espace est enfoncée.
 *
 * `grab` et non la croix : pendant la pause le clic ne désigne plus rien, il
 * SAISIT la vue pour la tourner. C'est la doctrine de ce module appliquée à la
 * lettre , le curseur dit le geste , et c'est le seul retour que l'utilisateur
 * ait pendant qu'il manipule, son regard étant sur le modèle et non sur le
 * panneau. Sans lui, une pause serait indiscernable d'un outil en panne.
 *
 * Natif, donc suivant le thème et la taille du système, comme les autres.
 */
export const CURSEUR_PAUSE = 'grab';

/**
 * Applique le curseur de l'outil au canvas.
 *
 * ⚠️ IL N'Y A PLUS DE CURSEUR DE REPLI, et le paramètre a été RETIRÉ plutôt que
 * laissé inerte. Il n'existait que pour le mode BIM, qui posait sa PROPRE croix
 * à l'ouverture du modèle, hors de tout outil : sans repli, revenir à « aucun
 * outil » l'effaçait. Ce mode ne pose plus rien :
 * l'interrogation passe par l'outil « Interroger », qui porte son curseur
 * comme les autres. Un paramètre dormant dont la justification est fausse est
 * pire qu'une absence.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {string} outil
 */
export function appliquerCurseur(canvas, outil) {
    if (!canvas) return;
    canvas.style.cursor = CURSEURS_OUTILS[outil] ?? '';
}
