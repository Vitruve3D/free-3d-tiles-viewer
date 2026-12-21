/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  MiseEnPlace.js , placer le modèle et la caméra quand ses tuiles arrivent
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : les deux moments où un modèle chargé prend sa place dans la scène.
 *
 *    1. `load-tileset` (`brancherLeTileset`) : le tileset racine est connu. Selon
 *       le mode de géoréférencement, on annule le `transform` de la racine
 *       (`local`, `none`), ou l'on passe le groupe des tuiles de l'ECEF en ENU
 *       (`global`), puis l'on cadre la caméra sur la sphère englobante, et l'on
 *       crée l'`EventManager`.
 *    2. `tiles-load-end` (`brancherLaFinDeChargement`) : les files sont vides. Dès
 *       que la boîte du modèle n'est plus vide, on pose la vue enregistrée, les
 *       lumières, le banc d'essai GPU et les bornes initiales de la caméra. Cet
 *       événement peut précéder la première tuile : un filet le rejoue à chaque
 *       changement de visibilité tant que la mise en place n'a pas réussi.
 *
 *  Dépend de : `three`, `shared/Utils.js`, `core/InteractionManager.js`,
 *  `core/EnveloppeModele.js` (bornes de distance, révision de l'enveloppe).
 *
 *  ⚠️ TROIS CONVENTIONS DE GÉORÉFÉRENCEMENT : `root.transform` (py3dtiles),
 *  `boundingVolume.region` (Mago), centre de `box` ou `sphere` en ECEF.
 *  `_ancrageEcef` est leur point de vérité unique.
 *
 *  ⚠️ NE JAMAIS REJOUER `centerOnRealMesh` DANS UNE RÉVISION : elle déplace le
 *  groupe des tuiles et décale les POI, qui vivent dans la scène.
 * ==========================================================================*/

import * as THREE from 'three';
import { EventManager } from './InteractionManager.js';
import {
    getModelSize as _getModelSize,
    ecefToLatLonAlt,
    enuMatrixFromLatLon,
    centerOnRealMesh,
    boiteDeLaRacine,
    boiteDuModele,
} from '../shared/Utils.js';
import { CAM_MAX_DISTANCE_FACTOR, poserBornesDistance, reviserEnveloppe } from './EnveloppeModele.js';
import { vueStandard, VUE_TROIS_QUARTS } from '../tools/VuesStandard.js';


// Mago 3D Tiles 1.1 : calcule le centroïde ECEF depuis boundingVolume.region
// (radians) quand root.transform est absent.
function _ecefFromRegion(root) {
    const region = root?.boundingVolume?.region;
    if (!region || region.length < 4) return null;
    const lonRad = (region[0] + region[2]) / 2;
    const latRad = (region[1] + region[3]) / 2;
    const alt    = region.length >= 6 ? (region[4] + region[5]) / 2 : 0;
    const a = 6378137.0, e2 = 0.00669437999014;
    const sinLat = Math.sin(latRad), cosLat = Math.cos(latRad);
    const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
    return new THREE.Vector3(
        (N + alt) * cosLat * Math.cos(lonRad),
        (N + alt) * cosLat * Math.sin(lonRad),
        (N * (1 - e2) + alt) * sinLat
    );
}

// Plage de norme acceptée pour tenir un vecteur pour de l'ECEF. Identique à
// celle du serveur (`convert.py::_est_ecef`) : le rayon terrestre WGS84,
// ±30 km pour le relief.
const ECEF_NORME_MIN = 6340000;
const ECEF_NORME_MAX = 6410000;

/**
 * Centre d'un `boundingVolume.box` ou `.sphere` écrit directement en ECEF, sans
 * aucune matrice (FME / PLATEAU en `box`, exports drone par quartier en
 * `sphere`). Sans cet ancrage le modèle reste en ECEF, à 6,37e6 m de
 * l'origine : rien ne s'affiche.
 *
 * ⚠️⚠️ LE TEST PORTE SUR LA NORME, JAMAIS SUR UNE COMPOSANTE ISOLÉE : Lambert 93
 * a une fausse origine en Y à 6 600 000 m, si bien qu'un export en CRS projeté
 * serait confondu avec de l'ECEF. Même règle et mêmes bornes que le serveur
 * (`conversion/georef.py`).
 *
 * ⚠️ UN `transform` NON NEUTRE INVALIDE LE RAISONNEMENT : le centre est alors
 * dans un repère local que la matrice place.
 */
function _ecefDuVolume(root) {
    // La boîte et la sphère commencent toutes deux par les coordonnées du centre.
    const centre = root?.boundingVolume?.box || root?.boundingVolume?.sphere;
    if (!centre || centre.length < 4) return null;
    const tr = root?.transform;
    if (tr && tr.length === 16) {
        const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        for (let i = 0; i < 16; i++) if (Math.abs(tr[i] - id[i]) > 1e-9) return null;
    }
    const x = centre[0], y = centre[1], z = centre[2];
    const n = Math.sqrt(x * x + y * y + z * z);
    if (!(n >= ECEF_NORME_MIN && n <= ECEF_NORME_MAX)) return null;
    // Coordonnées Lambert 93 brutes (le troisième nombre est une altitude), et
    // non de l'ECEF, même si leur norme approche le rayon terrestre.
    if (x > 0 && x < 1500000 && y > 0 && Math.abs(z) < 10000) return null;
    return new THREE.Vector3(x, y, z);
}

/**
 * Point d'ancrage ECEF d'un tileset, quelle que soit la convention employée.
 * ⚠️ POINT DE VÉRITÉ UNIQUE : les deux branches (`local`/`none` et `global`)
 * doivent répondre à la même question de la même façon, sinon un producteur
 * serait placé dans un mode et pas dans l'autre.
 */
function _ancrageEcef(root) {
    return _ecefFromRegion(root) || _ecefDuVolume(root);
}


// ─────────────────────────────────────────────────────────────────────────────
//  1. `load-tileset` : placement selon le mode de géoréférencement
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mode `local` ou `none`, 3D Tiles 1.0 : annule le `transform` de la racine.
 *
 * @param {object} v  viewer
 */
function _annulerLeTransformRacine(v) {
    // py3dtiles 3D Tiles 1.0 : annule le transform root (ECEF inversion)
    const mat = new THREE.Matrix4().fromArray(v.tilesRenderer.root.transform).invert();
    v.tilesRenderer.group.applyMatrix4(mat);
    v.tilesRenderer.group.updateMatrixWorld(true);
    v.tilesRenderer.group.userData.transformCancelled = true;
    console.info("Transformation annulee (mode " + v.params.georefMode + ")");
}

/**
 * Mode `local` ou `none`, tileset Mago (`region`, sans `transform`) : ramène le
 * groupe en ENU local à partir du point d'ancrage ECEF, puis cadre la caméra.
 *
 * @param {object}         v  viewer
 * @param {THREE.Vector3}  p  point d'ancrage ECEF du tileset
 */
function _placerDepuisLaRegion(v, p) {
    const { lat, lon } = ecefToLatLonAlt(p.x, p.y, p.z);
    const enu = enuMatrixFromLatLon(lat, lon);
    const R_ecefToEnu = new THREE.Matrix4().copy(enu).transpose();
    const T_minus_p = new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z);
    const toLocal = new THREE.Matrix4().multiplyMatrices(R_ecefToEnu, T_minus_p);
    const g = v.tilesRenderer.group;
    g.matrixAutoUpdate = false;
    g.matrix.copy(toLocal);
    g.updateMatrixWorld(true);
    g.userData.transformCancelled = true;
    console.info("Mago: transform annule via region (mode " + v.params.georefMode + ") lat=" + lat.toFixed(5) + " lon=" + lon.toFixed(5));

    // Positionner la caméra après le transform ENU (local = Z-up, comme global)
    //
    // ⚠️ `getBoundingSphere` répond dans l'ESPACE LOCAL DU GROUPE,
    // la documentation de la bibliothèque le dit explicitement
    // (« the bounding sphere of the root tile in the group's local
    // space »). Or le groupe vient d'être déplacé par `toLocal` :
    // ce centre est donc encore en ECEF, quand la géométrie, elle,
    // est désormais à l'origine.
    //
    // Sans cette conversion, la caméra était posée à plus de SIX
    // MILLIONS de mètres du modèle. Le viewer restait alors bloqué
    // en chargement, et pas de la façon qu'on imagine : aucune tuile
    // n'était jamais demandée — mesuré `loaded:0`, `queued:0`,
    // `lru=0`, seule la racine `inFrustum:1` mais jamais `active`.
    // Faute de `tiles-load-end`, la barre restait sur son asymptote
    // et le voile de chargement ne se levait pas. Constaté
    // sur un nuage importé en « Repère local ».
    //
    // La branche `global` fait cette conversion depuis toujours,
    // à deux endroits et avec le même commentaire. Elle n'avait
    // jamais été reportée ici.
    const sphereLocal = new THREE.Sphere();
    v.tilesRenderer.getBoundingSphere(sphereLocal);
    sphereLocal.center.applyMatrix4(g.matrixWorld);
    v._tilesCenter = sphereLocal.center.clone();
    const centerLocal = sphereLocal.center;
    const radius = Math.max(sphereLocal.radius, 1);
    const dist = radius * 3;

    // Z-up, comme la branche `global`. Ce chemin n'est emprunté
    // que par un tileset à `region` SANS `root.transform`, donc
    // par nos propres conversions (Mago), qui sont Z-up une fois
    // passées en ENU. Les six modèles `none` hérités du catalogue
    // sont en 3D Tiles 1.0 avec `root.transform` : ils passent par
    // la branche voisine, qui ne touche pas à `camera.up`, et
    // gardent donc leur Y-up d'origine.
    v.camera.up.set(0, 0, 1);
    v.camera.position.copy(centerLocal).add(new THREE.Vector3(0, -dist, dist * 0.6));
    v.camera.lookAt(centerLocal);

    // ⚠️ LE RAYON DE LA TUILE RACINE EST LA SEULE MESURE DE
    // TAILLE DISPONIBLE AVANT LA PREMIÈRE TUILE, et il était
    // jeté ici. Les deux branches `global` le conservaient
    // seules, si bien que `local` et `none` retombaient plus
    // bas (voir « rayon de référence ») sur `s * 0,5`, la
    // demi-taille de ce qui se trouvait chargé à cet
    // instant , d'où un plafond d'éloignement calculé sur un
    // fragment du modèle.
    v._loadTilesetRadius = radius;

    poserBornesDistance(v, centerLocal, radius, 0.05);
}

