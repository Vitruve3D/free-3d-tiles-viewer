/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaControlsManager.js – Gestion des contrôles caméra du moteur Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Création et configuration des contrôles utilisateur (OrbitControls,
 *     MapControls ou ArcballControls selon le contexte).
 *   - Synchronisation des contrôles avec la caméra et le renderer.
 *   - Mise à jour par frame des interactions caméra.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaControlsManager
 *       • constructor(cameraManager, rendererManager, params)
 *       • update()
 *       • dispose()
 *
 *  Dépendances :
 *  -------------
 *   - Three.js (OrbitControls, MapControls, ArcballControls)
 *   - TegulaCameraManager
 *   - TegulaRendererManager
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */


import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { ArcballControls } from 'three/examples/jsm/controls/ArcballControls.js';
import { pointeurGrossier } from '../shared/Pointeur.js';


/**
 * Inertie, réglable par l'URL le temps de la calibrer à l'œil.
 *
 * ⚠️⚠️ LES DEUX CONTRÔLEURS N'ONT PAS LA MÊME UNITÉ, et leur donner le même
 * nombre était un défaut, corrigé :
 *
 *   MapControls (OrbitControls) , `dampingFactor` est la FRACTION du mouvement
 *     restant appliquée à chaque image (`delta *= 1 - dampingFactor`). Défaut
 *     de la bibliothèque 0,05. Plus GRAND = moins d'inertie.
 *
 *   ArcballControls , `dampingFactor` est une DÉCÉLÉRATION ANGULAIRE en rad/s²
 *     (`w = w0 - dampingFactor * dt`, sa ligne 2148). Défaut de la
 *     bibliothèque **25**. Nous lui passions **0,1**, soit une décélération
 *     250 fois trop faible : un objet lancé d'une chiquenaude n'arrêtait
 *     pratiquement plus de tourner. C'est très vraisemblablement l'« inertie de
 * vingt secondes » attribuée à l'arcball lui-même, pendant la
 *     tentative de bascule de contrôleur pour le calage.
 *
 * Corollaire à ne pas oublier : l'inertie prolonge le mouvement APRÈS le geste,
 * donc la période pendant laquelle le SSE tient `errorTarget` haut. Une inertie
 * plus courte rend aussi le modèle net plus tôt après l'arrêt de la souris.
 */
function _reglage(nom, defaut) {
    try {
        const q = new URLSearchParams(location.search).get(nom);
        const n = Number(q);
        if (q !== null && Number.isFinite(n) && n > 0) {
            console.info(`⚙️ ${nom} = ${n} (défaut ${defaut})`);
            return n;
        }
    } catch { /* hors navigateur */ }
    return defaut;
}

// Le pointeur PRIMAIRE de la machine est-il un doigt ? Le predicat vit dans
// `shared/Pointeur.js`, sans aucune dependance : `embed.js` l'importe AVANT de
// decider s'il charge ce moteur de 1,4 Mo, sans le tirer dans son paquet.

// ============================================================================
// 🔧 PARAMÈTRES CONFIGURABLES – contrôles Z-UP (MapControls)
// ============================================================================

export const CTRL_MAP = {
    ENABLE_DAMPING: true,
    // 0,2 : la glissade après relâchement est deux fois plus courte qu'avec
    // l'ancien 0,1. `&inertie=<n>` pour essayer , 0,05 est le défaut de la
    // bibliothèque (très glissant), 0,3 coupe presque net.
    DAMPING_FACTOR: _reglage('inertie', 0.2),

    /**
     * ⚠️ UN GLISSÉ DE TOUTE LA HAUTEUR FAIT UN TOUR COMPLET à 1,0 ,
     * `OrbitControls` rapporte la rotation à `clientHeight`
     * (`2π · dy / hauteur · rotateSpeed`). Vérifié : 120 px sur 700 rendent
     * 61,1° pour 2π × 0,171 = 61,7° attendus.
     *
     * Au doigt, un balayage de l'écran est un geste courant : lui faire faire
     * un tour entier rend le modèle incontrôlable. On retient le DEMI-TOUR par
     * hauteur, qui est déjà la convention arrêtée pour la navigation
     * intérieure , une seule règle dans le produit plutôt que deux.
     * `&rotation=<n>` pour juger à l'œil.
     */
    ROTATE_SPEED: _reglage('rotation', pointeurGrossier() ? 0.75 : 1.0),
    PAN_SPEED: 3.0,
    // ⚠️ À deux doigts, `OrbitControls` élève le RAPPORT des distances à cette
    // puissance : à 2,0, écarter les doigts de 20 % zoomait de 44 %. Violent au
    // doigt, sans objet à la molette (qui ne passe pas par là). `&zoom_tactile=<n>`.
    ZOOM_SPEED: pointeurGrossier() ? _reglage('zoom_tactile', 1.0) : 2.0,
    KEY_PAN_SPEED: 100,

    MIN_POLAR: 0.0,
    MAX_POLAR: Math.PI / 2,      // limite naturelle : 90° vers le nadir

    ENABLE_KEYS: true,
    ENABLE_ZOOM: true,
    ENABLE_PAN: true,
};

