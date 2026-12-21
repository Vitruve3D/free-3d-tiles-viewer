/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Recenter.js
 *  Recadrage de la vue sur le modèle.
 *
 *  Rôle :
 *  ------
 *  Ramener la caméra sur le modèle quand on s'en est éloigné, typiquement en
 *  dérivant dans le fond cartographique, qui est illimité et n'offre donc aucun
 *  repère de bord (voir tools/Basemap.js).
 *
 *  L'ANGLE DE VUE COURANT EST CONSERVÉ : seules la distance et la cible sont
 *  ajustées. C'est un choix délibéré, retenu contre le retour à une vue initiale
 *  enregistrée : on retrouve le modèle sans perdre le point de vue qu'on avait
 *  patiemment cherché, ce qui rend le geste réversible mentalement.
 *
 *  Deux pièges d'animation caméra, documentés dans CLAUDE.md pour avoir coûté
 *  une session sur la vue nord de la boussole, et évités ici :
 *    - les contrôles doivent être réconciliés à CHAQUE image, sans quoi leur
 *      update() appelé par la boucle de rendu recalcule tout depuis son état
 *      sphérique et écrase l'animation ;
 *    - ne jamais interpoler une valeur depuis elle-même, sous peine d'une
 *      trajectoire dépendante de la cadence. Tout part ici de bornes figées.
 *
 *  Auteur : Olivier Bigot , Tegula
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { boiteDuModele } from '../shared/Utils.js';
import { positionsDe } from '../shared/PointsModele.js';

// Même cadrage que le placement initial du ModelLoader, pour que le recentrage
// rende une vue familière plutôt qu'un cadrage inédit.
const DISTANCE_FACTOR = 2.5;
const DURATION_S = 0.9;
const BUDGET_POINTS_CADRAGE = 20000;
const MARGE_CADRAGE = 1.06;        // 6 % de marge autour du modèle

/**
 * Sphère englobante du modèle, en espace monde.
 * Trois sources par ordre de fiabilité décroissante : la géométrie réellement
 * chargée, la boîte de clipping, puis le centre mémorisé au chargement.
 */
export function _modelSphere(v) {
    const group = v?.tilesRenderer?.group;
    if (group) {
        const box = boiteDuModele(group, v?.tilesRenderer);
        if (!box.isEmpty()) {
            const sphere = box.getBoundingSphere(new THREE.Sphere());
            if (Number.isFinite(sphere.radius) && sphere.radius > 0) return sphere;
        }
    }
    if (v?._clipSphere && v._clipSphere.radius > 0) return v._clipSphere.clone();
    if (v?._tilesCenter) {
        return new THREE.Sphere(v._tilesCenter.clone(), Math.max(v._loadTilesetRadius || 10, 1));
    }
    return null;
}

/**
 * Cadrage d'une vue : centre et distance pour que le modèle tienne en entier
 * dans la fenêtre en remplissant sa plus grande dimension (hauteur ou largeur).
 *
 * On échantillonne des points RÉELS de la géométrie chargée (jamais les coins
 * de la boîte alignée sur les axes du monde : un objet non calé y paraît bien
 * plus grand qu'il n'est) et on les projette sur les axes écran de la vue
 * d'arrivée. Le centre est recalé sur le milieu de l'emprise projetée, puis
 * chaque point impose une distance minimale selon le champ vertical ET le champ
 * horizontal (donc selon le rapport de la fenêtre) ; la plus grande l'emporte.
 * Repli sur la sphère englobante si rien n'est échantillonnable (caméra
 * orthographique, géométrie absente).
 *
 * @returns {{centre: THREE.Vector3, distance: number}}
 */