/**
 * Mode `local` ou `none`, tileset sans `region` ni `transform` : cadre la
 * caméra sur la sphère englobante.
 *
 * @param {object} v  viewer
 */
function _placerParLaSphere(v) {
    const sphereFb = new THREE.Sphere();
    if (v.tilesRenderer.getBoundingSphere(sphereFb)) {
        const center = sphereFb.center;
        const radius = Math.max(sphereFb.radius, 1);
        const dist = radius * 3;
        v.camera.position.copy(center).add(new THREE.Vector3(0, -dist, dist * 0.6));
        v.camera.lookAt(center);
        poserBornesDistance(v, center, radius, 0.05);
        v._tilesCenter = center.clone();
        v._loadTilesetRadius = radius;   // voir la branche voisine
        console.info('[mesh_tiler] local fallback sphere — center=(' + center.x.toFixed(1) + ',' + center.y.toFixed(1) + ',' + center.z.toFixed(1) + ') r=' + radius.toFixed(1));
    }
}

/**
 * Mode `global`, tileset portant un `root.transform` ECEF : passe le groupe en
 * ENU local, oriente le nord, cadre la caméra et conserve la position du site.
 *
 * @param {object} v  viewer
 */
function _passerEnENUDepuisLeTransform(v) {
    const rootMat = new THREE.Matrix4().fromArray(v.tilesRenderer.root.transform);
    const p = new THREE.Vector3(rootMat.elements[12], rootMat.elements[13], rootMat.elements[14]);

    const { lat, lon } = ecefToLatLonAlt(p.x, p.y, p.z);
    // Position réelle du site, conservée pour la simulation
    // d'ensoleillement. UNIQUEMENT en mode `global` : ailleurs
    // la conversion dépose le modèle à l'équateur sur le
    // méridien d'UTM 31N, et cette latitude serait une fiction.
    v._siteLatLon = { lat, lon };
    const enu = enuMatrixFromLatLon(lat, lon);
    const R_ecefToEnu = new THREE.Matrix4().copy(enu).transpose();

    const T_minus_p = new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z);
    const toLocal = new THREE.Matrix4().multiplyMatrices(R_ecefToEnu, T_minus_p);

    const g = v.tilesRenderer.group;
    g.matrixAutoUpdate = false;
    g.matrix.copy(toLocal);
    g.updateMatrixWorld(true);
    g.userData.space = "ENU";
    g.updateMatrixWorld(true);

    const northECEF = new THREE.Vector3(
        -Math.sin(THREE.MathUtils.degToRad(lat)) * Math.cos(THREE.MathUtils.degToRad(lon)),
        -Math.sin(THREE.MathUtils.degToRad(lat)) * Math.sin(THREE.MathUtils.degToRad(lon)),
        Math.cos(THREE.MathUtils.degToRad(lat))
    ).applyMatrix4(R_ecefToEnu).normalize();

    if (northECEF.dot(new THREE.Vector3(0, 1, 0)) < 0) {
        g.matrix.premultiply(new THREE.Matrix4().makeRotationZ(Math.PI));
        g.updateMatrixWorld(true);
        console.info("Global: Nord inverse, rotZ PI appliquee.");
    }

    const sphereLocal = new THREE.Sphere();
    v.tilesRenderer.getBoundingSphere(sphereLocal);
    // getBoundingSphere retourne le centre en ECEF (root.transform appliqué).
    // On le ramène en espace monde ENU via g.matrixWorld = toLocal.
    sphereLocal.center.applyMatrix4(g.matrixWorld);
    const centerLocal = sphereLocal.center;
    // Mettre à jour _tilesCenter en espace monde (ENU) pour que le SSE adaptatif
    // calcule les bonnes distances caméra↔modèle (était ECEF ligne 285).
    v._tilesCenter = centerLocal.clone();
    const dist = sphereLocal.radius * 2.5;

    v.camera.up.set(0, 0, 1);
    v.camera.position.copy(centerLocal).add(new THREE.Vector3(0, -dist, dist * 0.6));
    v.camera.lookAt(centerLocal);

    poserBornesDistance(v, centerLocal, sphereLocal.radius, 0.2);

    v._cameraSetByLoadTileset = true;
    v._loadTilesetRadius = sphereLocal.radius;
}

