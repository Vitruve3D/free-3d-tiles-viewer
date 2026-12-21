/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Copc.js , lire l'index d'un nuage COPC et le présenter comme un tileset
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : un COPC (`.copc.laz`) est un LAS compressé dont les points sont rangés
 *  par nœuds d'un arbre huit-aire, avec un index qui dit où est chaque nœud dans
 *  le fichier. On n'en télécharge donc que les nœuds visibles. Ce module lit
 *  l'en-tête et l'index, et en fabrique un tileset 3D Tiles que le moteur de
 *  tuiles parcourt comme n'importe quel autre.
 *
 *  Calcul pur : aucune dépendance, aucun accès réseau. La lecture du fichier est
 *  dans `core/SourceCopc.js`.
 *
 *  Vocabulaire du format :
 *    - une CLÉ désigne un nœud : « niveau-x-y-z » ;
 *    - l'INDEX est fait de pages ; une entrée décrit un nœud, ou une autre page ;
 *    - le CUBE est la boîte cubique de la racine ; un nœud de niveau n en occupe
 *      un sous-cube de côté `cote / 2^n`.
 *
 *  Pièges :
 *    ⚠️ le raffinement est en ADDITION : un nœud porte ses propres points, que ses
 *       enfants complètent sans les remplacer ;
 *    ⚠️ les adresses des contenus sont fictives (`PREFIXE_COPC`) : le greffon de
 *       `core/SourceCopc.js` les intercepte, aucune requête ne part vers elles.
 *
 *  Spécification : https://copc.io/
 * ==========================================================================*/

/** Octets lus d'emblée : l'en-tête LAS, les descriptions et la projection. */
export const TETE_COPC = 16384;

/** Racine des adresses fictives données aux nœuds (domaine réservé, RFC 2606). */
export const PREFIXE_COPC = 'https://copc.invalid/';

/** Extension fictive du contenu d'un nœud. */
export const EXTENSION_NOEUD = 'copcnoeud';

/** Clé du nœud racine. */
export const CLE_RACINE = '0-0-0-0';

/**
 * Erreur géométrique d'un nœud, en nombre d'espacements entre ses points. Elle
 * décide de la distance à laquelle les enfants sont demandés.
 */
export const ESPACEMENTS_PAR_ERREUR = 3.3;

/** Signature d'un fichier LAS. */
const SIGNATURE_LAS = 'LASF';

/** Longueurs fixes du format, en octets. */
const LONGUEUR_ENTETE = 375;
const LONGUEUR_TITRE_VLR = 54;
const LONGUEUR_ENTREE_INDEX = 32;

/** Numéro de l'enregistrement qui porte la projection en texte (WKT). */
const ENREGISTREMENT_WKT = 2112;

/** Formats de point qu'un COPC a le droit d'employer : sans couleur, RVB, RVB et proche infrarouge. */
const FORMATS_ADMIS = [6, 7, 8];

/**
 * L'adresse désigne-t-elle un COPC ? On juge l'extension du chemin, sans la
 * requête ni le fragment.
 * @param {string} adresse
 */
