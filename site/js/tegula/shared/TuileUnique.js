/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TuileUnique.js , le tileset à tuile unique qui enveloppe un GLB nu
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : le cœur ouvre un `.glb` donné directement, sans tileset fabriqué par
 *  le serveur. Il lit le morceau JSON du fichier (en tête, sans rien décoder),
 *  en tire la boîte englobante du modèle rendu, et fabrique le `tileset.json`
 *  minimal d'une seule tuile, servi ensuite au moteur de tuiles comme n'importe
 *  quel autre (voir `core/GlbNu.js`).
 *
 *  Calcul pur : aucune dépendance, aucun accès réseau.
 *
 *  ⚠️ MÊME RÈGLE QUE LE SERVEUR : `boite_tuile_unique` et
 *  `tileset_tuile_unique` de `django/uploads/glb_pbr.py`, qui enveloppent un
 *  GLB conservé tel quel à l'import. Les deux sont éprouvées sur les mêmes
 *  fixtures (`django/uploads/tests/fixtures/glb_pbr/`, champ `_attendu.boite`)
 *  par `tests/coherence/tuile_unique.test.mjs` et `test_glb_pbr.py` : toute
 *  retouche se fait des deux côtés.
 *
 *  ⚠️ LA BOÎTE EST DANS LE REPÈRE DE LA TUILE, DONC Z-UP. Le glTF est Y-up par
 *  contrat et le moteur tourne chaque contenu de (x, y, z) vers (x, -z, y) ;
 *  une boîte laissée en Y-up serait couchée, et le cadrage avec elle.
 * ==========================================================================*/

/** Signature d'un fichier GLB (« glTF » en petit-boutiste). */
const MAGIQUE_GLB = 0x46546C67;

/** Type du premier morceau d'un GLB : « JSON ». */
const MORCEAU_JSON = 0x4E4F534A;

/** Longueur de l'en-tête GLB (12 octets) plus celui du morceau JSON (8). */
export const TETE_GLB = 20;

/** Profondeur maximale de graphe parcourue : garde contre un cycle. */
const PROFONDEUR_MAX = 64;

const IDENTITE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * La longueur du morceau JSON annoncée par les 20 premiers octets d'un GLB.
 * @param {ArrayBuffer} tete  au moins `TETE_GLB` octets
 * @returns {number} la longueur, en octets
 * @throws {Error} si ce n'est pas un GLB à morceau JSON en tête
 */
export function longueurMorceauJson(tete) {
    if (tete.byteLength < TETE_GLB) throw new Error('fichier trop court pour un GLB');
    const vue = new DataView(tete);
    if (vue.getUint32(0, true) !== MAGIQUE_GLB) throw new Error('ce fichier n\'est pas un GLB');
    if (vue.getUint32(16, true) !== MORCEAU_JSON) throw new Error('GLB sans morceau JSON en tête');
    return vue.getUint32(12, true);
}

/** Produit de matrices 4×4 en colonne-majeur (convention glTF), a·b. */
function multiplier(a, b) {
    const r = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) {
        for (let l = 0; l < 4; l++) {
            let s = 0;
            for (let k = 0; k < 4; k++) s += a[k * 4 + l] * b[c * 4 + k];
            r[c * 4 + l] = s;
        }
    }
    return r;
}

/** La matrice locale d'un nœud : `matrix`, ou translation, rotation, échelle. */
function matriceDuNoeud(n) {
    if (n.matrix) return n.matrix.map(Number);
    const t = n.translation || [0, 0, 0];
    const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
    const s = n.scale || [1, 1, 1];
    const m = [
        1 - 2 * (y * y + z * z), 2 * (x * y + z * w),     2 * (x * z - y * w),     0,
        2 * (x * y - z * w),     1 - 2 * (x * x + z * z), 2 * (y * z + x * w),     0,
        2 * (x * z + y * w),     2 * (y * z - x * w),     1 - 2 * (x * x + y * y), 0,
        t[0],                    t[1],                    t[2],                    1,
    ];
    for (let c = 0; c < 3; c++) {
        for (let l = 0; l < 3; l++) m[c * 4 + l] *= s[c];
    }
    return m;
}

/** Un point transporté par une matrice 4×4. */
function appliquer(m, p) {
    return [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ];
}

/**
 * Les nœuds racines RENDUS : ceux de la scène par défaut ; sans scène, tout
 * nœud qui n'est l'enfant de personne. Même règle que `_racines` du serveur.
 */
function racines(doc) {
    const scenes = doc.scenes || [];
    if (scenes.length) {
        let i = doc.scene ?? 0;
        if (!(i >= 0 && i < scenes.length)) i = 0;
        return [...(scenes[i].nodes || [])];
    }
    const noeuds = doc.nodes || [];
    const enfants = new Set(noeuds.flatMap((n) => n.children || []));
    return noeuds.map((_, i) => i).filter((i) => !enfants.has(i));
}

