/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  OmbresPortees.js , la carte d'ombre de la lumière directionnelle
 * ============================================================================
 *
 *  Rôle : allumer et éteindre les ombres portées, choisir la finesse de la
 *  carte, dimensionner le tronc de la caméra d'ombre et la pénombre.
 *
 *  L'état (`dirLight`, `_shadowsEnabled`, `_resolutionOmbre`…) appartient au
 *  `TegulaLightsManager` reçu au constructeur, rangé dans `this.m` : la boucle
 *  de rendu, l'enregistrement et le panneau l'y lisent.
 *
 *  Dépendances : three, shared/Utils.js, shared/Pointeur.js.
 *
 *  ⚠️ Sous le moteur unifié (WebGPU), une carte d'ombre ne se détruit JAMAIS :
 *     l'image se fige. Voir `_configureShadowQuality` et `toggleShadows`.
 * ============================================================================
 */

import * as THREE from 'three';
import { getModelSize, boiteDuModele, poserOmbrePortee } from '../shared/Utils.js';
import { pointeurGrossier } from '../shared/Pointeur.js';

/** Pénombre voulue au sol, en cm (`?ombre_flou=<cm>`, défaut 8) ; `?ombre_flou=0` = flou en texels de la carte. */
const _flouOmbreCm = (() => {
    // Défaut 8 cm : réglage perceptif, à juger à l'œil.
    try { const p = new URLSearchParams(location.search).get('ombre_flou'); if (p !== null) { const n = Number(p); return n > 0 ? n : 0; } } catch { /* hors navigateur */ }
    return 8;
})();
/** Rayon maximal en texels : le filtre PCF n'a que 5 échantillons, au-delà c'est du grain. */
const FLOU_OMBRE_MAX = 4;

export class OmbresPortees {

    /** @param {object} gestionnaire  le `TegulaLightsManager` qui détient l'état */
    constructor(gestionnaire) {
        this.m = gestionnaire;
    }

    /** Vrai tant que les ombres portées doivent rester éteintes (tactile, sauf choix explicite). */
    _sansOmbres() {
        if (this.m._ombresChoisies || !pointeurGrossier()) return false;
        try { return new URLSearchParams(location.search).get('ombres') !== '1'; }
        catch { return true; }
    }

    /**
     * Les ombres portées doivent-elles être posées sur la directionnelle qu'on
     * VIENT de créer ?
     *
     * ⚠️ `_shadowsEnabled` fait foi, pas `!_sansOmbres()` seul.
     * `_disableShadowsHard` s'exécute à `modelTypeDetected`, qui peut précéder la
     * création de la directionnelle par `adjustLighting` : la coupure ne porte
     * alors sur aucune lumière, et seul le drapeau la transmet à celle qui est
     * créée ensuite.
     */
    _ombresVoulues() {
        return this.m._shadowsEnabled !== false && !this._sansOmbres();
    }

    /** Coupe les ombres d'un nuage de points. */
    _enforcePointCloudShadowMode() {
        this._disableShadowsHard();
    }

    /**
     * Désactive les ombres inconditionnellement et verrouille le bouton : un point
     * n'a pas de normale, il ne projette aucune ombre.
     */
    _disableShadowsHard() {
        this.m._shadowsEnabled = false;
        poserOmbrePortee(this.m.dirLight, false, this.m.renderer);
        if (this.m.renderer) {
            this.m.renderer.shadowMap.enabled = false;
            this.m.renderer.shadowMap.needsUpdate = false;
        }
        this.m.panneau.verrouillerBoutonOmbres();
    }

