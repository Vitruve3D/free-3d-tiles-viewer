/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Pixels.js , facteur de suréchantillonnage et rapport de pixels du canevas
 * ============================================================================
 *
 * Rôle : facteur de définition de rendu (`?ssaa=`), plafond du rapport de pixels, dimension maximale
 * d'un tampon, et le rapport de pixels effectif, source unique du moteur.
 *
 * Dépendances : le navigateur (`matchMedia`, `devicePixelRatio`).
 * ⚠️ Une cible plus grande que `DIMENSION_MAX` fait geler l'écran sous le moteur unifié sans exception :
 * le facteur est rabattu.
 *
 * ==========================================================================*/


/**
 * Le facteur de SURÉCHANTILLONNAGE , `?ssaa=N`, défaut 2.
 *
 * Rendre à N fois la résolution puis réduire adoucit les bords **sans toucher à
 * la couleur** , à la différence d'un lissage, qui ne sait pas distinguer le
 * grain de la pierre du bruit de pulvérisation. Essayé, et retiré
 * pour cette raison.
 *
 * Sur un NUAGE il referme le bord franc de chaque disque ; sur un MAILLAGE il
 * fait ce que le multi-échantillonnage ne fait pas , voir ci-dessous.
 */
let _ssaa = null;

/**
 * Définition de rendu par défaut : **2×**.
 *
 * ⚠️⚠️ ELLE VAUT POUR TOUS LES TYPES, maillages et
 * maquettes BIM comprises, et le facteur choisi suit le visiteur d'un
 * modèle à l'autre.
 *
 * Ce que la mesure a établi avant de l'ouvrir , trois maillages, dont le plus
 * lourd du catalogue, plancher de bruit à 0,000 par pixel :
 *
 *   | cran | bords de silhouette FRANCS | hautes fréquences intérieures |
 *   |------|----------------------------|-------------------------------|
 *   | 1×   | 27 à 41 %                  | référence                     |
 *   | 2×   | **5 à 6 %**                | **−16 à −19 %**               |
 *
 * ⚠️ ET LE COÛT EST NUL SUR CETTE MACHINE : médiane à 59,9 im/s et p90
 * inchangé aux trois crans, y compris sur « blasimon » , 7,4 Go, 123 M de
 * triangles. C'est cohérent avec la mesure de fond, « le rendu ne
 * fait jamais plus de 10 % du temps d'affichage » : le goulot est le fil
 * principal, pas le GPU. **Ce chiffre vaut pour cette machine, ce n'est pas une
 * promesse** , sur un poste plus modeste le coût sera tout autre, et le cran 1×
 * reste la sortie, comme `?ssaa=1`.
 *
 * ⚠️⚠️ ET LE CRAN 4× N'EST PAS MEILLEUR QUE LE 2×, mesuré sur deux maillages :
 * les bords francs remontent de 6 % à 14-25 % et les hautes fréquences avec
 * eux. L'explication plausible , non vérifiée , est la réduction du canevas
 * vers sa taille CSS : au-delà d'un facteur 2, un filtrage bilinéaire ne lit
 * plus qu'une partie des échantillons. Le cran est conservé , il a été calibré
 * pour les nuages , mais **ne pas le présenter comme le meilleur**.
 */
// ⚠️ 1× SUR TÉLÉPHONE : le rapport de pixels y vaut déjà 1,5 et le 2×
// ferait rendre jusqu'à 9 fois les pixels de l'écran CSS, cibles de post-traitement
// comprises , un coût de mémoire GPU que le téléphone ne tient pas sur un gros
// modèle (le téléphone gelait entièrement). Le sélecteur reste offert.
const SSAA_DEFAUT = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) ? 1 : 2;

export function facteurSSAA() {
    if (_ssaa !== null) return _ssaa;
    try {
        const v = parseFloat(new URLSearchParams(location.search).get('ssaa'));
        _ssaa = Number.isFinite(v) && v >= 1 && v <= 4 ? v : SSAA_DEFAUT;
    } catch { _ssaa = SSAA_DEFAUT; }
    return _ssaa;
}

/**
 * Pose le facteur à l'exécution , le sélecteur du panneau Réglages.
 *
 * ⚠️ IL NE SUFFIT PAS DE L'ÉCRIRE : le rapport de pixels ne change qu'au
 * prochain `setPixelRatio`, donc l'appelant doit relancer le chemin de
 * redimensionnement, qui repose aussi la taille des couches de
 * post-traitement.
 *
 * ⚠️ ET IL N'EST PAS PERSISTÉ. C'est une préférence de MACHINE, pas une
 * propriété du modèle : l'écrire dans `light_settings` l'imposerait à tous les
 * visiteurs depuis le poste du propriétaire.
 */
export function definirFacteurSSAA(n) {
    const v = Number(n);
    _ssaa = Number.isFinite(v) && v >= 1 && v <= 4 ? v : 1;
    return _ssaa;
}

/**
 * Le rapport de pixels du moteur , SOURCE UNIQUE.
 *
 * ⚠️⚠️ IL ÉTAIT POSÉ À TROIS ENDROITS QUI NE DISAIENT PAS LA MÊME CHOSE :
 * `RendererManager` employait `window.devicePixelRatio` brut, à la création
 * comme au redimensionnement, tandis que `Tegula3D::onWindowResize` le plafonnait
 * à 1,5. Le rapport effectif dépendait donc de la question « la fenêtre a-t-elle
 * été redimensionnée depuis l'ouverture ? », ce qu'aucun code ne pouvait savoir.
 * Constaté en préparant le suréchantillonnage.
 */
export const PLAFOND_DPR = 1.5;

/**
 * ⚠️⚠️ LA PLUS GRANDE DIMENSION DE TEXTURE GARANTIE PAR LA SPÉCIFICATION WEBGPU.
 * Un tampon qui la dépasse fait échouer la création de la cible de rendu, et
 * sous le moteur unifié cela ne lève AUCUNE exception : l'écran GÈLE pendant
 * que la boucle continue de tourner , la seule famille de panne qui ne laisse
 * pas de trace. À 4× sur un écran de 2 560 px on demanderait 10 240 px.
 */
export const DIMENSION_MAX = 8192;

export function rapportPixels() {
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const base = Math.min(dpr, PLAFOND_DPR);
    const cote = (typeof window !== 'undefined')
        ? Math.max(window.innerWidth || 0, window.innerHeight || 0) : 0;
    // Le facteur demandé est RABATTU sur ce que le périphérique peut porter,
    // jamais refusé : mieux vaut un suréchantillonnage moindre qu'un écran figé.
    const plafond = cote > 0 ? Math.max(1, DIMENSION_MAX / (cote * base)) : 4;
    return base * Math.min(facteurSSAA(), plafond);
}
