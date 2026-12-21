/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ExtensionsInteraction.js , ce que les modules ajoutent au gestionnaire
 *  d'interaction
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : un registre d'installeurs appelés par le constructeur
 *  d'`InteractionManager` (`EventManager`), à un point fixe : après la pose
 *  de ses écouteurs et de son arbitre des gestes, avant l'abonnement au
 *  changement d'outil. Un module (la mesure) y crée ses objets et y inscrit
 *  ses consommateurs de gestes.
 *
 *  ⚠️ L'INSTALLATION A LIEU DANS LE CONSTRUCTEUR, et non à l'annonce
 *  `readyWithEventManager` : les écouteurs de celle-ci sont posés par la coque
 *  et par d'autres modules dans un ordre qui n'est pas garanti, et certains
 *  lisent ce que l'installeur crée (`eventManager.measureManager`).
 *
 *  Les installeurs sont appelés dans l'ordre d'inscription ; une seconde
 *  inscription du même nom remplace la première.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** @type {Map<string, Function>} nom → installeur `(im) => void` */
const _installeurs = new Map();

/**
 * Inscrit un installeur, appelé sur chaque gestionnaire d'interaction neuf.
 *
 * @param {string}   nom
 * @param {Function} installer  `(im) => void`
 */
export function inscrireExtensionInteraction(nom, installer) {
    _installeurs.set(nom, installer);
}

/**
 * Appelle les installeurs inscrits sur un gestionnaire d'interaction.
 *
 * @param {object} im  l'`EventManager` en construction
 */
export function installerLesExtensionsInteraction(im) {
    for (const installer of _installeurs.values()) installer(im);
}