    /**
     * Plan proche de la caméra d'ombre : 0,1 m, SAUF si la lumière est plus près.
     *
     * ⚠️⚠️ UN 0,1 M FIXE COUPE UN PETIT MODÈLE. La caméra d'ombre est
     * orthographique : tout ce qui est plus près de la lumière que `near` est
     * absent de la carte. Une lumière enregistrée à 9 cm d'une médaille de 8 cm
     * mettrait la moitié du modèle devant le plan proche : ombres fausses. `near`
     * vaut 0,1 tant que la lumière est à plus de 0,2 m du modèle (rayon déduit),
     * donc pour les modèles courants, et la moitié de cet écart au-dessous. Il ne
     * coûte rien en précision : la projection est orthographique, la profondeur y
     * est linéaire.
     */
    _nearOmbre(distance, rayon) {
        const libre = (Number(distance) || 0) - (Number(rayon) || 0);
        return Math.max(1e-5, Math.min(0.1, 0.5 * libre));
    }

    /**
     * Redimensionne le tronc de la caméra d'ombre sur le modèle entier.
     *
     * ⚠️⚠️ ELLE NE DÉPLACE PAS LA LUMIÈRE : cela écraserait la direction
     * enregistrée d'un modèle ou la dernière choisie. Positionner la lumière est
     * l'affaire de `applyDefaultLighting`, `applyJsonLighting` et
     * `recalibrerSurTaille`.
     */
    fitShadowCameraToModel() {
        if (!this.m.tilesRenderer?.group || !this.m.dirLight?.shadow) return;

        const bbox = boiteDuModele(this.m.tilesRenderer.group, this.m.tilesRenderer, 'enveloppe');
        if (!isFinite(bbox.min.x) || !isFinite(bbox.max.x)) return;

        const size = bbox.getSize(new THREE.Vector3());
        const range = Math.max(size.x, size.y, size.z);
        // La caméra d'ombre doit aller de la lumière à l'autre bord du modèle,
        // où que la lumière ait été posée.
        const distance = this.m.dirLight.position.distanceTo(this.m.dirLight.target.position);

        const cam = this.m.dirLight.shadow.camera;
        cam.left   = -range;
        cam.right  =  range;
        cam.top    =  range;
        cam.bottom = -range;
        cam.near   = this._nearOmbre(distance, size.length() / 2);
        cam.far    = Math.max(range * 8, distance + range * 2);
        cam.updateProjectionMatrix();

        if (this.m.shadowCameraHelper) this.m.shadowCameraHelper.update();
        if (this.m.dirLightHelper)     this.m.dirLightHelper.update();

        console.log("📐 Shadow camera adaptée au modèle.");
    }

    /**
     * Cadre la caméra d'ombre sur une sphère, dans le repère de la lumière.
     *
     * @param {THREE.DirectionalLight} light
     * @param {THREE.Sphere} sphere
     * @param {THREE.Vector3} [upVec]  verticale de la scène
     * @param {number} [margin]        facteur appliqué au rayon
     */
    _fitDirLightShadowToSphere(light, sphere, upVec = new THREE.Vector3(0, 1, 0), margin = 1.25) {
        const L = light;
        const lightPos = L.position.clone();
        const targetPos = L.target.getWorldPosition(new THREE.Vector3());

        const view = new THREE.Matrix4().lookAt(lightPos, targetPos, upVec);
        const viewInv = new THREE.Matrix4().copy(view).invert();

        const centerLS = sphere.center.clone().applyMatrix4(view);
        const r = sphere.radius * margin;

        const cam = L.shadow.camera;
        cam.left   = centerLS.x - r;
        cam.right  = centerLS.x + r;
        cam.bottom = centerLS.y - r;
        cam.top    = centerLS.y + r;
        cam.near   = this._nearOmbre(lightPos.distanceTo(sphere.center), r);
        cam.far    = centerLS.z + r;
        cam.updateProjectionMatrix();

        cam.position.set(0, 0, 0).applyMatrix4(viewInv);
        cam.lookAt(targetPos);
        cam.updateMatrixWorld(true);

        L.shadow.needsUpdate = true;
    }

