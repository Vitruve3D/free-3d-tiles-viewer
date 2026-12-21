/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PointsModele.js , lecture des points d'un nuage, normales, couleurs sRVB
 * ============================================================================
 *
 * Rôle : reconnaître une tuile de nuage, lire ses VRAIS points (attribut d'instance du mandataire de
 * quads, sinon `position`), estimer le sol, calculer des normales, convertir les couleurs sRVB en linéaire,
 * convertir un seuil de sélection en mètres vers l'espace local d'une tuile (`seuilLocal`).
 *
 * Dépendances : Three.js.
 * ⚠️ Sous le moteur unifié un nuage est un mandataire de quads : tout lecteur de positions passe par
 * `positionsDe`/`positionsDeLObjet`, jamais par `attributes.position` en direct. ⚠️ `isPointCloudTile`
 * remplace `isPoints`, faux pour les mandataires.
 *
 * ==========================================================================*/

import * as THREE from 'three';

const _ech = new THREE.Vector3();


/**
 * Le seuil de sélection d'un nuage, exprimé DANS L'ESPACE LOCAL de la tuile.
 *
 * ⚠️⚠️ `Points.raycast` compare le seuil en coordonnées LOCALES et ne le
 * rapporte qu'à `object.scale`, jamais à l'échelle des ancêtres. Avec
 * `KHR_mesh_quantization`, les positions sont des entiers et toute l'échelle vit
 * dans la matrice du nœud glTF, donc chez un parent : sans conversion, un seuil
 * en mètres ne touche rien (entiers bruts) ou accroche tout ce qui passe près de
 * la tuile (entiers normalisés, espace local [-1, 1]).
 *
 * @param {THREE.Object3D} objet       le nuage de la tuile
 * @param {number}         seuilMonde  le seuil voulu, en mètres
 * @returns {number} le seuil à poser sur le lanceur de rayon
 */
export function seuilLocal(objet, seuilMonde) {
    _ech.setFromMatrixScale(objet.matrixWorld);
    const s = (_ech.x + _ech.y + _ech.z) / 3;
    if (!(s > 0)) return seuilMonde;
    // Three divise ensuite par la moyenne de `object.scale` : on la rend.
    const so = (objet.scale.x + objet.scale.y + objet.scale.z) / 3 || 1;
    return (seuilMonde / s) * so;
}

/**
 * Normales de sommet d'une géométrie qui n'en porte pas, comme
 * `computeVertexNormals`, mais en lisant le tableau typé DIRECTEMENT.
 *
 * Les exports Metashape et les imports directs n'ont pas d'attribut `NORMAL`,
 * et leurs positions sont QUANTIFIÉES et entrelacées (`Int16`,
 * `KHR_mesh_quantization`). Sur elles, `computeVertexNormals` lit chaque
 * composante par `getX()`, qui dénormalise une à une : c'était ~13 % du fil
 * principal pendant un raffinement, 3,0 à 3,4 ms par tuile sur Vésone.
 *
 * ⚠️ MÊME RÉSULTAT, et c'est mesuré : 364 378 sommets comparés, écart maximal
 * 0°. Même formule , normale de face (C−B)×(A−B) accumulée par sommet puis
 * renormalisée , et la dénormalisation n'y change rien : elle est un facteur
 * UNIFORME sur les trois axes, qu'efface la renormalisation. 5,8 à 8,8 fois
 * plus rapide. Voir docs/audits/AUDIT_RAFFINEMENT_CHARGEMENT.md, § 3.1.
 *
 * Hors du cas indexé, on rend la main à `computeVertexNormals`.
 * `?normales=three` force l'ancien chemin, pour l'A/B.
 */
let _normalesThree = null;

