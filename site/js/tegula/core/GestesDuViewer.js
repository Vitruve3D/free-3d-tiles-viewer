/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  GestesDuViewer.js , les consommateurs de gestes du cœur
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : inscrit sur l'arbitre d'`InteractionManager` (`im.gestes`, voir
 *  `ArbitreGestes.js`) les gestes du cœur : la boussole (priorité 20) et les
 *  raccourcis de navigation (70).
 *
 *  Les modules y ajoutent les leurs par `ExtensionsInteraction.js`, chacun avec
 *  sa priorité : c'est elle, et non l'ordre d'inscription, qui fixe la suite
 *  des étapes.
 *
 *  Dépendances : tools/Recenter.js.
 * ==========================================================================*/

import { recenterOnModel } from '../tools/Recenter.js';

/**
 * Inscrit les consommateurs de gestes du cœur : boussole ; et pour le clavier,
 * déverrouillage du pivot et recentrage.
 *
 * @param {object} im  l'`InteractionManager`
 */
export function inscrireLesGestesDuViewer(im) {
    im.gestes.inscrire({
        nom: 'boussole',
        priorite: 20,
        clic: () => {
            if (!im.compass) return false;
            if (!im.compass.isCompassClicked(im.mouse, im.compass.cameraOrtho)) return false;
            console.log("🧭 Clic sur le compas détecté");
            im.compass.pulse?.();
            im.reorientCameraNorthZ();
            return true;
        },
    });

    im.gestes.inscrire({
        nom: 'navigation',
        priorite: 70,
        touche: (event) => toucheDeNavigation(im, event),
    });
}

/**
 * Raccourcis de navigation : R (déverrouille le pivot occulté), H (recentre).
 *
 * @returns {boolean} vrai si la touche est prise
 */
function toucheDeNavigation(im, event) {
    const touche = event.key.toLowerCase();

    if (touche === "r") { im._unlockPivotIfOccluded(2.0); return true; }

    // H comme Home : recadre la vue sur le modèle en gardant l'angle courant.
    // Double du bouton "Recentrer" de la barre d'outils, utile quand on a
    // dérivé dans le fond cartographique, qui n'a aucun bord.
    if (touche === "h") {
        event.preventDefault();
        recenterOnModel(im.tegula3d);
        return true;
    }
    return false;
}