// ============================================================================
// 🔧 PARAMÈTRES CONFIGURABLES – contrôles pour objets isolés (Arcball)
// ============================================================================

export const CTRL_ARCBALL = {
    ENABLE_DAMPING: true,
    // ⚠️ ÉCHELLE TOTALEMENT DIFFÉRENTE , voir le commentaire de `_reglage`.
    // 25 est le défaut de la bibliothèque ; monter à 40 ou 60 pour un arrêt
    // plus franc. `&inertie_objet=<n>`.
    // ⚠️ C'EST UNE DÉCÉLÉRATION (rad/s²), pas une fraction : l'angle parcouru
    // après le lâcher vaut w²/(2·d). Défaut bibliothèque 25 avec w plafonné à
    // 20 rad/s = jusqu'à 8 rad (plus d'un tour) après un simple coup de poignet,
    // ce qui se lisait comme brutal. 6 et 6 rad/s : arrêt long et
    // doux, et jamais plus d'un demi-tour de lancer. `&inertie_objet=`, `&inertie_max_objet=`.
    DAMPING_FACTOR: _reglage('inertie_objet', 6),
    W_MAX: _reglage('inertie_max_objet', 6),

    /**
     * ⚠️ LES OBJETS AUSSI SONT TROP VIFS AU DOIGT, et ce n'est pas une
     * transposition du réglage voisin : la boule a son propre mapping.
     *
     * ⚠️⚠️ LA VALEUR TACTILE EST CALÉE SUR CELLE DES SITES, pas choisie au
     * jugé : 0,3 est trop mou à l'usage. Mesuré par
     * vrai geste tactile, glissé de 120 px sur un écran de 390 × 700 :
     *
     *     site (MapControls, 0,5)   →  30,6°
     *     objet (Arcball, 0,3)      →  17,0°   ← trop lent
     *     objet (Arcball, 0,6)      →  34,8°
     *     objet (Arcball, **0,5**)  →  ~29°    ← les deux familles s'accordent
     *
     * Passer d'un objet à un site ne doit pas changer la main. `&rotation_objet=<n>`.
     *
     * ⚠️ SOURIS : 0,6 donnait 25,7° pour 120 px contre ~61° sur un site , il
     * fallait « tirer » le curseur très loin pour faire pivoter un biface.
     * Mesuré (`outils/sondes/sonde_rotation_objet.mjs`, biface, inertie
     * comprise) : 0,6 → 22°, **1,0 → 37°**, 1,5 → 55° (jugé trop nerveux). Retenu 1,0 (proche de Sketchfab)
     * avec une glissade douce (amortissement 6, lancer plafonné à 6 rad/s).
     */
    ROTATE_SPEED: _reglage('rotation_objet', pointeurGrossier() ? 0.9 : 1.0),
    ZOOM_SPEED: 1.0,

    ENABLE_ANIMATIONS: true,
    FOCUS_ANIM_TIME: 0.2,
};

// ============================================================================
// 🎮 Classe : TegulaControlsManager
// ============================================================================

export class TegulaControlsManager {

    /**
     * @param {THREE.Camera}        camera
     * @param {HTMLCanvasElement}   domElement
     * @param {string}              georefMode  "local" | "global" | "none"
     * @param {THREE.Scene}         scene       Nécessaire pour ArcballControls
     */
    constructor(camera, domElement, georefMode, scene) {
        this.camera = camera;
        this.domElement = domElement;

        this.controls = null;

        this._keyDownHandler = null;
        this._keyUpHandler = null;

        this._initControls(georefMode, scene);
    }

