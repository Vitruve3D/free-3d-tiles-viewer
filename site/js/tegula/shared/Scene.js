/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Scene.js , petits outils sur la scène Three.js et ses réglages d'adresse
 * ============================================================================
 *
 * Rôle : nettoyer récursivement une scène (géométries, matériaux, textures), convertir une couleur
 * en entier 32 bits, lire le champ vertical imposé par l'adresse (`?fov=`).
 *
 * Dépendances : aucune (pas de Three.js importé).
 * ⚠️ `fovImpose` l'emporte sur les `camera_settings` enregistrés : sans lui, un essai de champ
 * resterait sans effet sur presque tout le catalogue.
 *
 * ==========================================================================*/


/**
 * Champ vertical imposé par l'adresse , `?fov=<degrés>`, sinon `null`.
 *
 * ⚠️⚠️ IL L'EMPORTE SUR LES RÉGLAGES ENREGISTRÉS, et c'est toute son utilité :
 * **20 modèles sur 21 portent un `fov` dans leurs `camera_settings`**, écrit au
 * moment où le propriétaire a enregistré sa vue. Changer la constante par défaut
 * ne change donc RIEN sur presque tout le catalogue, et un essai mené sans ce
 * paramètre conclurait à tort que le réglage n'a pas d'effet.
 *
 * C'est un outil d'ESSAI : il ne modifie pas la base, et l'on compare deux
 * valeurs sur le même modèle en changeant l'adresse.
 */
export function fovImpose() {
    try {
        const q = new URLSearchParams(location.search).get('fov');
        const n = parseFloat(q);
        return (Number.isFinite(n) && n >= 5 && n <= 120) ? n : null;
    } catch { return null; }
}

/**
 * Nettoie récursivement une scène Three.js (géométries, matériaux, textures).
 * @param {THREE.Scene|THREE.Object3D} scene
 */
export function clearScene(scene) {
    if (!scene) return;
    while (scene.children.length > 0) {
        const child = scene.children[0];
        scene.remove(child);
        // ⚠️ JAMAIS la geometrie d'un `Sprite` : elle est PARTAGEE par tous les
        // sprites, au niveau du module `three/src/objects/Sprite.js` (ligne 12,
        // `let _geometry`). La detruire fige le rendu sous le moteur unifie.
        // Voir `tools/mesure/MarqueursMesure.js::libererObjet`.
        if (child.geometry && !child.isSprite) child.geometry.dispose?.();
        if (child.material) {
            if (Array.isArray(child.material)) child.material.forEach(m => m.dispose?.());
            else child.material.dispose?.();
        }
        if (child.material?.map) child.material.map.dispose?.();
        if (child.children?.length > 0) clearScene(child);
    }
}

/**
 * Convertit une couleur (entier, string hex "#rrggbb" ou "0xrrggbb") en entier 32-bit.
 * @param {number|string} c
 * @param {number} fallback
 * @returns {number}
 */
export function toHexColor(c, fallback = 0x000000) {
    if (typeof c === 'number' && Number.isFinite(c)) return c >>> 0;
    if (typeof c === 'string') {
        let s = c.trim().toLowerCase();
        if (s.startsWith('#'))  s = s.slice(1);
        if (s.startsWith('0x')) s = s.slice(2);
        const n = parseInt(s, 16);
        if (Number.isFinite(n)) return n >>> 0;
    }
    return fallback >>> 0;
}