/**
 * Mode `global`, tileset Mago (`region`) : même passage en ENU, depuis le point
 * d'ancrage ECEF.
 *
 * @param {object}         v  viewer
 * @param {THREE.Vector3}  p  point d'ancrage ECEF du tileset
 */
function _passerEnENUDepuisLaRegion(v, p) {
    const { lat, lon } = ecefToLatLonAlt(p.x, p.y, p.z);
    // Voir la branche voisine : position réelle du site,
    // conservée pour la simulation d'ensoleillement.
    v._siteLatLon = { lat, lon };
    const enu = enuMatrixFromLatLon(lat, lon);
    const R_ecefToEnu = new THREE.Matrix4().copy(enu).transpose();
    const T_minus_p = new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z);
    const toLocal = new THREE.Matrix4().multiplyMatrices(R_ecefToEnu, T_minus_p);

    const g = v.tilesRenderer.group;
    g.matrixAutoUpdate = false;
    g.matrix.copy(toLocal);
    g.updateMatrixWorld(true);
    g.userData.space = "ENU";
    g.updateMatrixWorld(true);

    const northECEF = new THREE.Vector3(
        -Math.sin(THREE.MathUtils.degToRad(lat)) * Math.cos(THREE.MathUtils.degToRad(lon)),
        -Math.sin(THREE.MathUtils.degToRad(lat)) * Math.sin(THREE.MathUtils.degToRad(lon)),
        Math.cos(THREE.MathUtils.degToRad(lat))
    ).applyMatrix4(R_ecefToEnu).normalize();

    if (northECEF.dot(new THREE.Vector3(0, 1, 0)) < 0) {
        g.matrix.premultiply(new THREE.Matrix4().makeRotationZ(Math.PI));
        g.updateMatrixWorld(true);
        console.info("Mago: Nord inverse, rotZ PI appliquee.");
    }

    const sphereLocal = new THREE.Sphere();
    v.tilesRenderer.getBoundingSphere(sphereLocal);
    // getBoundingSphere retourne le centre en ECEF (depuis region).
    // On le ramène en espace monde ENU via g.matrixWorld = toLocal.
    sphereLocal.center.applyMatrix4(g.matrixWorld);
    const centerLocal = sphereLocal.center;
    v._tilesCenter = centerLocal.clone();
    const dist = sphereLocal.radius * 2.5;

    v.camera.up.set(0, 0, 1);
    v.camera.position.copy(centerLocal).add(new THREE.Vector3(0, -dist, dist * 0.6));
    v.camera.lookAt(centerLocal);

    poserBornesDistance(v, centerLocal, sphereLocal.radius, 0.2);

    v._cameraSetByLoadTileset = true;
    v._loadTilesetRadius = sphereLocal.radius;
    console.info("Mago: Global en ENU @ lat=" + lat.toFixed(5) + " lon=" + lon.toFixed(5));
    console.info("[DIAG] load-tileset: ECEF p=(" + p.x.toFixed(0) + "," + p.y.toFixed(0) + "," + p.z.toFixed(0) + ")"
        + " sphereR=" + sphereLocal.radius.toFixed(1)
        + " centerENU=(" + centerLocal.x.toFixed(1) + "," + centerLocal.y.toFixed(1) + "," + centerLocal.z.toFixed(1) + ")"
        + " camPos=(" + v.camera.position.x.toFixed(1) + "," + v.camera.position.y.toFixed(1) + "," + v.camera.position.z.toFixed(1) + ")"
        + " near=" + v.camera.near + " far=" + v.camera.far);
}

