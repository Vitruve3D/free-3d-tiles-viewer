/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  LightDrag.js
 *  Pilotage de la lumière principale au glissé de souris, à la manière de 3DHop.
 *
 *  Principe (repris de 3DHop, presenter.js) :
 *  -----------------------------------------
 *  La position ABSOLUE du curseur dans le canevas, et non un delta de glissé,
 *  est normalisée dans [-1, 1] sur les deux axes, puis projetée sur une
 *  demi-sphère unité : `z = sqrt(1 - x² - y²)`. Le vecteur obtenu est la
 *  direction VERS la lumière, exprimée en espace vue.
 *
 *  C'est la position absolue qui donne la sensation juste, « la lumière va où je
 *  pointe » : au centre l'éclairage est frontal et écrase le relief, sur les
 *  bords il devient rasant et le révèle. Un delta de glissé, lui, produirait une
 *  dérive sans repère absolu.
 *
 *  Deux repères possibles, au choix de l'utilisateur (case « Lumière solidaire
 *  de l'écran » du panneau lumières) :
 *    - MONDE (défaut) : la direction est convertie en espace monde et la lumière
 *      reste ensuite solidaire du modèle. Compatible avec les ombres portées et
 *      avec la sauvegarde `light_settings`, qui garde tout son sens.
 *    - ÉCRAN : la direction reste en espace vue et est réappliquée à chaque
 *      mouvement de caméra, comportement exact de 3DHop. Idéal pour inspecter
 *      une surface, mais les ombres portées suivent alors la caméra.
 *
 *  Activation, deux voies :
 *    - **Maj + glissé au bouton gauche**, disponible en permanence. Le bouton
 *      gauche seul continue de faire tourner la caméra (`LEFT:
 *      THREE.MOUSE.ROTATE`), Maj n'étant utilisé ni par OrbitControls ni par
 *      MapControls dans notre configuration. Maj + molette règle l'intensité ;
 *    - l'outil « lumière » de la barre d'outils : glissé sans Maj, molette ou
 *      pincement pour l'intensité, barre espace maintenue pour le suspendre.
 *
 *  Cycle de vie : une instance de `LightDrag` par viewer, posée en
 *  `v._lightDrag` par `setupLightDrag` ; `dispose()` retire tout ce qu'elle a
 *  posé (écouteurs de `window`, des contrôles et de l'outil actif, faisceau).
 *
 *  Auteur : Olivier Bigot , Tegula
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { poserOmbrePortee, verticaleDeLaScene } from '../shared/Utils.js';
import { t } from '../shared/Traduction.js';
import { saisieEnCours, appuiPauseEspace } from '../shared/Clavier.js';

// Garde dur du module : false = désactivé sans rien supprimer.
const ENABLED = true;

// Propriété d'événement testée pour armer le pilotage. 'shiftKey' est libre dans
// notre configuration de contrôles ; 'altKey' est à éviter, plusieurs
// gestionnaires de fenêtres s'en emparent pour déplacer les fenêtres.
const MODIFIER = 'shiftKey';

const _vec = /* @__PURE__ */ new THREE.Vector3();

/**
 * Verticale de la scène en espace monde.
 *
 * ⚠️⚠️ ELLE VIENT DE `verticaleDeLaScene`, LE POINT DE VÉRITÉ PARTAGÉ avec le
 * détecteur intérieur/extérieur et les mesures. Toute l'interface est Z-up, même
 * pour un objet isolé (`none`) : une règle propre à ce module ferait porter la
 * coupure des ombres sous l'horizon sur le mauvais axe.
 */
function _worldUp(v) {
    return verticaleDeLaScene(v);
}

/**
 * Direction VERS la lumière, en espace vue, depuis la position du curseur.
 * @returns {THREE.Vector3} vecteur unitaire, z > 0 donc du côté de l'observateur
 */
function _viewDirFromPointer(clientX, clientY, canvas) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    // Repère NDC de Three.js : x vers la droite, y vers le HAUT. Le canevas
    // compte ses pixels vers le bas, d'où l'inversion de y, sans quoi la lumière
    // arriverait du bas quand on pointe le haut.
    let x = ((clientX - rect.left) / rect.width) * 2 - 1;
    let y = -((((clientY - rect.top) / rect.height) * 2) - 1);

    // Projection sur la demi-sphère unité. Au-delà du disque, on ramène sur le
    // bord plutôt que de refuser le point : la lumière devient rasante et y
    // reste, ce qui est le comportement attendu quand on sort du modèle.
    let r = Math.hypot(x, y);
    if (r >= 1) { x /= r; y /= r; r = 0.999; }
    const z = Math.sqrt(Math.max(0, 1 - r * r));

    return new THREE.Vector3(x, y, z);
}

