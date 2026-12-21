/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  AttributsLas.js , des points LAS bruts aux tableaux que la carte graphique lit
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : à partir des points décompressés d'un nœud, fabriquer ses positions et
 *  ses couleurs. Un nuage qui porte une couleur RVB la garde ; sinon chaque point
 *  prend la couleur de sa classe, nuancée par l'intensité du retour laser.
 *
 *  Calcul pur, exécuté dans le worker de décodage (`core/DecodeurCopc.worker.js`).
 *
 *  Les couleurs sont rendues en espace LINÉAIRE, comme le moteur les attend.
 *
 *  Pièges :
 *    ⚠️ l'échelle des intensités et celle des couleurs RVB dépendent du capteur et
 *       du logiciel. Elles se jugent UNE FOIS, sur le nœud racine (`reperesDuNoeud`) :
 *       décidées nœud par nœud, elles feraient des carrés de teintes différentes ;
 *    ⚠️ les positions sont des fractions du cube du nœud, sur 16 bits : l'objet qui
 *       les porte leur rend leur taille.
 *
 *  Dépend de : shared/CouleursClasses.js.
 * ==========================================================================*/

import { NOMBRE_CODES, couleurClasse } from './CouleursClasses.js';

/** Place de chaque champ dans un point (formats 6, 7 et 8 du LAS 1.4). */
const PLACE = { x: 0, y: 4, z: 8, intensite: 12, classe: 16, rvb: 30 };

/** Plus grande valeur d'un entier de 16 bits. */
const MAX_16 = 65535;

/** Nombre de nuances d'intensité distinguées. */
const NUANCES = 64;

/** Éclat d'un point sans retour, et d'un point au retour le plus fort. */
const ECLAT_FAIBLE = 0.55;
const ECLAT_FORT = 1.15;

/** Part des points dont l'intensité reste sous le repère haut. */
const CENTILE_INTENSITE = 0.95;

/** Un point porte-t-il une couleur RVB ? Le format 6 n'en a pas. */
const aUneCouleur = (format) => format >= 7;

/** Niveau sRVB (0 à 255) vers la valeur linéaire (0 à 1). */
function versLineaire(niveau) {
    const c = niveau / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * Les repères d'un nuage, jugés sur un nœud représentatif.
 *
 * @param {ArrayBuffer} brut    points décompressés, bout à bout
 * @param {number} longueur     octets par point
 * @param {number} format       format de point LAS
 * @returns {{intensite: number, plafondRvb: number}} `intensite` : la valeur tenue
 *          pour pleine ; `plafondRvb` : 255 ou 65535, l'échelle des couleurs, 0 si le
 *          nuage n'en a pas (ou s'il ne les a pas remplies)
 */
export function reperesDuNoeud(brut, longueur, format) {
    const vue = new DataView(brut);
    const nombre = Math.floor(brut.byteLength / longueur);
    const intensites = new Uint16Array(nombre);
    let rvbMax = 0;
    for (let i = 0; i < nombre; i++) {
        const p = i * longueur;
        intensites[i] = vue.getUint16(p + PLACE.intensite, true);
        if (!aUneCouleur(format)) continue;
        for (let c = 0; c < 3; c++) rvbMax = Math.max(rvbMax, vue.getUint16(p + PLACE.rvb + 2 * c, true));
    }
    intensites.sort();
    return {
        intensite: intensites[Math.floor(nombre * CENTILE_INTENSITE)] || 0,
        // La norme veut 16 bits ; beaucoup de logiciels y écrivent des valeurs de 0 à 255.
        plafondRvb: rvbMax === 0 ? 0 : (rvbMax <= 255 ? 255 : MAX_16),
    };
}

