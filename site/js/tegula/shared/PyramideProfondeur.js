/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * PYRAMIDE DE PROFONDEUR : le calcul pur de l'élagage par occlusion.
 *
 * Entrée : une carte de profondeur relue de la carte graphique, un demi-flottant
 * par pixel, codé `1 / (1 + z)` où `z` est la distance le long de l'axe de
 * visée. Zéro veut dire « rien ici, infiniment loin ».
 *
 * Sortie : deux suites d'images de plus en plus petites, pour répondre vite à
 * deux questions sur un rectangle de pixels :
 *   - `loin` : la géométrie la plus LOINTAINE (ce qui est derrière elle est caché) ;
 *   - `pres` : la géométrie la plus PROCHE (elle borne la parallaxe quand la
 *     caméra se déplace).
 *
 * ⚠️ LES BITS SE COMPARENT SANS ÊTRE DÉCODÉS. Deux demi-flottants positifs sont
 * dans le même ordre que leurs entiers sur 16 bits : toute la réduction se fait
 * sur des entiers, et seules les quelques valeurs lues par un test sont décodées.
 *
 * ⚠️ UNE OUVERTURE N'EST JAMAIS FERMÉE PAR LA RÉDUCTION : `loin` garde le
 * minimum du code, donc un seul pixel qui voit au travers l'emporte sur sa case.
 *
 * Aucune dépendance, aucun état partagé hors la table de décodage. Tests :
 * `tests/unit/pyramide_profondeur.test.mjs`.
 */

/** Bits du demi-flottant 1,0 : le plus grand code possible (distance nulle). */
const CODE_MAX = 0x3C00;

// Distance de chaque code possible, remplie à la première demande.
let DISTANCES = null;

/** Table code (16 bits) → distance le long de la visée. */
function tableDesDistances() {
    if (DISTANCES) return DISTANCES;
    const table = new Float32Array(CODE_MAX + 1);
    for (let bits = 0; bits <= CODE_MAX; bits++) {
        const exposant = bits >> 10;
        const mantisse = (bits & 0x3ff) / 1024;
        const code = exposant === 0
            ? Math.pow(2, -14) * mantisse
            : Math.pow(2, exposant - 15) * (1 + mantisse);
        table[bits] = code > 0 ? 1 / code - 1 : Infinity;
    }
    DISTANCES = table;
    return table;
}

/** Distance d'un code ; infinie pour zéro. */
export function distanceDuCode(bits) {
    return tableDesDistances()[bits];
}

/**
 * Largeur de carte la plus proche que WebGPU accepte de relire.
 *
 * ⚠️ Une relecture a pour taille un multiple de 4 octets, et la dernière ligne
 * n'est pas bourrée : à 2 octets par pixel, une largeur impaire est refusée, sans
 * exception, et la répétition du refus fait basculer le viewer en WebGL.
 */
export function largeurRelisible(largeur) {
    return Math.ceil(largeur / 2) * 2;
}

/**
 * Enlève le bourrage de fin de ligne d'une relecture et écarte les codes
 * invalides (négatifs, supérieurs à 1, non numériques), ramenés à zéro.
 *
 * @param {ArrayBufferView} relu  Tableau rendu par la relecture : `Uint16Array`,
 *   ou `Float16Array` sur les navigateurs récents. On lit ses octets, pas ses
 *   valeurs.
 * @param {number} pas  Nombre d'éléments de 16 bits par ligne, bourrage compris.
 */
export function lignesSansBourrage(relu, largeur, hauteur, pas) {
    const bits = new Uint16Array(relu.buffer, relu.byteOffset, relu.byteLength >> 1);
    const out = new Uint16Array(largeur * hauteur);
    for (let y = 0; y < hauteur; y++) {
        const source = y * pas;
        const cible = y * largeur;
        for (let x = 0; x < largeur; x++) {
            const c = bits[source + x];
            out[cible + x] = c <= CODE_MAX ? c : 0;
        }
    }
    return out;
}

/** Réduit une image par blocs de `1 << decalage` pixels de côté : min et max. */
function reduire(loin, pres, largeur, hauteur, decalage) {
    const w = Math.ceil(largeur / (1 << decalage));
    const h = Math.ceil(hauteur / (1 << decalage));
    const dLoin = new Uint16Array(w * h).fill(0xffff);
    const dPres = new Uint16Array(w * h);
    for (let y = 0; y < hauteur; y++) {
        const ligne = (y >> decalage) * w;
        const source = y * largeur;
        for (let x = 0; x < largeur; x++) {
            const i = ligne + (x >> decalage);
            const a = loin[source + x];
            const b = pres[source + x];
            if (a < dLoin[i]) dLoin[i] = a;
            if (b > dPres[i]) dPres[i] = b;
        }
    }
    return { w, h, loin: dLoin, pres: dPres };
}

/**
 * Construit la pyramide.
 *
 * @param {Uint16Array} codes  Image sans bourrage, `largeur × hauteur`.
 * @param {number} base  Niveau le plus fin gardé : 0 = le pixel, 2 = des cases de
 *   4 × 4. Plus haut, la pyramide coûte moins cher et juge moins finement les
 *   petites boîtes.
 * @returns {{base: number, niveaux: Array<{w, h, loin, pres}>}}
 */
export function construirePyramide(codes, largeur, hauteur, base = 0) {
    const niveaux = [base === 0
        ? { w: largeur, h: hauteur, loin: codes, pres: codes }
        : reduire(codes, codes, largeur, hauteur, base)];
    for (;;) {
        const p = niveaux[niveaux.length - 1];
        if (p.w <= 1 && p.h <= 1) break;
        niveaux.push(reduire(p.loin, p.pres, p.w, p.h, 1));
    }
    return { base, niveaux };
}

/**
 * Code extrême d'un rectangle de pixels (bornes incluses, déjà dans l'image).
 *
 * @param {'loin'|'pres'} quoi  `loin` : le plus petit code, et 0 dès qu'une case
 *   laisse voir au travers ; `pres` : le plus grand code.
 * @param {number} cases  Nombre de cases par côté au plus : fixe le niveau lu.
 */
export function codeExtreme(pyramide, quoi, xmin, ymin, xmax, ymax, cases) {
    // 1. Niveau dont une poignée de cases couvre le rectangle.
    const cote = Math.max(xmax - xmin, ymax - ymin) + 1;
    const voulu = Math.ceil(Math.log2(cote / cases));
    const dernier = pyramide.base + pyramide.niveaux.length - 1;
    const L = Math.min(dernier, Math.max(pyramide.base, voulu));
    const n = pyramide.niveaux[L - pyramide.base];

    // 2. Parcours des cases touchées.
    const x1 = Math.min(n.w - 1, xmax >> L);
    const y1 = Math.min(n.h - 1, ymax >> L);
    const loin = quoi === 'loin';
    const d = loin ? n.loin : n.pres;
    let m = loin ? 0xffff : 0;
    for (let y = ymin >> L; y <= y1; y++) {
        for (let x = xmin >> L; x <= x1; x++) {
            const c = d[y * n.w + x];
            if (loin ? c < m : c > m) m = c;
        }
        if (loin && m === 0) return 0;
    }
    return m;
}
