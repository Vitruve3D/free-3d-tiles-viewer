/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Clavier.js , les deux règles clavier partagées du viewer
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle
 *    1. dire si l'utilisateur est en train de SAISIR du texte, auquel cas aucun
 *       raccourci du viewer ne doit se déclencher ;
 *    2. traiter l'appui sur la barre espace qui SUSPEND un outil le temps de
 *       tourner la vue (pointage d'une mesure, outil « lumière »).
 *
 *  Appelants
 *    `core/InteractionManager.js` (raccourcis et pause de mesure),
 *    `tools/LightDrag.js` (pause de l'outil « lumière »),
 *    `tools/ControlsInterieur.js` (déplacement au clavier).
 *
 *  ⚠️ Ces fonctions ne posent aucun écouteur et ne gardent aucun état : chaque
 *     outil choisit sa phase d'écoute (capture ou remontée), range son propre
 *     état de pause et traite lui-même le relâchement.
 * ============================================================================
 */

/**
 * Vrai quand le focus est dans un champ de saisie : taper « s » dans un
 * formulaire de point d'intérêt ne doit pas faire reculer la caméra.
 *
 * ⚠️ Les BOUTONS n'en font pas partie : un raccourci reste actif quand le focus
 *    est sur un bouton de la barre d'outils.
 */
export function saisieEnCours() {
    const actif = document.activeElement;
    const balise = actif?.tagName?.toLowerCase();
    return balise === 'input' || balise === 'textarea' || balise === 'select'
        || actif?.isContentEditable === true;
}

/**
 * Appui sur la barre espace qui met un outil en pause.
 *
 * @param {KeyboardEvent} event      l'événement `keydown`
 * @param {() => boolean} permise    l'outil peut-il être suspendu maintenant ?
 *                                   (lu seulement pour la barre espace)
 * @param {() => void}    suspendre  met l'outil en pause
 * @returns {boolean} vrai si l'appui a été pris en charge
 *
 * ⚠️ L'ORDRE EST ESSENTIEL. `preventDefault` vient d'abord : après un clic sur
 *    le bouton d'un outil, le focus y reste et Espace l'activerait, ce qui
 *    désarmerait l'outil au lieu de le suspendre. La répétition est absorbée
 *    ensuite : un appui maintenu émet des `keydown` en rafale, qu'il faut
 *    continuer d'empêcher de faire défiler la page sans reposer l'état.
 *
 * ⚠️ Quand la pause n'est pas permise, on sort AVANT `preventDefault`, pour ne
 *    rien empêcher qu'on ne traite pas.
 */
export function appuiPauseEspace(event, permise, suspendre) {
    if (event.code !== 'Space' || !permise()) return false;
    event.preventDefault();
    if (!event.repeat) suspendre();
    return true;
}
