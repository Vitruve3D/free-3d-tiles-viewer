/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Picking.js , quel point du modèle se trouve sous un point de l'écran
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `TegulaPicking`, le picking public du viewer. Il sert les maillages
 *  (raycast), les nuages de points (distance en pixels, par
 *  `PointCloudManager.pick`) et, par le tampon de profondeur, les deux à la
 *  fois quand `PickingProfondeur` est disponible. D'autres sources (le fond
 *  cartographique) s'inscrivent par `inscrireSource` et ne répondent que si
 *  l'appelant le demande par l'option qu'elles déclarent.
 *
 *  Créé par `InteractionManager`, qui garde ses méthodes historiques
 *  (`pickAtScreen`, `_ecranDuPoint`…) en délégation : ce sont elles que les
 *  outils appellent aujourd'hui.
 *
 *  ⚠️ LE RAYCASTER EST CELUI D'`InteractionManager`, partagé : certains appels
 *  (le déverrouillage du pivot) posent le rayon puis lisent le résultat de
 *  `piquerMaillage`, qui lit l'état du raycaster et non son argument.
 *
 *  ⚠️ TOUT PICKING DOIT PASSER PAR L'ÉCRAN : sur un nuage, le rayon ne
 *  rencontre presque jamais un point, et seule une distance en pixels a un
 *  sens. Un raycast construit à la main retombe sur le défaut de Three.js,
 *  `hit.point` projeté sur le rayon, et un seuil d'un mètre.
 *
 *  Dépendances : three, shared/PointsModele.js.
 * ==========================================================================*/

import * as THREE from 'three';
import { isPointCloudTile } from '../shared/PointsModele.js';

export class TegulaPicking {
    /**
     * @param {object} contexte
     * @param {THREE.WebGLRenderer} contexte.renderer
     * @param {THREE.Camera}        contexte.camera
     * @param {THREE.Raycaster}     contexte.raycaster  partagé avec l'appelant
     * @param {object}              contexte.mesh       le moteur de tuiles (son `group`)
     * @param {object}              contexte.viewer     le `Tegula3D`
     */
    constructor({ renderer, camera, raycaster, mesh, viewer }) {
        this.renderer = renderer;
        this.camera = camera;
        this.raycaster = raycaster;
        this.mesh = mesh;
        this.viewer = viewer;

        /** Sources inscrites : `{ nom, option, piquer(rayon) }`. */
        this._sources = [];
    }

    /**
     * Inscrit une source de picking hors du modèle. Elle n'est interrogée que
     * si l'appelant passe `options[option]` à vrai, et ne l'emporte que si elle
     * est réellement devant le modèle.
     *
     * @param {{ nom: string, option: string, piquer: Function }} source
     */
    inscrireSource(source) {
        this._sources = this._sources.filter((s) => s.nom !== source.nom);
        this._sources.push(source);
    }

    /**
     * Le rayon qui part de la caméra et passe par un point de l'écran. Pose
     * aussi le raycaster partagé.
     *
     * @returns {{ ndc: THREE.Vector2, ray: THREE.Ray, rect: DOMRect }}
     */
    rayonDepuisEcran(clientX, clientY) {
        const canvas = this.renderer.domElement;
        const rect   = canvas.getBoundingClientRect();
        const ndc    = new THREE.Vector2(
            ((clientX - rect.left) / rect.width)  * 2 - 1,
            -((clientY - rect.top) / rect.height) * 2 + 1
        );
        this.raycaster.setFromCamera(ndc, this.camera);
        return { ndc, ray: this.raycaster.ray.clone(), rect };
    }

    /**
     * Coordonnées écran d'un point du monde, pour viser par `piquerEcran` un
     * rayon qu'on aurait sinon construit à la main.
     *
     * ⚠️ REND `null` SI LE POINT EST DERRIÈRE LA CAMÉRA. `Vector3.project` y
     * rend des coordonnées retournées, sans le signaler : viser dessus
     * désignerait un point à l'opposé de celui qu'on croit.
     */
    ecranDuPoint(pointMonde) {
        const canvas = this.renderer?.domElement;
        if (!canvas || !this.camera || !pointMonde) return null;
        const vue = this.camera.getWorldDirection(new THREE.Vector3());
        if (pointMonde.clone().sub(this.camera.position).dot(vue) <= 0) return null;
        const rect = canvas.getBoundingClientRect();
        const ndc = pointMonde.clone().project(this.camera);
        return {
            clientX: rect.left + (ndc.x + 1) / 2 * rect.width,
            clientY: rect.top + (1 - ndc.y) / 2 * rect.height,
        };
    }

