/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  AllegementGeste.js , un nuage moins fin pendant que la caméra bouge
 *  Tegula , (c) 2025
 * ============================================================================
 *
 * Rôle : tant que la caméra bouge, relever le seuil d'erreur des tuiles jusqu'au
 * « seuil de geste » (moins de tuiles à préparer, donc moins d'images sautées) ;
 * dès qu'elle s'arrête, rendre le seuil de repos, c'est-à-dire la finesse
 * choisie. `?geste_leger=0` le coupe (voir ReglagesEssai.js).
 *
 * Dépendances : Three.js, ReglagesEssai.js. La boucle de rendu appelle
 * `regulerLeSeuil` à chaque image : le régulateur de seuil d'abord, puis
 * l'allègement, qui couvre sa valeur le temps du geste.
 *
 * ⚠️ Nuages de points seulement : ils raffinent en `ADD`, relever le seuil n'y
 * retire que les niveaux fins. Sur un maillage (`REPLACE`), les tuiles fines
 * seraient remplacées par de plus grossières, ce qui se voit comme une
 * dégradation.
 *
 * Auteur : Olivier Bigot , Tegula
 * Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { seuilDeGeste } from '../shared/ReglagesEssai.js';

/**
 * Immobilité exigée avant de rendre la finesse, en millisecondes : assez pour ne
 * pas raffiner entre deux crans de molette ou deux reprises d'un glissé.
 */
const DELAI_DE_REPOS_MS = 300;

/**
 * Mouvement en deçà duquel la caméra est tenue pour immobile : l'amortissement
 * des contrôles laisse une gigue imperceptible à chaque image.
 */
const DEPLACEMENT_NUL = 1e-4;   // fraction de la distance au pivot
const ROTATION_NULLE = 1e-4;    // radians

export class AllegementGeste {

    /** @param {number} seuilDeGeste - seuil d'erreur tenu pendant un mouvement. */
    constructor(seuilDeGeste) {
        this.seuilDeGeste = seuilDeGeste;
        this._position = new THREE.Vector3();
        this._orientation = new THREE.Quaternion();
        this._dernierMouvement = -Infinity;
        this._allege = false;
        this._amorce = false;
    }

    /**
     * Pose le seuil de l'image courante.
     *
     * @param {object} v - le moteur (caméra, contrôles, tuiles).
     * @param {number} now - horodatage de l'image, en millisecondes.
     */
    appliquer(v, now) {
        const tuiles = v.tilesRenderer;
        if (!tuiles || v.ModelType !== 'pointCloud' || !v._logoHidden) return;

        if (this._cameraABouge(v)) this._dernierMouvement = now;

        const seuilDeRepos = v._autoSSE.min;
        const enGeste = now - this._dernierMouvement < DELAI_DE_REPOS_MS
            && seuilDeRepos < this.seuilDeGeste;

        if (enGeste) {
            tuiles.errorTarget = Math.max(tuiles.errorTarget, this.seuilDeGeste);
        } else if (this._allege) {
            // Retour direct : les tuiles fines sont encore en mémoire.
            tuiles.errorTarget = seuilDeRepos;
            v.requestRender();
        }
        this._allege = enGeste;
    }

    /** La pose a-t-elle changé depuis l'image précédente ? */
    _cameraABouge(v) {
        const camera = v.camera;
        const distance = v.controls?.target
            ? camera.position.distanceTo(v.controls.target)
            : 1;

        const bouge = this._amorce && (
            camera.position.distanceTo(this._position) > distance * DEPLACEMENT_NUL
            || camera.quaternion.angleTo(this._orientation) > ROTATION_NULLE
        );

        this._position.copy(camera.position);
        this._orientation.copy(camera.quaternion);
        this._amorce = true;
        return bouge;
    }
}

/** L'allègement de chaque moteur, créé à sa première image ; `null` s'il est coupé. */
const allegements = new WeakMap();

/**
 * Règle le seuil d'erreur de l'image courante : régulation, puis allègement.
 *
 * @param {object} v - le moteur.
 * @param {number} now - horodatage de l'image, en millisecondes.
 * @param {object} boucle - la boucle de rendu, que lit le régulateur.
 */
export function regulerLeSeuil(v, now, boucle) {
    v._autoSSE.regler(v, now, boucle);

    if (!allegements.has(v)) {
        const seuil = seuilDeGeste();
        allegements.set(v, seuil ? new AllegementGeste(seuil) : null);
    }
    const allegement = allegements.get(v);
    if (allegement) allegement.appliquer(v, now);
}