    /**
     * Resserre le tronc de la caméra d'ombre sur la région réellement VISIBLE.
     * Appelé à chaque `tiles-load-end` et par la boucle de rendu au rythme de la
     * carte d'ombre. Ne repositionne pas la lumière.
     *
     * ⚠️⚠️ LE TRONC EST CENTRÉ SUR LA RÉGION VISIBLE, PAS SUR LE MODÈLE. Un tronc
     * symétrique autour du centre du modèle et resserré sur l'étendue visible
     * laisse la région regardée dehors dès qu'on s'approche d'un détail excentré,
     * et TOUTE ombre hors du tronc disparaît, sans erreur.
     *
     * Il se calcule DANS LE REPÈRE DE LA LUMIÈRE, sur les huit coins de la boîte
     * visible, ce qui le centre où l'on regarde : la carte gagne en finesse quand
     * on zoome.
     *
     * ⚠️ HYSTÉRÉSIS : le tronc n'est refait que s'il ne couvre plus la région ou
     * s'il est trop large. Le changer à chaque image ferait ramper les ombres
     * (chaque refonte déplace la grille de texels). Les demi-largeurs sont de plus
     * quantifiées par pas de 20 % et le centre posé sur la grille de texels.
     *
     * ⚠️ Une tuile absente de la scène ne projette rien, quel que soit le tronc :
     * c'est pourquoi les maillages gardent les tuiles hors champ
     * (`_ombreHorsChamp`, posé par `ModelLoader`). Sans ce réglage
     * (`?ombre_hors_champ=0`), l'ombre d'une géométrie hors champ manque.
     */
    _tightenShadowFrustum() {
        const L = this.m.dirLight;
        if (!this.m.tilesRenderer?.group || !L?.shadow) return;

        const bbox = new THREE.Box3();
        if (this.m.v?._ombreHorsChamp) {
            // ⚠️ AVEC `displayActiveTiles`, LA SCÈNE PORTE AUSSI LES TUILES HORS
            // CHAMP (la toiture, gardée pour ses ombres). Le tronc doit rester
            // resserré sur ce que l'on REGARDE : on ne retient que les tuiles que
            // la bibliothèque marque visibles dans le champ de la caméra
            // (`traversal.visible`). Les casters hors champ n'ont pas besoin
            // d'élargir le tronc : ils se projettent dans la même région de la
            // carte, le long de la direction de la lumière.
            this.m.tilesRenderer.visibleTiles?.forEach((t) => {
                if (t.traversal?.visible && t.engineData?.scene) bbox.expandByObject(t.engineData.scene);
            });
        } else {
            this.m.tilesRenderer.group.traverse((child) => {
                if (!child.isMesh) return;
                let visible = true, obj = child;
                while (obj) { if (!obj.visible) { visible = false; break; } obj = obj.parent; }
                if (visible) bbox.expandByObject(child);
            });
        }
        if (bbox.isEmpty() || !isFinite(bbox.min.x)) return;

        // Pose de la caméra d'ombre, comme `LightShadow.updateMatrices`.
        const cam = L.shadow.camera;
        L.updateMatrixWorld?.();
        L.target.updateMatrixWorld?.();
        cam.position.setFromMatrixPosition(L.matrixWorld);
        cam.lookAt(new THREE.Vector3().setFromMatrixPosition(L.target.matrixWorld));
        cam.updateMatrixWorld(true);

        // Étendue de la région visible dans le repère de la lumière.
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        const c = new THREE.Vector3();
        for (let i = 0; i < 8; i++) {
            c.set(i & 1 ? bbox.max.x : bbox.min.x, i & 2 ? bbox.max.y : bbox.min.y, i & 4 ? bbox.max.z : bbox.min.z)
                .applyMatrix4(cam.matrixWorldInverse);
            if (c.x < x0) x0 = c.x; if (c.x > x1) x1 = c.x;
            if (c.y < y0) y0 = c.y; if (c.y > y1) y1 = c.y;
        }
        const besoin = Math.max(x1 - x0, y1 - y0) / 2;
        if (!(besoin > 0)) return;
        const marge = Math.max(besoin * 0.12, 1e-4);

        // Hystérésis : le tronc actuel couvre-t-il encore la région, sans être trop large ?
        const demiActuel = (cam.right - cam.left) / 2;
        const couvre = cam.left <= x0 - marge * 0.5 && cam.right >= x1 + marge * 0.5
                    && cam.bottom <= y0 - marge * 0.5 && cam.top >= y1 + marge * 0.5;
        if (couvre && demiActuel <= (besoin + marge) * 1.5) return;

        // Demi-largeur quantifiée par pas de 20 %, centre posé sur la grille de texels.
        const PAS = 1.2;
        const demi = Math.pow(PAS, Math.ceil(Math.log(besoin + marge) / Math.log(PAS)));
        const taille = L.shadow.mapSize?.x || 1024;
        const texel = (2 * demi) / taille;
        const cx = Math.round(((x0 + x1) / 2) / texel) * texel;
        const cy = Math.round(((y0 + y1) / 2) / texel) * texel;

        const centre = bbox.getCenter(new THREE.Vector3());
        cam.left   = cx - demi;
        cam.right  = cx + demi;
        cam.top    = cy + demi;
        cam.bottom = cy - demi;
        cam.near   = this._nearOmbre(cam.position.distanceTo(centre), bbox.getSize(new THREE.Vector3()).length() / 2);
        cam.far    = Math.max(cam.position.distanceTo(centre) * 2, demi * 4);
        cam.updateProjectionMatrix();

        if (this.m.shadowCameraHelper) this.m.shadowCameraHelper.update();
        if (this.m.dirLightHelper)     this.m.dirLightHelper.update();
        this._poserFlouOmbreMetres();
    }

