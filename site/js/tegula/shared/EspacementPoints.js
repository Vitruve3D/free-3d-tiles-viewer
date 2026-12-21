/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  EspacementPoints.js , la distance médiane entre points voisins d'une tuile
 * ============================================================================
 *
 *  Rôle : mesurer l'espacement d'un nuage, d'où le viewer tire la taille à
 *  laquelle il dessine les points. Calcul pur, sans dépendance : il lit un
 *  attribut de positions et une matrice, il rend une longueur en mètres.
 *
 *  Méthode : les points lus sont rangés dans une grille cubique, puis un
 *  échantillon d'entre eux cherche son plus proche voisin dans les 27 cellules
 *  qui l'entourent. On rend la médiane de ces distances.
 *
 *  ⚠️ IL S'EXÉCUTE SUR LE FIL PRINCIPAL, À L'ARRIVÉE DES TUILES : sa durée
 *  retarde l'affichage du modèle. La grille est donc un tableau à indices
 *  entiers, remplie par comptage , aucune chaîne, aucune table, aucune liste
 *  par cellule.
 * ==========================================================================*/

/** En deçà, une médiane de distances ne veut rien dire. */
export const MIN_POINTS_MESURABLES = 64;

/** ⚠️ Lire moins de points les écarte les uns des autres : l'espacement gonfle. */
export const POINTS_LUS_MAX = 4000;

/** Nombre de points qui cherchent leur plus proche voisin. */
const POINTS_INTERROGES = 200;

/** Plancher du côté d'une cellule, en mètres. */
const COTE_MIN = 1e-9;

/**
 * Lit les points et les place dans le repère du monde.
 *
 * ⚠️ MÊME ARITHMÉTIQUE QUE `Vector3.applyMatrix4`, division par w comprise.
 *
 * @returns {{points: Float64Array, min: number[], max: number[]}}
 */
function lirePointsDansLeMonde(attr, e, n) {
    const points = new Float64Array(n * 3);
    let minx = Infinity, miny = Infinity, minz = Infinity;
    let maxx = -Infinity, maxy = -Infinity, maxz = -Infinity;

    // Pas régulier : les points lus couvrent toute la tuile.
    const pas = Math.max(1, Math.floor(attr.count / n));

    for (let i = 0, j = 0; j < n; i += pas, j++) {
        const x = attr.getX(i);
        const y = attr.getY(i);
        const z = attr.getZ(i);

        const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
        const mx = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
        const my = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
        const mz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;

        points[j * 3] = mx;
        points[j * 3 + 1] = my;
        points[j * 3 + 2] = mz;

        if (mx < minx) minx = mx;
        if (mx > maxx) maxx = mx;
        if (my < miny) miny = my;
        if (my > maxy) maxy = my;
        if (mz < minz) minz = mz;
        if (mz > maxz) maxz = mz;
    }

    return { points, min: [minx, miny, minz], max: [maxx, maxy, maxz] };
}

/**
 * Range les points dans une grille cubique de côté `cote`.
 *
 * La grille est dense et bornée : le côté vaut au moins la diagonale divisée
 * par la racine cubique de n/2, donc quelques milliers de cellules au plus.
 *
 * Résultat : les points de la cellule c sont
 * `ordre[debut[c]] .. ordre[debut[c + 1] - 1]`.
 */