    _initControls(georefMode, scene) {

        const mode = georefMode;

        /**
         * ⚠️⚠️ AUCUNE BASCULE MOBILE VERS L'ARCBALL.
         * Ne pas en introduire une sans lire ceci.
         *
         * Le code lisait `/Mobi|Android|iPhone|iPad|iPod/` sur l'agent, et
         * envoyait **tous** les modèles sur l'arcball. L'intention était de
         * donner au doigt la manipulation libre des OBJETS , mais les objets
         * (`none`) y sont déjà sur toute machine : la bascule ne touchait donc
         * que les SITES et les BÂTIMENTS, c'est-à-dire exactement ceux à qui
         * elle ne convient pas. Mesuré sur l'Abbaye de Blaisimon, iPhone contre
         * bureau :
         *
         *   glissé de 120 px  : 61,1° → **100 à 131°**, la sensibilité DOUBLE
         *                       là où l'on croyait l'adoucir ;
         *   `camera.up`       : [0,0,1] → **[0,52 ; −0,66 ; 0,54]**, l'horizon
         *                       roule et le bâtiment reste penché ,
         *                       `recenterOnModel` conserve délibérément
         *                       l'orientation, donc rien ne le redresse ;
         *   bornes polaires   : 0–90° → **aucune**, on descend à 117,9° et l'on
         *                       passe SOUS LE TERRAIN. C'est le défaut déjà
         *                       consigné pour « peugeot » ;
         *   iPad moderne      : **non détecté**, il se présente comme un Mac.
         *
         * `CLAUDE.md` documente l'abandon de cette bascule : instabilité de la
         * boule en vue rasante , c'est-à-dire la vue d'un bâtiment depuis
         * l'extérieur.
         *
         * ⚠️ ET SI LA LIBERTÉ D'ANGLE MANQUE SUR UN SITE, la voie éprouvée du
         * projet est de RELÂCHER `CTRL_MAP.MAX_POLAR`, jamais de changer de
         * contrôleur : c'est ce que fait le calage, et sa mesure est au dossier
         * , plafond à 180°, la caméra descend à z = −35,6.
         *
         * Le besoin réel , « c'est trop vif au doigt » , est traité là où il
         * est : `ROTATE_SPEED`, réduit sur pointeur grossier.
         * `&controls=arcball` rétablit l'ancien comportement pour comparer.
         */
        const arcballForce = (() => {
            try {
                return new URLSearchParams(location.search).get('controls') === 'arcball';
            } catch { return false; }
        })();

        // ==========================================================
        // 🌍 LOCAL / GLOBAL → MapControls (Z-up)
        // ==========================================================
        if ((mode === "local" || mode === "global") && !arcballForce) {

            this.controls = new MapControls(this.camera, this.domElement);

            this.controls.enableDamping = CTRL_MAP.ENABLE_DAMPING;
            this.controls.dampingFactor = CTRL_MAP.DAMPING_FACTOR;

            this.controls.rotateSpeed = CTRL_MAP.ROTATE_SPEED;
            this.controls.panSpeed = CTRL_MAP.PAN_SPEED;
            this.controls.zoomSpeed = CTRL_MAP.ZOOM_SPEED;
            this.controls.keyPanSpeed = CTRL_MAP.KEY_PAN_SPEED;

            this.controls.enableZoom = CTRL_MAP.ENABLE_ZOOM;
            this.controls.enablePan = CTRL_MAP.ENABLE_PAN;
            this.controls.enableKeys = CTRL_MAP.ENABLE_KEYS;

            this.controls.minPolarAngle = CTRL_MAP.MIN_POLAR;
            this.controls.maxPolarAngle = CTRL_MAP.MAX_POLAR;

            // Boutons souris
            this.controls.mouseButtons = {
                LEFT: THREE.MOUSE.ROTATE,
                RIGHT: THREE.MOUSE.PAN,
            };

            /**
             * ⚠️⚠️ ET LES GESTES TACTILES, QUI MANQUAIENT : c'est LA cause du
             * « on ne peut pas manipuler un site au doigt ».
             *
             * `MapControls` est une carte : son constructeur pose
             * `touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE }`, donc
             * **un doigt DÉPLACE** au lieu de tourner. On reposait
             * `mouseButtons` pour rétablir la convention 3D à la souris , clic
             * gauche = rotation , et l'on oubliait son pendant tactile. Le
             * réglage restait donc celui de la carte pour tout doigt.
             *
             * Mesuré avant correctif, vrai geste tactile : un glissé de 120 px
             * changeait la direction de visée de **0,0°**. La caméra bougeait
             * bien , en TRANSLATION , ce qui se lit comme un contrôleur mort.
             *
             * ⚠️ C'est ce défaut, et non l'inadaptation d'`OrbitControls` au
             * tactile, qui a motivé la bascule mobile vers l'arcball. Celle-ci
             * le contournait au prix du roulis, des bornes polaires et d'une
             * sensibilité doublée , voir le bloc de `_initControls`.
             *
             * ⚠️ `DOLLY_PAN` et non `DOLLY_ROTATE` à deux doigts : le pincement
             * zoome et le glissé à deux doigts déplace, ce qu'attend tout
             * visualiseur 3D. `DOLLY_ROTATE` ferait tourner en pinçant.
             */
            this.controls.touches = {
                ONE: THREE.TOUCH.ROTATE,
                TWO: THREE.TOUCH.DOLLY_PAN,
            };

            this.controls.screenSpacePanning = true;

            /**
             * ⚠️ Maj + CLIC DROIT FAISAIT TOURNER AU LIEU DE TRANSLATER.
             * `OrbitControls._onMouseDown` lit ctrl/meta/Maj au clic et PERMUTE :
             * avec un modificateur, le bouton mappé sur PAN lance une rotation (et
             * celui mappé sur ROTATE, une translation). Le clic droit est notre
             * translation : on lui présente l'événement SANS modificateur. Le
             * bouton gauche est laissé tel quel (Maj + gauche appartient à
             * LightDrag, qui coupe les contrôles). La lecture n'a lieu qu'au
             * clic : l'état est ensuite figé jusqu'au relâchement.
             */
            const _mouseDownNatif = this.controls._onMouseDown;
            this.controls._onMouseDown = (event) => {
                if (event.button === 2 && (event.shiftKey || event.ctrlKey || event.metaKey)) {
                    event = new Proxy(event, {
                        get: (cible, cle) => {
                            if (cle === 'shiftKey' || cle === 'ctrlKey' || cle === 'metaKey') return false;
                            const val = Reflect.get(cible, cle, cible);
                            return typeof val === 'function' ? val.bind(cible) : val;
                        },
                    });
                }
                return _mouseDownNatif(event);
            };

            if (pointeurGrossier()) this._bindGesteDeuxDoigts();

            // Espace = verrouille pan
            this._bindSpacePan();

            console.info("🎮 Controls: MapControls (LOCAL/GLOBAL)");

        }

        // ==========================================================
        // 🧱 MODE NONE → Arcball (Y-up)
        // ==========================================================
        else {

            this.controls = new ArcballControls(this.camera, this.domElement, scene);

            this.controls.enableDamping = CTRL_ARCBALL.ENABLE_DAMPING;
            this.controls.dampingFactor = CTRL_ARCBALL.DAMPING_FACTOR;
            this.controls.wMax = CTRL_ARCBALL.W_MAX;

            this.controls.rotateSpeed = CTRL_ARCBALL.ROTATE_SPEED;
            this.controls.zoomSpeed = CTRL_ARCBALL.ZOOM_SPEED;

            this.controls.enableAnimations = CTRL_ARCBALL.ENABLE_ANIMATIONS;
            this.controls.focusAnimationTime = CTRL_ARCBALL.FOCUS_ANIM_TIME;
            // ⚠️ Le double-clic est déjà géré par notre recentrage du pivot
            // (InteractionManager._applyPivot). Le « focus » natif d'Arcball se
            // déclenchait EN MÊME TEMPS et animait la caméra vers le point de son
            // côté : deux animations concurrentes, d'où un flash au départ.
            this.controls.enableFocus = false;

            this.controls.setGizmosVisible(false);
            this.controls.setCamera(this.camera);

            console.info("🎮 Controls: ArcballControls (NONE)");
        }

        return this.controls;
    }