    /**
     * Pose le flou de l'ombre : PÉNOMBRE EN MÈTRES, PAS EN TEXELS
     * (`?ombre_flou=<cm>`, `0` pour le désactiver).
     *
     * ⚠️ `shadow.radius` se compte en TEXELS de la carte : un rayon fixe vaut
     * quelques centimètres sur un bâtiment vu de loin et presque rien sur un détail
     * vu de près, où le texel rapetisse avec le tronc d'ombre ; zoomer durcirait
     * l'ombre. Or le soleil a un diamètre apparent de 0,53° : la pénombre d'un
     * objet de H mètres vaut environ 0,0093 × H, indépendante du zoom.
     *
     * On exprime donc le flou en centimètres au sol et l'on en tire le rayon en
     * texels d'après la taille COURANTE du texel, plafonné à `FLOU_OMBRE_MAX`. Le
     * flou dû aux nuages (`_rayonOmbreBase`) reste le plancher.
     */
    _poserFlouOmbreMetres() {
        const cm = _flouOmbreCm;
        const shadow = this.m.dirLight?.shadow;
        if (!(cm > 0) || !shadow) return;
        const cam = shadow.camera;
        const taille = shadow.mapSize?.x;
        if (!cam || !(taille > 0)) return;
        const texel = Math.abs(cam.right - cam.left) / (cam.zoom || 1) / taille;
        if (!(texel > 0)) return;
        const r = Math.min(FLOU_OMBRE_MAX, Math.max(1, (cm / 100) / texel));
        shadow.radius = Math.max(this.m._rayonOmbreBase ?? 1, r);
    }

    /**
     * Cadre l'ombre sur la sphère englobante du jeu de tuiles.
     *
     * @param {object} tilesRenderer
     * @param {boolean} [georefUpIsZ]  vrai si la verticale de la scène est Z
     * @returns {boolean} faux sans sphère disponible
     */
    fitShadowToTiles(tilesRenderer, georefUpIsZ = true) {
        if (!tilesRenderer) return false;
        const sphere = new THREE.Sphere();
        if (!tilesRenderer.getBoundingSphere(sphere)) return false;
        const up = georefUpIsZ ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
        this._fitDirLightShadowToSphere(this.m.dirLight, sphere, up, 1.25);
        return true;
    }

