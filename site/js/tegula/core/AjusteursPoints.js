/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  AjusteursPoints.js , ce que les modules posent sur le matériau des points
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : le registre des AJUSTEURS du matériau partagé des nuages de points.
 *  Un module y inscrit une fonction qui pose son état sur ce matériau (le
 *  mélange additif des Rayons X, `modules/rayons-x.js`) ; le gestionnaire des
 *  nuages les passe toutes à la création du matériau.
 *
 *  ⚠️ UN REGISTRE ET NON UNE LISTE SUR LE GESTIONNAIRE : celui-ci naît à la
 *  détection d'un nuage, bien après l'installation des modules sur le moteur.
 *
 *  ⚠️ L'AJUSTEUR EST PASSÉ À CHAQUE CRÉATION, que son mode soit allumé ou non :
 *  il pose alors l'état ordinaire. Un ajusteur ne construit jamais de matériau.
 *
 *  Lecteur : `core/PointCloudManager.js` (`_appliquerQuads`, `_materiauPoints`).
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/**
 * Description d'un ajusteur.
 *
 * @typedef {object} AjusteurPoints
 * @property {string}   nom
 * @property {Function} ajuster  `(viewer, materiau) => void`
 */

/** @type {AjusteurPoints[]} dans l'ordre d'inscription */
const AJUSTEURS = [];

/**
 * Inscrit un ajusteur. Une seconde inscription du même nom remplace la
 * première.
 *
 * @param {AjusteurPoints} ajusteur
 */
export function inscrireAjusteurPoints(ajusteur) {
    const i = AJUSTEURS.findIndex((a) => a.nom === ajusteur.nom);
    if (i >= 0) AJUSTEURS.splice(i, 1);
    AJUSTEURS.push(ajusteur);
}

/**
 * Passe tous les ajusteurs inscrits sur un matériau de points neuf.
 *
 * @param {object} viewer    Le moteur (`Tegula3D`).
 * @param {object} materiau  Le matériau partagé du gestionnaire des nuages.
 */
export function ajusterMateriauPoints(viewer, materiau) {
    if (!materiau) return;
    for (const a of AJUSTEURS) a.ajuster(viewer, materiau);
}
