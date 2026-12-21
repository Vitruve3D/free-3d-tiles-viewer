/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaCameraManager.js – Gestion de la caméra principale du moteur Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Créer et configurer la caméra principale (PerspectiveCamera).
 *   - Paramétrer FOV, near, far et ratio selon le conteneur.
 *   - Mettre à jour le ratio d’aspect lors du redimensionnement.
 *
 *  Contenu :
 *  ---------
 *   - Constantes exportées :
 *       CAM_DEFAULT_FOV      – champ de vision vertical (35°)
 *       CAM_DEFAULT_NEAR     – plan proche (0.1 m)
 *       CAM_DEFAULT_FAR      – plan lointain (1e8 m)
 *       CAM_START_POS_LOCAL  – position initiale pour modèles Z-up (local/global)
 *       CAM_START_POS_NONE   – position initiale pour modèles Y-up (isolés)
 *   - class TegulaCameraManager
 *       • constructor(container, georefMode)
 *       • _init(container, georefMode)  — crée la caméra selon le mode géoref
 *       • updateAspect(width, height)   — recalcule le ratio et la matrice projection
 *       • getCamera() → PerspectiveCamera
 *
 *  Dépendances :
 *  -------------
 *   - Three.js (PerspectiveCamera, Vector3)
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { COUCHE_ANNOTATIONS } from '../shared/Utils.js';

// ============================================================================
// 🔧 PARAMÈTRES CAMÉRA CONFIGURABLES
// ============================================================================

/**
 * Champ VERTICAL, en degrés. 35° équivalait à environ 38 mm sur une image
 * 24 × 36 ; 50° en font environ **26 mm**, un grand-angle franc.
 *
 * ⚠️ LE CHANGER NE TOUCHE QUE LES MODÈLES SANS `camera_settings` , ils sont
 * **1 sur 21**. Pour comparer sur un modèle qui en a, employer `?fov=<n>`, qui
 * l'emporte sur l'enregistré. Voir `fovImpose` dans `shared/Scene.js`.
 */
export const CAM_DEFAULT_FOV  = 50;
export const CAM_DEFAULT_NEAR = 0.1;
export const CAM_DEFAULT_FAR  = 1e8;

// Position initiale pour modèles 3D Tiles géoréférencés (Z = Up)
export const CAM_START_POS_LOCAL = new THREE.Vector3(0, -1500, 800);

// Position initiale pour objets isolés (Y = Up)
export const CAM_START_POS_NONE = new THREE.Vector3(0, 0, 1000);

// ============================================================================
// 🎥 Classe : TegulaCameraManager
// ============================================================================
export class TegulaCameraManager {

    /**
     * @param {HTMLElement} container   Conteneur DOM du canvas
     * @param {string}      georefMode  "local" | "global" | "none"
     */
    constructor(container, georefMode) {
        /** @type {THREE.PerspectiveCamera} */
        this.camera = null;

        /** Pivot utilisé par les contrôles (Arcball/MapControls) */
        this.pivot = new THREE.Vector3(0, 0, 0);

        this._init(container, georefMode);
    }

    _init(container, georefMode) {
        const { width, height } = container.getBoundingClientRect();

        this.camera = new THREE.PerspectiveCamera(
            CAM_DEFAULT_FOV,
            width / height,
            CAM_DEFAULT_NEAR,
            CAM_DEFAULT_FAR
        );
        // Layer 1 = sky (TegulaSky). Activé ici pour le rendu normal.
        // EDL sauvegarde/restaure cam.layers.mask pour ses passes d'isolation.
        this.camera.layers.enable(1);

        // ⚠️⚠️ COUCHE 2 = LES ANNOTATIONS , points d'intérêt, cotes, marqueur de
        // pivot, repères. Le mode « Rayons X » les rend dans une passe séparée
        // pour qu'elles échappent à l'accumulation ; partout ailleurs elles
        // doivent s'afficher comme avant, donc la caméra l'active en permanence.
        //
        // ⚠️ NE PAS SUPPRIMER CETTE LIGNE : sans elle, les annotations
        // disparaîtraient de TOUS les modes dès qu'elles rejoignent leur couche.
        // Même avertissement que pour la couche 1 du ciel, juste au-dessus.
        this.camera.layers.enable(COUCHE_ANNOTATIONS);

        // ⚠️⚠️ CECI EST LA POSE INITIALE DE LA CAMERA, PAS « LE HAUT DE LA
        //    SCENE », et le partage de cette regle avec la contrainte d'axes de
        // l'outil de mesure a été essayé puis DÉFAIT. Les deux
        //    questions se ressemblent et n'ont pas la même réponse :
        //
        //      ici        : d'où regarde-t-on au démarrage , les objets isolés
        //                   sont en 3D Tiles 1.0, dont la spécification pose
        //                   Y-up quand `asset.gltfUpAxis` est absent ;
        //      la mesure  : où est le haut pour l'utilisateur , **Z**, mesuré
        //                   en projetant les axes du monde à l'écran.
        //
        //    Voir `verticaleDeLaScene` dans `shared/Geodesie.js`.
        if (georefMode === "local" || georefMode === "global") {
            this.camera.up.set(0, 0, 1);
            this.camera.position.copy(CAM_START_POS_LOCAL);
        } else {
            this.camera.up.set(0, 1, 0);
            this.camera.position.copy(CAM_START_POS_NONE);
        }

        this.camera.lookAt(0, 0, 0);
    }

    /** Mise à jour du ratio d’aspect lors des resize. */
    updateAspect(width, height) {
        if (!this.camera) return;
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
    }

    getCamera() { return this.camera; }
}