/** Axe de construction du faisceau, avant orientation. */
const _AXE_Z = new THREE.Vector3(0, 0, 1);

/**
 * Faisceau de traits parallèles montrant la DIRECTION de la lumière, affiché
 * pendant le réglage : un rayon central et une couronne de six, chacun terminé
 * par une pointe vers la cible.
 *
 * Ce ne sont pas les `DirectionalLightHelper` / `CameraHelper` de Three.js
 * (carré, ligne et cadre de caméra d'ombre) : ils disent la position de la lampe
 * et le volume d'ombre, pas « d'où vient la lumière », qui est ce qu'on cherche
 * à lire en réglant l'axe.
 *
 * @param {number} L longueur des rayons, déduite de la distance lampe-cible
 *
 * Dessiné par-dessus le modèle (`depthTest` faux) et exclu du picking.
 */
function batirFaisceau(L) {
    const r = L * 0.22;          // rayon de la couronne
    const t = L * 0.06;          // taille des pointes
    const pts = [];
    const rayon = (x, y) => {
        pts.push(x, y, L, x, y, 0);                       // fût, de la source vers la cible
        pts.push(x - t, y, t * 1.6, x, y, 0);             // pointe, 4 branches
        pts.push(x + t, y, t * 1.6, x, y, 0);
        pts.push(x, y - t, t * 1.6, x, y, 0);
        pts.push(x, y + t, t * 1.6, x, y, 0);
    };
    rayon(0, 0);
    for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3;
        rayon(Math.cos(a) * r, Math.sin(a) * r);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({
        color: 0xffb020, depthTest: false, depthWrite: false, transparent: true,
    });
    const lignes = new THREE.LineSegments(geo, mat);
    lignes.renderOrder = 999;
    lignes.frustumCulled = false;
    lignes.raycast = () => {};
    const g = new THREE.Group();
    g.name = 'FaisceauLumiere';
    g.add(lignes);
    // Pour les modes qui trient la scène (Rayons X) : une annotation, pas le modèle.
    g.userData.annotation = true;
    lignes.userData.annotation = true;
    return g;
}

/**
 * Le pilotage de la lumière d'un viewer.
 */
export class LightDrag {
    #v;
    #canvas;

    #active = false;
    #pointerId = null;
    #controlsWasEnabled = null;
    #distance = 0;

    /**
     * Vrai pendant qu'un module fait tourner sa propre source : la lumière
     * « solidaire de l'écran » cesse alors de suivre la caméra.
     */
    suiviSuspendu = false;