/**
 * Mode `global`, tileset sans `region` ni `transform` : cadre la caméra sur la
 * sphère englobante.
 *
 * @param {object} v  viewer
 */
function _placerGlobalParLaSphere(v) {
    const sphereFb = new THREE.Sphere();
    if (v.tilesRenderer.getBoundingSphere(sphereFb)) {
        const center = sphereFb.center;
        const radius = Math.max(sphereFb.radius, 1);
        const dist = radius * 3;
        v.camera.position.copy(center).add(new THREE.Vector3(0, -dist, dist * 0.6));
        v.camera.lookAt(center);
        poserBornesDistance(v, center, radius, 0.05);
        v._tilesCenter = center.clone();
        v._loadTilesetRadius = radius;   // voir la branche voisine
        console.info('[mesh_tiler] global fallback sphere — center=(' + center.x.toFixed(1) + ',' + center.y.toFixed(1) + ',' + center.z.toFixed(1) + ') r=' + radius.toFixed(1));
    }
}

/**
 * Remplace l'`EventManager` par un neuf et le relie aux POI, à la mesure et au
 * reste du viewer.
 *
 * @param {object} v  viewer
 */
function _relierLEventManager(v) {
    // Nettoyage de l'ancien EventManager
    if (v.eventManager?.dispose) v.eventManager.dispose();

    v.eventManager = new EventManager(
        v.scene, v.renderer, v.camera, v.controls,
        v.tilesRenderer, v.poiManager, v.pivot, v.compass,
        v, v.messagePopup, v.toolManager
    );
    // ⚠️ PAS AVANT LA LEVÉE DU VOILE : `initLogoScene` désactive les
    // contrôles « pendant l'écran de chargement », et cette ligne les
    // rallumait dès l'arrivée du tileset , plusieurs secondes avant que le
    // modèle soit visible. Ils sont rendus au même instant que `modelReady`.
    v.controls.enabled = !v.isLoading;

    if (v.poiManager && v.eventManager) {
        v.eventManager.poiManager = v.poiManager;
        v.poiManager.eventManager = v.eventManager;
        console.log("POIManager relie a EventManager apres creation.");
    }

    v.measureManager = v.eventManager.measureManager;
    v.emit("measureReady", v.measureManager);
    v.emit("readyWithEventManager", v);

    if (v.poiManager && v.eventManager) {
        v.eventManager.poiManager = v.poiManager;
        v.poiManager.eventManager = v.eventManager;
    } else {
        console.warn("POIManager non defini au moment du lien EventManager !");
    }
}

/**
 * Écoute `load-tileset` : place le groupe et la caméra, puis crée l'`EventManager`.
 * Le garde `_tilesetInitDone` limite l'effet au premier tileset : un tileset
 * hiérarchique en émet un par sous-tileset.
 *
 * @param {object} v  viewer
 */
export function brancherLeTileset(v) {
    let _tilesetInitDone = false;
    v.tilesRenderer.addEventListener('load-tileset', () => {
        if (_tilesetInitDone) return;
        _tilesetInitDone = true;
        // Note : pour global (ECEF), v._tilesCenter est mis à jour plus bas
        // après applyMatrix4(g.matrixWorld) pour être en espace monde ENU.
        const sphere = new THREE.Sphere();
        if (v.tilesRenderer.getBoundingSphere(sphere)) {
            v._tilesCenter = sphere.center.clone();
        }
        if ((v.params.georefMode === "local" || v.params.georefMode === "none") && !v.tilesRenderer.group.userData.transformCancelled) {
            if (v.tilesRenderer.root && v.tilesRenderer.root.transform) {
                _annulerLeTransformRacine(v);
            } else {
                // Mago 3D Tiles 1.1 : pas de root.transform → centroïde ECEF via region
                const p = _ancrageEcef(v.tilesRenderer.root);
                if (p) {
                    _placerDepuisLaRegion(v, p);
                } else {
                    // Tiler custom (boundingVolume.box, pas de region) — fallback bounding sphere
                    _placerParLaSphere(v);
                }
            }
        } else if (v.params.georefMode === "global") {
            console.info("Mode global : matrice racine conservee (ECEF) puis passage en ENU local");

            if (v.tilesRenderer.root && v.tilesRenderer.root.transform) {
                _passerEnENUDepuisLeTransform(v);
            } else {
                // Mago 3D Tiles 1.1 : pas de root.transform → centroïde ECEF via region
                const p = _ancrageEcef(v.tilesRenderer.root);
                if (p) {
                    _passerEnENUDepuisLaRegion(v, p);
                } else {
                    // Tiler custom (boundingVolume.box, pas de transform ni de region) — fallback bounding sphere
                    _placerGlobalParLaSphere(v);
                }
            }
        }

        _relierLEventManager(v);
    });
}