    /**
     * Pose la qualité de la carte d'ombre et les bornes de sa caméra.
     *
     * @param {object} [shadowConfig]      bornes enregistrées (`near`, `far`,
     *        `left`…) ; les absentes se déduisent de la taille du modèle
     * @param {boolean} [preservePosition] faux : la lumière est REPLACÉE en
     *        diagonale au-dessus du modèle
     */
    configureShadows(shadowConfig = {}, preservePosition = false) {
        const base = Math.max(this.m.maxDimension || 1, 0.01);
        const offset = base * 2.5;
        const range  = base * 1.5;

        const shadowCam = this.m.dirLight.shadow.camera;
        const fallback = (v, def) => v !== undefined ? v : def;

        if (!preservePosition) {
            const { center } = getModelSize(this.m.tilesRenderer);
            this.m.dirLight.position.set(center.x, center.y + offset, center.z + offset);
            this.m.dirLight.target.position.set(center.x, center.y, center.z);
            this.m.dirLight.target.updateMatrixWorld();
        }

        const nearPlane = this._configureShadowQuality();

        shadowCam.near   = fallback(shadowConfig.near, nearPlane);
        shadowCam.far    = fallback(shadowConfig.far,    offset * 3);
        shadowCam.left   = fallback(shadowConfig.left,   -range);
        shadowCam.right  = fallback(shadowConfig.right,   range);
        shadowCam.top    = fallback(shadowConfig.top,     range);
        shadowCam.bottom = fallback(shadowConfig.bottom, -range);
        shadowCam.updateProjectionMatrix();

        if (this.m.shadowCameraHelper) this.m.shadowCameraHelper.update();
    }

    /**
     * Adapte mapSize, bias et normalBias à l'échelle du modèle.
     * Retourne le nearPlane conseillé pour la shadow camera.
     *
     * | maxDim      | mapSize | bias    | normalBias | near  |
     * |-------------|---------|---------|------------|-------|
     * | < 5 m       | 1024²   | -0.0001 | 0.03       | 0.01  |  petits objets (biface, menhir)
     * | 5 – 30 m    | 2048²   | -0.0003 | 0.06       | 0.05  |  bâtiments, pièces
     * | 30 – 150 m  | 2048²   | -0.0008 | 0.08       | 0.10  |  grands édifices
     * | > 150 m     | 4096²   | -0.0020 | 0.05       | 0.50  |  sites, terrain
     */
    _configureShadowQuality() {
        const maxDim = this.m.maxDimension || 10;
        const shadow = this.m.dirLight?.shadow;
        if (!shadow) return 0.1;

        let mapSize, bias, normalBias, nearPlane;
        if (maxDim < 5) {
            mapSize = 1024;  bias = -0.0001; normalBias = 0.03; nearPlane = 0.01;
        } else if (maxDim < 30) {
            mapSize = 2048;  bias = -0.0003; normalBias = 0.06; nearPlane = 0.05;
        } else if (maxDim < 150) {
            mapSize = 2048;  bias = -0.0008; normalBias = 0.08; nearPlane = 0.10;
        } else {
            mapSize = 4096;  bias = -0.0020; normalBias = 0.05; nearPlane = 0.50;
        }

        // ⚠️ LE CHOIX MANUEL L'EMPORTE, ET IL DOIT ÊTRE RELU ICI.
        // Cette méthode est rappelée par `configureShadows` et par chaque
        // activation des ombres : écrire `mapSize` sans regarder `_resolutionOmbre`
        // rendrait le réglage INOPÉRANT dès le premier aller-retour sur le bouton
        // « Ombrages », sans lever la moindre erreur.
        //
        // Le bias, lui, reste dérivé de la TAILLE DU MODÈLE : il corrige l'acné
        // d'ombre, qui dépend de l'échelle de la scène et non de la finesse de la
        // carte.
        this.m._resolutionOmbreAuto = mapSize;
        const taille = this.m._resolutionOmbre ?? mapSize;

        shadow.mapSize.set(taille, taille);
        shadow.bias       = bias;
        shadow.normalBias = normalBias;

        // Forcer la reconstruction si la carte d'ombre est déjà allouée, sous
        // WebGL seulement : le renderer la recrée à la passe suivante.
        //
        // ⚠️⚠️ JAMAIS SOUS LE MOTEUR UNIFIÉ : l'interface se gèle.
        // `ShadowNode.setup()` range LA MÊME cible dans `this.shadowMap` et dans
        // `shadow.map`. La détruire, ou mettre `shadow.map` à `null`, ne nettoie
        // qu'une des deux références : le nœud garde une ressource morte et
        // `renderer.render` lève sur `depthTexture`, ou soumet une texture détruite
        // (famille de three.js#34324). C'est une course, rare sur un modèle léger.
        //
        // Là, `mapSize.set()` suffit : Three.js réalloue de lui-même quand la
        // taille change. Changer de type d'ombre n'est pas une issue, cela remet
        // `shadowMap` à `null`.
        if (shadow.map && this.m.renderer?.isWebGPURenderer !== true) {
            shadow.map.dispose();
            shadow.map = null;
        }

        return nearPlane;
    }