/**
 * Élargit les bornes `lo`/`hi` aux huit coins de la boîte d'un accesseur
 * POSITION, transportés par la matrice du nœud.
 */
function elargirAuxCoins(acc, matrice, lo, hi) {
    const mn = acc.min, mx = acc.max;
    if (!mn || !mx || mn.length < 3 || mx.length < 3) {
        throw new Error('un accesseur POSITION de ce GLB n\'a pas de bornes min/max');
    }
    for (const cx of [mn[0], mx[0]]) {
        for (const cy of [mn[1], mx[1]]) {
            for (const cz of [mn[2], mx[2]]) {
                const w = appliquer(matrice, [Number(cx), Number(cy), Number(cz)]);
                for (let k = 0; k < 3; k++) {
                    lo[k] = Math.min(lo[k], w[k]);
                    hi[k] = Math.max(hi[k], w[k]);
                }
            }
        }
    }
}

/**
 * La boîte englobante du modèle rendu, depuis les `min`/`max` des accesseurs
 * POSITION transportés par les matrices du graphe : aucun décodage.
 *
 * @param {object} doc  le document glTF (morceau JSON)
 * @returns {{centre: number[], demi_axes: number[], diagonale_m: number, box: number[]}}
 *          en repère Z-up de la tuile
 * @throws {Error} si un accesseur n'a pas de bornes, ou si rien n'est rendu
 */
export function boiteTuileUnique(doc) {
    const accessors = doc.accessors || [];
    const meshes = doc.meshes || [];
    const nodes = doc.nodes || [];
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];

    const visiter = (i, parent, prof) => {
        if (i >= nodes.length || prof > PROFONDEUR_MAX) return;
        const n = nodes[i];
        const matrice = multiplier(parent, matriceDuNoeud(n));
        if (n.mesh !== undefined && n.mesh < meshes.length) {
            for (const prim of meshes[n.mesh].primitives || []) {
                const pos = (prim.attributes || {}).POSITION;
                if (pos === undefined || pos >= accessors.length) continue;
                elargirAuxCoins(accessors[pos], matrice, lo, hi);
            }
        }
        for (const c of n.children || []) visiter(c, matrice, prof + 1);
    };
    for (const r of racines(doc)) visiter(r, IDENTITE, 0);

    if (![...lo, ...hi].every(Number.isFinite)) {
        throw new Error('ce GLB ne rend aucune géométrie');
    }

    const centreY = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const demiY = [0, 1, 2].map((k) => (hi[k] - lo[k]) / 2);
    // Y-up → Z-up de la tuile : (x, y, z) → (x, -z, y).
    const centre = [centreY[0], -centreY[2], centreY[1]];
    const demi = [demiY[0], demiY[2], demiY[1]];
    return {
        centre,
        demi_axes: demi,
        diagonale_m: Math.sqrt(demiY.reduce((s, d) => s + (2 * d) ** 2, 0)),
        box: [...centre, demi[0], 0, 0, 0, demi[1], 0, 0, 0, demi[2]],
    };
}

/**
 * Le `tileset.json` minimal d'une seule tuile. La racine est une feuille
 * (`geometricError` 0) ; celui du tileset vaut la diagonale, qu'un lecteur
 * conforme attend sans qu'il décide de rien ici.
 *
 * @param {object} boite  rendue par `boiteTuileUnique`
 * @param {string} uri    adresse du GLB (ABSOLUE quand le tileset est servi
 *                        depuis une adresse `blob:`)
 */
export function tilesetTuileUnique(boite, uri) {
    return {
        asset: { version: '1.1', generator: 'Tegula' },
        geometricError: boite.diagonale_m,
        root: {
            boundingVolume: { box: boite.box },
            geometricError: 0,
            refine: 'REPLACE',
            content: { uri },
        },
    };
}

/**
 * L'adresse désigne-t-elle un GLB nu ? On juge l'extension du chemin, sans la
 * requête ni le fragment.
 * @param {string} adresse
 */
export function estGlbNu(adresse) {
    if (typeof adresse !== 'string') return false;
    // Regex : « .glb » en fin de chemin, avant une éventuelle requête ou ancre.
    return /\.glb(?:[?#]|$)/i.test(adresse);
}

/**
 * Le modèle est-il un GLB entier, servi en une seule tuile ? Soit un GLB PBR
 * conservé tel quel par le produit (tileset écrit à l'import), soit un `.glb`
 * nu ouvert par le cœur. C'est la seule question que posent le chargement
 * (progression en octets, BC7, pas d'élagage) : un fichier unique et lourd, sans
 * pyramide.
 *
 * ⚠️ SYNCHRONE, DÈS LA CONSTRUCTION DU MOTEUR : on lit l'adresse demandée, pas
 * le tileset fabriqué, qui n'existe qu'après la lecture du GLB.
 *
 * @param {object} params  les paramètres du moteur (`v.params`)
 */
export function estUnGlbEntier(params) {
    return params?.provenance === 'glb_conserve' || estGlbNu(params?.ModelPath);
}
