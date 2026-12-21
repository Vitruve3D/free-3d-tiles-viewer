/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  NavigationConfisquee.js , un outil confisque-t-il les gestes de navigation ?
 * ============================================================================
 *
 * Rôle : une seule règle pour dire si la vue doit rester immobile pendant qu'un
 * outil pointe (pivot au double clic, pivot posé en début de glissé, recentrage
 * après une translation). Lue par `InteractionManager` et `NavLisse`.
 *
 * Dépendances : le viewer en argument. Lit à l'exécution l'état du calage, de la
 * mesure et de l'outil armé ; ces lectures sont des couplages du cœur vers les
 * modules, à faire passer par l'arbitre de gestes (voir
 * docs/chantiers/ARCHITECTURE_SEPARATION_COEUR.md, section 5.4).
 *
 * ==========================================================================*/

/**
 * Un outil confisque-t-il les gestes de navigation en ce moment ?
 *
 * Vrai pendant le calage, et quand un outil de la barre est armé (mesure, POI,
 * interrogation) : son clic est un pointage, la vue ne doit pas bouger en plus
 * , pas de pivot au double clic, pas de pivot posé sur la surface au début
 * d'un glissé, pas de recentrage après une translation.
 *
 * ⚠️ LA PAUSE D'UNE MESURE (barre espace maintenue) REND LA NAVIGATION : elle
 * vaut pour tous les outils de mesure, et c'est ICI qu'elle se décide, une
 * seule fois. Trois gestes la consultaient chacun à sa façon, et deux
 * l'ignoraient.
 */
export function navigationConfisquee(viewer) {
    if (viewer?.calageManager?.actif) return true;
    if (viewer?.eventManager?.measureManager?.enPause) return false;
    const outil = viewer?.toolManager?.getActiveTool?.();
    return !!outil && outil !== 'none';
}
