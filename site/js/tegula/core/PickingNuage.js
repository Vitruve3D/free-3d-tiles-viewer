/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PickingNuage.js , le choix des points visés dans un nuage
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : répondre à « quel point du nuage est sous le curseur ? », en espace
 *  ÉCRAN, avec un seuil en pixels constant quelle que soit la distance de la
 *  caméra (≠ `raycaster.params.Points.threshold`, qui vaut 1 m par défaut et
 *  rend la projection sur le rayon, jamais le point réel) ; et estimer la
 *  normale locale d'un point désigné, faute de faces.
 *
 *  Calcul sans état : des fonctions pures, qui reçoivent le viewer quand il
 *  leur faut la caméra, le groupe des tuiles ou le filtre des champs
 *  scalaires. `TegulaPointCloudManager` les expose par `pick`,
 *  `intersectFast` et `normaleLocale`, les noms que lisent ses appelants
 *  (`Picking.js`, `InteractionManager.js`) et les sondes.
 *
 *  ⚠️ Les points RÉELS se lisent par `positionsDeLObjet`, jamais par
 *  `attributes.position` : sous le moteur unifié, celle-ci porte les quatre
 *  coins du quad instancié.
 *
 *  Dépendances : three, shared/Plan.js, shared/Utils.js.
 * ==========================================================================*/

import * as THREE from 'three';
// ⚠️ RÉEMPLOYÉ, PAS RECOPIÉ : le calage ajuste déjà un plan par covariance,
// et deux implémentations de la même mathématique divergeraient.
import { ajusterPlan } from '../shared/Plan.js';
import { isPointCloudTile, positionsDeLObjet } from '../shared/Utils.js';

// ⚠️ TEMPORAIRES DE MODULE , la convention du dépôt pour les chemins chauds.
// `_sphereMonde` évite deux clones de sphère par tuile candidate ; `_mScan` et
// `_wScan` servent le balayage d'une tuile, appelé PAR POINT.
const _sphereMonde = new THREE.Sphere();
const _mScan = new THREE.Matrix4();
const _wScan = new THREE.Vector3();

/**
 * Collecte tous les objets THREE.Points visibles dont la bounding sphere
 * est intersectée par le rayon donné.
 */
export function collecterCandidats(viewer, ray) {
    const result = [];
    const root = viewer.tilesRenderer?.group || viewer.scene;
    if (!root) return result;

    root.traverse(obj => {
        if (!isPointCloudTile(obj) || obj.visible === false) return;
        const geom = obj.geometry;
        // ⚠️ `positionsDeLObjet`, ET NON `attributes.position` : sous le
        // moteur unifié cette dernière porte les QUATRE COINS DU QUAD.
        if (!positionsDeLObjet(obj)) return;
        if (!geom.boundingSphere) geom.computeBoundingSphere();
        if (!geom.boundingSphere) return;
        // ⚠️ Temporaire de module : cette ligne s'exécute pour CHAQUE tuile
        // visible , environ 700 sur « Arbanats » , avant même le test
        // d'intersection, donc à chaque picking.
        const sphere = _sphereMonde.copy(geom.boundingSphere).applyMatrix4(obj.matrixWorld);
        if (ray.intersectsSphere(sphere)) result.push(obj);
    });

    return result;
}

/**
 * Intersection rapide en espace écran pour un objet THREE.Points unique.
 *
 * Algorithme :
 *  1. Rejet rapide par bounding sphere (espace monde)
 *  2. Pour chaque point (sous-échantillonné si >250 000) :
 *     a. Projection en espace écran (NDC → pixels)
 *     b. Distance pixel au curseur — seuil constant indépendant de la distance
 *     c. t = projection sur le rayon → sélectionne le point le plus proche
 *
 * Note : ne configure pas raycaster.params.Points.threshold intentionnellement.
 * Le seuil pixel est invariant de la distance, ce qui donne une meilleure UX.
 *
 * @param {THREE.Points}  points     - Objet point cloud à tester
 * @param {THREE.Ray}     ray        - Rayon en espace monde
 * @param {number}        clientX/Y  - Coordonnées curseur (viewport)
 * @param {DOMRect}       rect       - getBoundingClientRect() du canvas
 * @param {object}        options    - { camera, maxPixelDist }
 * @returns {{ type, object, index, point, t, pixelDist2 } | null}
 */