    /** Picking d'un nuage de points, en pixels (`PointCloudManager.pick`). */
    piquerNuage(ray, clientX, clientY, rect, maxPixelDist = 6) {
        return this.viewer?.pointCloudManager?.pick(ray, clientX, clientY, rect, maxPixelDist) ?? null;
    }

    /**
     * Picking des maillages du modèle, par le raycaster PARTAGÉ (son état, pas
     * l'argument). Les nuages en sont exclus : pour un `THREE.Points`,
     * `hit.point` est la projection sur le rayon et non la position réelle du
     * point, ce qui déplaçait le pivot dans le vide.
     */
    piquerMaillage(_ray) {
        if (!this.mesh?.group) return null;
        const hits = this.raycaster.intersectObject(this.mesh.group, true)
            .filter(h => !isPointCloudTile(h.object));
        if (!hits.length) return null;
        const hit = hits[0];

        let normal = null;
        if (hit.face) {
            const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
            normal = hit.face.normal.clone().applyMatrix3(normalMatrix).normalize();
        }
        return { type: "mesh", object: hit.object, point: hit.point.clone(), normal, distance: hit.distance, t: hit.distance, rawHit: hit };
    }

    /**
     * Le point sous un point de l'écran.
     *
     * @param {number} clientX
     * @param {number} clientY
     * @param {object} [options]
     * @param {boolean} [options.includePoints=true]
     * @param {boolean} [options.includeMeshes=true]
     * @param {number}  [options.maxPointPixelDist=6]
     * @param {boolean} [options.besoinObjet=false]  l'appelant a besoin de
     *        l'objet touché : le tampon de profondeur ne le rend pas
     * Les sources inscrites lisent leur propre option (`includeBasemap`).
     * @returns {?object} `{ type, object, point, normal, distance, t, rawHit }`
     */
    piquerEcran(clientX, clientY, options = {}) {
        const {
            includePoints = true, includeMeshes = true, maxPointPixelDist = 6,
            besoinObjet = false,
        } = options;

        // ⚠️⚠️ LA CARTE GRAPHIQUE CONNAÎT DÉJÀ LA RÉPONSE. Elle vient de dessiner
        // l'image : elle sait à quelle distance est chaque pixel. Reprendre tous
        // les points du modèle pour les projeter un par un coûte, mesuré sur
        // « Arbanats » en vue rapprochée, **631 ms** , et jusqu'à 1,8 s au pire
        // relevé. Lire la profondeur d'un pixel en coûte 18, et 0,6 quand une
        // cible existe déjà. Voir `PickingProfondeur.js`.
        //
        // ⚠️ SAUF SI L'APPELANT A BESOIN DE L'OBJET TOUCHÉ. La profondeur rend le
        // POINT, jamais la tuile ni l'indice du point , or `normaleLocale` en a
        // besoin pour ajuster un plan sur les 24 voisins d'un point d'intérêt.
        // Ce cas-là garde l'ancien chemin, et c'est le seul.
        if (!besoinObjet) {
            const parProfondeur = this.viewer?.pickingProfondeur;
            if (parProfondeur?.disponible) {
                const hit = parProfondeur.pointAt(clientX, clientY, { includeBasemap: !!options.includeBasemap });
                if (hit) return hit;
                // Rien touché : on ne retombe PAS sur l'ancien chemin. La
                // profondeur fait foi , elle a vu ce que l'écran montre, et
                // reprendre la recherche par projection accrocherait un point
                // situé à un mètre du rayon, donc invisible à cet endroit.
                return null;
            }
        }

        const { ray, rect } = this.rayonDepuisEcran(clientX, clientY);

        const meshHit = includeMeshes ? this.piquerMaillage(ray) : null;
        const pcHit   = includePoints ? this.piquerNuage(ray, clientX, clientY, rect, maxPointPixelDist) : null;

        let best;
        if (meshHit && pcHit) best = (pcHit.t < meshHit.t) ? pcHit : meshHit;
        else best = pcHit || meshHit || null;

        // Ajout strictement additif : une source n'est interrogée que sur
        // demande, et ne l'emporte que si elle est réellement devant ; le
        // modèle prime donc dès qu'il se trouve sur le rayon.
        for (const source of this._sources) {
            if (!options[source.option]) continue;
            const hit = source.piquer(ray);
            if (hit && (!best || hit.t < best.t)) best = hit;
        }

        return best;
    }
}
