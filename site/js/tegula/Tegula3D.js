/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Tegula3D.js – Classe principale du moteur 3D Tegula
 *  Développé par Tegula – (c) 2025
 * ============================================================================
 *
 *  Description générale :
 *  ----------------------
 *  Tegula3D est un moteur de visualisation 3D modulaire optimisé pour
 *  l’affichage interactif de jeux de données massifs au format 3D Tiles
 *  ou glTF, incluant aussi bien des géométries texturées de haute
 *  résolution que des nuages de points denses (PNTS, GLTF PointCloud).
 *
 *  Cette classe constitue le point d’entrée du moteur. Elle orchestre et
 *  assemble tous les modules spécialisés situés dans :
 *
 *      /core      → gestion scène, caméra, renderer, tuiles, performance
 *      /layers    → effets visuels (Hillshade, EDL, SSAO…)
 *      /tools     → outils utilisateur (mesure, capture, POI…)
 *      /ui        → composants d’interface (compas 3D, panneaux…)
 *
 *  Tegula3D ne gère plus directement le rendu, les contrôles ou les tuiles :
 *  ces responsabilités sont désormais déléguées aux modules spécialisés.
 *  La classe se concentre sur la coordination, l’initialisation et la boucle
 *  de rendu.
 *
 *  Rôle détaillé d’Tegula3D :
 *  ------------------------
 *   - Initialiser la scène Three.js, la caméra, le renderer et les contrôles,
 *     via les gestionnaires du dossier /core/.
 *   - Charger les modèles 3D (glTF, B3DM, PNTS, I3DM, Tileset JSON)
 *     via TegulaModelLoader.
 *   - Démarrer la boucle de rendu (RAF) et distribuer les mises à jour aux
 *     modules (interaction, tuiles, layers, outils…).
 *   - Gérer et propager les événements via TegulaEventBus.
 *   - Activer les couches visuelles : Hillshade, skybox, fog, etc.
 *   - Intégrer les outils utilisateurs : mesure 3D, POI, capture haute
 *     résolution, scale bar, etc.
 *   - Superviser les optimisations dynamiques : modes LowPower et
 *     SuperLowPower, SSE adaptatif, throttling du rendu.
 *
 *  Fonctionnalités majeures du moteur :
 *  ------------------------------------
 *   - Chargement performant de tuiles 3D massives via 3DTilesRenderer.js
 *     (NASA-AMMOS / Caltech – Apache 2.0).
 *   - Navigation fluide (OrbitControls, MapControls, ArcballControls).
 *   - Raycasting intelligent pour meshes, nuages de points et tuiles.
 *   - Gestion DRACO & MeshOpt pour décompression accélérée.
 *   - Support KTX2 / BasisU pour textures massives compressées.
 *   - Hillshade en temps réel.
 *   - Mesure 3D avec échelle adaptative selon la distance caméra.
 *   - POI interactifs (icônes, descriptions, navigation).
 *   - Capture HD / 4K sans interface.
 *   - Compas 3D synchronisé avec la caméra (CompassGizmoJS).
 *   - HUD Debug (LOD, budgets, performance GPU).
 *
 *  Dépendances open source :
 *  -------------------------
 *   - Three.js (MIT)
 *   - 3D Tiles Renderer JS (Apache 2.0 – NASA/Caltech)
 *   - shared/Animation.js (animateur des mouvements)
 *
 *  Remarques légales :
 *  --------------------
 *   Ce logiciel utilise 3D Tiles Renderer JS sous licence Apache v2.0.
 *   © 2020 California Institute of Technology. Tous droits réservés.
 *   "United States Government Sponsorship Acknowledged."
 *
 *  Auteur :
 *   Olivier Bigot – Tegula (https://www.vitruve.tech)
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 *
 * ============================================================================
 */

import * as THREE from 'three';


import { brandColor } from './shared/brandColors.js';
import { TegulaRendererManager } from './core/RendererManager.js';
import { TegulaSceneManager } from './core/SceneManager.js';
import { TegulaCameraManager } from './core/CameraManager.js';
import { TegulaControlsManager } from './core/ControlsManager.js';
// ⚠️ LE GESTIONNAIRE D'OUTILS VIENT DU WIDGET `inca.tools`, et il n'y en a
// qu'un : `Tegula3DWindow.js` passe celui de la barre. Ne pas en écrire une
// seconde implémentation dans le moteur, deux copies du même état divergent.
import { InternalToolManager } from '../widgets/inca.tools.js';
import { TegulaRenderLoop } from './core/RenderLoop.js';
import { Animateur } from './shared/Animation.js';
import { libererSousSystemes, SOUS_SYSTEMES_A_LIBERER_AVANT_L_INTERFACE } from './core/SousSystemes.js';
import { TegulaLoadersManager } from './core/LoadersManager.js';
import { TegulaUIManager } from './ui/UIManager.js';
import { TegulaModelLoader } from './core/ModelLoader.js';
import { TegulaMaterialManager } from './core/MaterialManager.js';
import { TegulaPointCloudManager } from './core/PointCloudManager.js';
import {
    clearScene,
    masquerAnnotations,
    rendreAvecPasses, COUCHE_ANNOTATIONS } from './shared/Utils.js';



import { ArcballControls } from 'three/examples/jsm/controls/ArcballControls.js';



import { TegulaLoaderScreen } from './core/LoaderScreen.js';

import EventEmitter from './core/EventEmitter.js';

import { CompassGizmoJS } from './ui/CompassGizmo.js';

// ✔️ ceux-ci sont dans /js/tegula3d/

// Les trois autres exports de cette couche etaient importes ici sans etre
// employes une seule fois : seul le liberateur sert, appele par `destroy()`.
import { creerCouchesDeRendu } from './core/CouchesDeRendu.js';
import { coucheActive } from './shared/Couches.js';
import { rapportPixels, fovImpose } from './shared/Utils.js';
import { GestionHDRI } from './shared/HDRI.js';



import { t } from './shared/Traduction.js';
import { pointeurGrossier } from './shared/Pointeur.js';
import {
    annoncerLiberationDuViewer, libererLaScene, libererLesChargeurs, libererLeRendererPropre,
} from './core/Demontage.js';
const _FRUSTUM_TMP_VEC = new THREE.Vector3();

/**************************************************************
 * Classe : Tegula3D
 * Hérite de : EventEmitter
 * ------------------------------------------------------------
 * But :
 *   Classe principale du moteur de visualisation 3D « Tegula3D »,
 *   conçue pour l’affichage fluide et interactif de modèles
 *   massifs au format 3D Tiles et glTF. Elle intègre la gestion
 *   complète du rendu, des contrôles utilisateurs, des lumières,
 *   et des optimisations dynamiques (SSE, Low Power Mode, etc.).
 *
 * Fondations techniques :
 *   - Repose sur Three.js pour le rendu WebGL et la gestion
 *     des scènes, caméras et matériaux.
 *   - Utilise 3DTilesRenderer.js (NASA-AMMOS / Caltech) pour
 *     le chargement et la gestion des tuiles 3D (LOD).
 *   - S’appuie sur EventEmitter pour propager des événements
 *     internes : ("rendererReady", "modelReady", etc.)
 *
 * Fonctionnalités principales :
 *   - Chargement intelligent des modèles glTF / 3D Tiles.
 *   - Gestion complète du cycle de rendu et du contexte WebGL.
 *   - Contrôles caméra (Arcball / MapControls) adaptés au contexte.
 *   - Interface utilisateur (panneaux et fenêtres).
 *   - Modes énergétiques automatiques (LowPower, SuperLowPower).
 *   - Régulation adaptative du niveau de détail (errorTarget SSE).
 *   - Compatibilité avec le rendu Hillshade, POI, etc.
 *   - Support de capture haute résolution (screenshot 4K).
 *   - Gestion dynamique des textures KTX2 et géométries DRACO.
 *   - HUD Debug intégré (statistiques de performance et LOD).
 *   - Intégration du compas 3D (CompassGizmoJS).
 *
 * Paramètres du constructeur :
 *   - container (HTMLElement) : conteneur DOM pour le canvas 3D.
 *   - ModelPath (string)      : chemin du modèle 3D principal.
 *   -georefMode (string)           : "none", "local" ou "global" en WGS84
 *   - showCompass (bool)      : active le compas 3D.
 *   - lightsPannel (bool)     : panneau de gestion des lumières.
 *   - camSettings, poi, etc. : options additionnelles.
 *
 * Événements émis :
 *   - "rendererReady"  : rendu initial prêt à l’affichage.
 *   - "modelLoaded"    : modèle principal chargé et centré.
 *   - "screenshotTaken": capture d’écran enregistrée.
 *
 * Auteur :
 *   Olivier Bigot, Tegula (https://www.vitruve.tech)
 *
 * Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 **************************************************************/

export class Tegula3D extends EventEmitter {
    constructor(params = {}) {

        super();

        this._isDestroyed = false;

        this._animateur = new Animateur({ reveil: () => this.requestRender() });
        // -----------------------------------------------------
        // ⚙️ Paramètres par défaut + ToolManager
        // -----------------------------------------------------
        this.initParams(params);

        // -----------------------------------------------------
        // 🧹 Nettoyer le container 3D
        // -----------------------------------------------------
        this.cleanupContainer();

        // -----------------------------------------------------
        // 📦 Champs d'instance
        // -----------------------------------------------------
        this.ModelType = null;


        this.container = this.params.container;
        this.lightsPannel = this.params.lightsPannel;



        // ⚡ `&frametime=1` , coût réel du bloc de rendu, en millisecondes.
        //
        // Éteint par défaut : la sonde appelle `performance.now()` deux fois par
        // image. Ce qu'elle mesure est le temps de SOUMISSION côté processeur,
        // jamais le travail de la carte , une mesure GPU demanderait des
        // requêtes d'horodatage. Elle suffit néanmoins à départager « la scène
        // est lourde » de « le parcours de l'arbre nous mange la frame ».
        try { this._mesureFrameTemps = new URLSearchParams(location.search).get('frametime') === '1'; } catch {}

        creerCouchesDeRendu(this);

        this._initialiserRenduTonalEtHDRI();

        /* Il n'y a ni `showContours` ni `contoursOnlyMode` : la couche des
           isolignes n'existe plus. */

        this.raycast1 = true;
        this.raycaster = new THREE.Raycaster();
        // Même raison que dans `TegulaInteractionManager` : sans cette ligne, tout
        // raycast lancé depuis ici cesse de voir les annotations dès qu'elles
        // sont passées sur leur couche. Voir le commentaire là-bas.
        this.raycaster.layers.enable(COUCHE_ANNOTATIONS);
        this.mouse = new THREE.Vector2();

        // Dimensions
        this.groundLevel = 0;
        this.groundLevelSet = false;
        this.tilesCenter = false;

        this._deferTilesUpdate = false;
        this.isLoading = false;

        // -----------------------------------------------------
        // 🖥️ RendererManager
        // -----------------------------------------------------
        this.rendererManager = new TegulaRendererManager(this.container, this.params);
        this.rendererManager.initRenderer();

        // Compatibilité interne du moteur (this.renderer attendu partout)
        this.renderer = this.rendererManager.renderer;

        // Gestion partagée des ombres (shadowCtl utilisé dans renderLoop)
        Object.defineProperty(this, '_shadowCtl', {
            configurable: true,
            get: () => this.rendererManager?.shadowCtl,
            set: (v) => { if (this.rendererManager) this.rendererManager.shadowCtl = v; }
        });

        // -----------------------------------------------------
        // 🧠 HUD / UI Debug (1 seule fois)
        // -----------------------------------------------------
        this.initUI();

        // -----------------------------------------------------
        // 📦 Loaders DRACO / KTX2
        // -----------------------------------------------------
        this.initLoaders();

        // -----------------------------------------------------
        // 🖼️ Scène principale
        // -----------------------------------------------------
        this.sceneManager = new TegulaSceneManager(this.params);
        this.scene = this.sceneManager.initMainScene();
        // Le ciel cuit en ambiance a besoin du renderer (classique ou unifié) et de
        // pouvoir demander une image : le SceneManager ne reçoit ni l'un ni l'autre.
        this.sceneManager.rendererRef = this.renderer;
        this.sceneManager.viewerRef = this;

        // -----------------------------------------------------
        // 🚀 Moteur 3D et chargement du modèle
        // -----------------------------------------------------
        this.demarrer();

        // -----------------------------------------------------
        // 🧭 Boussole
        // -----------------------------------------------------
        this.initCompass();

        // -----------------------------------------------------
        // 🖱️ Événements globaux
        // -----------------------------------------------------
        this.bindEventListeners();

        // -----------------------------------------------------
        // 🎬 Boucle de rendu
        // -----------------------------------------------------
        this.initRenderLoop();
    }


    /**
     * Rendu tonal et HDRI : réglages posés dès la construction. Les modes
     * d'affichage sont posés par leurs modules (`modules/modes.js`,
     * `modules/rayons-x.js`).
     */
    _initialiserRenduTonalEtHDRI() {
        // Doit refléter le défaut posé par TegulaRendererManager, sinon le
        // sélecteur du panneau lumières afficherait un mode qui n'est pas celui
        // réellement appliqué.
        this.toneMappingMode = 'neutral';

        // Éclairage d'environnement par image (HDRI), objets seulement. Posé ici
        // dès la construction : le panneau naît d'un `fetch` de
        // gabarit, la restitution de `light_settings` arrive à `tiles-load-end`.
        // Il part SANS image : tant qu'aucune n'est choisie, rien ne change.
        this.hdri = new GestionHDRI(this);
    }

    // ======================================================
    // 🔧 Méthodes internes
    // ======================================================

    /**
 * ⚙️ Initialise les paramètres par défaut et le ToolManager.
 */
    initParams(params) {
        const defaultParams = {
            container: document.body,
            ModelPath: './models/logo/tileset.json',
            camSettings: null,
            lightsSettings: false,
            lightsPannel: false,
            georefMode: "none",
            showCompass: false,
            showScale: false,
            // Fond par défaut = jeton de marque --viewer-bg (repli 0x1e2836).
            // getHexString() → "1e2836", que toHexColor sait relire.
            backgroundColor: new THREE.Color(brandColor('--viewer-bg', 0x1e2836)).getHexString(),
            poi: false,
            onViewerReady: null,
            name: null,
            debug: false,
        };

        // fusionne les paramètres utilisateurs avec les valeurs par défaut
        this.params = { ...defaultParams, ...params };

        // --- ToolManager : responsable des outils internes (sélection, mesure, etc.)
        // ⚠️ UN GESTIONNAIRE PRIVE EST PRESQUE TOUJOURS UNE ERREUR D'ASSEMBLAGE :
        // il serait deconnecte de la barre d'outils, donc `getActiveTool()`
        // rendrait autre chose que ce que l'utilisateur voit. Le repli existe
        // pour qu'un `Tegula3D` sans barre reste utilisable, pas pour etre subi.
        if (!params.toolManager) {
            console.warn('[Tegula3D] aucun toolManager fourni : gestionnaire prive, '
                + "deconnecte de toute barre d'outils.");
        }
        this.toolManager = params.toolManager || new InternalToolManager();

        // observer les changements d’outil si la méthode existe
        this.observeToolChanges?.();

        // raccourci pratique
        this.setActiveTool = (name) => this.toolManager.setActiveTool(name);

        // paramètre local du conteneur
        this.container = this.params.container;
        this.lightsPannel = this.params.lightsPannel;
    }

    /**
 * 🧹 Nettoie le container 3D avant une nouvelle initialisation.
 * - Retire un éventuel canvas précédent (".webgl-canvas")
 * - Dispose le renderer associé et perd le contexte WebGL proprement
 */
    cleanupContainer() {
        const root = this.params?.container || document.body;
        const existingCanvas = root.querySelector("canvas.webgl-canvas");
        if (!existingCanvas) return;

        // S’il y avait un renderer attaché au canvas, on le dispose
        const existingRenderer = existingCanvas.__threeRenderer;
        try {
            if (existingRenderer && existingRenderer !== this.params?.renderer) {
                existingRenderer.dispose?.();
                const gl = existingRenderer.getContext?.();
                const lose = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');
                lose && lose.loseContext();
            }
        } catch (_) { /* noop */ }

        // Retire le canvas du DOM
        root.removeChild(existingCanvas);
    }


    initUI() { this.uiManager = new TegulaUIManager(this); this.uiManager.initUI(); }

    initLoaders() {
        new TegulaLoadersManager(this).init();
    }


    /**
 * 📌 Initialise le compas 3D (CompassGizmoJS)
 * - S’active uniquement si `params.showCompass` est vrai
 * - Attend que le renderer et les tuiles soient prêts si nécessaire
 */
    initCompass() {
        if (!this.params.showCompass) return;
        if (new URLSearchParams(window.location.search).has('demo')) return;
        // `&boussole=0` : éteint la boussole, pour l'A/B d'un plantage ou d'un défaut de rendu.
        if (new URLSearchParams(window.location.search).get('boussole') === '0') return;

        // Essaie de créer immédiatement le compas (si les tuiles sont déjà prêtes)
        const tryCreateCompass = () => {
            // ⚠️ IDEMPOTENT : deux avis y mènent, et deux boussoles vaudraient
            // deux rendus par image sur la même place.
            if (this.compass) return true;
            if (this.tilesRenderer?.group && this.tilesRenderer?.ellipsoid) {
                this.compass = new CompassGizmoJS(
                    this.camera,
                    {
                        group: this.tilesRenderer.group,
                        ellipsoid: this.tilesRenderer.ellipsoid,
                    },
                    this.renderer,
                    {
                        mode: "3d",
                        // Téléphone : moitié moins grande (20 au lieu de 40).
                        scale: pointeurGrossier() ? 20 : 40,
                        visible: false,
                    }
                );
                // Révèle le compas dès que la racine du tileset est positionnée.
                this.showCompassWhenReady();
                return true;
            }
            return false;
        };

        // Si possible tout de suite
        if (tryCreateCompass()) return;

        // ⚠️⚠️ ET CE N'EST JAMAIS POSSIBLE TOUT DE SUITE : `initCompass()` est
        // appelée depuis le CONSTRUCTEUR, alors que `tilesRenderer` n'est créé
        // que dans `ModelLoader.load()`. Le premier essai échoue donc toujours,
        // et tout reposait sur le repli.
        //
        // ⚠️⚠️ OR CE REPLI ÉTAIT MORT : `this.once?.(...)` , `EventEmitter`
        // n'expose que `on`, `off` et `emit`, il n'a JAMAIS eu de `once`.
        // L'appel optionnel ne signalait rien et rendait `undefined` : la
        // boussole n'était construite sur AUCUN modèle.
        //
        // C'est le piège de l'OPTIONNEL SILENCIEUX, déjà payé deux fois sur le
        // calage : `?.` sur une méthode absente ne signale rien, et le programme
        // continue comme si l'abonnement avait eu lieu. Partout où l'on s'abonne
        // à quelque chose construit plus tard, il faut attendre une annonce
        // RÉELLE , jamais un appel optionnel.
        const essayer = () => {
            if (!tryCreateCompass()) return;
            this.off?.("rendererReady", essayer);
            this.off?.("modelReady", essayer);
        };
        // Les DEUX avis, et ce n'est pas une ceinture de plus : `rendererReady`
        // part de `initRenderer`, donc parfois avant que le moteur de tuiles
        // existe ; `modelReady` est l'avis canonique de fin de chargement, celui
        // qu'écoutent déjà la barre d'outils et les panneaux.
        this.on("rendererReady", essayer);
        this.on("modelReady", essayer);
    }

    /**
 * 🪟 Initialise les écouteurs globaux :
 *  - Resize
 *  - Activité utilisateur (mouvement, clic, clavier)
 *  - Gestion du réveil en mode low/super-low power
 */
    bindEventListeners() {

        // --- Resize ---
        this._onResize = () => this.onWindowResize();
        window.addEventListener('resize', this._onResize);

        // --- Callback d’activité (bindé) ---
        this._pokeActivity = (ev) => {
            const now = performance.now();
            this._lastInteraction = now;
            this.requestRender();   // rendu à la demande : toute activité invalide l'image

            // Événements considérés comme "mouvement"
            const moveLike = [
                "pointerdown", "pointerup",
                "mousedown", "mouseup",
                "touchstart", "touchmove", "wheel", "keydown"
            ];
            if (ev && moveLike.includes(ev.type)) {
                this._lastMoveDetected = now; // casse timeSinceMove
                this._noIdleUntil = Math.max(this._noIdleUntil || 0, now + 1500); // 1.5s de grâce
                // ⚠️ LE PREMIER GESTE SUR CE MODELE LEVE LA GRACE D'APRES
                // CHARGEMENT. Tant qu'il n'a pas eu lieu, la veille est refusee :
                // c'est elle qui rendait la toute premiere manipulation poussive,
                // le temps que la boucle se rallume et rattrape son retard.
                this._interactionDepuisChargement = true;
            }

            // Si on est en super low → réveil complet
            if (this._superLowPower) {
                this._exitSuperLowAndWake("pokeActivity");
                return;
            }

            // Si un timeout low-power est en attente → on l'annule
            if (this._lowPowerTimerId) {
                clearTimeout(this._lowPowerTimerId);
                this._lowPowerTimerId = null;
            }

            // Une seule chaine de boucle : l'ordonnanceur annule celle qu'il
            // remplace (un garde sur `renderLoopId` laisserait vivre une
            // chaine par image porteuse d'un evenement).
            this.renderManager?._planifier?.();
        };

        // --- Enregistrement des écouteurs ---
        const el = this.renderer?.domElement || this.params.container || window;
        const onEvents = [
            "pointerdown", "pointerup", "wheel",
            "mousedown", "mouseup", "touchstart", "touchend",
            "keydown", "keyup"
        ];

        onEvents.forEach(ev => window.addEventListener(ev, this._pokeActivity, { passive: true }));
        if (el !== window) onEvents.forEach(ev => el.addEventListener(ev, this._pokeActivity, { passive: true }));

        // --- Rendu à la demande : invalidation sur déplacement du pointeur ---
        // Volontairement SÉPARÉ de _pokeActivity, qui ne doit pas écouter
        // pointermove : il repousse _lastMoveDetected et _noIdleUntil, donc un
        // simple survol de la souris empêcherait à jamais le passage en veille.
        // Ici on ne fait qu'invalider l'image, sans toucher aux compteurs d'énergie.
        // Indispensable : la ligne fantôme de l'outil de mesure et les surbrillances
        // suivent le curseur alors que la caméra ne bouge pas.
        this._pokePointerMove = () => this.requestRender();
        el.addEventListener('pointermove', this._pokePointerMove, { passive: true });

        // --- Rendu à la demande : invalidation sur mouvement caméra ---
        // Couvre aussi les animations (POI, visite guidée), qui déplacent la
        // caméra puis appellent controls.update() : 'change' est alors émis.
        // NB : on ne fait que DÉFINIR le callback ici. `this.controls` n'existe pas
        // encore à ce stade (les contrôles sont créés plus loin, à chaque modèle) —
        // l'abonnement se fait juste après leur affectation.
        this._pokeControls = () => this.requestRender();

        // --- Stockage de la fonction de nettoyage ---
        this._activityUnbind = () => {
            window.removeEventListener('resize', this._onResize);
            onEvents.forEach(ev => window.removeEventListener(ev, this._pokeActivity, { passive: true }));
            if (el && el !== window)
                onEvents.forEach(ev => el.removeEventListener(ev, this._pokeActivity, { passive: true }));
            el?.removeEventListener?.('pointermove', this._pokePointerMove, { passive: true });
            this.controls?.removeEventListener?.('change', this._pokeControls);
        };
    }

    /**
     * Rendu à la demande : marque l'image comme invalide, donc à redessiner à la
     * prochaine frame. Voir la porte de rendu dans `RenderLoop.loop()`.
     *
     * À appeler depuis tout code qui change l'apparence de la scène SANS bouger la
     * caméra ni produire d'événement DOM (réglage programmatique, animation pilotée
     * par minuterie, etc.). Les sources courantes sont déjà branchées : activité
     * DOM, déplacement du pointeur, mouvement caméra, événements de tuiles, resize.
     *
     * Ne pas s'en servir comme d'un garde-fou obligatoire : un battement de sécurité
     * redessine de toute façon au moins toutes les 500 ms, de sorte qu'une source
     * oubliée se rattrape d'elle-même au lieu de figer l'écran.
     */
    requestRender() {
        this._needsRedraw = true;
    }

    /**
     * 🎬 Initialise la boucle de rendu principale et les états associés :
     *  - Paramètres du SSE dynamique
     *  - États énergétiques (low/super low power)
     *  - Démarrage du rendu en continu
     */
    initRenderLoop() {
        this.renderManager = new TegulaRenderLoop(this);
        this.renderManager.start();
    }

    // ========= Shadow utils (screen-space heuristic) =========
    _projectedRadiusPx(mesh, camera, renderer) {
        const g = mesh.geometry;
        if (!g) return 0;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const bs = g.boundingSphere;
        if (!bs) return 0;

        // centre monde
        const centerWorld = bs.center.clone().applyMatrix4(mesh.matrixWorld);
        const centerNDC = centerWorld.clone().project(camera);
        if (centerNDC.z < -1 || centerNDC.z > 1) return 0;

        // point décalé de "radius" pour approx du rayon projeté
        const offsetWorld = centerWorld.clone().add(
            new THREE.Vector3(bs.radius, 0, 0).applyMatrix4(
                new THREE.Matrix4().extractRotation(mesh.matrixWorld)
            )
        );
        const offsetNDC = offsetWorld.clone().project(camera);

        const ndcRadius = Math.abs(offsetNDC.x - centerNDC.x);
        const pxRadius = ndcRadius * 0.5 * (renderer.domElement?.clientWidth || 1);
        return pxRadius;
    }

    /* Il n'existe pas de `_isMaterialUnlitOrLowValue()` : le bridage des
       ombres se décide dans LightsManager.js et dans la boucle de rendu. */




    /* _shouldCastShadow() et _shouldReceiveShadow() n'existent plus :
       le bridage des ombres se décide dans
       LightsManager.js et dans la boucle de rendu, pas ici. */


    async initLogoScene(width, height) {
        this.loader = new TegulaLoaderScreen(this.renderer, this.container);

        this.loader.parent = this;
        this.isLoading = true;

        this.loader._initT = performance.now();
        this.loader._loaderStartT = this.loader._initT;
        this.loader._trackedTR = null;
        this.loader._lastMsg = "";

        // initialise l’écran de chargement (texte, barre, logo)
        this.loader.init(width, height);

        // 🔗 relie le loader à l’instance principale Tegula3D
        this.loader.parent = this;

        // active la scène de chargement
        this.activeScene = this.loader.scene;
        this.activeCam = this.loader._camera;

        // désactive les contrôles pendant l’écran de chargement
        if (this.controls) {
            this._controlsWasEnabled = this.controls.enabled;
            this.controls.enabled = false;
        }

        // évite aussi les events souris/touch inutiles pendant le logo
        const canvas = this.renderer?.domElement;
        if (canvas) canvas.style.pointerEvents = "none";
    }

    initRendererAndScene() {
        this.cameraManager = new TegulaCameraManager(this.container, this.params.georefMode);
        this.camera = this.cameraManager.getCamera();
        this.pivot = this.cameraManager.pivot;

        this.controlsManager = new TegulaControlsManager(
            this.camera,
            this.renderer.domElement,
            this.params.georefMode,
            this.scene
        );
        this.controls = this.controlsManager.controls;
        // Fenêtre de mesure ouverte : Espace est la pause du pointage, il ne
        // doit pas aussi verrouiller le panoramique (voir `_bindSpacePan`).
        // La règle est celle de `MeasureManager.pausePossible`, jamais une
        // seconde copie : « saisie armée » seule oubliait la mesure terminée,
        // fenêtre ouverte, où le glissé droit devenait une avance horizontale.
        this.controlsManager.espaceReserve = () => this.eventManager?.measureManager?.pausePossible?.() === true;

        // Rendu à la demande : le mouvement caméra invalide l'image. Abonnement ici
        // et pas dans bindEventListeners(), qui s'exécute avant que les contrôles
        // existent, et rejoué à chaque recréation de contrôles (changement de mode).
        if (this._pokeControls) this.controls?.addEventListener?.('change', this._pokeControls);

        // Pour mode NONE, le pivot est géré par Arcball
        if (this.params.georefMode === "none" && this.controls?.target) {
            this.pivot.copy(this.controls.target);
        }

        // Le seul des onze accès aux deux couches qui ne gardait pas leur
        // existence. Elles valent `null` sur le moteur unifié.
        this.ssaoLayer?.init();
        this.xrayLayer?.init();
        this.splatLayer?.init();
        // edlLayer init est lazy — le render target est alloué à la première frame active
        // (évite de consommer de la mémoire GPU pour les modèles mesh qui n'utilisent pas EDL)

        this.emit?.("rendererReady");
    }

    renderLoop() { this.renderManager?.loop(); }



    _litifyMaterial(old) { return this.materialManager._litifyMaterial(old); }

    getTileStats() { return this.renderManager?.getTileStats() ?? { downloading: 0, parsing: 0, visible: 0 }; }

    getPotentialVisibleTiles() { return this.renderManager?.getPotentialVisibleTiles() ?? 0; }

    _isFrustumFullyReady() { return this.renderManager?._isFrustumFullyReady() ?? true; }

    setLowPowerMode(enabled = true) { this.renderManager?.setLowPowerMode(enabled); }

    _enterSuperLow() { this.renderManager?._enterSuperLow(); }

    _exitSuperLowAndWake(reason = "") { this.renderManager?._exitSuperLowAndWake(reason); }


    onWindowResize() {
        setTimeout(() => {
            // ⚠️ Différé de 500 ms : le viewer a pu être détruit entre-temps (changement
            // de modèle juste après un redimensionnement). `destroy()` met `renderer` à
            // null, d'où un TypeError non rattrapé sur `renderer.setSize`. Une hauteur
            // nulle (conteneur masqué) donnerait de plus un aspect infini.
            if (this._isDestroyed || !this.renderer || !this.params?.container) return;
            this.requestRender();   // rendu à la demande : la taille du canvas a changé
            const { width, height } = this.params.container.getBoundingClientRect();
            if (!(width > 0) || !(height > 0)) return;
            const aspect = width / height;

            if (this.camera?.isPerspectiveCamera) {
                this.camera.aspect = aspect;
                this.camera.updateProjectionMatrix();
            }

            if (this.cameraLogo) {
                this.cameraLogo.left = -this.frustumSize * aspect;
                this.cameraLogo.right = this.frustumSize * aspect;
                this.cameraLogo.top = this.frustumSize;
                this.cameraLogo.bottom = -this.frustumSize;
                this.cameraLogo.updateProjectionMatrix();
            }

            if (this.loader?.resize) {
                this.loader.resize(width, height);
            }

            this.renderer.setSize(width, height);
            this.renderer.setPixelRatio(rapportPixels());
            for (const couche of this.couches ?? []) couche.setSize(width, height);


            const cam = this.activeCam || this.camera;
            if (this.tilesRenderer && cam) {
                cam.updateMatrixWorld();
                this.tilesRenderer.setCamera(cam);
                this.tilesRenderer.setResolutionFromRenderer(cam, this.renderer);
            }

            this.controls?.update?.();
            this.redraw = true;
        }, 500);
    }


    isPointCloudObject(child) { return this.materialManager.isPointCloudObject(child); }



    updateTileMaterial(mesh) { this.materialManager.updateTileMaterial(mesh); }

    refreshAllTileMaterials() { this.materialManager.refreshAllTileMaterials(); }
    restoreOriginalMaterials() { this.materialManager.restoreOriginalMaterials(); }
    applyMetallicMaterial(material, args) { this.materialManager.applyMetallicMaterial(material, args); }

    // ======================================================
    // 🧰 Panel d'outils
    // ======================================================
    ensureToolsPanelExists() { this.uiManager.ensureToolsPanelExists(); }
    createToolsPanel() { this.uiManager.createToolsPanel(); }

    // ======================================================
    // ⚙️ Panel réglages
    // ======================================================
    ensureSettingsPanelExists() { this.uiManager.ensureSettingsPanelExists(); }
    createSettingsPanel() { this.uiManager.createSettingsPanel(); }

    // ======================================================
    // ℹ️ Panel d'infos
    // ======================================================
    ensureInfoPanelExists(url = null, id = null) { this.uiManager.ensureInfoPanelExists(url, id); }
    createInfoPanel(url = null, id = null) { this.uiManager.createInfoPanel(url, id); }
    async loadModelInfo(url, id) { return this.uiManager.loadModelInfo(url, id); }
    updateInfoPanel(contentHtml) { this.uiManager.updateInfoPanel(contentHtml); }

    // ======================================================
    // 💬 Messages UX
    // ======================================================
    showMessage(html, duration = 5000) { this.uiManager.showMessage(html, duration); }
    hideMessage() { this.uiManager.hideMessage(); }

    // ======================================================
    // 🧭 Compas
    // ======================================================
    showCompassWhenReady() {
        // Sondage par requestAnimationFrame jusqu'à ce que la racine du tileset
        // porte un volume englobant.
        //
        // CONDITIONS D'ARRÊT INDISPENSABLES : le cas « pas encore prêt » et le
        // cas « viewer détruit » tombent tous deux dans le `else`, donc sans
        // garde `destroy()` (qui met `this.compass` à null) relancerait la
        // boucle indéfiniment en retenant l'instance morte.
        const stop = () => this._isDestroyed || !this.compass;
        this._compassRaf = null;
        const checkLoaded = () => {
            if (stop()) { this._compassRaf = null; return; }
            const bv = this.tilesRenderer?.root?.boundingVolume;
            // Mago (3D Tiles 1.1) : boundingVolume.region ; py3dtiles legacy : box.
            if (bv && (bv.box || bv.region || bv.sphere)) {
                this.compass.group.visible = true;
                this.compass.visible = true;
                this.compass.updateCameraSize();
                this._compassRaf = null;
                return;
            }
            this._compassRaf = requestAnimationFrame(checkLoaded);
        };
        checkLoaded();
    }

    // ======================================================
    // 🎛️ Paramètres caméra & contrôles
    // ======================================================
    /** Applique `data.camera` : champ, plans de coupe, position et orientation. */
    _appliquerLaCameraEnregistree(data) {
        // ⚠️ `?fov=` L'EMPORTE SUR L'ENREGISTRÉ , sans quoi l'essai
        // serait sans effet sur 20 modèles du catalogue sur 21.
        this.camera.fov = fovImpose() ?? data.camera.fov;
        this.camera.near = data.camera.near;
        this.camera.far = data.camera.far;

        this.camera.position.set(
            data.camera.position.x,
            data.camera.position.y,
            data.camera.position.z
        );

        if (data.camera.quaternion) {
            this.camera.quaternion.set(
                data.camera.quaternion.x,
                data.camera.quaternion.y,
                data.camera.quaternion.z,
                data.camera.quaternion.w
            );
        }

        this.camera.updateProjectionMatrix();
        this.camera.updateMatrixWorld(true);
    }

    /** Contrôles d'objet isolé : pivot et rotation en angles d'Euler. */
    _appliquerLesControlesArcball(data) {
        this.camera.up.set(0, 1, 0);
        const rotationOrder = "YXZ";
        if (!this.pivot) this.pivot = new THREE.Vector3();

        if (data.controls.pivot) {
            this.pivot.set(
                data.controls.pivot.x,
                data.controls.pivot.y,
                data.controls.pivot.z
            );
        }

        if (data.controls.rotation) {
            const radX = THREE.MathUtils.degToRad(data.controls.rotation.x || 0);
            const radY = THREE.MathUtils.degToRad(data.controls.rotation.y || 0);
            const radZ = THREE.MathUtils.degToRad(data.controls.rotation.z || 0);

            const euler = new THREE.Euler(radX, radY, radZ, rotationOrder);
            this.camera.quaternion.setFromEuler(euler);
            this.camera.up.applyQuaternion(this.camera.quaternion);
        }

        this.controls.target.copy(this.pivot);
        this.camera.updateMatrixWorld(true);
        this.controls.update();
    }

    /** Contrôles de site : verticale Z, cible, puis position et orientation. */
    _appliquerLesControlesMap(data) {
        this.camera.up.set(0, 0, 1);

        if (data.controls.target) {
            this.controls.target.set(
                data.controls.target.x,
                data.controls.target.y,
                data.controls.target.z
            );
        }

        if (data.camera.position) {
            this.camera.position.set(
                data.camera.position.x,
                data.camera.position.y,
                data.camera.position.z
            );
        }

        if (data.camera.quaternion) {
            this.camera.quaternion.set(
                data.camera.quaternion.x,
                data.camera.quaternion.y,
                data.camera.quaternion.z,
                data.camera.quaternion.w
            );
        }

        this.camera.updateMatrixWorld(true);
        this.controls.update();
    }

    async loadCameraSettings(urlOrData) {
        try {
            const data = (urlOrData && typeof urlOrData === 'object')
                ? urlOrData
                : await (await fetch(urlOrData)).json();

            if (data.camera) this._appliquerLaCameraEnregistree(data);

            if (data.controls) {
                if (data.controls.type === "ArcballControls") {
                    this._appliquerLesControlesArcball(data);
                } else if (data.controls.type === "MapControls") {
                    this._appliquerLesControlesMap(data);
                }
            }

            console.log("✅ Paramètres caméra et contrôles chargés avec succès.");
        } catch (error) {
            console.error("Erreur lors du chargement des paramètres de la caméra:", error);
        }
    }

    // ======================================================
    // 📦 Chargement de modèle
    // ======================================================
    loadModel(modelPath) {
        if (!this.materialManager) this.materialManager = new TegulaMaterialManager(this);
        if (!this.pointCloudManager) this.pointCloudManager = new TegulaPointCloudManager(this);
        if (!this.modelLoader) this.modelLoader = new TegulaModelLoader(this);
        this.modelLoader.load(modelPath);
    }

    // ======================================================
    // 🔥 Destruction
    // ======================================================
    /** Phase 1 du démontage : gestionnaires, interface, fenêtres, canaux, matériaux partagés. */
    _libererLesGestionnaires() {
        // ⚠️ Les animations survivraient au viewer et écriraient dans une caméra
        // détruite (en mode collection, changer de modèle le détruit).
        this._animateur?.tuerTout();

        this.eventManager?.removeAllListeners();
        this.eventManager?.dispose?.();
        this.eventManager = null;
        this.measureManager = null;
        // Fond cartographique : second TilesRenderer + écouteur DOM d'attribution.
        // À libérer avant scene.clear(), sinon son group survit détaché.
        // Fond de carte, sol des ombres, occlusion, lumière au glissé, navigation
        // lissée, HDRI, cadran de l'ombrage : voir `SousSystemes.js` pour ce que
        // chacun libère et pourquoi avant `scene.clear()`.
        libererSousSystemes(this, SOUS_SYSTEMES_A_LIBERER_AVANT_L_INTERFACE);
        // Interface : trois écouteurs de `document` (POIManagerReady,
        // POIFacetsChanged, environnementApplique), un exemplaire de plus par
        // modèle ouvert tant que personne ne les retirait.
        try { this.uiManager?.dispose?.(); } catch (_) {}
        // ⚠️⚠️ LA FENÊTRE DE MESSAGES EST UNE `IncaPopup` POSÉE SUR `document.body`
        // PAR VIEWER (UIManager.js), pas dans le conteneur du viewer : ni
        // `scene.clear()` ni la fermeture de la fenêtre principale ne la
        // retirent. Elle s'accumulait donc à raison d'une par modèle ouvert
        // (9 exemplaires de `tg-messages` après 8 cycles, mesuré), chacune
        // avec son sous-arbre DOM, son entrée dans `activePopups` et sa
        // référence à la fenêtre d'ancrage.
        try { this.messagePopup?.destroy?.(); } catch (_) {}
        this.messagePopup = null;
        // Le panneau des lumières persiste : il ne doit plus pointer ce viewer.
        try { this.lights?.dispose?.(); } catch (_) {}
        // Écran de chargement : ses rappels différés (précompilation du logo)
        // ne doivent plus toucher un renderer libéré. `dispose()` est
        // idempotent, il est aussi appelé à la levée du voile.
        try { this.loader?.dispose?.(); } catch (_) {}
        // ⚠️⚠️ LE CANAL DE REPORT DU PARCOURS DES TUILES (RenderLoop.js) :
        // un `MessagePort` dont l'écouteur est actif est une RACINE du ramasse-
        // miettes (« Pending activities »), et sa fermeture capture le viewer
        // entier. Jamais fermé, il retenait CHAQUE viewer détruit avec son
        // renderer, son TilesRenderer et des centaines de maillages et de
        // textures : mesuré par instantané de tas, 1 viewer de plus en mémoire
        // par modèle ouvert (6 après six cycles), le tas JavaScript passant de
        // 43 à 160 Mo en huit. C'est la cause du gel d'un téléphone après
        // quelques ouvertures. Un `MessageChannel` doit toujours être fermé.
        try {
            if (this._tileUpdateMC) {
                this._tileUpdateMC.port1.onmessage = null;
                this._tileUpdateMC.port1.close();
                this._tileUpdateMC.port2.close();
            }
        } catch (_) {}
        this._tileUpdateMC = null;
        // POI : `dispose()` n'était appelé NULLE PART, `poiManager` était
        // seulement mis à null plus bas. Or le gestionnaire pose des écouteurs
        // sur `controls` ET sur `window` : `window` retenait donc la fermeture,
        // qui retient l'instance, qui retient la scène, le renderer et toutes
        // les géométries de marqueurs. Un gestionnaire complet fuyait à chaque
        // modèle ouvert. Doit précéder `scene.clear()`, comme le fond de carte.
        try { this.poiManager?.dispose?.(); } catch (_) {}
        // Même raison, même place : le gestionnaire de calage pose un écouteur
        // de pointage et des marqueurs dans la scène, donc il se libère avant
        // `scene.clear()`, comme le POIManager et le fond de carte.
        libererSousSystemes(this, ['calageManager']);

        // Le matériau des nuages est PARTAGÉ par toutes leurs tuiles,
        // exactement comme celui de l'ombrage juste en dessous : il
        // n'appartient donc à aucune tuile, `disposeTile` ne le voit pas, et
        // c'est ici, et nulle part ailleurs, qu'il se libère.
        try { this.pointCloudManager?.dispose?.(); } catch (_) {}
        // ⚠️ Il retient deux cibles de rendu à la taille du canevas : sans
        // cela, chaque modèle ouvert en laisserait une paire derrière lui.
        try { this.pickingProfondeur?.dispose?.(); } catch (_) {}
        this.pickingProfondeur = null;
        this.pointCloudManager = null;

        // Les modules libèrent ici ce qu'ils retiennent du moteur (matériau de
        // l'ombrage directionnel, panneau et palette des champs scalaires,
        // gestionnaire et panneau BIM : modules/ombrage.js, modules/scalaires.js,
        // modules/bim.js), avant la scène et le renderer, dans l'ordre de leur
        // installation.
        this.emit('demontage');
    }

    /** Phase 2 du démontage : scène, tuiles, chargeurs GLTF, renderer. */
    _libererLaSceneEtLeRenderer() {
        libererLaScene(this);
        // ⚠️⚠️ COUPER LES FERMETURES DU CHARGEUR GLTF. `KTX2Loader` garde, dans une
        //    `WeakMap` de MODULE (`_taskCache`), la promesse de chaque transcodage ;
        //    cette promesse retient le chargeur, son `LoadingManager`, le
        //    `GLTFLoader` et ses `pluginCallbacks` , dont les fermetures capturent
        //    le contexte de `ModelLoader.load`, donc CE viewer. Mesure : un Tegula3D
        //    survivait a chaque ouverture d'un modele a textures KTX2 (Blasimon).
        //    Les vider fait de la promesse une feuille qui ne retient plus rien.
        try {
            const g = this._gltfHot;
            if (g) {
                if (Array.isArray(g.pluginCallbacks)) g.pluginCallbacks.length = 0;
                g.plugins = {};
                g.ktx2Loader = g.dracoLoader = g.meshoptDecoder = null;
                for (const r of this._gltfRegex || []) this.tilesRenderer?.manager?.removeHandler?.(r);
                this._gltfRegex = null;
                this._gltfHot = null;
            }
        } catch (_) {}
        libererLesChargeurs(this);
        libererLeRendererPropre(this);

        this.tilesRenderer = null;
        this.lights = null;
        this.poiManager = null;
    }

    /** Phase 3 du démontage : minuteurs, boucle de rendu, écouteurs d'activité et de resize. */
    _arreterLesMinuteursEtEcouteurs() {
        if (this._superLowTimer) { clearInterval(this._superLowTimer); this._superLowTimer = null; }
        if (this.renderLoopId) { cancelAnimationFrame(this.renderLoopId); this.renderLoopId = null; }
        if (this._lowPowerTimerId) { clearTimeout(this._lowPowerTimerId); this._lowPowerTimerId = null; }
        if (this._hideLogoRafId) { cancelAnimationFrame(this._hideLogoRafId); this._hideLogoRafId = null; }

        try {
            if (this._onResize) {
                window.removeEventListener('resize', this._onResize);
                this._onResize = null;
            }
        } catch (_) { }

        // ⚠️ UN SEUL POINT DE VÉRITÉ POUR LE DÉSABONNEMENT : `_activityUnbind`,
        // construit à côté des `addEventListener` qu'il défait. La liste écrite
        // ici en double oubliait `pointerup` et `touchend` , un écouteur de
        // `window` par modèle ouvert, chacun retenant le viewer détruit.
        try { this._activityUnbind?.(); } catch (_) { }
        this._activityUnbind = null;
    }

    /** Démontage : boucle, contrôles, scènes et renderer (ordre significatif, voir les ⚠️). */
    _libererLesControlesEtLesScenes() {
        if (this.renderLoopId) cancelAnimationFrame(this.renderLoopId);
        this.renderLoopId = null;

        // ⚠️⚠️ LES CONTRÔLES SONT LIBÉRÉS AVANT DE DÉTACHER LE CANEVAS, et
        //    l'ordre est le correctif. `OrbitControls.disconnect()` retire son
        //    `keydown` en capture sur `domElement.getRootNode()` : une fois le
        //    canevas sorti du DOM, cette racine n'est plus `document`, le
        //    retrait vise un autre objet et l'écouteur reste posé, un de plus
        //    par modèle ouvert (mesuré : 3 puis 6 après quatre ouvertures).
        //    Le gestionnaire passe d'abord : il retire aussi le raccourci
        //    Espace (keydown/keyup sur `window`) et les gestes en capture sur
        //    le canevas. `this.controls` peut être un AUTRE contrôleur (façade
        //    intérieure) : `dispose()` est idempotent sur les deux.
        try { this.controlsManager?.dispose?.(); } catch (_) { }
        try { this.controls?.dispose?.(); } catch (_) { }

        try { clearScene(this.scene); } catch (_) { }
        try { clearScene(this.sceneLogo); } catch (_) { }

        // Le `contextmenu` anonyme du canevas est retire ici, `destroy()`
        // n'appelant pas `rendererManager.dispose()` : il retenait sinon la
        // fermeture, donc le gestionnaire, par un canevas pourtant detache.
        try { this.rendererManager?.retirerEcouteurs?.(); } catch (_) { }
        libererLeRendererPropre(this, true);
    }

    /** Démontage : retire du DOM les panneaux et étiquettes du viewer. */
    _retirerLesPanneauxDuDom() {
        if (this.renderer?.domElement &&this.container?.contains(this.renderer.domElement)) {
            this.container.removeChild(this.renderer.domElement);
        }

        this.tilesRenderer?.removeEventListener?.('tiles-load-end', this._onTilesLoadEnd);


        if (this.toolsPanel && this.container.contains(this.toolsPanel)) {
            this.container.removeChild(this.toolsPanel);
        }
        this.toolsPanel = null;

        if (this.infoPanel && this.container.contains(this.infoPanel)) {
            this.container.removeChild(this.infoPanel);
        }
        this.infoPanel = null;

        if (this.settingsPanel && this.container.contains(this.settingsPanel)) {
            this.container.removeChild(this.settingsPanel);
        }
        this.settingsPanel = null;

        // Overlays de fondu créés dans hideLogoWhenReady (pas de référence stockée)
        this.container.querySelectorAll('.tg-load-overlay').forEach(el => el.remove());

        if (this._debugLabel && this.container.contains(this._debugLabel)) {
            this._debugLabel.remove();
        }
        this._debugLabel = null;
    }

    /** Démontage : neutralise les commandes restantes et libère la boussole. */
    _reinitialiserLInterface() {
        try {
            const sliders = this.container.querySelectorAll('input[type="range"]');
            sliders.forEach(slider => {
                slider.disabled = true;
                slider.classList.add("disabled");
                const label = slider.parentElement.querySelector("span");
                if (label) label.style.opacity = "0.4";
            });

            const checkboxes = this.container.querySelectorAll('input[type="checkbox"]');
            checkboxes.forEach(checkbox => {
                checkbox.checked = false;
                checkbox.disabled = true;
            });

            if (this.toolsPanel) {
                this.toolsPanel.classList.remove("expanded");
            }

            if (this.compass) {
                this.compass.visible = false;
                if (this.compass.group) this.compass.group.visible = false;
                // Retire l'écouteur de resize et libère les ressources GPU :
                // un viewer par modèle ouvert, donc sans ceci chaque
                // chargement laisse une scène de compas derrière lui.
                try { this.compass.dispose?.(); } catch (_) { }
            }
            // Arrête le sondage de révélation du compas s'il tourne encore.
            if (this._compassRaf) {
                cancelAnimationFrame(this._compassRaf);
                this._compassRaf = null;
            }

        } catch (e) {
            console.warn("⚠ Échec réinitialisation UI :", e);
        }
    }

    /** Démontage : coupe les bascules d'intérieur et oublie les références. */
    _oublierLesReferences() {
        this.scene = null;
        this.sceneLogo = null;
        this.renderer = null;
        this.camera = null;
        // ⚠️ LA BASCULE D'INTÉRIEUR EST COUPÉE AVANT DE LÂCHER LES
        // CONTRÔLES : son écouteur vit sur `document` et capture `v`.
        try { this._cleanupNavInterieur?.(); } catch (_) { }
        try { this._cleanupInteriorDetector?.(); } catch (_) { }
        this.controls = null;
        this.tilesRenderer = null;
        this.poiManager = null;
        this.eventManager = null;
        this.compass = null;
    }

    destroy() {
        this._isDestroyed = true;

        annoncerLiberationDuViewer(this);

        this._libererLesGestionnaires();
        this._libererLaSceneEtLeRenderer();
        this._arreterLesMinuteursEtEcouteurs();

        try {
            this._libererLesControlesEtLesScenes();
            this._retirerLesPanneauxDuDom();
            this._reinitialiserLInterface();
            this._oublierLesReferences();

            console.log("🧹 Tegula3D : scène détruite proprement.");
        } catch (e) {
            console.warn("⚠ Erreur durant le destroy() :", e);
        }
    }

    resetEventManager() {
        if (this.eventManager) {
            if (typeof this.eventManager.dispose === "function") {
                this.eventManager.dispose();
            }
            this.eventManager = null;
        }
        this.measureManager = null;
    }

    /**
     * Rend le canevas visible et cliquable, construit la caméra et les
     * contrôles, puis charge le modèle des paramètres. Appelée une fois,
     * par le constructeur.
     */
    demarrer() {
        const canvas = this.renderer?.domElement;
        if (canvas) {
            canvas.style.opacity = "1";
            canvas.style.pointerEvents = "auto";
        }
        this.initRendererAndScene();
        this.loadModel(this.params.ModelPath);
    }

    // ======================================================
    // 🔍 Accesseurs
    // ======================================================
    getScene() { return this.scene; }
    getRenderer() { return this.renderer; }
    getControls() { return this.controls; }
    getCamera() { return this.camera; }
    getMesh() { return this.tilesRenderer; }
    getGeoref() { return this.tilesRenderer?.georefMode; }
    getGroundLevel() { return this.groundLevel; }
    getPivot() {
        if (!this.controls) {
            console.warn("getPivot() appelé avant l'initialisation des contrôles.");
            return new THREE.Vector3(0, 0, 0);
        }
        if (this.controls instanceof ArcballControls) {
            return this.controls.target.clone();
        } else {
            return this.pivot.clone();
        }
    }
    getLights() { return this.lights; }

    /**
     * Change l'opérateur de rendu tonal, à chaud.
     *
     * Banc d'essai pour arbitrer le choix de l'opérateur ; le défaut est posé
     * dans `RendererManager.js`.
     *
     * ⚠️ 'none' IGNORE l'exposition. Three.js n'injecte l'appel à `toneMapping()`
     * dans le fragment shader que si l'opérateur n'est pas NoToneMapping (voir
     * `tonemapping_fragment.glsl.js`), donc `toneMappingExposure` n'est jamais lu
     * dans ce mode. Avec des lumières en intensités physiques élevées, l'image
     * sature.
     *
     * 'neutral' est le Khronos PBR Neutral, conçu pour préserver la teinte des
     * matériaux là où ACES désature les hautes lumières et vire vers le chaud.
     * C'est le candidat le plus défendable pour de la documentation.
     *
     * @param {'aces'|'neutral'|'linear'|'none'} [mode='aces']
     * @param {number|null} [exposure=null] null pour conserver l'exposition courante
     * @returns {boolean}
     */
    setToneMapping(mode = 'aces', exposure = null) {
        if (!this.renderer) return false;

        const MAP = {
            none:    THREE.NoToneMapping,
            linear:  THREE.LinearToneMapping,
            neutral: THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping,
            aces:    THREE.ACESFilmicToneMapping,
        };
        const key = String(mode).toLowerCase();
        this.renderer.toneMapping = MAP[key] ?? THREE.ACESFilmicToneMapping;
        if (exposure !== null && Number.isFinite(+exposure)) {
            this.renderer.toneMappingExposure = +exposure;
        }
        this.toneMappingMode = key;

        // L'opérateur est compilé DANS le fragment shader : changer la valeur du
        // renderer n'invalide pas les programmes déjà construits. Sans forcer la
        // recompilation, l'ancien opérateur resterait actif sur toutes les tuiles
        // déjà chargées et seules les suivantes changeraient d'aspect.
        let count = 0;
        const mark = (m) => { if (m) { m.needsUpdate = true; count++; } };
        this.scene?.traverse(o => {
            if (!o.material) return;
            Array.isArray(o.material) ? o.material.forEach(mark) : mark(o.material);
        });

        console.info(
            `[ToneMapping] ${key} exposure=${this.renderer.toneMappingExposure}` +
            `${key === 'none' ? ' (exposition inopérante dans ce mode)' : ''} ` +
            `— ${count} matériaux recompilés`
        );
        this._exitSuperLowAndWake?.('toneMapping');
        this.requestRender?.();
        return true;
    }
    getPoiManager() { return this.poiManager; }
    getEventManager() { return this.eventManager; }
}

// ======================================================
// 📸 Capture de scène
// ======================================================

// ── Helpers PNG : insertion du chunk pHYs (métadonnées DPI) ──────────────────
function _buildPhysChunk(dpi) {
    const ppm = Math.round(dpi / 0.0254); // pixels per metre (1 inch = 0.0254 m)
    const c = new Uint8Array(21);
    const v = new DataView(c.buffer);
    v.setUint32(0, 9);                                        // longueur des données = 9
    c[4]=0x70; c[5]=0x48; c[6]=0x59; c[7]=0x73;             // type "pHYs"
    v.setUint32(8,  ppm);                                     // X pixels / mètre
    v.setUint32(12, ppm);                                     // Y pixels / mètre
    c[16] = 1;                                                // unité = mètre
    let crc = 0xFFFFFFFF;
    for (let i = 4; i < 17; i++) {
        crc ^= c[i];
        for (let j = 0; j < 8; j++) crc = (crc & 1) ? (0xEDB88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
    v.setUint32(17, (crc ^ 0xFFFFFFFF) >>> 0);
    return c;
}

async function _insertPngDpi(blob, dpi) {
    const buf  = await blob.arrayBuffer();
    const src  = new Uint8Array(buf);
    const phys = _buildPhysChunk(dpi);
    // Insérer pHYs après IHDR : signature PNG (8 o) + chunk IHDR (4+4+13+4 = 25 o) = offset 33
    const INSERT_AT = 33;
    const out = new Uint8Array(src.length + phys.length);
    out.set(src.subarray(0, INSERT_AT));
    out.set(phys, INSERT_AT);
    out.set(src.subarray(INSERT_AT), INSERT_AT + phys.length);
    return new Blob([out], { type: 'image/png' });
}

/**
 * @param {captureWidth}  largeur de capture en px (défaut 3840)
 * @param {captureHeight} hauteur de capture en px (défaut 2160)
 * @param {dpi}           DPI à écrire dans les métadonnées PNG (null = pas de métadonnées)
 */
/**
 * Capture la scène telle qu'elle est vue, hors habillage.
 *
 * ⚠️ Le rendu DOIT reproduire celui de la boucle (RenderLoop.js, section
 * « Rendu principal »), sinon la photo ne montre pas ce que l'utilisateur voit.
 * Une version antérieure se contentait de `renderer.render(scene, camera)` et
 * perdait donc TROIS choses à la fois :
 *   - l'`overrideMaterial`, donc les modes Normales et Relief éclairé ;
 *   - la passe EDL, donc l'Eye Dome Lighting et le comblement des nuages ;
 *   - la passe SSAO.
 * ⚠️ Le PREMIER de ces trois points n'a plus lieu d'être : les modes sont
 * posés sur les tuiles elles-mêmes, la capture les obtient donc sans rien
 * faire. Les deux passes, elles, restent à reproduire.
 * Toute évolution du bloc de rendu de la boucle doit être répercutée ici.
 *
 * @param {object} viewer instance Tegula3D, requise pour connaître les modes actifs
 */
export function captureScene(scene, camera, renderer, mesh, poiManager, container,
                             captureWidth = 3840, captureHeight = 2160, dpi = null,
                             viewer = null) {
    if (!scene || !camera || !renderer || !mesh) {
        console.warn("⚠ Paramètres manquants pour captureScene");
        return;
    }

    const originalSize = new THREE.Vector2();
    renderer.getSize(originalSize);
    const originalPixelRatio = renderer.getPixelRatio();
    const originalAspect = camera.aspect;

    // Masquage : voir `masquerAnnotations`, partagé avec la vignette.
    const restaurerAnnotations = masquerAnnotations(scene, viewer);

    // ⚠️ LE RAPPORT DE LA CAMÉRA SUIT CELUI DE LA CAPTURE, jamais celui de la
    // fenêtre. Le tampon passe au format A3 (1,414) alors que le canevas porte
    // le rapport du viewer (1,76 sur une fenêtre large) : sans ces trois
    // lignes, la projection reste calée sur la fenêtre et l'image sort
    // COMPRIMÉE horizontalement d'un quart, sans la moindre erreur.
    //
    // ⚠️ Elles vivent entre le bloc de masquage et la pose de la taille :
    // une réécriture qui découpe entre deux ancres emporte tout ce qui se
    // trouve entre les deux.
    camera.aspect = captureWidth / captureHeight;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    if (mesh.setCamera && mesh.setResolutionFromRenderer && mesh.update) {
        mesh.setCamera(camera);
        renderer.setSize(captureWidth, captureHeight);
        renderer.setPixelRatio(1);
        mesh.setResolutionFromRenderer(camera, renderer);
        mesh.update();
    }

    // Les cibles de rendu des passes de post-traitement sont dimensionnées sur le
    // canevas : sans ce redimensionnement, l'EDL et le SSAO seraient calculés à
    // la résolution de l'écran puis étirés sur une image de 4960 × 3508.
    // La couche est celle que choisira `rendreAvecPasses`, par la même règle.
    // ⚠️ Le Splat n'est pas redimensionné, et les Rayons X ne sont pas rendus
    // à leur taille d'écran après la photo, contrairement à l'EDL et au SSAO.
    const couche = coucheActive(viewer);
    const xray = couche && couche === viewer?.xrayLayer ? couche : null;
    const edl  = couche && couche === viewer?.edlLayer  ? couche : null;
    const ssao = couche && couche === viewer?.ssaoLayer ? couche : null;
    xray?.setSize?.(captureWidth, captureHeight);
    edl?.setSize?.(captureWidth, captureHeight);
    ssao?.setSize?.(captureWidth, captureHeight);

    requestAnimationFrame(() => {
        if (container) triggerShutterEffect(container);

        // Même enchaînement que la boucle de rendu : voir `rendreAvecPasses`.
        rendreAvecPasses(viewer, scene, camera, renderer);

        renderer.domElement.toBlob(async blob => {
            if (!blob) {
                console.error("❌ Échec de la capture.");
                return;
            }
            const finalBlob = dpi ? await _insertPngDpi(blob, dpi) : blob;
            const url = URL.createObjectURL(finalBlob);
            const a = document.createElement("a");
            a.href = url;
            a.download = dpi ? `tegula_capture_${dpi}dpi.png` : "tegula_capture.png";
            a.click();
            URL.revokeObjectURL(url);
            console.log(`📸 Capture enregistrée${dpi ? ` (${dpi} DPI, ${captureWidth}×${captureHeight} px)` : ''}.`);
        }, 'image/png');

        renderer.setSize(originalSize.x, originalSize.y);
        renderer.setPixelRatio(originalPixelRatio);
        camera.aspect = originalAspect;
        camera.updateProjectionMatrix();
        restaurerAnnotations();

        // Rendre aux passes leur résolution d'écran, sans quoi l'affichage
        // resterait calculé en 17 mégapixels après la photo.
        edl?.setSize?.(originalSize.x, originalSize.y);
        ssao?.setSize?.(originalSize.x, originalSize.y);
        viewer?.requestRender?.();
    });
}

/**
 * Image PNG de la vue courante, à la résolution du canevas, sans dialogue ni
 * téléchargement. Sert la réponse à `tegula.capture` du pont des fenêtres
 * intégrées.
 *
 * Même chemin que la vignette et la photo : annotations masquées (POI, cotes,
 * aides), puis `rendreAvecPasses`, donc EDL, occlusion et modes d'affichage.
 *
 * ⚠️ LE RENDU ET LA LECTURE SE FONT DANS LA MÊME TÂCHE : le moteur est en
 * `preserveDrawingBuffer: false`, et le canevas est vidé dès que l'image est
 * présentée. Lu plus tard, il rendrait une image vide, sans erreur.
 *
 * @param {Tegula3D} viewer  instance du moteur
 * @returns {string|null}  l'image en `data:image/png;base64,…`, ou `null`
 *                         sans moteur prêt
 */
export function capturerVueCourante(viewer) {
    const scene = viewer?.activeScene ?? viewer?.scene;
    const camera = viewer?.camera;
    const renderer = viewer?.renderer;
    if (!scene || !camera || !renderer) return null;

    // 1. Masquer ce qui n'est pas le modèle.
    const restaurer = masquerAnnotations(scene, viewer);

    // 2. Rendre puis lire le canevas, sans rendre la main entre les deux.
    try {
        rendreAvecPasses(viewer, scene, camera, renderer);
        return renderer.domElement.toDataURL('image/png');
    } finally {
        // `finally` : une passe qui lèverait laisserait sinon la scène
        // amputée de ses POI pour le reste de la session.
        restaurer();
        viewer.requestRender?.();
    }
}

/**
 * Attend le raffinement complet des tuiles (errorTarget minimum, files vides)
 * puis déclenche la capture. Affiche la progression dans la popup de messages.
 *
 * @param {Tegula3D}  viewer    - instance du moteur
 * @param {Element} container - conteneur DOM pour l'effet obturateur
 * @param {number}  dpi       - résolution cible (75 / 150 / 300), référence A3 paysage
 */
export async function captureSceneAsync(viewer, container, dpi = 300) {
    if (!viewer) return;

    // Dimensions pixel calculées depuis le DPI sur base A3 paysage (420 × 297 mm)
    const captureWidth  = Math.round(dpi * 420 / 25.4);
    const captureHeight = Math.round(dpi * 297 / 25.4);

    const tr    = viewer.tilesRenderer;
    const etMin = viewer._autoSSE?.min ?? 12;

    // Réveiller le moteur si en veille
    viewer._exitSuperLowAndWake?.("capture");
    viewer.setLowPowerMode?.(false);

    // Forcer le niveau de détail maximum dès maintenant
    if (tr) tr.errorTarget = etMin;

    // Afficher le message de progression (duration=0 → persistant)
    viewer.showMessage(t('msg.ameliorationDetails'), 0);
    const _msgEl = viewer.messagePopup?.getContent?.();

    // Attendre la fin du raffinement
    if (tr) {
        // STARTUP_MS : délai avant de commencer à chercher l'état "terminé",
        // le temps que le moteur recalcule les tuiles manquantes et lance les téléchargements.
        // SETTLE_MS  : durée consécutive d'inactivité requise pour valider la fin du chargement
        //              (évite un faux "terminé" capté entre deux vagues de requêtes).
        const MAX_WAIT_MS = 30_000;
        const STARTUP_MS  = 800;
        const SETTLE_MS   = 800;
        const _start = performance.now();
        let _quietSince = null;

        await new Promise(resolve => {
            const _poll = () => {
                tr.errorTarget = etMin;

                const loading = (tr.stats?.downloading ?? 0) + (tr.stats?.parsing ?? 0);
                const lp      = tr.loadProgress ?? 1;
                const elapsed = performance.now() - _start;

                if (_msgEl) {
                    _msgEl.innerHTML =
                        `Amélioration des détails en cours&nbsp;: ${Math.round(lp * 100)}&nbsp;%`;
                }

                if (elapsed >= MAX_WAIT_MS) { resolve(); return; }

                // Ne valider "terminé" qu'après la phase de démarrage
                if (elapsed >= STARTUP_MS) {
                    if (loading === 0 && lp >= 0.999) {
                        if (_quietSince === null) _quietSince = performance.now();
                        if (performance.now() - _quietSince >= SETTLE_MS) { resolve(); return; }
                    } else {
                        _quietSince = null;
                    }
                }

                setTimeout(_poll, 200);
            };
            setTimeout(_poll, 200);
        });
    }

    // Fermer le message et déclencher la capture
    viewer.hideMessage();
    // `activeScene` et non `getScene()` : c'est elle que dessine la boucle, et
    // les deux diffèrent pendant l'animation du logo.
    captureScene(
        viewer.activeScene ?? viewer.getScene?.(), viewer.getCamera?.(), viewer.getRenderer?.(),
        viewer.getMesh?.(), viewer.getPoiManager?.(), container,
        captureWidth, captureHeight, dpi, viewer
    );
}

function triggerShutterEffect(container) {
    const shutter = document.createElement("div");
    shutter.style.position = "absolute";
    shutter.style.top = 0;
    shutter.style.left = 0;
    shutter.style.width = "100%";
    shutter.style.height = "100%";
    shutter.style.backgroundColor = "#ffffff";
    shutter.style.opacity = "0";
    shutter.style.pointerEvents = "none";
    shutter.style.transition = "opacity 0.2s ease";
    shutter.style.zIndex = 9999;
    container.appendChild(shutter);
    requestAnimationFrame(() => {
        shutter.style.opacity = "0.8";
        setTimeout(() => {
            shutter.style.opacity = "0";
            setTimeout(() => { container.removeChild(shutter); }, 200);
        }, 100);
    });
}

// Repère de build, au raccourci Ctrl+Alt+D.
//
// ⚠️ EN CONSOLE, ET NON DANS UNE FENÊTRE. Les fenêtres natives sont bannies du
// projet, et une fenêtre Tegula ne conviendrait pas davantage ici : ce n'est
// pas de l'interface, c'est une marque destinée au développement, et importer
// un widget d'interface dans le moteur y ferait entrer une dépendance que
// l'architecture en couches écarte.
window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.altKey && e.key === 'd') {
        console.info("Tegula Viewer © Tegula – Build ID: 73829DF9");
    }
});

export { getModelSize } from './shared/Utils.js';
export { ecefToLatLonAlt, enuMatrixFromLatLon, centerOnRealMesh } from "./shared/Utils.js";
export { recenterOnModel } from "./tools/Recenter.js";