// ─────────────────────────────────────────────────────────────────────────────
//  2. `tiles-load-end` : vue enregistrée, lumières, bornes de la caméra
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Pose la vue enregistrée (ou le cadrage par défaut) et les lumières, et
 * marque la mise en place comme faite.
 *
 * ⚠️ CETTE ÉTAPE POSE LA CAMÉRA ET LES LUMIÈRES : si elle ne s'exécute jamais,
 * `adjustLighting` n'est jamais appelée et le modèle est rendu sans lumière.
 *
 * @param {object} v  viewer
 */
function poserLaVueEtLesLumieres(v) {
    v._miseEnPlaceFaite = true;
    // Pour le mode global, load-tileset positionne déjà la caméra correctement
    // via getBoundingSphere + applyMatrix4(g.matrixWorld). On évite centerOnRealMesh
    // qui placerait la caméra au zénith (vue dégénérée : camera.up ∥ forward).
    if (!v._cameraSetByLoadTileset) {
        centerOnRealMesh(v.tilesRenderer, v.camera, v.controls);
    }

    if (v.params.camSettings) {
        // Décalage du groupe enregistré avec la vue : il remplace celui que
        // centerOnRealMesh vient de calculer sur les tuiles déjà arrivées,
        // qui change d'un chargement à l'autre (course réseau).
        const g = v.params.camSettings.groupe;
        if (Array.isArray(g) && g.length === 3 && g.every(Number.isFinite)
            && v.params.georefMode !== 'global') {
            v.tilesRenderer.group.position.fromArray(g);
            v.tilesRenderer.group.updateMatrixWorld(true);
        }
        v.loadCameraSettings(v.params.camSettings);
        v._suppressMoveSpeedUntil = performance.now() + 800;
    } else if (v.params.pbr && v.params.georefMode !== 'global') {
        // Un modèle PBR sans vue enregistrée s'ouvre de trois quarts : vu de
        // dessus (le cadrage par défaut), un objet ne montre ni ses volumes ni
        // ses matériaux. La révision du cadrage (étape A5) garde cette
        // direction et ne recalcule que la distance.
        vueStandard(v, VUE_TROIS_QUARTS, { animate: false });
    }

    // ⚠️ IL N'EXISTE AUCUN DRAPEAU « l'utilisateur a bougé la
    // caméra », et les candidats évidents sont faux , `controls`
    // n'en expose pas, et l'événement `change` se déclenche aussi
    // pour nos propres écritures. On mémorise donc la pose, et
    // c'est sa CONSERVATION qui prouve que personne n'a touché à
    // rien : dès le premier geste, la révision du cadrage s'arrête
    // d'elle-même, sans qu'on ait à écouter quoi que ce soit.
    v._poseCamera = v.camera.position.clone();

    v.lights.adjustLighting(
        v.scene, v.tilesRenderer, v.params.lightsSettings, v.lightsPannel, v.renderer
    );

    v.tilesRenderer.group.traverse((child) => {
        if (child.isMesh) {
            child.castShadow    = true;
            child.receiveShadow = true;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach(m => { if (m) { m.shadowSide = THREE.FrontSide; m.needsUpdate = true; } });
        }
    });

    if (v.renderer) v.renderer.shadowMap.needsUpdate = true;
}

/**
 * Programme le banc d'essai GPU, joué à `modelReady` : il active les ombres sur
 * une machine rapide. Les objets isolés (`none`) n'en ont pas, et le voile peut
 * alors se lever tout de suite.
 *
 * @param {object} v  viewer
 */
function poserLeBancGpu(v) {
    // Benchmark GPU : active les ombres silencieusement si la machine est rapide.
    // On mesure le coût d'un frame complet SANS ombres ; si < 20 ms (≥ 50 fps),
    // le GPU peut absorber les ombres et rester au-dessus de 30 fps.
    // Benchmark GPU différé à modelReady : évite de rendre v.scene pendant
    // l'écran de chargement (la frame directe causerait un flash du modèle).
    // À modelReady l'overlay opaque est déjà en place → aucun pixel visible.
    if (v.params?.georefMode !== 'none') {
        const _runBenchmark = () => {
            v.off('modelReady', _runBenchmark);
            requestAnimationFrame(() => {
                if (!v.renderer || !v.scene || !v.camera) return;
                const t0 = performance.now();
                v.renderer.render(v.scene, v.camera);
                const frameMs = performance.now() - t0;
                console.info(`⚡ GPU benchmark : ${frameMs.toFixed(1)} ms/frame`);
                if (frameMs < 20 && v.lights && !v.lights._shadowsEnabled && v.ModelType !== 'pointCloud' && !v.lights._sansOmbres?.()
                    && !v.lights._extinctionEnregistree) {
                    v.lights.toggleShadows();
                    console.info('✅ Ombres activées automatiquement (machine rapide)');
                }
                // Le voile peut s'effacer : l'image chère est passée.
                v._bancFait = true;
            });
        };
        v.on('modelReady', _runBenchmark);
    } else {
        // Pas de banc d'essai sur les objets isolés : rien à attendre.
        v._bancFait = true;
    }
}

/**
 * Heuristique de zoom : distance maximale de la caméra d'après la taille du
 * modèle (`s`), son empan de zoom (`sZoom`) et la profondeur de LOD connue.
 * @returns {number} `maxDistance`
 */