    // ============================================================================
    // 👆 Deux doigts : déplacer OU pincer, jamais les deux par accident
    // ============================================================================

    /**
     * `DOLLY_PAN` traite zoom et déplacement EN MÊME TEMPS : deux doigts qui
     * glissent ne gardent jamais exactement le même écart, donc chaque
     * translation s'accompagnait d'un léger zoom parasite.
     *
     * ⚠️⚠️ ON COUPE `zoomSpeed`, JAMAIS `enableZoom`. La première version posait
     * `enableZoom = false` à l'arrivée du second doigt : `OrbitControls` saute
     * alors `_handleTouchStartDolly`, donc `_dollyStart` garde la valeur du geste
     * précédent (ou zéro), et le rendre ensuite faisait calculer un rapport
     * d'écart aberrant , le zoom partait par à-coups. Avec `zoomSpeed = 0` le
     * rapport est élevé à la puissance zéro (donc 1, aucun zoom) MAIS
     * `_dollyStart` continue d'être remis à jour à chaque mouvement : rendre la
     * vitesse en cours de geste reprend au bon écart, sans saut.
     *
     * Le zoom est donc neutralisé à l'arrivée du second doigt, puis rendu seulement
     * si le geste est CLAIREMENT un pincement : la variation d'écart doit
     * dépasser 8 px et valoir 1,5 fois le déplacement du milieu. Sinon c'est un
     * déplacement, et le zoom reste coupé jusqu'au relâchement. Seuil en pixels,
     * le geste étant mesuré sur l'écran.
     */
    _bindGesteDeuxDoigts() {
        const el = this.domElement, ctrl = this.controls;
        const doigts = new Map();
        let g = null; // { cx, cy, d, decide }
        const mesure = () => {
            const [a, b] = [...doigts.values()];
            return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
        };
        const fin = (e) => {
            if (!doigts.delete(e.pointerId)) return;
            if (doigts.size < 2) { g = null; ctrl.zoomSpeed = CTRL_MAP.ZOOM_SPEED; }
        };
        this._gesteDown = (e) => {
            if (e.pointerType !== 'touch') return;
            doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (doigts.size === 2) { g = { ...mesure(), decide: null }; ctrl.zoomSpeed = 0; }
        };
        this._gesteMove = (e) => {
            if (!doigts.has(e.pointerId)) return;
            doigts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (!g || g.decide === 'pincement' || doigts.size !== 2) return;
            const m = mesure();
            const pan = Math.hypot(m.cx - g.cx, m.cy - g.cy);
            const zoom = Math.abs(m.d - g.d);
            // Premier arbitrage : 8 px de mouvement, et le pincement doit valoir
            // 1,5 fois le déplacement du milieu.
            if (!g.decide) {
                if (Math.max(pan, zoom) < 8) return;
                g.decide = zoom > 1.5 * pan ? 'pincement' : 'deplacement';
            } else if (zoom > 24 && zoom > 3 * pan) {
                // Un déplacement qui devient franchement un pincement (l'écart
                // s'est mis à varier beaucoup plus que le milieu) : on rend le zoom.
                g.decide = 'pincement';
            }
            if (g.decide === 'pincement') ctrl.zoomSpeed = CTRL_MAP.ZOOM_SPEED;
        };
        this._gesteFin = fin;
        el.addEventListener('pointerdown', this._gesteDown, true);
        el.addEventListener('pointermove', this._gesteMove, true);
        el.addEventListener('pointerup', fin, true);
        el.addEventListener('pointercancel', fin, true);
    }