export function calculerNormales(geometry) {
    if (_normalesThree === null) {
        try { _normalesThree = new URLSearchParams(location.search).get('normales') === 'three'; }
        catch (_) { _normalesThree = false; }
    }
    const pos = geometry?.attributes?.position, idx = geometry?.index;
    if (_normalesThree || !pos || !idx) { geometry?.computeVertexNormals(); return; }

    const inter = pos.isInterleavedBufferAttribute === true;
    const p   = inter ? pos.data.array  : pos.array;
    const st  = inter ? pos.data.stride : pos.itemSize;
    const off = inter ? pos.offset      : 0;
    const I = idx.array, nIdx = idx.count, acc = new Float32Array(pos.count * 3);

    for (let k = 0; k + 2 < nIdx; k += 3) {
        const ia = I[k], ib = I[k + 1], ic = I[k + 2];
        const a = ia * st + off, b = ib * st + off, c = ic * st + off;
        const bx = p[b], by = p[b + 1], bz = p[b + 2];
        const cbx = p[c] - bx, cby = p[c + 1] - by, cbz = p[c + 2] - bz;
        const abx = p[a] - bx, aby = p[a + 1] - by, abz = p[a + 2] - bz;
        const nx = cby * abz - cbz * aby, ny = cbz * abx - cbx * abz, nz = cbx * aby - cby * abx;
        let j = ia * 3; acc[j] += nx; acc[j + 1] += ny; acc[j + 2] += nz;
        j = ib * 3;     acc[j] += nx; acc[j + 1] += ny; acc[j + 2] += nz;
        j = ic * 3;     acc[j] += nx; acc[j + 1] += ny; acc[j + 2] += nz;
    }
    for (let j = 0; j < acc.length; j += 3) {
        const x = acc[j], y = acc[j + 1], z = acc[j + 2];
        const l = Math.hypot(x, y, z) || 1;
        acc[j] = x / l; acc[j + 1] = y / l; acc[j + 2] = z / l;
    }
    geometry.setAttribute('normal', new THREE.BufferAttribute(acc, 3));
}

/**
 * Donne à un maillage de tuile les normales dont son matériau a besoin. À
 * appeler APRÈS avoir posé le matériau, à chaque endroit qui en pose un.
 *
 * Une tuile sans `NORMAL` est ombrée à facettes par GLTFLoader (`flatShading`) :
 * la carte graphique déduit la normale de la géométrie et ne lit aucun tampon.
 * Seuls les matériaux sans `flatShading` (modes Normales, Relief, Rayons X,
 * ombrage directionnel, matériaux « unlit » convertis) les lisent.
 *
 * Le calcul n'a lieu que pour eux : fait à l'arrivée de chaque tuile, il
 * coûterait du temps de raffinement et de la mémoire pour rien.
 * ⚠️ SAUF SOUS LE MOTEUR WEBGL, qui passe `toutDeSuite` : des normales ajoutées
 * après le premier dessin d'une tuile n'y sont pas toujours liées (silhouette
 * blanche sous l'ombrage directionnel), et son occlusion ambiante les lit même
 * sur une tuile à facettes.
 * ⚠️ Un matériau de tuile posé sans cet appel serait noir ou faux sur les
 * modèles sans `NORMAL`.
 *
 * @param {THREE.Mesh} maillage  maillage de tuile, matériau déjà posé
 * @param {{toutDeSuite?: boolean}} [options]  calculer sans regarder le matériau
 */
export function assurerNormales(maillage, { toutDeSuite = false } = {}) {
    const geometrie = maillage?.geometry;
    if (!geometrie || geometrie.attributes.normal) return;

    // Un maillage peut porter plusieurs matériaux : un seul qui lit suffit.
    const materiaux = [].concat(maillage.material);
    if (!toutDeSuite && materiaux.every((materiau) => materiau?.flatShading)) return;

    calculerNormales(geometrie);
}

/**
 * Cet objet de scène porte-t-il de la géométrie de nuage de points ?
 *
 * `isPoints` de Three.js suffirait aujourd'hui, mais il DEVIENDRA FAUX à la
 * migration WebGPU : WGSL n'ayant pas de `gl_PointSize`, les nuages passeront de
 * `THREE.Points` à des quads instanciés, donc à des `Mesh`. Or ce drapeau sert de
 * filtre NÉGATIF aux raycasts de maillage : sans marqueur qui lui survive, le
 * picking des maillages se mettrait à accrocher les quads sans lever la moindre
 * erreur. Voir `docs/audits/WEBGPU_AUDIT.md`, § 4.3.
 *
 * Les deux sont testés, et c'est volontaire : `userData.isPointCloud` n'est posé
 * qu'au passage de `TegulaPointCloudManager.applyMaterial`, `isPoints` couvre
 * l'intervalle entre le chargement de la tuile et ce moment.
 */