export function intersectionRapide(viewer, points, ray, clientX, clientY, rect, options = {}) {
    if (!isPointCloudTile(points)) return null;

    const camera       = options.camera || viewer.camera;
    const maxPixelDist = options.maxPixelDist ?? 6;
    if (!ray?.origin || !ray?.direction) return null;

    const geometry = points.geometry;
    // ⚠️⚠️ LES POINTS RÉELS, JAMAIS `attributes.position`. Sous le moteur
    // unifié, cet attribut porte les quatre coins du quad unité : le
    // picking rendrait quatre points à quelques centimètres de l'origine de
    // la tuile, et n'échouerait JAMAIS , il rendrait simplement des points
    // faux. C'est la panne que `docs/audits/WEBGPU_AUDIT.md` § 4.3 désigne comme la pire.
    const posAttr = positionsDeLObjet(points);
    if (!posAttr) return null;

    points.updateMatrixWorld(true);
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (!geometry.boundingSphere) return null;

    // Rejet rapide : bounding sphere monde vs rayon
    // ⚠️ Même temporaire : `collecterCandidats` a fini son parcours quand
    // celui-ci s'exécute, les deux usages ne se chevauchent jamais.
    const sphere = _sphereMonde.copy(geometry.boundingSphere).applyMatrix4(points.matrixWorld);
    if (ray.distanceToPoint(sphere.center) > sphere.radius) return null;

    const r = scanTuile(viewer, points, posAttr, ray, clientX, clientY, rect, camera, maxPixelDist, 0);
    return r.proche;
}

/**
 * Balayage d'UNE tuile : le point le plus proche le long du rayon parmi
 * ceux qui tombent dans `maxPixelDist` pixels du curseur, et, en MÊME
 * passe, parmi ceux qui tombent dans `largePx` (0 = désactivé).
 *
 * ⚠️⚠️ DEUX POINTS DE COÛT, mesurés sur un relevé topographique étendu
 * (tuiles de 60 000 à 200 000 points) : un double-clic y projetait 0,7 à
 * 2,2 millions de points et bloquait le fil principal de 0,3 à 1,5 s,
 * contre 0 à 11 ms sur un nuage à 6 000 points par tuile.
 *  1. UNE SEULE matrice monde → écran par tuile, appliquée à plat : plus de
 *     `applyMatrix4` PUIS `project` par point (deux produits 4×4), plus
 *     aucun `Vector3`. La position monde n'est calculée que pour les rares
 *     points qui passent le test en pixels ;
 *  2. la passe élargie (100 px) se fait EN MÊME TEMPS que la passe précise.
 *     Sur un terrain épars la première échoue souvent, et la seconde
 *     rejouait alors tout le balayage : le coût doublait précisément là
 *     où il était déjà le plus élevé.
 */
function scanTuile(viewer, points, posAttr, ray, clientX, clientY, rect, camera, maxPixelDist, largePx) {
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    const MAX_POINTS = 250000;
    const count      = posAttr.count;
    const step       = count > MAX_POINTS ? Math.ceil(count / MAX_POINTS) : 1;
    const near2      = maxPixelDist * maxPixelDist;
    const large2     = largePx > 0 ? largePx * largePx : -1;
    const seuil2     = Math.max(near2, large2);

    // M = projection × vue⁻¹ × monde, en un seul produit.
    _mScan.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(points.matrixWorld);
    // ⚠️ LECTURE DIRECTE DU TAMPON quand c'est possible : `getX/Y/Z`
    // dé-quantifie par un appel de fonction PAR COMPOSANTE, soit trois
    // millions d'appels sur un double-clic. Un attribut normalisé
    // (`KHR_mesh_quantization`) est ramené à sa vraie valeur en repliant
    // le facteur dans la matrice, une fois par tuile , le calcul est
    // identique, sans une division par point.
    const arr = posAttr.isBufferAttribute ? posAttr.array : null;
    const pas = posAttr.itemSize | 0;
    let facteur = 1;
    let direct = !!arr && pas >= 3;
    if (direct && posAttr.normalized) {
        if (arr instanceof Int16Array) facteur = 1 / 32767;
        else if (arr instanceof Uint16Array) facteur = 1 / 65535;
        else if (arr instanceof Int8Array) facteur = 1 / 127;
        else if (arr instanceof Uint8Array) facteur = 1 / 255;
        else direct = false;
    }
    const m = _mScan.elements;
    const m0 = m[0], m1 = m[1], m3 = m[3], m4 = m[4], m5 = m[5], m7 = m[7],
          m8 = m[8], m9 = m[9], m11 = m[11], m12 = m[12], m13 = m[13], m15 = m[15];
    const ox = ray.origin.x, oy = ray.origin.y, oz = ray.origin.z;
    const dx0 = ray.direction.x, dy0 = ray.direction.y, dz0 = ray.direction.z;

    let proche = null, tProche = Infinity;
    let large  = null, tLarge  = Infinity;

    // Un point que les filtres des champs scalaires cachent ne se désigne
    // pas (null : aucun filtre, rien à tester).
    const montre = viewer.scalaires?.filtreDePointage(points);

    for (let i = 0; i < count; i += step) {
        let x, y, z;
        if (direct) { const k = i * pas; x = arr[k] * facteur; y = arr[k + 1] * facteur; z = arr[k + 2] * facteur; }
        else { x = posAttr.getX(i); y = posAttr.getY(i); z = posAttr.getZ(i); }
        const w = m3 * x + m7 * y + m11 * z + m15;
        if (w <= 0) continue; // derrière la caméra
        const iw = 1 / w;
        const sx = ((m0 * x + m4 * y + m8 * z + m12) * iw * 0.5 + 0.5) * rect.width;
        const sy = (-(m1 * x + m5 * y + m9 * z + m13) * iw * 0.5 + 0.5) * rect.height;
        const ex = sx - mx, ey = sy - my;
        const pixelDist2 = ex * ex + ey * ey;
        if (pixelDist2 > seuil2) continue;
        if (montre && !montre(i)) continue;

        // Position monde, seulement pour les candidats.
        _wScan.set(x, y, z).applyMatrix4(points.matrixWorld);
        const t = (_wScan.x - ox) * dx0 + (_wScan.y - oy) * dy0 + (_wScan.z - oz) * dz0;
        if (t < 0) continue;

        if (pixelDist2 <= near2 && t < tProche) {
            tProche = t;
            proche = { type: 'pointcloud', object: points, index: i, point: _wScan.clone(), t, pixelDist2 };
        }
        if (pixelDist2 <= large2 && t < tLarge) {
            tLarge = t;
            large = { type: 'pointcloud', object: points, index: i, point: _wScan.clone(), t, pixelDist2 };
        }
    }
    return { proche, large };
}

