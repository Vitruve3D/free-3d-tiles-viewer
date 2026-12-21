/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  SousSystemes.js , le registre des sous-systèmes que le viewer libère
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : un seul endroit qui dit quels champs du viewer portent un
 *  sous-système à libérer, et un seul geste pour les libérer.
 *
 *  Deux appelants s'en servent : `Tegula3D.destroy()` (liste ci-dessous) et
 *  `ModelLoader.load()`, qui libère un sous-système par nom (calage, fond de
 *  carte, sol des ombres) avant d'en charger un autre.
 *  Chaque appelant dit les champs ; le geste (dispose gardé, champ remis à null) est ici.
 *
 *  ⚠️ `libererSousSystemes` MET LE CHAMP À `null` APRÈS `dispose()`, même si
 *  `dispose()` lève : un sous-système à moitié libéré ne doit plus être lu.
 *
 *  ⚠️ L'ORDRE EST CELUI DE LA LISTE : le fond de carte se libère avant la
 *  scène (son groupe survivrait détaché), et le gestionnaire de calage avant
 *  `scene.clear()`.
 * ==========================================================================*/

/**
 * Sous-systèmes que `Tegula3D.destroy()` libère avant l'interface : ceux qui
 * posent des écouteurs sur `window` ou sur le canevas, ou des textures que la
 * scène ne connaît pas.
 */
export const SOUS_SYSTEMES_A_LIBERER_AVANT_L_INTERFACE = Object.freeze([
    'basemap',
    'solOmbre',
    '_occlusion',
    '_lightDrag',
    '_navLisse',
    'hdri',
    'hillshadePanel',
    // Tileset à tuile unique d'un GLB nu (core/GlbNu.js) : son adresse blob:.
    '_tuileUnique',
    // Nuage COPC (core/SourceCopc.js) : lectures en cours, workers, adresse blob:.
    '_copc',
]);

/**
 * Libère les sous-systèmes nommés, dans l'ordre, et remet leur champ à `null`.
 *
 * @param {object}   v       viewer
 * @param {string[]} champs  noms de champs du viewer (voir les listes ci-dessus)
 */
export function libererSousSystemes(v, champs) {
    for (const champ of champs) {
        try { v[champ]?.dispose?.(); } catch (_) {}
        v[champ] = null;
    }
}