function calculerLaDistanceMaximale(v, s, sZoom) {
    // ⚠️⚠️ PLUS DE PRÉ-PARCOURS DU TILESET. Ce bloc rappelait
    // `computeMaxDepthFromTilesetWithManager` à CHAQUE ouverture, alors que
    // `_applyDepth` plus haut s'en était passé : sur Blasimon, 144 requêtes
    // JSON pour 74 URL distinctes, dont 70 demandées DEUX fois (la
    // bibliothèque les charge de toute façon). Et le résultat ne changeait
    // rien : `L` ne nourrit que `minDistance`, lequel ne sert qu'à
    // `maxDistance = max(minDistance × 15, s × 2,5)`, toujours dominé par
    // `rayon × CAM_MAX_DISTANCE_FACTOR` plus bas (minDistance ≤ 0,98 s, donc
    // × 15 reste sous 15 s = rayon × 30), et à un `far` initial réécrit à
    // chaque image par `_updateClipPlanes`.
    //
    // ⚠️ LA PROFONDEUR SE CONSTATE, elle ne se pré-calcule pas : on emploie
    // celle des tuiles déjà arrivées (`_veillerProfondeur`).
    //
    // ⚠️ ET LE BLOC EST SYNCHRONE, ce qui supprime deux défauts d'un coup :
    // changer de modèle pendant le `await` faisait lever `Cannot read
    // properties of null (reading 'domElement')` (reproduit), et ses bornes,
    // calculées sur la taille d'un FRAGMENT, écrasaient celles que
    // `_reviserEnveloppe` avait posées entre-temps sur la boîte entière.
    const L = Math.max(0, v._profondeurVue ?? 0);

    console.log("Zoom heuristics | taille max: " + s.toFixed(3) + " m | taille zoom: " + sZoom.toFixed(3) + " m | profondeur LOD: " + L);

    const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
    const smoothstep = (a, b, x) => {
        const t = clamp((x - a) / (b - a), 0, 1);
        return t * t * (3 - 2 * t);
    };

    const h = v.renderer.domElement.clientHeight || 800;
    const fPixels = (h * 0.5) / Math.tan(THREE.MathUtils.degToRad(v.camera.fov * 0.5));

    const tLOD_raw = smoothstep(0, 10, L);
    const tLOD_eff = Math.min(tLOD_raw, 0.5);

    let targetPx = THREE.MathUtils.lerp(12, 58, tLOD_eff);
    const fSmall = 1 + 1.0 * (1 - smoothstep(0.20, 1.00, sZoom));
    const fMid = 1 - 0.06 * smoothstep(2.50, 9.00, sZoom);
    const fLarge = 1 + 0.30 * smoothstep(12.0, 40.0, sZoom);
    targetPx *= (fSmall * fMid * fLarge);

    const leafWorldSize = s / Math.pow(2, Math.min(L, 14));
    const d_lod_raw = (leafWorldSize * fPixels) / Math.max(1, targetPx);

    const minAbs = 0.004;
    const pMono = 0.78;
    const baseMin = minAbs + 0.016 * Math.pow(Math.max(sZoom, 1e-6), pMono);

    const lodDeltaMax = 0.018;
    const lodDelta = lodDeltaMax * tLOD_eff * smoothstep(2.0, 12.0, sZoom);
    const sizePad = 0.010 * (smoothstep(0.7, 1.5, sZoom) - smoothstep(1.5, 2.5, sZoom));

    const guardBand = smoothstep(0.6, 2.0, sZoom) * (1 - smoothstep(2.0, 4.0, sZoom));
    const guardPad = 0.012 * tLOD_eff * guardBand;
    const minClamp = Math.max(minAbs, baseMin - lodDelta) + Math.max(0, sizePad) + guardPad;

    const d_lod = clamp(d_lod_raw, minClamp, s * 0.98);

    const a_base = 0.22;
    const a_drop1 = 0.06 * smoothstep(7.0, 20.0, sZoom);
    const a_drop2 = 0.06 * smoothstep(20.0, 80.0, sZoom);
    const a = Math.max(0.08, a_base - a_drop1 - a_drop2);
    const d_size_raw = Math.max(a * Math.pow(sZoom, 0.82), 0.02);
    const d_size = d_size_raw * 0.92;

    const wSizeBase = smoothstep(0.8, 4.0, sZoom);
    const wSize = wSizeBase * (1 - 0.80 * tLOD_eff);
    const minDistance = THREE.MathUtils.lerp(d_lod, d_size, wSize);

    const maxDistance = Math.max(minDistance * 15, s * 2.5);
    return maxDistance;
}

/** Valeurs initiales larges de `near` et `far` ; `RenderLoop` les affine ensuite. */
function poserNearEtFar(v, s, maxDistance) {
    // Valeurs initiales larges ; le système dynamique dans RenderLoop
    // les affine chaque frame dès que _clipBbox est disponible.
    v.camera.near = Math.max(s * 1e-5, 0.0001);
    v.camera.far  = Math.max(maxDistance * 6, s * 5, v.camera.near + 1.0);
    v.camera.updateProjectionMatrix();

    // En mode global, load-tileset positionne la caméra à sphereRadius*20 du modèle.
    // Si _getModelSize a retourné une taille erronée (boîte vide au premier tiles-load-end),
    // near/far et controls.maxDistance seraient calculés sur ~1m → far≈87m → modèle clippé.
    // ⚠️⚠️ CE PLANCHER-CI RESTE GARDÉ PAR `_cameraSetByLoadTileset`,
    // à l'inverse du plafond d'éloignement plus bas, et la
    // distinction n'est pas un détail : ce `r * 80` compense une
    // caméra que la branche `global` de `load-tileset` pose à
    // VINGT rayons. Les branches `local` et `none` la posent à
    // TROIS rayons : le même plancher y est vingt-six fois trop
    // lointain. Mesuré en le découplant par erreur , `far` de
    // « moulin-entier » passait de 397 à **2 163 m**, dégradant
    // la résolution de profondeur qu'on cherche précisément à
    // rétablir.
    //
    // Le plafond d'éloignement, lui, décrit la TAILLE DU MODÈLE et
    // vaut donc pour les quatre branches. Une mesure, un drapeau :
    // ils ne se gardent pas de la même façon.
    if (v._cameraSetByLoadTileset && v._loadTilesetRadius) {
        const r = v._loadTilesetRadius;
        const minFar = r * 80;
        if (v.camera.far < minFar) {
            v.camera.far = minFar;
            v.camera.updateProjectionMatrix();
        }
    }
}