/**
 * Cherche le point le plus proche parmi tous les nuages de points visibles
 * intersectés par le rayon, dans un rayon de maxPixelDist pixels écran.
 * Utilisé pour le recentrage du pivot (double-clic) et la mesure 3D.
 *
 * Deux passes :
 *  1. Seuil précis (maxPixelDist, défaut 6 px) — efficace avec des tiles fines chargées.
 *  2. Seuil élargi (FALLBACK_PX, 50 px) — fallback pour les tiles grossières seules
 *     disponibles à vue rapprochée (intérieur bâtiment, tiles fines en cours de chargement).
 *     Les tiles grossières ont ~1 point tous les 50 cm ; depuis 1 m de distance cela
 *     représente ~50–100 px d'écart entre points → seuil de 6 px les rate systématiquement.
 *
 * @returns {{ type, object, index, point, t, distanceToCamera, pixelDist2 } | null}
 */
export function choisirPointVise(viewer, ray, clientX, clientY, rect, maxPixelDist = 6) {
    const candidates = collecterCandidats(viewer, ray);
    if (!candidates.length) return null;

    const camera = viewer.camera;

    // ⚠️ UNE SEULE PASSE pour les deux seuils (précis, puis 100 px) : la
    // sémantique est celle de l'ancien `_runPass(précis) ?? _runPass(100)`,
    // sans rejouer le balayage. Voir `scanTuile`.
    let proche = null, large = null;
    for (const points of candidates) {
        if (!isPointCloudTile(points)) continue;
        const posAttr = positionsDeLObjet(points);
        if (!posAttr) continue;
        const g = points.geometry;
        points.updateMatrixWorld(true);
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (!g.boundingSphere) continue;
        const sphere = _sphereMonde.copy(g.boundingSphere).applyMatrix4(points.matrixWorld);
        if (ray.distanceToPoint(sphere.center) > sphere.radius) continue;
        const r = scanTuile(viewer, points, posAttr, ray, clientX, clientY, rect, camera, maxPixelDist, 100);
        if (r.proche && (!proche || r.proche.t < proche.t)) proche = r.proche;
        if (r.large  && (!large  || r.large.t  < large.t))  large  = r.large;
    }
    const hit = proche ?? large;
    if (!hit) return null;
    return {
        type: 'pointcloud',
        object: hit.object,
        index:  hit.index,
        point:  hit.point,
        t:      hit.t,
        distanceToCamera: camera.position.distanceTo(hit.point),
        pixelDist2: hit.pixelDist2,
    };
}