    /**
     * Pose la résolution de la carte d'ombre.
     *
     * @param {number|null} valeur  1024, 2048, 4096, ou `null` pour AUTO
     * @returns {number} la taille effectivement appliquée
     */
    definirResolutionOmbre(valeur) {
        const admises = [1024, 2048, 4096];
        this.m._resolutionOmbre = admises.includes(valeur) ? valeur : null;

        const shadow = this.m.dirLight?.shadow;
        const taille = this.m._resolutionOmbre ?? this.m._resolutionOmbreAuto;
        if (!shadow) return taille;

        // ⚠️⚠️ ON NE DÉTRUIT RIEN, SUR AUCUN DES DEUX MOTEURS : les deux
        // redimensionnent d'eux-mêmes la carte quand `mapSize` change. Un
        // `dispose()` ici figerait l'écran sous le moteur unifié (voir
        // `_configureShadowQuality`).
        shadow.mapSize.set(taille, taille);

        // ⚠️ SOUS LE MOTEUR UNIFIÉ, ON REDIMENSIONNE LA CARTE ICI, ENTRE DEUX
        // IMAGES. Laissé à `ShadowNode.renderShadow`, le redimensionnement a
        // lieu au milieu de l'image : il détruit la texture de profondeur alors
        // qu'une passe déjà encodée la référence encore, et WebGPU refuse la
        // soumission (« Destroyed texture ShadowDepthTexture used in a submit »).
        // Hors image, plus rien n'est encodé : la nouvelle texture est reprise
        // proprement à l'image suivante.
        if (this.m.renderer?.isWebGPURenderer === true && shadow.map?.setSize) {
            shadow.map.setSize(taille, taille, shadow.map.depth);
            // Et l'on recrée tout de suite les textures GPU : laissée à la
            // passe d'ombre, leur recréation détruirait encore la profondeur
            // au milieu de l'image.
            this.m.renderer._textures?.updateRenderTarget?.(shadow.map);
        }
        this._poserFlouOmbreMetres();

        // Dégel : la carte d'ombre est FIGÉE dès que la caméra s'arrête
        // (`_shadowCtl`), sans cela la nouvelle taille ne serait dessinée qu'au
        // prochain mouvement et le réglage paraîtrait sans effet.
        if (this.m.v?._shadowCtl) this.m.v._shadowCtl.lightMoved = true;

        // Le rendu est à la demande : sans réveil, l'image reste en l'état.
        this.m.v?._exitSuperLowAndWake?.('resolution-ombre');
        this.m.v?.requestRender?.();

        return taille;
    }

