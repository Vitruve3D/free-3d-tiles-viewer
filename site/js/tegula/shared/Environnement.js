/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Environnement.js , L'ENVIRONNEMENT QUE LES MÉTAUX RÉFLÉCHISSENT
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  ⚠️⚠️ SANS LUI, LA MÉTALLICITÉ ÉTEINT LE MODÈLE, et ce n'est pas un réglage
 *     mal posé : le modèle metallic-roughness de glTF pose
 *     `diffuse = baseColor × (1 − metalness)`. À 1, l'albédo diffus DISPARAÎT et
 *     la surface ne renvoie plus que du spéculaire , celui des lumières
 *     ponctuelles, et celui de l'ENVIRONNEMENT. Le viewer n'en avait aucun :
 *     il ne restait donc que d'étroits liserés sur les arêtes, et du noir
 *     partout ailleurs.
 *
 * Constaté à l'œil sur « Equus quagga », puis mesuré :
 *     luminance moyenne du modèle 159,5 → 80 à métallicité 1.
 *
 *  ⚠️ IL SE DÉDUIT DE NOTRE PROPRE ÉCLAIRAGE, jamais d'une image importée. La
 *     `HemisphereLight` porte déjà une couleur de ciel et une couleur de sol :
 *     un dégradé entre les deux EST l'environnement implicite de la scène. En
 *     prendre un autre ferait réfléchir aux métaux un monde que rien n'éclaire.
 *
 *  ⚠️⚠️ LE MOTEUR PRÉ-FILTRE TOUT SEUL , `PMREMGenerator` n'a pas à être appelé.
 *     Sous le moteur unifié, `EnvironmentNode.setup` fait `pmremTexture(value)`
 *     sur ce que porte `scene.environment` ; le `WebGLRenderer` classique fait
 *     de même par son cache `cubeuvmaps`. Poser la texture suffit, et c'est ce
 *     qui évite d'avoir à porter DEUX implémentations , le piège déjà payé sur
 *     l'ombrage directionnel.
 *
 *  ⚠️ EN FLOTTANT ET NON EN OCTETS : un environnement est de la LUMIÈRE, pas une
 *     image. Borné à 1, un métal ne pourrait jamais renvoyer plus que du gris
 *     moyen, quelle que soit l'intensité de la scène.
 * ==========================================================================*/

import * as THREE from 'three';

/** Assez pour un dégradé , le pré-filtrage le floute de toute façon. */
const LARGEUR = 64;
const HAUTEUR = 32;

/**
 * La netteté du raccord ciel/sol à l'horizon.
 *
 * Une transition FRANCHE poserait une ligne nette dans le reflet d'une surface
 * polie, que rien dans la scène ne justifie , notre hémisphérique, elle,
 * interpole doucement.
 */
const DOUCEUR = 0.22;

/**
 * Construit l'environnement à partir des deux couleurs de l'hémisphérique.
 *
 * @param {THREE.HemisphereLight} hemi
 * @returns {THREE.DataTexture|null}
 */
export function construireEnvironnement(hemi) {
    if (!hemi?.isHemisphereLight) return null;

    const ciel = hemi.color;
    const sol  = hemi.groundColor;

    // ⚠️ L'INTENSITÉ DE LA SCÈNE ENTRE DANS LA TEXTURE, et il le faut : c'est
    //    elle qui décide de la luminosité d'un métal. Sans elle, le même
    //    environnement rendrait un bronze terne sur une scène très éclairée et
    //    cramé sur une scène sombre.
    //
    // ⚠️ Le facteur 1/π est la conversion d'un ÉCLAIREMENT en RADIANCE pour une
    //    surface lambertienne , sans lui l'environnement serait π fois trop
    //    lumineux, et tout métal sortirait blanc.
    const k = Math.max(0, hemi.intensity) / Math.PI;

    const data = new Float32Array(LARGEUR * HAUTEUR * 4);
    for (let y = 0; y < HAUTEUR; y++) {
        // v de 0 (zénith) à 1 (nadir) , convention equirectangulaire.
        const v = (y + 0.5) / HAUTEUR;
        // 1 au zénith, 0 au nadir, avec un raccord doux à l'horizon.
        const t = 1 / (1 + Math.exp((v - 0.5) / DOUCEUR));
        const r = (sol.r + (ciel.r - sol.r) * t) * k;
        const g = (sol.g + (ciel.g - sol.g) * t) * k;
        const b = (sol.b + (ciel.b - sol.b) * t) * k;
        for (let x = 0; x < LARGEUR; x++) {
            const i = (y * LARGEUR + x) * 4;
            data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 1;
        }
    }

    const tex = new THREE.DataTexture(data, LARGEUR, HAUTEUR, THREE.RGBAFormat, THREE.FloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    // ⚠️ LINÉAIRE, et c'est le défaut : les valeurs sont déjà de la lumière. Les
    //    déclarer sRVB les ferait décoder une seconde fois.
    tex.colorSpace = THREE.LinearSRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    tex.userData.tegulaEnvironnement = true;
    return tex;
}

/**
 * Pose ou retire l'environnement de la scène, sans jamais en laisser deux.
 *
 * ⚠️⚠️ PARESSEUX, et c'est la condition pour que ce soit sûr : `scene.environment`
 *    s'applique à TOUS les matériaux, y compris aux diélectriques, qui y
 *    gagneraient un spéculaire d'environnement. Le poser sans qu'on l'ait
 *    demandé changerait l'aspect de tout le catalogue.
 *
 * ⚠️ ET L'ANCIEN EST LIBÉRÉ : c'est nous qui l'avons fabriqué, personne d'autre
 *    ne le référence, et le pré-filtrage du moteur en dérive une seconde
 *    texture que le changement de source invalide.
 */
export function poserEnvironnement(scene, texture) {
    if (!scene) return;
    const ancien = scene.environment;
    if (ancien === texture) return;
    scene.environment = texture || null;
    if (ancien?.userData?.tegulaEnvironnement) ancien.dispose?.();
}