export function isPointCloudTile(obj) {
    return !!obj && (obj.userData?.isPointCloud === true || obj.isPoints === true);
}

/**
 * Le nom de l'attribut d'instance qui porte les points, sous le moteur unifié.
 *
 * ⚠️ IL EST DÉFINI ICI, ET NON IMPORTÉ DE `PointsTSL.js` : ce module-là
 * tire `three/tsl`, et l'importer depuis le tronc commun ferait entrer tout le
 * système de nœuds dans le paquet de TOUS les visiteurs , la régression qui ne
 * se voit pas. `PointsTSL.js` exporte la même valeur, et un contrôle du
 * banc d'essai vérifie qu'elles ne divergent pas.
 */
export const ATTR_POSITION_INSTANCE = 'instancePosition';

/**
 * Les positions PROPRES de cet objet : ses sommets s'il est maillé, ses points
 * s'il est un nuage.
 *
 * ⚠️⚠️ SECOND VOLET DE LA PRÉPARATION WEBGPU, ET LE PLUS COÛTEUX À RATTRAPER.
 * `isPointCloudTile` protège les FILTRES ; cette fonction protège les LECTURES,
 * qui sont un problème distinct et plus grave.
 *
 * Aujourd'hui `geometry.attributes.position` contient les points d'un nuage.
 * Après bascule il contiendra **les quatre coins du quad** partagé, et les
 * positions vivront dans un attribut d'INSTANCE. Tout code qui itère
 * `pos.count` en tirant une grandeur physique , un barycentre, des axes
 * propres, une altitude minimale , rendrait alors un résultat calculé sur un
 * carré de deux triangles. **Sans lever la moindre erreur.**
 *
 * C'est exactement la panne que `docs/audits/WEBGPU_AUDIT.md` § 4.3 désigne comme la pire :
 * « `intersectFast` rendrait des points faux ». Le jour venu, cette fonction
 * est le seul endroit à changer.
 *
 * ⚠️⚠️ ELLE N'EXISTAIT PAS. Ce bloc était orphelin , le commentaire avait été
 * écrit, la fonction jamais, et il s'était recollé sur la constante suivante.
 * `CLAUDE.md` l'annonçait pourtant comme « le seul endroit à changer le jour
 * venu ». Constaté en préparant précisément ce portage : la garde
 * annoncée n'a jamais protégé quoi que ce soit.
 *
 * ⚠️ ELLE N'EST PLUS NEUTRE, ET C'EST TOUT SON OBJET : sous le moteur unifié,
 * une tuile de nuage est un `Mesh` dont `geometry.attributes.position` porte
 * **les quatre coins du quad**, les points vivant dans l'attribut d'instance
 * `instancePosition`. Tout appelant qui lirait `position` y trouverait un carré
 * de deux triangles, et rendrait un barycentre, une normale ou un point de
 * picking FAUX, sans lever la moindre erreur.
 *
 * @param {THREE.Object3D|THREE.BufferGeometry} cible l'objet ou sa géométrie
 * @returns {THREE.BufferAttribute|null}
 */
export function positionsDeLObjet(cible) {
    const g = cible?.isBufferGeometry ? cible : cible?.geometry;
    if (!g) return null;
    // Chemin des quads instanciés : les points sont dans l'attribut d'instance.
    const inst = g.getAttribute?.(ATTR_POSITION_INSTANCE);
    if (inst) return inst;
    return g.getAttribute?.('position') ?? null;
}

/**
 * Attribut des positions d'un objet : les POINTS d'un nuage, jamais les quatre
 * coins du quad de son mandataire (voir `positionsDeLObjet`). Maillages et
 * nuages porteurs rendent `position`, comme avant.
 */
export function positionsDe(obj) {
    return positionsDeLObjet(obj);
}

/**
 * Z du SOL d'un modèle, dans le repère de la scène : 2e centile du Z de ~4000
 * points échantillonnés. Un percentile et non le minimum (points aberrants sous
 * le sol, banals en photogrammétrie) ni la boîte du tileset (trop large).
 * Point de vérité unique : le fond cartographique s'y cale, et la borne
 * verticale de la caméra (`tools/BorneSol.js`) s'y arrête.
 *
 * @returns {number|null} null si rien (ou trop peu) n'est chargé
 */
