/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ChoixMoteur.js , quel moteur de rendu l'adresse demande, et avec quel GPU
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle
 *    Deux règles lues par le viewer ET par le réveil de WebGPU des pages
 *    (`commun/reveilGraphique.js`) : elles doivent répondre pareil, sinon le
 *    réveil porte sur un autre moteur ou une autre carte que le viewer.
 *
 *  Dépend de : rien. ⚠️ Aucun import de `three` : ce module entre dans le
 *  paquet principal des pages.
 * ============================================================================
 */

/** Le moteur quand l'adresse n'en demande aucun. */
export const MOTEUR_PAR_DEFAUT = 'webgpu';


/**
 * Lit le moteur demandé par le paramètre `renderer` de l'adresse.
 *
 * ⚠️ L'adresse est la SEULE source : un choix mémorisé serait un état caché sur
 * le moteur de rendu, qui survivrait à l'essai qui l'a posé.
 *
 * @param {string} recherche  `location.search`
 * @returns {string} 'webgpu' (défaut), 'webgl', 'webgl2'…
 */
export function lireMoteurDemande(recherche) {
    return new URLSearchParams(recherche).get('renderer') || MOTEUR_PAR_DEFAUT;
}


/**
 * Options de préférence d'alimentation à passer à `requestAdapter`.
 *
 * ⚠️ Chrome ignore `powerPreference` sous Windows et le dit en console à chaque
 * ouverture : on ne le passe que là où il agit.
 *
 * @param {string} agent  `navigator.userAgent`
 * @returns {object} `{}` ou `{ powerPreference: 'high-performance' }`
 */
export function preferenceDAlimentation(agent) {
    return /Windows/i.test(agent) ? {} : { powerPreference: 'high-performance' };
}
