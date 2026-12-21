/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Annotations.js , couche des annotations, masquage pour les images, rendu à passes
 * ============================================================================
 *
 * Rôle : séparer ce qui n'est pas le modèle (POI, mesures, repères) sur une couche dédiée, le masquer
 * pour la capture et la vignette, et rejouer le rendu de la boucle (Splat, Rayons X, EDL, SSAO).
 *
 * Dépendances : `PointsModele`, `Couches`.
 * Les objets qu'aucune règle ne reconnaît (les cotes de la mesure) sont fournis par les sources
 * inscrites par leur module (`inscrireSourceAnnotations`).
 * `rendreAvecPasses` choisit sa couche par `coucheActive`, comme la boucle : une couche inscrite dans
 * le registre (`core/CouchesDeRendu.js`) sert donc les deux sans rien ajouter ici.
 * ⚠️ Un nuage n'est jamais masqué par `masquerAnnotations`.
 *
 * ==========================================================================*/

import { isPointCloudTile } from './PointsModele.js';
import { coucheActive } from './Couches.js';

/**
 * ============================================================================
 *  ⚠️⚠️ LA COUCHE DES ANNOTATIONS , ce qui n'est PAS le modèle
 * ============================================================================
 *
 * Le mode « Rayons X » accumule tout ce que la caméra voit. Les points d'intérêt,
 * les cotes, le marqueur de pivot et les repères ne sont pas de la matière
 * relevée : accumulés comme des points, ils ressortent translucides et déformés.
 * Signalé à l'usage.
 *
 * Ils sont donc rendus dans une passe SÉPARÉE, désignée par cette couche.
 *
 * ⚠️ POURQUOI UNE COUCHE ET NON UN MASQUAGE. Sous le moteur unifié, on ne peut
 * pas masquer entre deux passes d'un même graphe : `pass()` rend la scène au
 * moment du `render()`, et les deux passes le font dans le même. Seul un filtre
 * de couche les sépare , c'est `PassNode.setLayers`, et c'est la seule voie.
 *
 * ⚠️ LA CAMÉRA DOIT L'ACTIVER EN PERMANENCE, sans quoi les annotations
 * disparaîtraient de TOUS les autres modes. Même règle que la couche 1 du ciel,
 * dont `CameraManager.js` dit déjà : « ne pas supprimer
 * `camera.layers.enable(1)` ».
 */
export const COUCHE_ANNOTATIONS = 2;

/** @type {Map<string, Function>} nom → `(viewer) => Object3D[]` */
const _sourcesAnnotations = new Map();

/**
 * Inscrit une source d'annotations : des objets que ni leur type ni un
 * marquage ne désignent, et que seul leur gestionnaire connaît (les cotes de
 * la mesure, inscrites par `modules/mesure.js`). Une seconde inscription du
 * même nom remplace la première.
 *
 * @param {string}   nom
 * @param {Function} objets  `(viewer) => Object3D[]`
 */
export function inscrireSourceAnnotations(nom, objets) {
    _sourcesAnnotations.set(nom, objets);
}

/**
 * Les objets de toutes les sources inscrites, pour ce viewer.
 *
 * @param {object} viewer
 * @returns {Object3D[]}
 */
function objetsDesSources(viewer) {
    const liste = [];
    for (const objets of _sourcesAnnotations.values()) liste.push(...objets(viewer));
    return liste;
}

/**
 * Un objet est-il une annotation, c'est-à-dire autre chose que le modèle ?
 *
 * ⚠️ MÊMES RÈGLES QUE `masquerAnnotations`, et c'est délibéré : deux définitions
 * de « ce qui n'est pas le modèle » finiraient par diverger, et l'une des deux
 * laisserait passer un objet que l'autre retient.
 *
 * ⚠️ `userData.annotation` EST LA VOIE EXPLICITE, pour ce qu'aucune règle ne
 * rattrape , le marqueur de pivot et le gizmo de calage sont des `Mesh` nus.
 * Tout nouvel objet de ce genre se marque d'une ligne à sa création.
 */
export function estAnnotation(obj) {
    if (!obj) return false;
    if (isPointCloudTile(obj)) return false;   // jamais une tuile, quoi qu'il arrive
    // ⚠️ LE SOL (grille et receveur d'ombre) N'EST PAS UNE ANNOTATION, bien que
    // `GridHelper` porte « Helper » dans son type : il doit etre cache par le
    // modele, or la passe des annotations n'a pas la profondeur de celui-ci. Il
    // se dessinait par-dessus la base du modele des que l'occlusion etait
    // allumee. Marque `userData.sol`.
    for (let n = obj; n; n = n.parent) if (n.userData?.sol === true) return false;
    if (obj.type?.includes('Helper')) return true;
    if (obj.isSprite) return true;
    for (let n = obj; n; n = n.parent) {
        if (n.userData?.annotation === true) return true;
        if (n.userData?.poi === true) return true;
    }
    return false;
}

/**
 * Pose la couche des annotations sur tout ce qui n'est pas le modèle.
 *
 * ⚠️ LE GROUPE DES TUILES EST SAUTÉ, et ce n'est pas un détail de performance :
 * un `scene.traverse` ordinaire visiterait les milliers de tuiles du modèle à
 * chaque appel. Les annotations vivent dans la scène, jamais dedans.
 *
 * ⚠️ IDEMPOTENTE, ET APPELÉE À CHAQUE IMAGE DU MODE : un point d'intérêt créé
 * pendant que le mode est actif doit rejoindre sa couche sans qu'on ait à
 * s'abonner à quoi que ce soit. Poser une couche déjà posée ne coûte rien.
 *
 * @returns {number} le nombre d'objets marqués , les bancs le lisent
 */
