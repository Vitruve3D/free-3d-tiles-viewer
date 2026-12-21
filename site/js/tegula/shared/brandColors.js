/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  brandColors.js — Pont couleurs CSS → couche 3D (Three.js)
 *  Tegula — (c) 2025
 * ============================================================================
 *
 *  Three.js ne lit pas les variables CSS. Ce module résout un jeton du système
 *  de design (tokens.css) en une couleur concrète, pour que la 3D suive la
 *  MARQUE (data-brand) et le THÈME (data-theme) au lieu d'un hex figé.
 *
 *  Le résolveur réel vit dans js/theme.js (window.TegulaBrand.color) qui pose
 *  une sonde CSS et lit la couleur calculée ("rgb(r, g, b)"). Ici on ajoute
 *  seulement un REPLI robuste : si TegulaBrand est absent (chargement partiel,
 *  test isolé) ou si le jeton est vide, on retombe sur la valeur `fallback`
 *  historique. La 3D garde donc EXACTEMENT son rendu actuel par défaut.
 *
 *  THREE.Color, Material.color et ctx.fillStyle acceptent indifféremment un
 *  nombre hex (0xRRGGBB), un "#RRGGBB" ou un "rgb(...)", d'où une seule API.
 *
 *  Usage :
 *    import { brandColor } from './brandColors.js';
 *    new THREE.Color(brandColor('--comp', 0xD96A38));
 *    material.color.set(brandColor('--good', 0x46BE76));
 *    ctx.strokeStyle = brandColor('--comp', '#F0894C');
 *
 *  Correspondance des jetons de marque (voir tokens.css) :
 *    --accent  = ardoise (structure, identité)     --comp = cuivre (action, chaleur)
 *    --good/--warn/--crit = sémantiques de sens (indépendants de la marque)
 * ============================================================================
 */

/**
 * Résout un jeton CSS en couleur, avec repli.
 * @param {string} token    nom de variable CSS, ex. "--comp"
 * @param {number|string} fallback  couleur historique si non résolu
 * @returns {number|string} "rgb(...)" résolu, sinon `fallback`
 */
export function brandColor(token, fallback) {
    try {
        const tb = (typeof window !== "undefined") ? window.TegulaBrand : null;
        if (tb && typeof tb.color === "function") {
            const rgb = tb.color(token);
            if (rgb) return rgb;
        }
    } catch (e) { /* repli ci-dessous */ }
    return fallback;
}