/** Limites de zoom de la caméra : distance physique minimale et plancher du plafond d'éloignement. */
function poserLesLimitesDeZoom(v, s, maxDistance) {
    // Distance physique minimale : loi de puissance D^0.7 × 0.008
    //   silex  0.1 m → ~1.6 mm   statuette 0.3 m → ~3.5 mm
    //   menhir 2 m   → ~14 mm    maison   15 m  → ~5 cm
    //   église 30 m  → ~9 cm     abbaye  200 m  → ~37 cm
    // Plafond à 2 m pour ne pas bloquer les grandes scènes terrain.
    const physicalMin = Math.min(
        Math.max(Math.pow(s, 0.7) * 0.008, 0.0001),
        2.0
    );
    v._physicalMinDist = physicalMin;

    if (v.controls?.setZoomLimits) {
        v.controls.setZoomLimits(physicalMin, maxDistance);
    } else if ('minDistance' in v.controls) {
        v.controls.minDistance = physicalMin;
        v.controls.maxDistance = maxDistance;
    }

    // Plancher du plafond d'éloignement.
    //
    // ATTENTION : c'est CE bloc qui commande, pas les affectations de
    // `load-tileset` plus haut. `tiles-load-end` s'exécute après et
    // écrase maxDistance avec `max(minDistance × 15, s × 2.5)`, valeur
    // en général plus petite. Relever le facteur dans `load-tileset`
    // seul est donc SANS EFFET — vérifié en inspectant le
    // bundle : le plafond mesuré à 698 m sur « Arbanats » venait
    // exactement d'ici (rayon 34,9 × l'ancien facteur 20).
    //
    // ⚠️⚠️ LE RAYON EST UNE MESURE, `_cameraSetByLoadTileset` EST
    // UN DRAPEAU SUR L'AUTEUR DU CADRAGE : les confondre ici
    // annulait le rayon dans les modes `local` et `none`, où la
    // caméra est posée par une autre branche mais où le rayon
    // racine est tout aussi connu. Le repli `s * 0,5` prenait
    // alors la demi-taille de ce qui se trouvait CHARGÉ, donc
    // d'un fragment, d'où un plafond d'éloignement calculé sur
    // un modèle plus petit que le vrai.
    {
        const rayon = v._loadTilesetRadius || (s * 0.5);
        const minMaxDist = rayon * CAM_MAX_DISTANCE_FACTOR;
        if (v.controls?.setZoomLimits) {
            v.controls.setZoomLimits(physicalMin, Math.max(maxDistance, minMaxDist));
        } else if ('maxDistance' in v.controls && v.controls.maxDistance < minMaxDist) {
            v.controls.maxDistance = minMaxDist;
        }
    }
}

/** Bbox mise en cache pour le calcul dynamique near/far (O(1) par frame). */
function memoriserLaBoiteDesPlans(v) {
    const _b = boiteDuModele(v.tilesRenderer.group, v.tilesRenderer, 'enveloppe');
    if (!_b.isEmpty()) {
        v._clipBbox     = _b;
        v._clipDiameter = _b.getSize(new THREE.Vector3()).length();
        v._clipSphere   = _b.getBoundingSphere(new THREE.Sphere());
    }
}

/**
 * Pose les bornes initiales de la caméra (`near`, `far`, distances minimale et
 * maximale) et la boîte des plans de coupe, d'après la taille du modèle chargé.
 * `reviserEnveloppe` les affine ensuite tant que la boîte grandit.
 *
 * @param {object} v  viewer
 */
function poserLesBornesInitiales(v) {
    const sizeInfo = _getModelSize(v.tilesRenderer);
    const s = sizeInfo.maxSize ?? Math.max(sizeInfo.size.x, sizeInfo.size.y, sizeInfo.size.z);
    const { size } = sizeInfo;
    const sx = size.x, sy = size.y, sz = size.z;
    const horiz = Math.max(sx, sy);
    const vert = Math.max(sz, 1e-6);
    const VERT_CAP = 2.2;
    const sZoom = Math.max(horiz, Math.min(vert, horiz * VERT_CAP));

    // Appliqué ICI, dès l'ouverture : plus aucun fetch n'est attendu.
    {
        const _pMin = Math.min(Math.max(Math.pow(s, 0.7) * 0.008, 0.0001), 2.0);
        v._physicalMinDist = _pMin;
        if (v.controls && 'minDistance' in v.controls) v.controls.minDistance = _pMin;
    }

    const maxDistance = calculerLaDistanceMaximale(v, s, sZoom);

    poserNearEtFar(v, s, maxDistance);

    poserLesLimitesDeZoom(v, s, maxDistance);

    memoriserLaBoiteDesPlans(v);
}

/**
 * Corps de l'écouteur `tiles-load-end` : tente la mise en place, puis révise
 * l'enveloppe.
 *
 * @param {object} v  viewer
 */