    /**
     * Active ou désactive les ombres portées, à la demande de l'utilisateur.
     * Repose la qualité selon la taille du modèle à l'activation.
     * @param {HTMLButtonElement} [btn]  bouton à synchroniser
     */
    toggleShadows(btn) {
        if (!this.m.renderer) return;
        this.m._ombresChoisies = true;   // un choix explicite l'emporte sur le défaut tactile
        this.m._shadowsEnabled = !this.m._shadowsEnabled;
        this.m.renderer.shadowMap.enabled = this.m._shadowsEnabled;

        // Marque les matériaux des tuiles à recompiler, pour que Three.js
        // régénère les programmes selon l'état courant des ombres.
        const recompileTiles = () => {
            if (!this.m.tilesRenderer?.group) return;
            this.m.tilesRenderer.group.traverse((child) => {
                if (!child.isMesh) return;
                const mats = Array.isArray(child.material) ? child.material : [child.material];
                mats.forEach(m => { if (m) m.needsUpdate = true; });
            });
        };

        if (this.m._shadowsEnabled) {
            // Les nuages de points ne projettent pas d'ombres
            if (this.m.v?.ModelType === 'pointCloud') {
                this.m._shadowsEnabled = false;
                this.m.renderer.shadowMap.enabled = false;
                return;
            }

            // La source doit projeter des ombres (une configuration peut les avoir éteintes).
            poserOmbrePortee(this.m.dirLight, true, this.m.renderer);

            // Ne pas reconfigurer ici le tronc de la caméra d'ombre : il est posé
            // au chargement (`fitShadowCameraToModel`) puis resserré par la boucle.
            this._configureShadowQuality();

            if (this.m.tilesRenderer?.group) {
                this.m.tilesRenderer.group.traverse((child) => {
                    if (!child.isMesh) return;
                    child.castShadow    = true;
                    child.receiveShadow = true;
                });
            }
            recompileTiles();
            this.m.renderer.shadowMap.needsUpdate = true;
            // La passe est coupée tant que les ombres sont éteintes : dégel, la carte est périmée.
            if (this.m.v?._shadowCtl) { this.m.v._shadowCtl.frozen = false; this.m.v._shadowCtl.lightMoved = true; }
        } else {
            // L'extinction est posée AVANT la recompilation. Sous WebGL,
            // `castShadow = false` recompile les shaders avec `NUM_SHADOW_MAPS = 0`,
            // sans aucun échantillonnage de la carte.
            poserOmbrePortee(this.m.dirLight, false, this.m.renderer);
            recompileTiles();
            // ⚠️⚠️ SOUS LE MOTEUR UNIFIÉ, ON NE DÉTRUIT JAMAIS LA CARTE D'OMBRE.
            //
            // Détruire la texture ne la retire pas des groupes de liaison des
            // pipelines DÉJÀ bâtis : le moteur continue de la soumettre à chaque
            // image, WebGPU refuse chaque soumission (« Destroyed texture … used
            // in a submit »), et l'écran se fige sur sa dernière image pendant que
            // la boucle tourne toujours.
            //
            // Il n'y a rien à libérer : `poserOmbrePortee` éteint par
            // `shadow.intensity = 0`, le nœud d'ombre doit vivre (voir
            // shared/Ombres.js).
            if (this.m.dirLight?.shadow?.map && this.m.renderer?.isWebGPURenderer !== true) {
                this.m.dirLight.shadow.map.dispose();
                this.m.dirLight.shadow.map = null;
            }
        }

        // Réveille la boucle de rendu si elle était en veille
        this.m.v?._exitSuperLowAndWake?.('shadows');

        this.m._refleterBoutonOmbres(btn);
    }
}
