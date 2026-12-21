/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Plan.js , ajustement d'un plan à des points, et vecteurs en tableaux
 * ============================================================================
 *
 *  Rôle : le plan dominant d'un ensemble de points (moindres carrés), sa
 *  qualité, l'orientation d'une normale vers un côté, et les opérations de
 *  vecteurs `[x, y, z]` dont ces calculs ont besoin.
 *
 *  Calcul pur, sans Three.js ni scène, éprouvé hors navigateur
 *  (`tests/unit/calage.test.mjs`). Trois consommateurs : la normale d'un point
 *  d'intérêt posé sur un nuage (`PointCloudManager`), la lumière rasante
 *  (`LumiereRasante`) et le calage (`Calage.js`), qui importent tous ce fichier
 *  plutôt que d'en recopier la covariance.
 *
 *  Dépendances : aucune.
 * ============================================================================
 */

/** Radians vers degrés. */
export const DEG = 180 / Math.PI;

/* ─── Vecteurs, en tableaux de trois nombres ─────────────────────────────── */

export const sous = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const point = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const croix = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
export const norme = (a) => Math.sqrt(point(a, a));

export function normaliser(a) {
    const n = norme(a);
    if (!(n > 0)) return null;   // `!(n > 0)` attrape aussi NaN
    return [a[0] / n, a[1] / n, a[2] / n];
}

/* ─── Ajustement de plan ─────────────────────────────────────────────────── */

/**
 * Ajuste un plan à N points (N ≥ 3) au sens des moindres carrés, et rend de quoi
 * juger la qualité du geste.
 *
 * ⚠️ PAS DE DÉCOMPOSITION EN VALEURS PROPRES. La normale s'obtient par les trois
 * mineurs de la matrice de covariance, dont on retient le plus grand. C'est la
 * méthode employée par PCL, elle donne exactement le même résultat que le plus
 * petit vecteur propre, et elle ne peut pas diverger sur un nuage dégénéré : le
 * plus grand mineur y tend simplement vers zéro, ce qui se teste.
 *
 * @param {number[][]} points, au moins trois points `[x, y, z]`
 * @returns {{normale:number[], centre:number[], residu:number, residuMax:number,
 *            etendue:number, elancement:number, incertitudeDeg:number}|null}
 *   `normale` est unitaire mais de SIGNE ARBITRAIRE, voir `orienterVers`.
 *   `residu` est l'écart moyen des points au plan, en unités du modèle.
 *   `elancement` vaut 1 sur un nuage bien réparti et tend vers 0 s'il s'aligne.
 */
export function ajusterPlan(points) {
    if (!Array.isArray(points) || points.length < 3) return null;
    const n = points.length;

    const centre = [0, 0, 0];
    for (const p of points) { centre[0] += p[0]; centre[1] += p[1]; centre[2] += p[2]; }
    centre[0] /= n; centre[1] /= n; centre[2] /= n;

    let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
    for (const p of points) {
        const r = sous(p, centre);
        xx += r[0] * r[0]; xy += r[0] * r[1]; xz += r[0] * r[2];
        yy += r[1] * r[1]; yz += r[1] * r[2]; zz += r[2] * r[2];
    }

    const dx = yy * zz - yz * yz;
    const dy = xx * zz - xz * xz;
    const dz = xx * yy - xy * xy;
    const dmax = Math.max(dx, dy, dz);
    if (!(dmax > 0)) return null;   // les points sont confondus ou alignés

    let brute;
    if (dmax === dx)      brute = [dx,                yz * xz - xy * zz, xy * yz - xz * yy];
    else if (dmax === dy) brute = [yz * xz - xy * zz, dy,                xy * xz - yz * xx];
    else                  brute = [xy * yz - xz * yy, xy * xz - yz * xx, dz];

    const normale = normaliser(brute);
    if (!normale) return null;

    // Résidus, et étendue réelle du geste. Un plan ajusté sur vingt centimètres
    // ne dit rien de l'aplomb d'un bâtiment de dix mètres : c'est `etendue` qui
    // le révèle, pas le résidu, lequel serait même excellent.
    let somme = 0, max = 0, etendue = 0, r2Somme = 0;
    for (const p of points) {
        const e = Math.abs(point(sous(p, centre), normale));
        somme += e;
        if (e > max) max = e;
        // Rayon dans le plan, pour l'incertitude angulaire.
        const r = sous(p, centre);
        r2Somme += point(r, r) - e * e;
    }
    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const d = norme(sous(points[i], points[j]));
            if (d > etendue) etendue = d;
        }
    }
    const residu = somme / n;
    const rayonRms = Math.sqrt(Math.max(r2Somme / n, 0));

    // Élancement : rapport des deux étendues principales DANS le plan. Trois
    // points presque alignés donnent un résidu nul et une normale pourtant
    // arbitraire, le résidu seul ne peut pas voir ce défaut, il faut celui-ci.
    const elancement = _elancementDansPlan(points, centre, normale);

    return {
        normale, centre, residu, residuMax: max, etendue, elancement, rayonRms,
        // Ordre de grandeur, pas une covariance rigoureuse : de combien la
        // normale peut basculer si les points s'écartent du plan de `residu`.
        incertitudeDeg: rayonRms > 0 ? Math.atan(residu / rayonRms) * DEG : Infinity,
    };
}

/** Rapport des deux étendues principales dans le plan, entre 0 et 1. */
function _elancementDansPlan(points, centre, normale) {
    // Base du plan : un vecteur perpendiculaire à la normale, et son complément.
    const aide = Math.abs(normale[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = normaliser(croix(normale, aide));
    const w = croix(normale, u);

    let a = 0, b = 0, c = 0;
    for (const p of points) {
        const r = sous(p, centre);
        const x = point(r, u), y = point(r, w);
        a += x * x; b += x * y; c += y * y;
    }
    // Valeurs propres d'une matrice symétrique 2×2, forme fermée.
    const t = (a + c) / 2;
    const d = Math.sqrt(Math.max(((a - c) / 2) ** 2 + b * b, 0));
    const grand = t + d, petit = t - d;
    if (!(grand > 0)) return 0;
    return Math.sqrt(Math.max(petit, 0) / grand);
}

/**
 * Oriente une normale du même côté qu'un vecteur de référence.
 *
 * ⚠️ INDISPENSABLE. Un ajustement de plan rend `±n` indifféremment : le signe
 * dépend de l'ordre dans lequel les points ont été cliqués, ce dont
 * l'utilisateur n'a évidemment pas conscience. Sans ce redressement, un modèle
 * sur deux se retrouverait la tête en bas.
 */
export function orienterVers(normale, reference) {
    return point(normale, reference) < 0
        ? [-normale[0], -normale[1], -normale[2]]
        : normale.slice();
}