export function marquerAnnotations(scene, viewer, couche = COUCHE_ANNOTATIONS) {
    if (!scene) return 0;
    const groupeTuiles = viewer?.tilesRenderer?.group ?? null;
    let n = 0;

    const poser = (o) => {
        if (!o || o.layers?.mask === undefined) return;
        if (!o.layers.isEnabled(couche)) { o.layers.set(couche); n++; }
    };

    const visiter = (obj) => {
        if (!obj || obj === groupeTuiles) return;
        if (estAnnotation(obj)) poser(obj);
        const enfants = obj.children;
        for (let i = 0; i < enfants.length; i++) visiter(enfants[i]);
    };
    visiter(scene);

    // Les cotes ne sont ni `Helper` ni `Sprite` ni marquées : elles ne se
    // trouvent que par les listes de leur gestionnaire, fournies par les
    // sources inscrites , même chemin que `masquerAnnotations`.
    for (const o of objetsDesSources(viewer)) o?.traverse?.(poser);
    const pm = viewer?.poiManager;
    if (pm && Array.isArray(pm.poiList)) pm.poiList.forEach(g => g.traverse(poser));

    return n;
}

/**
 * Masque tout ce qui ne doit pas figurer sur une image : aides de débogage,
 * sprites, points d'intérêt, mesures et leurs étiquettes. Rend une fonction de
 * restauration.
 *
 * ⚠️ DÉFINI UNE SEULE FOIS, et c'est le point. L'outil de capture et la
 * vignette du catalogue avaient chacun leur propre logique ; celle de la
 * vignette se réduisait à un `renderer.render()` nu, qui laissait donc passer
 * POI et mesures — et perdait au passage l'EDL, le SSAO et le matériau de
 * substitution. C'est le même couplage implicite que celui déjà signalé pour
 * `captureScene` : rien ne le rappelle à la compilation, donc il
 * ne doit exister qu'à un endroit.
 */
export function masquerAnnotations(scene, viewer) {
    const caches = [];
    const cacher = (obj) => {
        if (obj?.visible) { caches.push(obj); obj.visible = false; }
    };

    const poiManager = viewer?.poiManager;
    if (poiManager && Array.isArray(poiManager.poiList)) {
        poiManager.poiList.forEach(group => group.traverse(cacher));
    }

    scene?.traverse(obj => {
        // ⚠️⚠️ JAMAIS UNE TUILE DE NUAGE, quoi qu'elle soit par ailleurs.
        //
        // Ce filtre masque tout `isSprite` pour retirer les POI et les
        // étiquettes de cote d'une capture. Or la voie officielle de Three pour
        // des points de taille > 1 px sous le moteur unifié est justement un
        // `Sprite` instancié : un nuage porté ainsi disparaîtrait de la capture
        // d'écran ET de la vignette, entièrement, sans la moindre erreur.
        //
        // `PointsTSL.js` emploie un `Mesh` et échappe donc au filtre , mais
        // cette garde-ci est ce qui rend ce choix RÉVERSIBLE sans piège.
        if (isPointCloudTile(obj)) return;

        const estAide   = obj.type?.includes('Helper');
        const estSprite = !!obj.isSprite;
        let estPOI = false;
        for (let n = obj; n; n = n.parent) {
            if (n.userData?.poi === true) { estPOI = true; break; }
        }
        if (estAide || estSprite || estPOI) cacher(obj);
    });

    // Mesures et étiquettes : ni Helper ni Sprite, elles traversaient donc le
    // filtre ci-dessus. Fournies par les sources inscrites.
    for (const o of objetsDesSources(viewer)) o?.traverse?.(cacher);

    return () => caches.forEach(o => (o.visible = true));
}

/**
 * Rend une image avec la couche que choisit la boucle (`coucheActive`, même
 * liste, même règle), sinon par le rendu direct.
 *
 * Le ciel et le brouillard n'ont rien à faire ici : le premier est un mesh sur
 * le layer 1, que la caméra active, le second agit sur les matériaux. Les deux
 * sont donc présents dans les trois branches sans intervention.
 */
export function rendreAvecPasses(viewer, scene, camera, renderer) {
    // La couche choisie par la même règle que la boucle : une capture montre
    // ainsi ce que l'utilisateur voit.
    // ⚠️ Contrairement à la boucle, le Splat ne rend pas la main au rendu
    // ordinaire quand il rend faux.
    const couche = coucheActive(viewer);

    // ⚠️ PLUS D'`overrideMaterial` : les modes d'affichage sont désormais posés
    // sur les TUILES elles-mêmes (`MaterialManager::updateTileMaterial`). La
    // capture les obtient donc sans rien faire, et sans repeindre le ciel ni les
    // annotations , ce qu'elle faisait jusqu'ici. Le bloc retiré ici et celui de
    // `RenderLoop.js` étaient les deux seuls consommateurs du champ.
    if (couche) couche.renderFrame(scene, camera);
    else        renderer.render(scene, camera);
}