/** Table [classe][nuance] vers la couleur linéaire, sur 8 bits et quatre composantes. */
function creerTableDesClasses() {
    const table = new Uint8Array(NOMBRE_CODES * NUANCES * 4);
    for (let code = 0; code < NOMBRE_CODES; code++) {
        const couleur = couleurClasse(code);
        for (let n = 0; n < NUANCES; n++) {
            const eclat = ECLAT_FAIBLE + (ECLAT_FORT - ECLAT_FAIBLE) * n / (NUANCES - 1);
            const niveaux = couleur.map((c) => Math.round(255 * versLineaire(Math.min(255, c * eclat))));
            table.set([...niveaux, 255], (code * NUANCES + n) * 4);
        }
    }
    return table;
}

let tableDesClasses = null;

/** Les couleurs par classe, nuancées par l'intensité. */
function couleursParClasse(vue, nombre, longueur, repereIntensite) {
    tableDesClasses ??= creerTableDesClasses();
    const couleurs = new Uint8Array(nombre * 4);
    for (let i = 0; i < nombre; i++) {
        const p = i * longueur;
        const intensite = vue.getUint16(p + PLACE.intensite, true);
        // Sans intensité enregistrée, la teinte garde un éclat moyen.
        const part = repereIntensite > 0 ? Math.min(1, intensite / repereIntensite) : 0.5;
        const nuance = Math.round(part * (NUANCES - 1));
        const t = (vue.getUint8(p + PLACE.classe) * NUANCES + nuance) * 4;
        couleurs.set(tableDesClasses.subarray(t, t + 4), i * 4);
    }
    return couleurs;
}

/** Les couleurs RVB du fichier, en 16 bits : les ombres ne s'écrasent pas. */
function couleursRvb(vue, nombre, longueur, plafond) {
    const couleurs = new Uint16Array(nombre * 4);
    for (let i = 0; i < nombre; i++) {
        const p = i * longueur + PLACE.rvb;
        for (let c = 0; c < 3; c++) {
            const niveau = 255 * vue.getUint16(p + 2 * c, true) / plafond;
            couleurs[i * 4 + c] = Math.round(MAX_16 * versLineaire(niveau));
        }
        couleurs[i * 4 + 3] = MAX_16;
    }
    return couleurs;
}

/** Les positions, en fractions du cube du nœud sur 16 bits. */
function positionsDansLeCube(vue, nombre, longueur, { echelle, decalage, cube }) {
    const positions = new Uint16Array(nombre * 4);
    const places = [PLACE.x, PLACE.y, PLACE.z];
    for (let i = 0; i < nombre; i++) {
        for (let axe = 0; axe < 3; axe++) {
            const entier = vue.getInt32(i * longueur + places[axe], true);
            const valeur = entier * echelle[axe] + decalage[axe];
            const part = (valeur - cube.coin[axe]) / cube.cote;
            // Bornée : un point posé sur la face du cube peut la dépasser d'un arrondi.
            positions[i * 4 + axe] = Math.round(MAX_16 * Math.min(1, Math.max(0, part)));
        }
    }
    return positions;
}

/**
 * Les tableaux d'un nœud.
 *
 * @param {ArrayBuffer} brut  points décompressés, bout à bout
 * @param {{longueur: number, format: number, echelle: number[], decalage: number[],
 *          cube: {coin: number[], cote: number}}} description
 * @param {{intensite: number, plafondRvb: number}} reperes  de `reperesDuNoeud`
 * @returns {{positions: Uint16Array, couleurs: (Uint8Array|Uint16Array)}} quatre
 *          composantes par point, la dernière de la position étant inutilisée
 */
export function attributsDuNoeud(brut, description, reperes) {
    const { longueur, format } = description;
    const vue = new DataView(brut);
    const nombre = Math.floor(brut.byteLength / longueur);
    const enRvb = aUneCouleur(format) && reperes.plafondRvb > 0;
    return {
        positions: positionsDansLeCube(vue, nombre, longueur, description),
        couleurs: enRvb
            ? couleursRvb(vue, nombre, longueur, reperes.plafondRvb)
            : couleursParClasse(vue, nombre, longueur, reperes.intensite),
    };
}