function surFinDeChargement(v) {
    v._tilesLoadEndCount = (v._tilesLoadEndCount || 0) + 1;

    // ⚠️⚠️ UN `tiles-load-end` QUI ARRIVE AVANT LA PREMIÈRE TUILE NE DOIT
    // RIEN DÉCIDER. L'événement se déclenche quand les files du moteur
    // sont vides , y compris parce que RIEN N'A ENCORE ÉTÉ DEMANDÉ.
    //
    // Sans ce garde, le placement de caméra consommait son unique tour
    // sur un groupe vide : `getModelSize` retombait sur son repli d'un
    // mètre, la caméra était posée pour un modèle d'un mètre et
    // `maxDistance` à 2,5 m , vue vide, et impossible de reculer.
    //
    // ⚠️ LE DÉFAUT DÉPEND DE LA PAGE, ce qui l'a rendu insaisissable :
    // dans `workspace.html` on ouvre un modèle EN CLIQUANT, la page est
    // au repos et les tuiles partent aussitôt. Dans `cat.html?model=<id>`
    // le modèle s'ouvre PENDANT l'initialisation, alors que la grille se
    // construit encore : la fenêtre existe, et l'événement y tombe.
    //
    // ⚠️ ET IL NE SE VOIT QUE SUR LES MODÈLES SANS `camera_settings`.
    // Partout ailleurs, la caméra enregistrée écrase le mauvais calcul.
    // « Blasimon » est le seul témoin du catalogue de développement ,
    // c'est pourquoi il faut le garder comme cas d'essai.
    const boite = boiteDuModele(v.tilesRenderer.group, v.tilesRenderer, 'enveloppe');
    {
        const _cnt = v.tilesRenderer.group?.children?.length ?? 0;
        console.info("[DIAG] tiles-load-end #" + v._tilesLoadEndCount
            + " tilesCenter=" + v.tilesCenter
            + " boxEmpty=" + boite.isEmpty()
            + " groupChildren=" + _cnt
            + " near=" + v.camera.near.toFixed(4) + " far=" + v.camera.far.toFixed(1));
    }
    // ⚠️⚠️ CE BLOC POSE LA CAMÉRA **ET LES LUMIÈRES**. S'il ne s'exécute
    // jamais, `adjustLighting` n'est jamais appelée et le modèle est
    // rendu SANS AUCUNE LUMIÈRE , donc entièrement NOIR depuis que
    // l'ambiante a été supprimée.
    //
    // Constaté en production, sur une ligne dégradée à
    // 8 Mbit/s : les deux premiers `tiles-load-end` sont arrivés avec
    // `boxEmpty=true groupChildren=0`, donc le bloc a été sauté, et
    // aucun troisième n'est venu avant la révélation. Le modèle est
    // resté noir soixante-dix secondes. Sur une ligne rapide, des
    // tuiles sont déjà là au premier événement et rien ne se voit :
    // **le réseau ne cause pas ce défaut, il le révèle**.
    //
    // C'est aussi l'explication du symptôme signalé sur « peugeot » ,
    // modèle noir puis « qui se cale », la caméra enregistrée étant
    // posée dans ce même bloc.
    // Local/none : on attend que la tuile racine soit chargee (voir boiteDeLaRacine),
    // sans quoi le recentrage dependrait des tuiles arrivees en premier.
    const racinePrete = v.params?.georefMode === 'global' || boiteDeLaRacine(v.tilesRenderer) !== null;
    if (!v.tilesCenter && !boite.isEmpty() && racinePrete) {
        poserLaVueEtLesLumieres(v);

        poserLeBancGpu(v);

        poserLesBornesInitiales(v);

        v.tilesCenter = true;
    }

    // Après la mise en place, et à chaque événement suivant : la boîte
    // du modèle grandit tant que les tuiles arrivent, et tout ce qui en
    // dérive doit suivre. Placé EN FIN de gestionnaire, jamais en tête :
    // le premier passage doit se dérouler exactement comme avant.
    try { reviserEnveloppe(v); } catch (e) {
        console.warn('révision de l\'enveloppe impossible :', e);
    }
}

/**
 * Écoute `tiles-load-end` et `tile-visibility-change` pour la mise en place.
 * `v._onTilesLoadEnd` reste accessible : la révélation et le rattrapage de
 * `load-model` le rappellent, et `destroy()` le débranche.
 *
 * @param {object} v  viewer
 */
export function brancherLaFinDeChargement(v) {
    v._onTilesLoadEnd = () => surFinDeChargement(v);

    v.tilesRenderer.addEventListener('tiles-load-end', v._onTilesLoadEnd);

    // ⚠️⚠️ LE FILET : `tiles-load-end` PEUT ARRIVER AVANT QUE LA PREMIÈRE
    // TUILE SOIT DANS LE GROUPE, et la mise en place n'a alors PLUS JAMAIS
    // lieu , le bloc exige une boîte non vide, et rien ne le rejoue.
    //
    // Le modèle garde alors la vue de repli, la vue ENREGISTRÉE n'est pas
    // appliquée, `_clipBbox` reste nul, donc `near`/`far` restent à 0,1 et
    // 100 000 000 : un rapport de 10⁹, où le tampon de profondeur ne
    // distingue plus rien et où les surfaces se traversent. C'est ce que
    // l'utilisateur décrit par « il ne s'affiche qu'une fois sur deux ».
    //
    // Mesuré sur « Eglise d'Oradour » : 1 chargement À FROID
    // sur 5, jamais en navigateur chaud , d'où l'intermittence, et d'où
    // l'impossibilité de le voir en rechargeant simplement la page.
    //
    // ⚠️ ON REJOUE LE MÊME GESTIONNAIRE, on n'en écrit pas un second : il
    // recalcule sa boîte et se garde lui-même par `v.tilesCenter`. Une
    // seconde version de cette mise en place aurait divergé au premier
    // ajustement. Après le succès, le coût est UN test de booléen.
    const _rattraperMiseEnPlace = () => {
        if (v._isDestroyed || v.tilesCenter || !v.tilesRenderer) return;
        try { v._onTilesLoadEnd(); } catch (e) {
            console.warn('rattrapage de la mise en place impossible :', e);
        }
    };
    v.tilesRenderer.addEventListener('tile-visibility-change', _rattraperMiseEnPlace);
}