function rangerEnGrille(points, n, min, max, cote) {
    // Cellule la plus basse de chaque axe, et nombre de cellules par axe.
    const base = min.map((v) => Math.floor(v / cote));
    const taille = max.map((v, axe) => Math.floor(v / cote) - base[axe] + 1);
    const [nx, ny, nz] = taille;
    const nbCellules = nx * ny * nz;

    // 1. La cellule de chaque point, et l'effectif de chaque cellule.
    //    Un point illisible (NaN) reste à -1 : il n'est le voisin de personne.
    const cellule = new Int32Array(n).fill(-1);
    const debut = new Int32Array(nbCellules + 1);

    for (let i = 0; i < n; i++) {
        const cx = Math.floor(points[i * 3] / cote) - base[0];
        const cy = Math.floor(points[i * 3 + 1] / cote) - base[1];
        const cz = Math.floor(points[i * 3 + 2] / cote) - base[2];
        const c = (cx * ny + cy) * nz + cz;
        if (Number.isNaN(c)) continue;

        cellule[i] = c;
        debut[c + 1]++;
    }

    // 2. Les effectifs cumulés donnent la place de chaque cellule.
    for (let c = 0; c < nbCellules; c++) debut[c + 1] += debut[c];

    // 3. On range les numéros de points à leur place.
    const ordre = new Int32Array(debut[nbCellules]);
    const rempli = debut.slice(0, nbCellules);

    for (let i = 0; i < n; i++) {
        if (cellule[i] >= 0) ordre[rempli[cellule[i]]++] = i;
    }

    return { cellule, debut, ordre, nx, ny, nz };
}

/**
 * Le carré de la distance du point `i` à son plus proche voisin, cherché dans
 * sa cellule et les 26 qui la touchent. `Infinity` s'il n'y en a aucun.
 */
function carreAuPlusProche(points, grille, i) {
    const { cellule, debut, ordre, nx, ny, nz } = grille;
    const c = cellule[i];

    // Les trois indices de la cellule, retrouvés depuis son numéro.
    const cz = c % nz;
    const cy = ((c - cz) / nz) % ny;
    const cx = ((c - cz) / nz - cy) / ny;

    const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2];
    let meilleur = Infinity;

    // Les voisines, bornées aux bords de la grille.
    for (let a = Math.max(0, cx - 1); a <= Math.min(nx - 1, cx + 1); a++) {
        for (let b = Math.max(0, cy - 1); b <= Math.min(ny - 1, cy + 1); b++) {
            const premiere = (a * ny + b) * nz + Math.max(0, cz - 1);
            const derniere = (a * ny + b) * nz + Math.min(nz - 1, cz + 1);

            // Les cellules d'une même colonne se suivent : un seul parcours.
            for (let k = debut[premiere]; k < debut[derniere + 1]; k++) {
                const j = ordre[k];
                if (j === i) continue;

                const dx = points[j * 3] - x;
                const dy = points[j * 3 + 1] - y;
                const dz = points[j * 3 + 2] - z;
                const d = dx * dx + dy * dy + dz * dz;
                if (d < meilleur) meilleur = d;
            }
        }
    }

    return meilleur;
}

/**
 * La distance médiane au plus proche voisin, en mètres.
 *
 * @param {{count: number, getX: Function, getY: Function, getZ: Function}} attr
 *        les positions de la tuile, dans son repère
 * @param {ArrayLike<number>} matrice  les 16 éléments de sa matrice monde
 * @returns {number} l'espacement, ou 0 s'il n'est pas mesurable
 */
export function espacementMedian(attr, matrice) {
    const n = Math.min(attr.count, POINTS_LUS_MAX);
    if (n < MIN_POINTS_MESURABLES) return 0;

    // 1. Les points, et la boîte qui les contient.
    const { points, min, max } = lirePointsDansLeMonde(attr, matrice, n);
    const diagonale = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    if (!(diagonale > 0 && diagonale < Infinity)) return 0;

    // 2. La grille, à raison d'environ deux points par cellule d'un volume plein.
    const cote = Math.max(diagonale / Math.cbrt(n / 2), COTE_MIN);
    const grille = rangerEnGrille(points, n, min, max, cote);

    // 3. L'échantillon interroge son voisinage.
    const distances = new Float64Array(n);
    let trouvees = 0;
    const pas = Math.max(1, Math.floor(n / POINTS_INTERROGES));

    for (let i = 0; i < n; i += pas) {
        if (grille.cellule[i] < 0) continue;

        const carre = carreAuPlusProche(points, grille, i);
        if (carre < Infinity) distances[trouvees++] = Math.sqrt(carre);
    }

    if (!trouvees) return 0;

    // 4. La médiane.
    const triees = distances.subarray(0, trouvees).sort();
    return triees[Math.floor(trouvees / 2)];
}
