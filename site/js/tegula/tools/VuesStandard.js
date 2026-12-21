/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  VuesStandard.js
 *  Vues standard : face, gauche, droite, dessus, dessous.
 *
 *  Rôle :
 *  ------
 *  Poser la caméra sur l'un des six axes de la scène, en cadrant le modèle,
 *  comme le font les « vues standard » d'un logiciel de DAO. Le point de vue
 *  est dicté par la VERTICALE DE LA SCÈNE (`verticaleDeLaScene`, point de
 *  vérité partagé avec la mesure et le détecteur intérieur), jamais par
 *  l'orientation du modèle : un relevé posé de travers reste de travers, c'est
 *  le rôle de l'outil de calage de le redresser.
 *
 *  Convention (Z haut, comme partout dans l'interface) :
 *    face    : la caméra est au sud du modèle et regarde vers le nord (-Y vers +Y)
 *    arriere : la caméra est au nord du modèle et regarde vers le sud (face opposée à « face »)
 *    droite  : la caméra est à l'est (+X), elle regarde vers l'ouest
 *    gauche  : la caméra est à l'ouest (-X), elle regarde vers l'est
 *    dessus  : la caméra est au zénith, le nord en haut de l'écran
 *    trois-quarts : la caméra est au sud-est, au-dessus de l'horizon
 *              (`AZIMUT_TROIS_QUARTS`, `ELEVATION_TROIS_QUARTS`). Sans bouton :
 *              c'est la vue d'ouverture d'un modèle PBR sans vue enregistrée
 *              (`core/MiseEnPlace.js`).
 *    dessous : la caméra est au nadir. Réservée aux modèles NON géoréférencés
 *              (`georefMode === 'none'`) : sous un modèle `local` ou `global`
 *              `MapControls` plafonne l'angle polaire à 90° et il y a un sol.
 *
 *  Pièges, tous documentés dans CLAUDE.md et évités ici :
 *    - les contrôles sont réconciliés à CHAQUE image de l'animation, sinon leur
 *      update() recalcule tout depuis l'état sphérique et l'écrase ;
 *    - rien n'est interpolé depuis soi-même : toutes les bornes sont figées ;
 *    - `MapControls` n'admet pas le zénith exact avec un haut Z : on se place
 *      à un cheveu de la verticale, du côté qui met le nord en haut ;
 *    - `ArcballControls` reconstruit son état depuis ses propres matrices et
 *      range le haut DE L'ÉCRAN dans `_upState` (repère caméra) : il est
 *      repositionné d'un coup, puis réadopte la caméra via `setCamera`, comme
 *      le fait le calage (`CalageManager.js`).
 *
 *  Auteur : Olivier Bigot , Tegula
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { verticaleDeLaScene } from '../shared/Utils.js';
import { _modelSphere, cadrageDeVue } from './Recenter.js';

const DURATION_S = 0.8;
const ZENITH_EPS_RAD = THREE.MathUtils.degToRad(1);

export const VUES = ['face', 'gauche', 'droite', 'arriere', 'dessus', 'dessous'];

/** La vue de trois quarts : hors de `VUES`, elle n'a pas de bouton. */
export const VUE_TROIS_QUARTS = 'trois-quarts';
/** Azimut depuis la face (le sud), vers l'est. */
const AZIMUT_TROIS_QUARTS = THREE.MathUtils.degToRad(45);
/** Hauteur au-dessus de l'horizon. */
const ELEVATION_TROIS_QUARTS = THREE.MathUtils.degToRad(30);

/** « Dessous » n'existe que pour un modèle non géoréférencé (objet isolé). */
export function vueDessousPossible(v) {
    return v?.params?.georefMode === 'none';
}

/**
 * Repère horizontal de la scène : `haut` (verticale), `nord` (horizontale de
 * référence, Y projeté dans le plan horizontal) et `est` (nord × haut).
 */
function _repere(v) {
    const haut = verticaleDeLaScene(v).normalize();
    const nord = new THREE.Vector3(0, 1, 0);
    nord.addScaledVector(haut, -nord.dot(haut));
    if (nord.lengthSq() < 1e-8) {
        nord.set(1, 0, 0).addScaledVector(haut, -haut.x);
    }
    nord.normalize();
    const est = new THREE.Vector3().crossVectors(nord, haut).normalize();
    return { haut, nord, est };
}

/** Direction cible → caméra pour une vue, en repère de la scène. */
function _direction(vue, { haut, nord, est }, arcball) {
    switch (vue) {
        case 'face':    return nord.clone().negate();
        case 'arriere': return nord.clone();
        case 'droite':  return est.clone();
        case 'gauche':  return est.clone().negate();
        case VUE_TROIS_QUARTS: {
            // Horizontale entre la face (-nord) et la droite (est), puis relevée.
            const horizontale = nord.clone().multiplyScalar(-Math.cos(AZIMUT_TROIS_QUARTS))
                .addScaledVector(est, Math.sin(AZIMUT_TROIS_QUARTS));
            return horizontale.multiplyScalar(Math.cos(ELEVATION_TROIS_QUARTS))
                .addScaledVector(haut, Math.sin(ELEVATION_TROIS_QUARTS));
        }
        case 'dessus':
        case 'dessous': {
            const s = vue === 'dessus' ? 1 : -1;
            if (arcball) return haut.clone().multiplyScalar(s);
            // MapControls : un cheveu de côté, nord en haut de l'écran.
            return haut.clone().multiplyScalar(s * Math.cos(ZENITH_EPS_RAD))
                .addScaledVector(nord, -Math.sin(ZENITH_EPS_RAD));
        }
        default: return null;
    }
}

/**
 * Pose la vue standard `vue`.
 *
 * @param {object} v instance Tegula3D
 * @param {'face'|'gauche'|'droite'|'arriere'|'dessus'|'dessous'|'trois-quarts'} vue
 * @param {object} [options]
 * @param {boolean} [options.animate=true]
 * @returns {boolean} false si la vue est impossible
 */
export function vueStandard(v, vue, options = {}) {
    const { animate = true } = options;
    const cam = v?.camera;
    const controls = v?.controls;
    if (!cam || !controls || v?._isDestroyed) return false;
    if (!VUES.includes(vue) && vue !== VUE_TROIS_QUARTS) return false;
    if (vue === 'dessous' && !vueDessousPossible(v)) return false;

    const sphere = _modelSphere(v);
    if (!sphere) {
        console.warn('[VuesStandard] modèle introuvable, vue ignorée.');
        return false;
    }

    let center = sphere.center.clone();
    const radius = Math.max(sphere.radius, 1e-3);
    const arcball = typeof controls.setGizmosVisible === 'function';
    const repere = _repere(v);
    const dirFin = _direction(vue, repere, arcball);

    const minD = Number.isFinite(controls.minDistance) ? controls.minDistance : 0;
    const maxD = Number.isFinite(controls.maxDistance) ? controls.maxDistance : Infinity;
    // Orientation d'arrivée : elle ne dépend pas de la distance (lookAt ne lit
    // que la direction), on la calcule donc avant de cadrer.
    const polaire = vue === 'dessus' || vue === 'dessous';
    const qFin = new THREE.Quaternion().setFromRotationMatrix(
        new THREE.Matrix4().lookAt(
            center.clone().add(dirFin), center,
            polaire ? repere.nord : repere.haut),
    );

    const cadrage = cadrageDeVue(v, center, radius, dirFin, qFin);
    center = cadrage.centre;
    let distance = cadrage.distance;
    if (maxD > minD) distance = Math.min(Math.max(distance, minD * 1.05), maxD * 0.95);

    const startPos = cam.position.clone();
    const startTarget = controls.target.clone();
    const dirDebut = startPos.clone().sub(startTarget);
    const distDebut = dirDebut.length();
    if (distDebut < 1e-9) dirDebut.copy(dirFin); else dirDebut.normalize();

    // Rotation de la direction de départ vers la direction d'arrivée, autour de
    // l'axe qui les sépare ; deux directions opposées (gauche ↔ droite) tournent
    // autour de la verticale, jamais par-dessus le modèle.
    const axe = new THREE.Vector3().crossVectors(dirDebut, dirFin);
    if (axe.lengthSq() < 1e-10) {
        // Directions alignées ou opposées : on tourne autour d'un axe horizontal
        // de la scène, jamais autour de celui qu'on est en train de quitter (une
        // rotation autour de la verticale laisserait dessus ↔ dessous immobile).
        const cand = Math.abs(dirDebut.dot(repere.haut)) > 0.9 ? repere.est : repere.haut;
        axe.copy(cand);
    } else axe.normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(dirDebut.dot(dirFin), -1, 1));

    // Orientation d'arrivée pour le contrôleur à boule : haut de l'écran = la
    // verticale de la scène, sauf aux pôles où il faut le nord (la verticale
    // serait colinéaire à la visée).
    const qDebut = cam.quaternion.clone();

    const poser = (t) => {
        const dir = dirDebut.clone().applyAxisAngle(axe, angle * t);
        const d = distDebut + (distance - distDebut) * t;
        const cible = startTarget.clone().lerp(center, t);
        cam.position.copy(cible).addScaledVector(dir, d);
        controls.target.copy(cible);
        if (arcball) {
            // ArcballControls ne suit pas une position poussée : il réadopte la
            // caméra à chaque image (orientation interpolée, `_upState` en repère
            // caméra comme dans CalageManager), ce qui garde le mouvement lisse.
            cam.quaternion.copy(qDebut).slerp(qFin, t);
            cam.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
            cam.updateMatrixWorld(true);
            controls.setCamera(cam);
            controls._upState?.set?.(0, 1, 0);
        } else {
            cam.updateMatrixWorld(true);
        }
        controls.update?.();
        v.requestRender?.();
    };

    v.setLowPowerMode?.(false);
    v._exitSuperLowAndWake?.('vue-standard');
    if (v._recenterTween) { v._recenterTween.kill(); v._recenterTween = null; }
    if (v._vueTween) { v._vueTween.kill(); v._vueTween = null; }

    if (!animate) { poser(1); return true; }

    v._vueTween = v._animateur.animer({
        duree: DURATION_S,
        ease: 'power2.inOut',
        onUpdate: poser,
        onComplete: () => { poser(1); v._vueTween = null; },
    });
    return true;
}