export function cadrageDeVue(v, center, radius, dirFin, qFin) {
    const repli = { centre: center.clone(), distance: radius * DISTANCE_FACTOR };
    const cam = v.camera;
    const group = v.tilesRenderer?.group;
    if (!cam?.isPerspectiveCamera || !group) return repli;

    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    const tanH = tanV * (cam.aspect || 1);
    if (!(tanV > 0) || !(tanH > 0)) return repli;

    // 1. Échantillon de points monde (budget global, pas régulier par objet).
    const supports = [];
    let total = 0;
    group.updateMatrixWorld(true);
    group.traverse((o) => {
        if (!o.visible) return;
        const pos = positionsDe(o);
        if (!pos || pos.count === 0) return;
        supports.push({ o, pos });
        total += pos.count;
    });
    if (!total) return repli;
    const pas = Math.max(1, Math.floor(total / BUDGET_POINTS_CADRAGE));

    const droite = new THREE.Vector3(1, 0, 0).applyQuaternion(qFin);
    const haut = new THREE.Vector3(0, 1, 0).applyQuaternion(qFin);
    const p = new THREE.Vector3();
    const pts = [];
    for (const { o, pos } of supports) {
        for (let i = 0; i < pos.count; i += pas) {
            p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).sub(center);
            if (!Number.isFinite(p.x + p.y + p.z)) continue;
            pts.push(p.dot(droite), p.dot(haut), p.dot(dirFin));
        }
    }
    if (pts.length < 3) return repli;

    // 2. Centre de l'emprise projetée, puis distance minimale.
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 3) {
        x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
        y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
    }
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    let distance = 0;
    for (let i = 0; i < pts.length; i += 3) {
        const profondeur = pts[i + 2];   // vers la caméra : plus proche, plus de recul
        distance = Math.max(
            distance,
            profondeur + Math.abs(pts[i] - mx) / tanH,
            profondeur + Math.abs(pts[i + 1] - my) / tanV,
        );
    }
    if (!Number.isFinite(distance) || distance <= 0) return repli;
    const centre = center.clone().addScaledVector(droite, mx).addScaledVector(haut, my);
    return { centre, distance: distance * MARGE_CADRAGE };
}

/**
 * Recadre la vue sur le modèle en conservant l'orientation courante.
 *
 * @param {object} v instance Tegula3D
 * @param {object} [options]
 * @param {boolean} [options.animate=true] false pour un saut immédiat
 * @returns {boolean} false si le modèle est introuvable
 */
export function recenterOnModel(v, options = {}) {
    const { animate = true } = options;
    const cam = v?.camera;
    const controls = v?.controls;
    if (!cam || !controls || v?._isDestroyed) return false;

    const sphere = _modelSphere(v);
    if (!sphere) {
        console.warn('[Recenter] modèle introuvable, recadrage ignoré.');
        return false;
    }

    let center = sphere.center.clone();
    const radius = Math.max(sphere.radius, 1e-3);

    // Direction cible vers caméra, conservée telle quelle : c'est elle qui porte
    // l'angle de vue. Repli sur l'axe de visée si la caméra est confondue avec
    // sa cible, cas dégénéré où la direction n'est pas définie.
    const dir = cam.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-12) cam.getWorldDirection(dir).negate();
    dir.normalize();

    // Distance de cadrage, ramenée dans les bornes des contrôles pour ne pas
    // viser une position que ceux-ci refuseraient dès la frame suivante.
    const minD = Number.isFinite(controls.minDistance) ? controls.minDistance : 0;
    const maxD = Number.isFinite(controls.maxDistance) ? controls.maxDistance : Infinity;
    const qVue = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().lookAt(center.clone().add(dir), center, cam.up));
    const cadrage = cadrageDeVue(v, center, radius, dir, qVue);
    center = cadrage.centre;
    let distance = cadrage.distance;
    if (maxD > minD) distance = Math.min(Math.max(distance, minD * 1.05), maxD * 0.95);

    const endPos = center.clone().add(dir.multiplyScalar(distance));
    const startPos = cam.position.clone();
    const startTarget = controls.target.clone();

    const apply = (t) => {
        cam.position.lerpVectors(startPos, endPos, t);
        controls.target.lerpVectors(startTarget, center, t);
        cam.updateMatrixWorld(true);
        controls.update();          // réconciliation à chaque image, cf. en-tête
        v.requestRender?.();
    };

    v.setLowPowerMode?.(false);
    v._exitSuperLowAndWake?.('recenter');

    if (v._recenterTween) { v._recenterTween.kill(); v._recenterTween = null; }

    // ArcballControls reconstruit son orientation depuis ses propres matrices
    // d'état : lui pousser une position à chaque image serait annulé. On le
    // repositionne donc d'un seul coup. Ne concerne que les objets isolés
    // (georefMode 'none'), où il n'y a ni fond de carte ni risque de se perdre.
    const isArcball = typeof controls.setGizmosVisible === 'function';

    if (!animate || isArcball) {
        apply(1);
        return true;
    }

    v._recenterTween = v._animateur.animer({
        duree: DURATION_S,
        ease: 'power2.inOut',
        onUpdate: apply,
        onComplete: () => { apply(1); v._recenterTween = null; },
    });

    return true;
}