    #getLight() {
        const v = this.#v;
        return (v.getLights?.() ?? v.lights)?.dirLight ?? null;
    }

    #applyViewDir(viewDir) {
        const v = this.#v;
        const light = this.#getLight();
        if (!light || !viewDir) return;

        // Espace vue vers espace monde : transformDirection n'utilise que la
        // rotation 3x3, il ne faut surtout pas applyMatrix4 qui ajouterait la
        // translation de la caméra à un vecteur de direction.
        _vec.copy(viewDir).transformDirection(v.camera.matrixWorld);

        const target = light.target.position;
        light.position.copy(target).addScaledVector(_vec, this.#distance);
        light.target.updateMatrixWorld(true);

        const lights = v.getLights?.() ?? v.lights;

        // Ombres coupées sous l'horizon.
        //
        // Un relevé photogrammétrique est un maillage UNIQUE : l'herbe, le sol
        // et les murs ne sont pas des objets distincts, il n'existe donc aucun
        // moyen d'exclure la végétation des projeteurs d'ombre. En revanche,
        // dès que la lumière passe sous l'horizon, chaque touffe projette une
        // ombre démesurée sur le bâti, et cet éclairage par en dessous n'a de
        // toute façon aucun sens physique.
        //
        // On coupe donc `castShadow` dans cette configuration, sans toucher au
        // réglage global : l'ÉCLAIRAGE par en dessous reste actif, seul son
        // ombrage disparaît. La lumière rasante juste au-dessus de l'horizon,
        // celle qui sert à lire un relief, garde ses ombres.
        // ⚠️ PAR `poserOmbrePortee`, JAMAIS PAR `castShadow` EN DIRECT. Sous le
        // moteur unifié, mettre `castShadow` à faux DÉTRUIT le nœud d'ombre, et
        // l'image suivante lit sa carte annulée, ce qui gèle l'écran. Voir la
        // fonction, qui porte toute la démonstration.
        if (lights && light.castShadow !== undefined) {
            const aboveHorizon = _vec.dot(_worldUp(v)) > 0;
            poserOmbrePortee(light, !!lights._shadowsEnabled && aboveHorizon, v.renderer);
        }

        if (lights?.dirLightHelper) lights.dirLightHelper.update();
        if (lights?.shadowCameraHelper) lights.shadowCameraHelper.update();
        if (this.#faisceau) this.#majFaisceau();
        if (v.renderer) v.renderer.shadowMap.needsUpdate = true;
        if (v._shadowCtl) v._shadowCtl.frozen = false;

        _syncPanelSliders(v);
        v.setLowPowerMode?.(false);
        v._exitSuperLowAndWake?.('lightDrag');
        v.requestRender?.();
    }

    // Mode « solidaire de l'écran » : la direction est mémorisée en espace vue et
    // réappliquée dès que la caméra bouge, sinon elle se figerait dans le monde
    // à la fin du glissé et le mode n'aurait aucun effet visible.
    #onControlsChange = () => {
        const v = this.#v;
        if (this.suiviSuspendu) return;
        if (!v._lightFollowsCamera || !v._lightViewDir || this.#active) return;
        const light = this.#getLight();
        if (!light) return;
        this.#distance = this.#distance || light.position.distanceTo(light.target.position) || 1;
        this.#applyViewDir(v._lightViewDir);
    };

    /**
     * ⚠️⚠️ QUAND L'OMBRAGE DIRECTIONNEL EST ACTIF, LE GLISSE LUI APPARTIENT.
     *
     * Son materiau ignore TOUTES les lumieres de la scene , il calcule sa
     * teinte a partir de la seule normale et de sa propre direction. Continuer
     * a piloter la directionnelle pendant qu'il est allume donnerait donc un
     * geste sans le moindre effet visible, ce qui se lit comme une panne.
     *
     * ⚠️ ET CE ROUTAGE NE VAUT QUE POUR LE GESTE, jamais pour
     * `#onControlsChange` : en mode solidaire, l'ombrage suit deja la camera
     * DANS LE SHADER. Le brancher la reappliquerait une direction figee a
     * chaque mouvement de camera, et le mode se combattrait lui-meme.
     *
     * @returns {boolean} vrai si l'ombrage a pris le geste
     */
    #versOmbrage(dir) {
        const v = this.#v;
        if (!v.hillshadeEnabled) return false;
        const panneau = v.hillshadePanel;
        if (!panneau?.poserDirectionVue) return false;
        if (!panneau.poserDirectionVue(dir, v)) return false;
        v.setLowPowerMode?.(false);
        v._exitSuperLowAndWake?.('lightDrag');
        v.requestRender?.();
        return true;
    }

    /** Le faisceau affiché pendant le réglage (voir `batirFaisceau`), ou null. */
    #faisceau = null;

    /** Replace le faisceau sur la cible, dans l'axe de la lumière. */
    #majFaisceau() {
        const light = this.#getLight();
        if (!this.#faisceau || !light) return;
        const d = new THREE.Vector3().subVectors(light.position, light.target.position);
        if (d.lengthSq() < 1e-12) return;
        this.#faisceau.position.copy(light.target.position);
        this.#faisceau.quaternion.setFromUnitVectors(_AXE_Z, d.normalize());
    }

    #montrerRepaires() {
        const v = this.#v;
        // Sous l'ombrage directionnel le glissé pilote SA direction (voir
        // `#versOmbrage`), pas la lumière : montrer un faisceau mentirait.
        if (this.#faisceau || v.hillshadeEnabled || !v.scene) return;
        const light = this.#getLight();
        if (!light) return;
        // `distance` n'est posée qu'au premier glissé : en mode armé le
        // faisceau paraît avant, on la lit donc sur la lumière.
        const d = this.#distance || light.position.distanceTo(light.target.position) || 1;
        this.#faisceau = batirFaisceau(d * 0.5);
        v.scene.add(this.#faisceau);
        this.#majFaisceau();
    }

    // ── L'OUTIL « LUMIÈRE » (mode) ───────────────────────────────────────
    //
    // Armé depuis la barre d'outils, il fait du glissé gauche, SANS Maj,
    // l'équivalent de Maj + glissé (direction de la directionnelle), et de la
    // molette un réglage de son INTENSITÉ. Maj + glissé continue de marcher
    // partout, outil armé ou non. La barre espace maintenue suspend le mode
    // (pour tourner la vue), comme la pause de la Mesure.
    #modeArme() {
        const v = this.#v;
        return v.toolManager?.getActiveTool?.() === 'lights';
    }
    #enPause = false;
    #modeActif() {
        return this.#modeArme() && !this.#enPause;
    }

    #onToolChange = (nom) => {
        const v = this.#v;
        if (nom === 'lights') {
            this.#montrerRepaires();
            v.showMessage?.(t(matchMedia('(pointer: coarse)').matches ? 'lumieres.outil.aide.tactile' : 'lumieres.outil.aide'), 4000);
        } else {
            this.#enPause = false;
            if (!this.#active) this.#rendreRepaires();
        }
        v.requestRender?.();
    };
    #onKeyDownPause = (e) => {
        // Pendant une saisie, Espace reste un caractère.
        if (saisieEnCours()) return;
        appuiPauseEspace(e, () => this.#modeArme(), () => {
            this.#enPause = true;
            if (this.#canvas) this.#canvas.style.cursor = 'grab';
        });
    };
    #onKeyUpPause = (e) => {
        if (e.code !== 'Space' || !this.#enPause) return;
        this.#enPause = false;
        if (this.#canvas) this.#canvas.style.cursor = this.#modeArme() ? 'move' : '';
    };
    #onBlurPause = () => {
        if (!this.#enPause) return;
        this.#enPause = false;
        if (this.#canvas) this.#canvas.style.cursor = this.#modeArme() ? 'move' : '';
    };

    /**
     * Molette = intensité de la directionnelle, outil armé ou Maj enfoncée. Pas de 6 % par
     * cran, multiplicatif : la plage va de 0 à 50, un pas additif serait
     * trop grossier en bas et inutilement fin en haut.
     */
    #onWheel = (e) => {
        // Outil armé, OU Maj enfoncée (comme Maj + glissé pour l'orientation).
        if ((!this.#modeActif() && !e[MODIFIER]) || e.target !== this.#canvas) return;
        const light = this.#getLight();
        if (!light) return;
        e.preventDefault();
        // Sur l'écouteur de capture de window, avant ceux du canevas : sans
        // cela les contrôles zoomeraient aussi.
        e.stopImmediatePropagation();

        const lignes = e.deltaMode === 1 ? 33 : (e.deltaMode === 2 ? 400 : 1);
        // Avec Maj, certains navigateurs convertissent la molette en défilement
        // horizontal : l'amplitude arrive alors dans deltaX.
        const brut = e.deltaY || e.deltaX;
        const dy = Math.max(-300, Math.min(300, brut * lignes));
        this.#ajusterIntensite(light, Math.exp(-dy * 0.0006));
    };

    // Au doigt : un pincement (deux doigts qui s'écartent) règle l'intensité,
    // comme la molette. Le premier doigt a déjà armé l'orientation ; dès que le
    // second paraît, on ne fait plus que pincer.
    #doigts = new Map();
    #pincementPrec = 0;
    #distanceDoigts() {
        const [a, b] = [...this.#doigts.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
    }

    #ajusterIntensite(light, facteur) {
        const v = this.#v;
        const avant = light.intensity;
        // Une intensité nulle ne se relève pas par un facteur.
        const apres = Math.min(50, Math.max(0, (avant < 0.05 ? 0.05 : avant) * facteur));
        light.intensity = apres;

        // Le panneau reflète la lumière , un seul chemin, celui du manager.
        _syncPanelSliders(v);

        v.showMessage?.(t('lumieres.outil.intensite', { v: apres.toFixed(1) }), 900);
        v._pokeActivity?.();
        v.setLowPowerMode?.(false);
        v._exitSuperLowAndWake?.('lightDrag');
        v.requestRender?.();
    }

    #rendreRepaires() {
        const v = this.#v;
        if (!this.#faisceau) return;
        v.scene?.remove(this.#faisceau);
        this.#faisceau.traverse(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
        this.#faisceau = null;
        v.requestRender?.();
    }

    #onPointerDown = (e) => {
        const v = this.#v;
        if (e.pointerType === 'touch' && this.#modeActif() && e.target === this.#canvas) {
            this.#doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (this.#doigts.size === 2) { this.#pincementPrec = this.#distanceDoigts(); return; }
        }
        if (this.#active || e.button !== 0) return;
        // Maj + glissé, ou l'outil « lumière » armé (et non suspendu).
        if (!e[MODIFIER] && !this.#modeActif()) return;
        if (e.target !== this.#canvas) return;

        const light = this.#getLight();
        if (!light) return;

        // La distance lumière-cible est figée pour tout le glissé : seule la
        // direction doit changer. La faire varier déplacerait la caméra d'ombre
        // et ferait respirer les ombres portées pendant le mouvement.
        this.#distance = light.position.distanceTo(light.target.position) || 1;

        this.#active = true;
        this.#pointerId = e.pointerId;
        this.#controlsWasEnabled = v.controls ? v.controls.enabled : null;
        if (v.controls) v.controls.enabled = false;
        this.#montrerRepaires();

        // Écouteur posé en CAPTURE sur window, donc avant ceux du canevas : les
        // contrôles voient `enabled === false` et se retirent d'eux-mêmes. On
        // évite stopPropagation, qui priverait le viewer de son signal
        // d'activité (_pokeActivity) et donc de sa sortie de veille.
        e.preventDefault();

        const dir = _viewDirFromPointer(e.clientX, e.clientY, this.#canvas);
        if (dir && !this.#versOmbrage(dir)) { v._lightViewDir = dir; this.#applyViewDir(dir); }
    };

    #onPointerMove = (e) => {
        const v = this.#v;
        if (this.#doigts.has(e.pointerId)) {
            this.#doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (this.#doigts.size === 2) {
                e.preventDefault();
                const d = this.#distanceDoigts();
                const light = this.#getLight();
                if (light && this.#pincementPrec > 0 && d > 0) {
                    this.#ajusterIntensite(light, Math.pow(d / this.#pincementPrec, 1.5));
                }
                this.#pincementPrec = d;
                return;
            }
        }
        if (!this.#active || (this.#pointerId !== null && e.pointerId !== this.#pointerId)) return;
        e.preventDefault();
        const dir = _viewDirFromPointer(e.clientX, e.clientY, this.#canvas);
        if (dir && !this.#versOmbrage(dir)) { v._lightViewDir = dir; this.#applyViewDir(dir); }
    };

    #stop = (e) => {
        const v = this.#v;
        if (e?.pointerId !== undefined) this.#doigts.delete(e.pointerId);
        if (!this.#active) return;
        this.#active = false;
        this.#pointerId = null;
        if (v.controls && this.#controlsWasEnabled !== null) v.controls.enabled = this.#controlsWasEnabled;
        this.#controlsWasEnabled = null;
        // Outil armé : le faisceau reste affiché entre deux glissés.
        if (!this.#modeArme()) this.#rendreRepaires();
    };

    /**
     * @param {object}      v      instance Tegula3D
     * @param {HTMLElement} canvas le canevas du renderer
     */
    constructor(v, canvas) {
        this.#v = v;
        this.#canvas = canvas;

        // État partagé, lu aussi par le panneau lumières.
        v._lightFollowsCamera = v._lightFollowsCamera ?? false;
        v._lightViewDir = v._lightViewDir || null;

        // Capture sur window : sur l'élément cible lui-même, l'ordre des écouteurs
        // capture et bulle n'est pas garanti par la spec DOM, ils sont tous en phase
        // AT_TARGET. Depuis window, on passe à coup sûr avant ceux du canevas.
        window.addEventListener('pointerdown', this.#onPointerDown, true);
        window.addEventListener('pointermove', this.#onPointerMove, true);
        window.addEventListener('pointerup', this.#stop, true);
        window.addEventListener('pointercancel', this.#stop, true);
        window.addEventListener('wheel', this.#onWheel, { capture: true, passive: false });
        window.addEventListener('keydown', this.#onKeyDownPause, true);
        window.addEventListener('keyup', this.#onKeyUpPause, true);
        window.addEventListener('blur', this.#onBlurPause);
        v.toolManager?.on?.('toolChange', this.#onToolChange);
        // Un modèle rechargé reconstruit ce module : l'outil peut déjà être armé.
        if (this.#modeArme()) this.#onToolChange('lights');
        v.controls?.addEventListener?.('change', this.#onControlsChange);
    }

    /** Replace le faisceau sur la lumière : appelée à chaque image dessinée. */
    majFaisceau() {
        if (this.#faisceau) this.#majFaisceau();
    }

    get isFollowingCamera() {
        const v = this.#v;
        return !!v._lightFollowsCamera;
    }

    setFollowCamera(on) {
        const v = this.#v;
        v._lightFollowsCamera = !!on;
        if (!v._lightFollowsCamera) return;

        // Sans direction mémorisée, la case n'aurait AUCUN effet tant qu'on
        // n'aurait pas fait un premier Maj + glissé, ce qui donne
        // l'impression qu'elle ne sert à rien. On dérive donc la direction
        // courante de la lumière et on la repasse en espace vue.
        if (!v._lightViewDir) {
            const light = this.#getLight();
            if (light) {
                this.#distance = light.position.distanceTo(light.target.position) || 1;
                v.camera.updateMatrixWorld();
                const inv = new THREE.Matrix4().copy(v.camera.matrixWorld).invert();
                v._lightViewDir = new THREE.Vector3()
                    .subVectors(light.position, light.target.position)
                    .normalize()
                    .transformDirection(inv);
            }
        }
        this.#onControlsChange();
    }

    dispose() {
        const v = this.#v;
        this.#stop();
        window.removeEventListener('pointerdown', this.#onPointerDown, true);
        window.removeEventListener('pointermove', this.#onPointerMove, true);
        window.removeEventListener('pointerup', this.#stop, true);
        window.removeEventListener('pointercancel', this.#stop, true);
        window.removeEventListener('wheel', this.#onWheel, true);
        window.removeEventListener('keydown', this.#onKeyDownPause, true);
        window.removeEventListener('keyup', this.#onKeyUpPause, true);
        window.removeEventListener('blur', this.#onBlurPause);
        v.toolManager?.off?.('toolChange', this.#onToolChange);
        this.#rendreRepaires();
        v.controls?.removeEventListener?.('change', this.#onControlsChange);
        if (v._lightDrag === this) v._lightDrag = null;
    }
}

/**
 * Installe le pilotage de la lumière au glissé.
 * @param {object} v instance Tegula3D
 * @returns {LightDrag|null} l'instance posée en `v._lightDrag`, ou null sans
 *          canevas ni caméra
 */
export function setupLightDrag(v) {
    if (!ENABLED) return null;

    v._lightDrag?.dispose?.();
    v._lightDrag = null;

    const canvas = v.renderer?.domElement;
    if (!canvas || !v.camera) return null;

    const outil = new LightDrag(v, canvas);

    v._lightDrag = outil;
    console.info('[LightDrag] Maj + glissé pilote la lumière principale.');
    return outil;
}

/**
 * Recale le panneau lumières sur la lumière réelle , position, intensités,
 * couleurs et PLAGES. Sans cela il afficherait une valeur périmée après un
 * glissé, et le premier mouvement de curseur ramènerait brutalement la lumière
 * à l'ancienne valeur.
 *
 * ⚠️ DÉLÉGUÉ AU MANAGER, qui détient la règle des plages : la copie locale
 * écrivait `.value` brut, que le navigateur rabat sur la plage du curseur (calée
 * sur la taille du modèle, centrée sur l'origine) , la lumière sortie de la
 * plage s'affichait donc à la borne.
 */
function _syncPanelSliders(v) {
    (v.getLights?.() ?? v.lights)?._majCurseursDirection?.();
}