export function estimerSolZ(modelGroup) {
    const TARGET_SAMPLES = 4000;
    const PERCENTILE = 0.02;

    modelGroup.updateMatrixWorld(true);

    const carriers = [];
    let total = 0;
    modelGroup.traverse(o => {
        const pos = positionsDe(o);
        if (!pos || pos.count === 0) return;
        carriers.push(o);
        total += pos.count;
    });
    if (total === 0) return null;

    const step = Math.max(1, Math.floor(total / TARGET_SAMPLES));
    const vec = new THREE.Vector3();
    const zs = [];
    for (const o of carriers) {
        const pos = positionsDe(o);
        for (let i = 0; i < pos.count; i += step) {
            vec.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            zs.push(vec.z);
        }
    }
    if (zs.length < 20) return null;

    zs.sort((a, b) => a - b);
    return zs[Math.floor(zs.length * PERCENTILE)];
}

// ---------------------------------------------------------------------------
// ⚠️⚠️ py3dtiles ÉCRIT DU sRVB LÀ OÙ LA SPÉCIFICATION ATTEND DU LINÉAIRE
// ---------------------------------------------------------------------------
//
// glTF 2.0 impose `COLOR_0` en espace LINÉAIRE, et le format `.pnts` de 3D
// Tiles 1.0 suit la même convention. py3dtiles y recopie les octets du LAS tels
// quels, c'est-à-dire du sRVB. Mesuré sur `test-petit.las` :
// py3dtiles écrit 150,7 quand la source vaut 150,1, là où Mago écrit 87,3,
// c'est-à-dire exactement la conversion sRVB → linéaire de cette valeur.
//
// Three.js tient les couleurs de sommet pour LINÉAIRES et les encode en sortie.
// Un nuage py3dtiles ressort donc ENCODÉ DEUX FOIS, donc trop clair : mesuré
// +88 % sur la sortie 1.1 et +35 % sur un `.pnts` hérité.
//
// ⚠️ CE DÉFAUT SERAIT MASQUÉ par l'absence d'encodage sRVB
//    dans la passe de composition de l'EDL, qui retirerait 28 à 53 %. Les deux
//    fautes se compenseraient grossièrement, et corriger la première SEULE ferait
//    basculer ces nuages du trop sombre au trop clair.
//
// Le tableau est en Uint16 normalisé et non en Uint8 : la conversion écrase les
// valeurs basses (l'octet sRVB 10 vaut 0,003 en linéaire, soit moins d'un
// niveau sur 255), ce qui poserait des paliers dans les ombres. Six octets par
// point au lieu de trois, sur les seules tuiles réellement chargées.
const _LUT_SRVB_LINEAIRE = /* @__PURE__ */ (() => {
    const t = new Uint16Array(256);
    for (let i = 0; i < 256; i++) {
        const c = i / 255;
        const l = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        t[i] = Math.round(l * 65535);
    }
    return t;
})();

/**
 * Convertit les couleurs de sommet d'un sous-arbre de sRVB vers le linéaire.
 * Idempotent : un marqueur sur la géométrie interdit la double conversion.
 *
 * @param {THREE.Object3D} racine
 * @returns {number} nombre de géométries converties
 */
export function convertirCouleursSRVBenLineaire(racine) {
    let n = 0;
    racine?.traverse?.((o) => {
        const g = o.geometry;
        const a = g?.getAttribute?.('color');
        if (!a || g.userData.couleursLineaires) return;
        const src = a.array;
        if (!(src instanceof Uint8Array || src instanceof Uint8ClampedArray)) return;

        const dst = new Uint16Array(src.length);
        const avecAlpha = a.itemSize === 4;
        for (let i = 0; i < src.length; i++) {
            // ⚠️ L'ALPHA N'EST PAS UNE COULEUR : il ne se convertit pas, il se
            //    remet seulement à l'échelle des 16 bits (255 × 257 = 65 535).
            dst[i] = (avecAlpha && (i & 3) === 3) ? src[i] * 257 : _LUT_SRVB_LINEAIRE[src[i]];
        }
        g.setAttribute('color', new THREE.BufferAttribute(dst, a.itemSize, true));
        g.userData.couleursLineaires = true;
        n++;
    });
    return n;
}