export function estCopc(adresse) {
    if (typeof adresse !== 'string') return false;
    // Regex : « .copc.laz » en fin de chemin, avant une éventuelle requête ou ancre.
    return /\.copc\.laz(?:[?#]|$)/i.test(adresse);
}

/** Un texte de longueur fixe, complété par des zéros. */
function lireTexte(vue, position, longueur) {
    const octets = new Uint8Array(vue.buffer, vue.byteOffset + position, longueur);
    const fin = octets.indexOf(0);
    return new TextDecoder().decode(fin < 0 ? octets : octets.subarray(0, fin));
}

/** Un entier de 64 bits, rendu en nombre ordinaire. */
function lireEntier64(vue, position) {
    return Number(vue.getBigUint64(position, true));
}

/** Trois flottants de 64 bits consécutifs. */
function lireTriplet(vue, position) {
    return [0, 8, 16].map((d) => vue.getFloat64(position + d, true));
}

/**
 * Le texte de la projection, ou `null`. Il est dans l'un des enregistrements qui
 * suivent l'en-tête, avant les points.
 */
function lireProjection(vue, position, nombre) {
    let p = position;
    for (let i = 0; i < nombre; i++) {
        if (p + LONGUEUR_TITRE_VLR > vue.byteLength) return null;
        const auteur = lireTexte(vue, p + 2, 16);
        const numero = vue.getUint16(p + 18, true);
        const longueur = vue.getUint16(p + 20, true);
        const debut = p + LONGUEUR_TITRE_VLR;
        if (auteur === 'LASF_Projection' && numero === ENREGISTREMENT_WKT) {
            return debut + longueur <= vue.byteLength ? lireTexte(vue, debut, longueur) || null : null;
        }
        p = debut + longueur;
    }
    return null;
}

/**
 * L'en-tête d'un COPC.
 *
 * @param {ArrayBuffer} tete  le début du fichier (`TETE_COPC` octets, ou le fichier
 *                            entier s'il est plus court)
 * @returns {{echelle: number[], decalage: number[], min: number[], max: number[],
 *            format: number, longueurPoint: number, points: number,
 *            cube: {coin: number[], cote: number}, espacement: number,
 *            pageRacine: {debut: number, longueur: number}, wkt: (string|null)}}
 * @throws {Error} si ce n'est pas un COPC
 */
export function lireEnteteCopc(tete) {
    const vue = new DataView(tete);

    // 1. Le fichier est-il un COPC ? Son enregistrement suit toujours l'en-tête.
    const minimum = LONGUEUR_ENTETE + LONGUEUR_TITRE_VLR + 160;
    if (vue.byteLength < minimum || lireTexte(vue, 0, 4) !== SIGNATURE_LAS) {
        throw new Error('ce fichier n\'est pas un nuage LAS');
    }
    if (lireTexte(vue, LONGUEUR_ENTETE + 2, 16) !== 'copc') {
        throw new Error('ce nuage LAZ n\'est pas un COPC : il n\'a pas d\'index');
    }

    // 2. Les points. Les deux bits de poids fort du format disent qu'il est compressé.
    const format = vue.getUint8(104) & 0x3F;
    if (!FORMATS_ADMIS.includes(format)) {
        throw new Error(`format de point ${format} non admis dans un COPC`);
    }
    // Les bornes du fichier sont rangées max puis min, axe par axe.
    const bornes = [179, 195, 211].map((p) => [vue.getFloat64(p + 8, true), vue.getFloat64(p, true)]);

    // 3. L'arbre : centre et demi-côté du cube, espacement, première page d'index.
    const info = LONGUEUR_ENTETE + LONGUEUR_TITRE_VLR;
    const centre = lireTriplet(vue, info);
    const demi = vue.getFloat64(info + 24, true);

    return {
        echelle: lireTriplet(vue, 131),
        decalage: lireTriplet(vue, 155),
        min: bornes.map((b) => b[0]),
        max: bornes.map((b) => b[1]),
        format,
        longueurPoint: vue.getUint16(105, true),
        points: lireEntier64(vue, 247),
        cube: { coin: centre.map((c) => c - demi), cote: 2 * demi },
        espacement: vue.getFloat64(info + 32, true),
        pageRacine: { debut: lireEntier64(vue, info + 40), longueur: lireEntier64(vue, info + 48) },
        wkt: lireProjection(vue, vue.getUint16(94, true), vue.getUint32(100, true)),
    };
}

/**
 * Les entrées d'une page d'index.
 *
 * @param {ArrayBuffer} page
 * @returns {{noeuds: Map<string, {debut: number, longueur: number, points: number}>,
 *            pages: Map<string, {debut: number, longueur: number}>}}
 */
export function lirePageIndex(page) {
    const vue = new DataView(page);
    const noeuds = new Map();
    const pages = new Map();
    for (let p = 0; p + LONGUEUR_ENTREE_INDEX <= vue.byteLength; p += LONGUEUR_ENTREE_INDEX) {
        const cle = [0, 4, 8, 12].map((d) => vue.getInt32(p + d, true)).join('-');
        const debut = lireEntier64(vue, p + 16);
        const longueur = vue.getInt32(p + 24, true);
        const points = vue.getInt32(p + 28, true);
        // Un nombre de points à -1 annonce une autre page, dont ce nœud est la racine.
        if (points === -1) pages.set(cle, { debut, longueur });
        else noeuds.set(cle, { debut, longueur, points });
    }
    return { noeuds, pages };
}

/**
 * Le cube d'un nœud, dans le système de coordonnées du fichier.
 * @param {{cube: {coin: number[], cote: number}}} entete
 * @param {string} cle
 * @returns {{coin: number[], cote: number}}
 */
export function cubeDuNoeud(entete, cle) {
    const [niveau, ...rang] = cle.split('-').map(Number);
    const cote = entete.cube.cote / 2 ** niveau;
    return { coin: rang.map((r, axe) => entete.cube.coin[axe] + r * cote), cote };
}

/**
 * Le point du fichier pris pour origine de la scène : le milieu de son emprise.
 * Les coordonnées projetées se comptent en millions de mètres, ce qu'un flottant
 * de 32 bits ne porte pas au centimètre.
 */
export function origineCopc(entete) {
    return entete.min.map((v, axe) => (v + entete.max[axe]) / 2);
}

/** La boîte englobante d'un nœud, bornée à l'emprise des points du fichier. */
function boiteDuNoeud(entete, cle, origine) {
    const { coin, cote } = cubeDuNoeud(entete, cle);
    const bornes = coin.map((c, axe) => [
        Math.max(c, entete.min[axe]),
        Math.min(c + cote, entete.max[axe]),
    ]);
    const centre = bornes.map(([lo, hi], axe) => (lo + hi) / 2 - origine[axe]);
    // Un terrain plat ou un nœud au ras de l'emprise garde une épaisseur.
    const demi = bornes.map(([lo, hi]) => Math.max((hi - lo) / 2, cote * 1e-4));
    return [...centre, demi[0], 0, 0, 0, demi[1], 0, 0, 0, demi[2]];
}

/** Les huit clés des enfants d'un nœud. */
function clesDesEnfants(cle) {
    const [niveau, x, y, z] = cle.split('-').map(Number);
    return [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
        // Les trois bits de `i` choisissent la moitié basse ou haute de chaque axe.
        [niveau + 1, 2 * x + (i & 1), 2 * y + (i >> 1 & 1), 2 * z + (i >> 2)].join('-'));
}

/**
 * Le tileset d'une page d'index. Une page plus profonde devient un sous-tileset
 * externe : elle n'est lue que lorsqu'on s'en approche.
 *
 * @param {object} entete   rendu par `lireEnteteCopc`
 * @param {{noeuds: Map, pages: Map}} page  rendue par `lirePageIndex`
 * @param {string} racine   clé du nœud dont la page part
 * @param {number[]|null} transform  matrice de la racine, colonne par colonne
 * @returns {object} un document `tileset.json`
 */
export function tilesetCopc(entete, page, racine = CLE_RACINE, transform = null) {
    const origine = origineCopc(entete);

    const tuile = (cle) => {
        const noeud = page.noeuds.get(cle);
        if (!noeud && !page.pages.has(cle)) return null;

        const niveau = Number(cle.split('-')[0]);
        const t = {
            refine: 'ADD',
            geometricError: ESPACEMENTS_PAR_ERREUR * entete.espacement / 2 ** niveau,
            boundingVolume: { box: boiteDuNoeud(entete, cle, origine) },
        };
        if (!noeud) {
            t.content = { uri: `${PREFIXE_COPC}${cle}.json` };
            return t;
        }
        if (noeud.points > 0) t.content = { uri: `${PREFIXE_COPC}${cle}.${EXTENSION_NOEUD}` };
        t.children = clesDesEnfants(cle).map(tuile).filter(Boolean);
        return t;
    };

    const root = tuile(racine);
    if (!root) throw new Error(`l'index du COPC n'a pas de nœud ${racine}`);
    if (transform) root.transform = transform;
    return {
        asset: { version: '1.1', generator: 'Tegula' },
        // L'erreur de l'ensemble : deux fois celle de la racine, qui est ainsi toujours demandée.
        geometricError: 2 * root.geometricError,
        root,
    };
}

/** La clé d'un nœud ou d'une page, lue dans son adresse fictive ; `null` ailleurs. */
export function cleDeLAdresse(adresse) {
    if (!String(adresse).startsWith(PREFIXE_COPC)) return null;
    return adresse.slice(PREFIXE_COPC.length).split('.')[0];
}