/**
 * Normale locale de la surface, estimée sur les voisins d'un point désigné.
 *
 * ⚠️ UN NUAGE N'A PAS DE NORMALE, il n'a que des voisins. Jusqu'ici on
 * posait `(0, 0, 1)` , la verticale du monde , faute de mieux : sur un mur,
 * sur une voûte, sur un talus, l'étiquette du POI partait donc vers le ciel
 * au lieu de sortir de la surface, et le trait qui la relie à son ancre
 * traversait le relevé.
 *
 * ⚠️ ET ON LA CALCULE SUR LA TUILE, pas sur le modèle. `pick` rend l'objet
 * touché : ses voisins immédiats suffisent, et une tuile plafonne à 65 000
 * points, donc un balayage complet coûte quelques millisecondes pour un
 * clic. Chercher dans tout le nuage demanderait un index spatial que rien
 * d'autre ne justifierait.
 *
 * ⚠️ LE SIGNE SE PREND SUR LA CAMÉRA, jamais sur une verticale supposée.
 * Un plan ajusté rend `±n` indifféremment ; on ne désigne que ce qu'on
 * voit, donc le côté visible EST le bon côté. C'est la règle déjà établie
 * pour le sol du calage, et pour la même raison , une certitude
 * géométrique, pas une heuristique.
 *
 * @returns {THREE.Vector3|null} normale unitaire en repère MONDE, ou `null`
 *   si les voisins sont trop peu nombreux ou alignés.
 */
export function normaleLocale(objet, index, positionCamera, k = 24) {
    // ⚠️ Les points RÉELS : sous le moteur unifié `attributes.position`
    // porte le quad unité, et l'ajustement de plan se ferait sur quatre
    // coins coplanaires , une normale toujours identique, jamais celle de
    // la surface. Le POI en tirerait une étiquette de travers.
    const attr = positionsDeLObjet(objet);
    if (!attr || index == null || index < 0 || index >= attr.count) return null;

    const n = attr.count;
    const px = attr.getX(index), py = attr.getY(index), pz = attr.getZ(index);

    // Les k plus proches, par sélection partielle : trier n points pour en
    // garder 24 coûterait un `sort` complet sans rien apporter.
    const K = Math.min(k, n);
    const meilleursD = new Float64Array(K).fill(Infinity);
    const meilleursI = new Int32Array(K).fill(-1);
    let pire = Infinity;
    for (let i = 0; i < n; i++) {
        const dx = attr.getX(i) - px, dy = attr.getY(i) - py, dz = attr.getZ(i) - pz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d >= pire && meilleursI[K - 1] !== -1) continue;
        let j = K - 1;
        while (j > 0 && meilleursD[j - 1] > d) {
            meilleursD[j] = meilleursD[j - 1]; meilleursI[j] = meilleursI[j - 1]; j--;
        }
        meilleursD[j] = d; meilleursI[j] = i;
        pire = meilleursD[K - 1];
    }

    const voisins = [];
    for (let j = 0; j < K; j++) {
        const i = meilleursI[j];
        if (i < 0) continue;
        voisins.push([attr.getX(i), attr.getY(i), attr.getZ(i)]);
    }
    if (voisins.length < 3) return null;

    const plan = ajusterPlan(voisins);
    /* ⚠️ `elancement` écarte les voisins ALIGNÉS , une arête, un fil, un
       poteau , où le plan passe par eux quelle que soit sa normale, laquelle
       est alors arbitraire. Le résidu y serait excellent et ne dirait rien :
       c'est le piège déjà documenté pour le pointage du sol.

       ⚠️ SON SENS EST L'INVERSE DE L'INTUITION : `√(petit/grand)` vaut 1
       pour une plaque isotrope et 0 pour une ligne. Le seuil est donc un
       PLANCHER, et c'est celui du calage , `solDouteux` teste `< 0.15`.
       Reprendre sa valeur plutôt qu'en inventer une évite que les deux
       dérivent. Écrit à l'envers au premier jet, et pris par la batterie. */
    if (!plan || plan.elancement < 0.15) return null;

    // Repère local → monde : une normale se transforme par la matrice
    // normale, jamais par la matrice du modèle.
    const nl = new THREE.Vector3(plan.normale[0], plan.normale[1], plan.normale[2]);
    objet.updateWorldMatrix(true, false);
    nl.applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(objet.matrixWorld)).normalize();

    if (positionCamera) {
        const versCamera = positionCamera.clone()
            .sub(new THREE.Vector3(px, py, pz).applyMatrix4(objet.matrixWorld));
        if (nl.dot(versCamera) < 0) nl.negate();
    }
    return nl;
}

// =========================================================================
// Optimisation chargement
// =========================================================================