    // ============================================================================
    // ⌨️ Gestion touche Espace = désactive PAN (comme avant)
    // ============================================================================

    _bindSpacePan() {
        this._keyDownHandler = (event) => {
            // ⚠️ FENETRE DE MESURE OUVERTE : ESPACE EST LA PAUSE DU POINTAGE, pas le verrou du
            // panoramique. Basculer `screenSpacePanning` a faux transforme un
            // glisse droit vertical en AVANCE/RECUL dans le plan horizontal, soit
            // un zoom/dezoom apparent, precisement au moment ou l'on se deplace
            // pour chercher un point. Les controles gardent leur comportement
            // par defaut.
            if (event.code === "Space" && !this.espaceReserve?.()) {
                this.controls.screenSpacePanning = false;
            }
        };
        this._keyUpHandler = (event) => {
            if (event.code === "Space") {
                this.controls.screenSpacePanning = true;
            }
        };
        window.addEventListener("keydown", this._keyDownHandler);
        window.addEventListener("keyup", this._keyUpHandler);
    }

    // ============================================================================
    // 💀 Destruction propre
    // ============================================================================

    dispose() {
        if (this.controls?.dispose) this.controls.dispose();

        if (this._gesteDown) {
            const el = this.domElement;
            el.removeEventListener('pointerdown', this._gesteDown, true);
            el.removeEventListener('pointermove', this._gesteMove, true);
            el.removeEventListener('pointerup', this._gesteFin, true);
            el.removeEventListener('pointercancel', this._gesteFin, true);
        }
        if (this._keyDownHandler)
            window.removeEventListener("keydown", this._keyDownHandler);
        if (this._keyUpHandler)
            window.removeEventListener("keyup", this._keyUpHandler);
    }
}
