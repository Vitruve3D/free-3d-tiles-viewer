/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * PoliceMarque.js : la police de marque pour le texte dessiné sur CANEVAS.
 *
 * Rôle
 *   Un `<canvas>` ne lit pas les feuilles de style : sa police se donne en
 *   chaîne (`ctx.font`). Cette chaîne est écrite ICI, une seule fois, pour les
 *   quatre dessins du viewer qui écrivent du texte (écran de chargement,
 *   marqueur et étiquette de point d'intérêt, pastille de cote). La police
 *   elle-même est déclarée dans `css/tokens.css` (Jost, variable).
 *
 * Dépendances : aucune (fonctions pures, plus un appel à `document.fonts`).
 *
 * ⚠️ Un canevas dessiné AVANT l'arrivée du fichier de police garde pour
 *    toujours la police de repli : le navigateur ne le redessine pas. La page
 *    charge déjà Jost pour son propre texte, mais `chargerPoliceMarque` le
 *    demande aussi explicitement, au démarrage du viewer.
 * ⚠️ Pas d'italique : seule la forme droite est chargée, le navigateur
 *    fabriquerait une oblique. Une distinction se fait par la graisse.
 */

/** Famille CSS complète, repli compris (Futura s'il est installé). */
export const FAMILLE_CANEVAS = "'Jost', 'Futura', sans-serif";

/**
 * Chaîne `ctx.font` : graisse, taille en pixels, famille de marque.
 * @param {string|number} graisse  `300`, `400`, `'bold'`…
 * @param {number} px              taille en pixels
 * @returns {string}
 */
export function policeCanevas(graisse, px) {
    return `${graisse} ${px}px ${FAMILLE_CANEVAS}`;
}

/**
 * Demande le téléchargement de Jost (les deux graisses employées sur canevas).
 * Idempotente : le navigateur ne télécharge qu'une fois. Ne lève jamais, un
 * échec laisse simplement la police de repli.
 * @returns {Promise<void>}
 */
export function chargerPoliceMarque() {
    if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
    return Promise.all([
        document.fonts.load(policeCanevas(300, 16)),
        document.fonts.load(policeCanevas(700, 16)),
    ]).then(() => undefined, () => undefined);
}
