/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Couches.js , quelle couche de rendu dessine l'image courante
 * ============================================================================
 *
 * Rôle : la règle unique de choix de la couche, lue par la boucle de rendu
 * (`core/CouchesDeRendu.js`), la capture d'écran et la vignette
 * (`rendreAvecPasses`, `captureScene`). Une capture montre ainsi ce que l'écran
 * montre, par construction et non par consigne.
 *
 * La liste `viewer.couches` est construite par `creerCouchesDeRendu`, triée par
 * priorité croissante : la première couche active dessine, les autres non.
 *
 * Dépendances : aucune (fichier lu aussi par les tests unitaires).
 * ==========================================================================*/

/**
 * La couche qui dessine l'image courante, ou null pour le rendu ordinaire.
 *
 * @param {object}  viewer
 * @param {boolean} [onLogo=false]  vrai pendant l'animation de chargement, où
 *                                  aucune couche ne s'applique
 * @returns {?object}
 */
export function coucheActive(viewer, onLogo = false) {
    if (onLogo) return null;
    return (viewer?.couches ?? []).find((couche) => couche?.enabled) ?? null;
}
