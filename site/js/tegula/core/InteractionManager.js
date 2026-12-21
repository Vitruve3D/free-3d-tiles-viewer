/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaInteractionManager.js – Gestion des interactions 3D (raycasting)
 *  Moteur Tegula3D – Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Gestion des événements souris/clavier/tactile sur le canvas 3D.
 *   - Raycasting sur meshes et nuages de points.
 *   - Recentrage du pivot ; les clics des outils (mesure, points d'intérêt,
 *     calage) sont servis par les gestes que leurs modules inscrivent.
 *   - Zoom dolly au clic molette.
 *   - Orientation caméra vers le Nord (Z-up).
 *
 *  Contenu :
 *  ---------
 *   - class EventManager (extends EventEmitter)
 *
 *  Dépendances :
 *  -------------
 *   - Three.js
 *   - EventEmitter
 *   - ArbitreGestes, GestesDuViewer, ExtensionsInteraction
 *   - shared/Animation.js (via l'animateur du viewer, `tegula3d._animateur`)
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';

/**
 * Part de la distance CONSERVÉE au recentrage de pivot, donc l'inverse d'un
 * zoom. 1,0 = la caméra ne bouge pas du tout.
 */
const FACTEUR_PIVOT = 0.90;
// Double-tap au doigt : part de distance CONSERVÉE, donc un zoom ×2 sur le point
// tapé. Il n'y a ici aucune molette pour corriger, et le geste est rare.
const FACTEUR_DOUBLE_TAP = 0.50;

import EventEmitter from './EventEmitter.js';
import { TegulaPicking } from './Picking.js';
import { ArbitreGestes } from './ArbitreGestes.js';
import { inscrireLesGestesDuViewer } from './GestesDuViewer.js';
import { installerLesExtensionsInteraction } from './ExtensionsInteraction.js';
import { appliquerCurseur } from '../shared/Cursors.js';
import { saisieEnCours } from '../shared/Clavier.js';
import { navigationConfisquee, COUCHE_ANNOTATIONS } from '../shared/Utils.js';

import { t } from '../shared/Traduction.js';
export class EventManager extends EventEmitter {
    constructor(scene, renderer, camera, controls, mesh, poiManager, pivot, compass, tegula3dInstance, messagePopup, toolManager) {
        super();

        if (this.isDestroyed) return;

        this._lastTapTime = 0;
        this._lastTapPos  = null;
        this._tapTol      = 10;
        this._tapDelay    = 350;
        this._activePointers = new Set();

        const poke = () => this.tegula3d?._pokeActivity?.();

        this._onMouseDown    = (e) => { poke(); this.onDocumentMouseDown(e); };
        this._onDoubleClick  = (e) => { poke(); this.onDocumentDoubleClick(e); };
        // Le bouton relâché est diffusé aux consommateurs de gestes : c'est là
        // qu'un module tranche entre un clic et une rotation de caméra.
        this._onMouseUp      = (e) => { poke(); this.gestes?.levee(e); };
        this._onKeyDown      = (e) => { poke(); this.handleKeyDown(e); };
        this._onKeyUp        = (e) => { poke(); this.handleKeyUp(e); };

        // La perte de focus est diffusée aux consommateurs de gestes : la
        // mesure y lève sa pause (voir `tools/mesure/GestesMesure.js`).
        this._onBlur         = ()  => { this.gestes?.perteFocus(); };
        this._onWheel        = ()  => { poke(); };
        this._onToolChange   = (e) => {
            const toolName = e.target.value.trim().toLowerCase();
            console.log("🔀 UI a changé d'outil →", toolName);
            this.toolManager?.setActiveTool(toolName);
        };
        this._onContextMenu  = (e) => e.preventDefault();

        this._creerLesEcouteursTactiles(poke);

        this.tegula3d       = tegula3dInstance;
        this.messagePopup = messagePopup;
        this.scene        = scene;
        this.renderer     = renderer;
        this.camera       = camera;
        this.controls     = controls;
        this.mesh         = mesh;
        this.tilesRenderer = mesh;

        this.getPoiManager = () => this.tegula3d?.getPoiManager?.();
        this.poiManager    = poiManager || this.tegula3d?.getPoiManager?.() || null;
        if (!this.poiManager) console.warn("⚠️ Aucun POIManager reçu au constructeur — tentative de récupération différée.");

        this.pivot    = pivot;
        this.compass  = compass;
        this.raycaster = new THREE.Raycaster();
        // ⚠️⚠️ LA COUCHE DES ANNOTATIONS DOIT ÊTRE ACTIVÉE, sans quoi PLUS AUCUN
        // POINT D'INTÉRÊT NI AUCUNE COTE N'EST CLIQUABLE.
        //
        // `Raycaster` teste les couches , `intersect()` commence par
        // `object.layers.test( raycaster.layers )` , et un `Layers` neuf ne porte
        // que la couche 0. Or `marquerAnnotations` fait `layers.set(2)` sur les
        // POI, les cotes et les repères pour que les Rayons X les rendent à part :
        // ils QUITTENT donc la couche 0, définitivement , rien ne les y ramène en
        // sortant du mode.
        //
        // Signalé à l'usage : « l'interrogation du POI ne
        // fonctionne plus », après un passage en Rayons X. Le défaut est MUET ,
        // `intersectObjects` rend simplement une liste vide, et le viewer
        // journalise « Aucun POI intersecté au clic », ce qui se lit comme un clic
        // à côté.
        //
        // ⚠️ ON N'INVERSE PAS `marquerAnnotations` EN `enable` : l'objet serait
        // alors sur les couches 0 ET 2, donc rendu DEUX FOIS par les Rayons X ,
        // une fois dans la passe du modèle, une fois dans celle des annotations.
        this.raycaster.layers.enable(COUCHE_ANNOTATIONS);
        this.mouse     = new THREE.Vector2();

        // Le picking public (`core/Picking.js`), sur le MÊME raycaster.
        this.picking = new TegulaPicking({
            renderer: this.renderer, camera: this.camera, raycaster: this.raycaster,
            mesh: this.mesh, viewer: this.tegula3d,
        });

        // L'arbitre des gestes (`core/ArbitreGestes.js`) : à qui va un clic
        // gauche ou une touche, dans l'ordre des priorités.
        this.gestes = new ArbitreGestes();
        inscrireLesGestesDuViewer(this);
        this.toolManager = toolManager;

        const el = this.renderer.domElement;
        el.addEventListener("mousedown",    this._onMouseDown);
        el.addEventListener("mouseup",      this._onMouseUp);
        el.addEventListener("dblclick",     this._onDoubleClick);
        el.addEventListener("contextmenu",  this._onContextMenu);
        el.addEventListener("wheel",        this._onWheel, { passive: true });
        el.addEventListener("pointerdown",  this._onPointerDown,   { passive: true });
        el.addEventListener("pointerup",    this._onPointerUp,     { passive: false });
        el.addEventListener("pointercancel", this._onPointerCancel, { passive: true });
        el.addEventListener("pointerleave", this._onPointerCancel,  { passive: true });
        el.addEventListener("pointerout",   this._onPointerCancel,  { passive: true });

        window.addEventListener("keydown", this._onKeyDown);
        window.addEventListener("keyup",   this._onKeyUp);
        window.addEventListener("blur",    this._onBlur);

        const toolElem = document.getElementById("TegulaActiveTool");
        if (toolElem) toolElem.addEventListener("change", this._onToolChange);

        this._installMiddleClickZoom();

        // Ce que les modules ajoutent au gestionnaire (la mesure : son
        // `measureManager` et ses consommateurs de gestes), à ce point précis
        // du constructeur : voir `ExtensionsInteraction.js`.
        installerLesExtensionsInteraction(this);

        this.observeToolChanges();
    }

    /**
     * Écouteurs de pointeur : suivi des doigts, double-tap (zoom sur la matière)
     * et annulation. `poke` réveille la boucle de rendu.
     */
    _creerLesEcouteursTactiles(poke) {
        this._onPointerDown = (e) => {
            poke();
            if (e.pointerType !== 'touch') return;
            this._activePointers.add(e.pointerId);
            if (this._activePointers.size === 1) this._lastTapPos = { x: e.clientX, y: e.clientY };
        };
        this._onPointerUp = (e) => {
            poke();
            if (e.pointerType !== 'touch') return;
            this._activePointers.delete(e.pointerId);
            if (this._activePointers.size > 0) return;
            if (!this._lastTapPos) return;

            const dx = Math.abs(e.clientX - this._lastTapPos.x);
            const dy = Math.abs(e.clientY - this._lastTapPos.y);
            if (dx > this._tapTol || dy > this._tapTol) return;

            const now = performance.now();
            if (now - this._lastTapTime < this._tapDelay) {
                e.preventDefault();
                // ⚠️ AU DOIGT, LE DOUBLE-TAP ZOOME (comme Sketchfab) : sur la
                // matière il s'en rapproche de moitié, sur le fond il recule. Le
                // double-clic souris, lui, ne fait que choisir un pivot (×1,11).
                // Pas de pivot en navigation intérieure (on y tourne sur place).
                if (this.tegula3d?._interiorState !== 'inside') this._recenterPivotAt(e.clientX, e.clientY, FACTEUR_DOUBLE_TAP, true);
                this._lastTapTime = 0;
            } else {
                this._lastTapTime = now;
            }
        };
        this._onPointerCancel = (e) => {
            poke();
            if (e.pointerType !== "touch") return;
            this._activePointers.delete(e.pointerId);
        };
    }

    observeToolChanges() {
        // ⚠️ PLUS DE REPLI BIM ICI. Le gestionnaire de maquettes posait sa
        // PROPRE croix a l ouverture du modele, hors de tout outil, et il
        // fallait la rattraper en repassant a « aucun outil ». Il n en pose
        // pas : l interrogation est un outil comme les
        // autres, et `info` porte deja son curseur.
        const majCurseur = (tool) => appliquerCurseur(
            this.tegula3d?.renderer?.domElement,
            tool,
        );

        // Posé DÈS L'INIT, et pas seulement sur changement. `new Tegula3D` est
        // refait à chaque chargement de modèle, donc le canvas est neuf, alors
        // que `setActiveTool` sort tôt quand l'outil n'a pas bougé : sans cet
        // appel, rouvrir un modèle l'outil déjà actif laisserait le curseur par
        // défaut sur une zone qui attend pourtant une désignation.
        majCurseur(this.toolManager?.getActiveTool?.() || "none");

        // ⚠️ LA REFERENCE EST GARDEE POUR POUVOIR SE DESABONNER. Le
        // `ToolManager` est PARTAGE et survit aux `new Tegula3D`, refaits a chaque
        // chargement de modele ; un abonnement definitif retiendrait, par sa
        // fermeture, cet `EventManager` entier , donc `this.mesh`, le moteur de
        // tuiles, et `this.tegula3d`, le viewer detruit. Un viewer retenu par
        // modele ouvert. `inca.tools.js` 2.0 expose `off()`, qui manquait.
        this._surChangementOutil = (tool) => {
            // Le curseur annonce ce que le clic va faire : point d'interrogation
            // pour consulter, croix pour désigner un point. Voir la table et son
            // raisonnement dans `shared/Cursors.js`.
            majCurseur(tool);

            // Curseur de taille, fin de la mesure en cours : diffusé aux
            // consommateurs de gestes (voir `tools/mesure/GestesMesure.js`).
            this.gestes.outil(tool);
        };
        this.toolManager?.on("toolChange", this._surChangementOutil);
    }

    /**
     * ⚠️⚠️ UNE SEULE RÈGLE POUR LE CURSEUR DE TAILLE, ET ELLE VIT DANS
     * `MeasureManager.updateSliderStateIfNeeded` : **le curseur est actif s'il
     * y a des mesures à redimensionner**, un point c'est tout.
     *
     * Trois écrivains se disputaient ce même widget, avec trois critères
     * différents , celui-ci (« l'outil est distance »), `updateSliderStateIfNeeded`
     * (« il y a des mesures ») et un rappel `onActiveStateChange` posé depuis
     * `Tegula3DWindow.js` (« le gestionnaire est armé »). Le dernier à écrire
     * gagnait, donc l'état affiché dépendait de l'ordre des appels. C'est le
     * patron des listes parallèles que ce dépôt paie régulièrement. Le troisième
     * n'existe pas , voir `MeasureManager.setActive`.
     *
     * ⚠️ ET CE N'EST PAS LE MÊME ÉLÉMENT QUI ÉTAIT VISÉ : celui-ci passait par
     * `document.getElementById`, l'autre par le contenu de la fenêtre. Un seul
     * panneau vivant à la fois les faisait coïncider , par chance.
     *
     * La méthode est conservée : trois appelants la nomment, et son nom dit
     * l'intention. Elle ne décide simplement plus, elle délègue.
     */
    setMeasureSliderEnabled() {
        this.measureManager?.updateSliderStateIfNeeded?.();
    }

    getMouseCoords(event) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.mouse.x =  ((event.clientX - rect.left) / rect.width)  * 2 - 1;
        this.mouse.y = -((event.clientY - rect.top)  / rect.height) * 2 + 1;
    }

    /** Rayon depuis un point de l'écran, voir `TegulaPicking.rayonDepuisEcran`. */
    _getRayFromClientCoords(clientX, clientY) {
        return this.picking.rayonDepuisEcran(clientX, clientY);
    }

    /** Coordonnées écran d'un point du monde, voir `TegulaPicking.ecranDuPoint`. */
    _ecranDuPoint(pointMonde) {
        return this.picking.ecranDuPoint(pointMonde);
    }

    _pickPointCloudAt(ray, clientX, clientY, rect, maxPixelDist = 6) {
        return this.picking.piquerNuage(ray, clientX, clientY, rect, maxPixelDist);
    }

    /** ⚠️ Lit l'état du raycaster partagé, pas `ray` : voir `TegulaPicking.piquerMaillage`. */
    _pickMeshAt(ray) {
        return this.picking.piquerMaillage(ray);
    }

    /**
     * Le point sous un point de l'écran, voir `TegulaPicking.piquerEcran`.
     * `includeBasemap` interroge aussi le fond cartographique, quand son module
     * a inscrit sa source.
     */
    pickAtScreen(clientX, clientY, options = {}) {
        return this.picking.piquerEcran(clientX, clientY, options);
    }

    async onDocumentMouseDown(event) {
        // L'appui est d'abord proposé aux consommateurs de gestes (la mesure :
        // Maj qui rend la main aux contrôles, clic droit qui termine la mesure,
        // clics suspendus après une finalisation) ; vrai arrête tout.
        if (this.gestes.appui(event)) return;

        if (event.button === 2) {
            event.preventDefault();
            return;
        }
        if (event.button !== 0) return;

        this.getMouseCoords(event);
        this.raycaster.setFromCamera(this.mouse, this.camera);

        // La suite , sélection d'une cote, boussole, outils, mesure , est
        // distribuée par l'arbitre : voir `GestesDuViewer.js` et, pour la
        // mesure, `tools/mesure/GestesMesure.js`.
        return this.gestes.clic(event);
    }

    onDocumentDoubleClick(e) {
        // ⚠️⚠️ LE GESTE VAUT AUSSI EN NAVIGATION INTÉRIEURE , NE PAS LE COUPER sans
        // lire ceci.
        //
        // Contre la plainte « en intérieur, le pivot me projette parfois dans
        // un mur », deux leviers existent : le changement d'axe de
        // `_applyPivot`, et une garde qui couperait le geste en intérieur. Le
        // PREMIER règle la plainte, et il la règle PAR CONSTRUCTION : le segment caméra -> point est libre,
        // le point étant la première surface que le rayon rencontre. La garde
        // serait une seconde ceinture, et elle coûterait la fonction entière.
        //
        // ⚠️ « Un pivot n'a de sens que pour une orbite » était le motif écrit,
        // et il est FAUX ICI : en intérieur, `this.controls` est la façade
        // subjective, que `poserControls` repointe , `v.eventManager.controls`
        // en fait partie. Y écrire `target` ne fait pas orbiter, cela ORIENTE
        // la vue sans déplacer la caméra. Le geste y signifie donc « regarde ce
        // détail, et avance-y un peu », ce qui est exactement ce qui manquait à
        // l'usage.
        this._recenterPivotAt(e.clientX, e.clientY);
    }


    /* Le picking sur nuage de points passe par `intersectFast`. */


    _recenterPivotAt(clientX, clientY, facteur = FACTEUR_PIVOT, dezoomSurLeFond = false) {
        // Un outil armé (mesure, point d'intérêt) ou le calage : chaque clic du
        // double-clic y est déjà un pointage, la vue ne doit pas bouger en plus.
        // La pause d'une mesure rend le geste : voir `navigationConfisquee`.
        if (navigationConfisquee(this.tegula3d)) return;
        // includeBasemap : seul geste du moteur autorisé à accrocher le fond
        // cartographique, pour pouvoir pivoter autour d'un point du terrain
        // quand on navigue autour du modèle.
        const hit = this.pickAtScreen(clientX, clientY, { includePoints: true, includeMeshes: true, maxPointPixelDist: 6, preferPointCloud: true, includeBasemap: true });
        if (!hit || !hit.point) {
            // Fond ou ciel : un double-tap recule d'un cran (zoom arrière lissé).
            if (dezoomSurLeFond) this.tegula3d?._navLisse?.zoomer?.(1 / 1.8, clientX, clientY);
            return;
        }
        this._applyPivot(hit.point, facteur);
    }

    /** Arrête l'animation de pivot en cours (sans rien terminer : la vue reste où elle est). */
    _arreterPivot() {
        if (this._pivotTweens) { this._pivotTweens.forEach(tw => tw?.kill?.()); this._pivotTweens = null; }
        this._retirerEcouteGestePivot();
    }

    /** Le premier geste de l'utilisateur (appui, molette) reprend la main sur l'animation. */
    _ecouterGestePivot() {
        this._retirerEcouteGestePivot();
        const el = this.renderer?.domElement;
        if (!el) return;
        this._gestePivot = () => this._arreterPivot();
        el.addEventListener('pointerdown', this._gestePivot, { capture: true, passive: true });
        el.addEventListener('wheel', this._gestePivot, { capture: true, passive: true });
        this._gestePivotEl = el;
    }

    _retirerEcouteGestePivot() {
        const el = this._gestePivotEl;
        if (el && this._gestePivot) {
            el.removeEventListener('pointerdown', this._gestePivot, { capture: true });
            el.removeEventListener('wheel', this._gestePivot, { capture: true });
        }
        this._gestePivot = null; this._gestePivotEl = null;
    }

    /**
     * Pose la sphère orange du pivot (créée au besoin) et lance la boucle qui
     * la garde à taille constante à l'écran.
     * @returns {Function} `updatePivotMarkerScale`, à rappeler à chaque image
     */
    _poserLeMarqueurDePivot(point) {
        if (!this._pivotMarker) {
            this._pivotMarker = new THREE.Mesh(
                new THREE.SphereGeometry(1, 18, 18),
                new THREE.MeshBasicMaterial({ color: 0xffc97a, transparent: true, opacity: 1 })
            );
            // ⚠️ UN `Mesh` NU : aucune règle ne le rattrape, il se marque donc
            // explicitement. Sans cela le mode « Rayons X » l'accumulerait avec
            // le modèle et il ressortirait translucide.
            this._pivotMarker.userData.annotation = true;
            this.scene.add(this._pivotMarker);
        }
        this._pivotMarker.position.copy(point);
        this._pivotMarker.material.opacity = 0;
        this._pivotMarker.visible = true;

        // Taille CONSTANTE à l'écran : l'échelle se recalcule à chaque image tant
        // que la sphère est visible, y compris quand l'utilisateur zoome après
        // l'animation (sinon elle grossissait en s'approchant).
        const updatePivotMarkerScale = () => {
            if (!this._pivotMarker) return;
            const { clientHeight: h } = this.renderer.domElement;
            const distance = this._pivotMarker.position.distanceTo(this.camera.position);
            const vFOV = THREE.MathUtils.degToRad(this.camera.fov);
            const pixelsPerUnit = h / (2 * Math.tan(vFOV / 2) * distance);
            const worldSize = (THREE.MathUtils.clamp(80, 50, 110) / pixelsPerUnit) * (1 / 20);
            this._pivotMarker.scale.setScalar(worldSize);
        };
        updatePivotMarkerScale();
        this._majEchelleMarqueur = updatePivotMarkerScale;
        if (!this._boucleMarqueur) {
            this._boucleMarqueur = true;
            const boucle = () => {
                if (!this._pivotMarker?.visible) { this._boucleMarqueur = false; return; }
                this._majEchelleMarqueur?.();
                requestAnimationFrame(boucle);
            };
            requestAnimationFrame(boucle);
        }
        return updatePivotMarkerScale;
    }

    /**
     * Anime la caméra vers le pivot.
     * La vue tourne selon un angle (slerp de la direction de visée), la caméra
     * avance en ligne droite.
     */
    _animerLePivot({ point, startTarget, startCam, viewDir, distToPoint, endCam, endDist, endTarget, angleDeg, updatePivotMarkerScale }) {
        // ⚠️ LA VUE TOURNE SELON UN ANGLE, pas selon la position de la cible.
        // Interpoler la cible en ligne droite concentrait presque toute la
        // rotation en fin d'animation quand elle était loin du point cliqué
        // (4 % de l'angle à 25 % du temps, 80 % dans le dernier quart). On
        // interpole donc la DIRECTION de visée (slerp) et la distance à la cible
        // séparément ; la caméra, elle, avance en ligne droite.
        // ⚠️ LE DÉPART EST LA VISÉE RÉELLE DE LA CAMÉRA, pas la direction vers
        // `controls.target`. Après une translation (clic droit), la cible n'est
        // pas toujours remise sur l'axe de visée (c'est le cas d'ArcballControls) :
        // partir de la cible faisait démarrer l'animation depuis l'ANCIEN pivot,
        // avec un saut de la vue à la première image.
        const dirDepart  = viewDir.clone();
        const projete = startTarget.clone().sub(startCam).dot(viewDir);
        const distDepart = projete > 1e-6 ? projete : distToPoint;
        const dirFin = point.clone().sub(endCam).normalize();
        const qPleine = new THREE.Quaternion().setFromUnitVectors(dirDepart, dirFin);
        const qId = new THREE.Quaternion();
        const qT = new THREE.Quaternion();
        const dirT = new THREE.Vector3();
        const poser = (e) => {
            this.camera.position.lerpVectors(startCam, endCam, e);
            qT.copy(qId).slerp(qPleine, e);
            dirT.copy(dirDepart).applyQuaternion(qT);
            const dist = distDepart + (endDist - distDepart) * e;
            this.controls.target.copy(this.camera.position).addScaledVector(dirT, dist);
            this.controls.update();
            updatePivotMarkerScale();
        };

        const animateur = this.tegula3d._animateur;
        const matiere = this._pivotMarker.material;

        // Trois animations : apparition du marqueur (opacité 0 → 1), vol de la
        // caméra, puis disparition différée (1 → 0). `_arreterPivot` les tue
        // ensemble au premier geste de l'utilisateur.
        this._pivotTweens = [
            animateur.animer({
                duree: 0.2, ease: "power1.out",
                onUpdate: (e) => { matiere.opacity = e; },
            }),
            animateur.animer({
                duree: THREE.MathUtils.clamp(0.6 + angleDeg / 90 * 0.75, 0.6, 1.35),
                ease: "sine.inOut",
                onUpdate: poser,
                onComplete: () => {
                    this.controls.target.copy(endTarget);
                    this.camera.position.copy(endCam);
                    this.controls.update();
                    updatePivotMarkerScale();
                    this._pivotTweens = null;
                    this._retirerEcouteGestePivot();
                },
            }),
            animateur.animer({
                delai: 2.0, duree: 0.6, ease: "power2.inOut",
                onUpdate: (e) => { matiere.opacity = 1 - e; },
                onComplete: () => { this._pivotMarker.visible = false; },
            }),
        ];
        this._ecouterGestePivot();
    }

    _applyPivot(point, facteur = FACTEUR_PIVOT) {
        if (!point || !this.controls?.target) return;

        this.pivot.copy(point);

        // Une animation de pivot précédente est ARRÊTÉE là où elle en est : deux
        // animations se disputaient sinon la même cible et la même position. Le
        // zoom lissé en attente est vidé pour la même raison, son reste
        // s'appliquerait sinon autour de la NOUVELLE cible, en fin de course.
        this._arreterPivot();
        const nl = this.tegula3d?._navLisse;
        if (nl?.etat) nl.etat.restant = 0;

        const startTarget = this.controls.target.clone();
        const startCam    = this.camera.position.clone();

        const viewDir = new THREE.Vector3();
        this.camera.getWorldDirection(viewDir).normalize();

        const distToPoint = startCam.distanceTo(point);
        if (distToPoint === 0) return;

        // ⚠️ CE FACTEUR EST LA PART DE DISTANCE CONSERVÉE, donc l'inverse d'un
        // zoom : 0,30 rapprochait la caméra à 30 % du point, soit un bond de
        // ×3,3 à chaque double-clic. C'est beaucoup trop pour un geste dont
        // l'objet est de CHOISIR UN PIVOT, pas de s'approcher : on perdait le
        // cadrage, et il fallait reculer à la molette après chaque recentrage.
        //
        // 0,90 laisse un rapprochement de ×1,11, juste assez pour que le geste
        // s'accuse , un déplacement nul se lirait comme un clic manqué.
        //
        // Angle à parcourir pour amener le point au centre : il règle la durée
        // et la part de rapprochement. Un point déjà proche du centre ne demande
        // ni longue animation ni zoom marqué (au moins 40 % du rapprochement
        // reste, pour que le geste s'accuse).
        const angleDeg = THREE.MathUtils.radToDeg(
            viewDir.angleTo(point.clone().sub(startCam).normalize()));
        const part = THREE.MathUtils.clamp(angleDeg / 20, 0.4, 1);
        const endDist  = Math.max(distToPoint * (1 - (1 - facteur) * part), 0.01);
        const endTarget = point.clone();
        // ⚠️⚠️ ON SE DÉPLACE SUR L'AXE CAMÉRA -> POINT, JAMAIS SUR L'AXE DE VISÉE.
        //
        // `point - viewDir × endDist` posait la caméra de façon que le point
        // cliqué passe au CENTRE de l'écran : un double-clic sur le bord lui
        // imposait donc une TRANSLATION LATÉRALE de plusieurs mètres, dont rien
        // ne garantissait que le chemin fût libre. C'est ce qui projetait dans
        // un mur , signalé à l'usage.
        //
        // Le segment caméra -> point, lui, est libre PAR CONSTRUCTION : le point
        // est la première surface que le rayon de `pickAtScreen` rencontre. On
        // ne peut donc rien traverser en s'en approchant.
        //
        // ⚠️ LA VUE PIVOTE ENSUITE VERS LE POINT, et c'est voulu :
        // `OrbitControls.update()` fait `lookAt(target)`. C'est le sens même du
        // geste , « je choisis CE point comme centre » , et c'est sans danger,
        // une rotation ne traverse rien.
        const versCam = startCam.clone().sub(point);
        const d = versCam.length();
        const endCam = d > 1e-6
            ? point.clone().addScaledVector(versCam.divideScalar(d), endDist)
            : point.clone().addScaledVector(viewDir, -endDist);

        const updatePivotMarkerScale = this._poserLeMarqueurDePivot(point);

        this._animerLePivot({ point, startTarget, startCam, viewDir, distToPoint, endCam, endDist, endTarget, angleDeg, updatePivotMarkerScale });

        this.emit("pivotChanged", point);
        this.tegula3d?.showMessage?.(t('msg.pivotRecentre'), 1000);
    }

    _unlockPivotIfOccluded(distanceAhead = 2.0) {
        if (!this.controls || !this.mesh?.group) return;
        const dir = new THREE.Vector3().copy(this.controls.target).sub(this.camera.position);
        const distTarget = dir.length();
        if (distTarget < 0.01) return;
        dir.normalize();

        /* ⚠️ `pickAtScreen` ET NON UN RAYON CONSTRUIT À LA MAIN. Sur un nuage,
           le raycaster brut accroche n'importe quel point à moins d'un mètre du
           rayon , son seuil par défaut , et déclarait donc le pivot occulté
           alors que rien ne le masque, ce qui le téléportait devant la caméra
           sans raison visible.

           La cible est, par construction, le point que la caméra regarde : sa
           projection à l'écran désigne exactement ce rayon. */
        const ecran = this._ecranDuPoint(this.controls.target);
        let hit;
        if (ecran) {
            hit = this.pickAtScreen(ecran.clientX, ecran.clientY, {
                includePoints: true, includeMeshes: true,
                maxPointPixelDist: 6, includeBasemap: false,
            });
        } else {
            // Cible derrière la caméra : on retombe sur le seul chemin qui
            // n'ait pas ce défaut, quitte à ignorer les nuages.
            //
            // ⚠️ `_pickMeshAt` LIT `this.raycaster`, il n'emploie pas l'argument
            // qu'on lui passe : il faut donc l'armer avant. Écrit d'abord en une
            // expression qui ne marchait que par accident , `Raycaster.set` ne
            // retourne rien, et c'est le `||` qui rattrapait.
            this.raycaster.set(this.camera.position, dir);
            hit = this._pickMeshAt(this.raycaster.ray);
        }

        if (hit && hit.t < distTarget - 0.05) {
            console.log("⚙️ Pivot occlus — recalage automatique devant la caméra");
            const newTarget = new THREE.Vector3()
                .copy(this.camera.position)
                .add(this.camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(distanceAhead));
            this.controls.target.copy(newTarget);
            this.controls.update();
        }
    }

    handleKeyDown(event) {
        // ⚠️ Aucun module n'entre dans cette garde : la mesure n'est chargée que
        // si la formule y donne droit, et les raccourcis de navigation (H, R,
        // O, dont le bouton « Traverser ») valent pour tout visiteur.
        if (!this.toolManager || !this.controls) return;
        if (this.isDestroyed) return;
        if (!event?.key) return;

        // Pendant une saisie, aucun raccourci.
        if (saisieEnCours()) return;

        // Pivot et recentrage (`GestesDuViewer.js`), puis ce que les modules
        // inscrivent.
        this.gestes.touche(event);
    }

    handleKeyUp(event) {
        // Une touche relâchée est d'abord proposée aux consommateurs de gestes
        // (la mesure : Espace lève sa pause).
        if (this.gestes.relache(event)) return;
        event.preventDefault();
    }

    _installMiddleClickZoom() {
        const dom      = this.renderer?.domElement;
        const controls = this.controls;
        if (!dom || !controls) return;

        const TARGET_SCALE = 1.8;
        const DURATION_MS  = 400;
        const easeOutQuad  = t => t * (2 - t);
        let animating      = false;

        const smoothDollyIn = () => {
            if (animating || !controls.enabled) return;

            // ⚠️ `controls.dollyIn()` A ÉTÉ ESSAYÉ ET ZOOMAIT À L'ENVERS. Son nom
            // promet un zoom avant, mais son argument est le MULTIPLICATEUR DU
            // RAYON : `_dollyIn(s)` fait `_scale *= s`, puis `update()` fait
            // `radius *= _scale`. Une valeur supérieure à 1 ÉLOIGNE donc la
            // caméra, et nous passions 1,8.
            //
            // ⚠️ ET LE DÉFAUT NE SE VOYAIT QUE SUR `local` ET `global`, ce qui a
            // rendu le symptôme déroutant : `ArcballControls`, qui pilote les
            // objets isolés, n'a pas de `dollyIn`, donc ce mode tombait déjà
            // dans le chemin correct. Un mode sur trois fonctionnait.
            //
            // Une seule voie désormais, pour les trois modes : on interpole la
            // POSITION entre deux valeurs absolues et l'on réconcilie les
            // contrôles à chaque image. `OrbitControls.update()` relit
            // `object.position` en tête, donc il honore un déplacement fait à la
            // main, et il le borne au passage par `minDistance`. C'est le patron
            // de `loadCameraFromPOI`, fluide de longue date.
            const cam    = this.camera;
            const target = controls.target;
            if (!target) return;

            const startPos = cam.position.clone();
            const dist     = startPos.distanceTo(target);
            if (dist <= 0) return;

            // La distance finale doit valoir `dist / TARGET_SCALE` : on avance
            // donc de la fraction qui manque.
            const dir    = target.clone().sub(startPos).normalize();
            const endPos = startPos.clone()
                .addScaledVector(dir, dist * (1 - 1 / TARGET_SCALE));

            animating = true;
            const start = performance.now();

            const frame = () => {
                const t = Math.min((performance.now() - start) / DURATION_MS, 1);
                // ⚠️ TOUJOURS DEPUIS `startPos`, jamais depuis la position
                // courante : interpoler une valeur depuis elle-même rend la
                // trajectoire dépendante de la cadence d'affichage. Même piège
                // que celui corrigé sur le double-clic de la boussole.
                cam.position.lerpVectors(startPos, endPos, easeOutQuad(t));
                controls.update();
                if (t < 1) requestAnimationFrame(frame);
                else animating = false;
            };
            requestAnimationFrame(frame);
        };

        const onMiddleMouseDown = (event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            event.stopPropagation();
            // `&nav=nira` : le clic alimente la cible du zoom lissé, la même que
            // la molette. `_navLisse` n'existe qu'APRÈS le chargement du modèle,
            // donc on le lit au clic et non à l'installation. S'il refuse
            // (navigation intérieure), l'animation d'origine reprend la main.
            if (this.tegula3d?._navLisse?.zoomer(TARGET_SCALE, event.clientX, event.clientY)) return;
            smoothDollyIn();
        };

        dom.addEventListener("mousedown", onMiddleMouseDown, { passive: false });
        this._detachMiddleClickZoom = () => dom.removeEventListener("mousedown", onMiddleMouseDown);
    }

    reorientCameraNorthZ() {
        const { ellipsoid, group: tilesGroup } = this.mesh;
        const center   = this.controls.target.clone();
        const distance = this.camera.position.distanceTo(center);

        const localMatrix = new THREE.Matrix4().copy(tilesGroup.matrixWorld).invert();
        const localTarget = center.clone().applyMatrix4(localMatrix);
        const cart        = {};
        ellipsoid.getPositionToCartographic(localTarget, cart);

        // `getRotationMatrixFromAzElRoll` est dépréciée depuis 3d-tiles-renderer
        // 0.4.27. `getOrientedEastNorthUpFrame` est son équivalent non déprécié,
        // documenté comme tel. Deux écarts à ne pas manquer en migrant :
        //   - elle prend une HAUTEUR en 3ᵉ argument, absente de l'ancienne ;
        //   - elle ne remet PAS la translation à zéro, ce que faisait l'ancienne.
        // Cette translation vaut l'ordre du rayon terrestre : la laisser serait un
        // piège pour qui lirait cette matrice comme une simple rotation.
        const enuMatrix = new THREE.Matrix4();
        ellipsoid.getOrientedEastNorthUpFrame(cart.lat, cart.lon, 0, 0, 0, 0, enuMatrix);
        enuMatrix.setPosition(0, 0, 0);
        enuMatrix.premultiply(tilesGroup.matrixWorld);

        // Direction du nord en espace monde.
        //
        // `transformDirection` n'utilise que la partie rotation 3×3 de la matrice.
        // C'est INDISPENSABLE ici : `applyMatrix4` traiterait le vecteur comme un
        // POINT et lui ajouterait la translation, qui vaut dans cette matrice de
        // l'ordre du rayon terrestre (elle contient le passage ECEF → repère local).
        // L'ancien code faisait exactement cela pour calculer la direction de visée,
        // et ne s'en tirait que par accident : la translation normalisée valait à peu
        // près (0, 0, -1), c'est-à-dire la réponse cherchée, à 1e-6 près.
        const cameraUp = new THREE.Vector3(0, 0, 1);
        const north    = new THREE.Vector3(0, 1, 0).transformDirection(enuMatrix).normalize();

        // Épsilon anti-singularité. À la verticale EXACTE, l'écart caméra-cible est
        // colinéaire à `up` : l'azimut n'est plus défini, OrbitControls le remet à
        // zéro et `Matrix4.lookAt` perturbe arbitrairement le roulis pour sortir du
        // cas dégénéré. D'où un saut de cap sur la dernière image. On s'arrête donc
        // 0,6° avant le zénith — moins d'un pixel de décalage sur un modèle vu en
        // entier, mais tout reste défini. `MIN_POLAR` vaut 0, rien ne le rattrape.
        const ZENITH_EPS = 0.6 * Math.PI / 180;
        const endPos = center.clone()
            .addScaledVector(cameraUp, distance * Math.cos(ZENITH_EPS))
            .addScaledVector(north,   -distance * Math.sin(ZENITH_EPS));

        // Base caméra. Three.js regarde selon son -Z local, donc l'axe Z de la base
        // est l'ARRIÈRE de la caméra, ici le haut géographique. Le haut de l'écran
        // doit être le nord, la droite l'est.
        //
        // L'ancienne base était DÉGÉNÉRÉE : elle croisait `up` avec une direction de
        // visée qui valait -`up`, donc un produit vectoriel nul, puis en dérivait un
        // second tout aussi nul. `makeBasis` recevait deux colonnes à zéro et le
        // quaternion cible n'avait aucun sens — seule la réconciliation par
        // OrbitControls produisait quelque chose à l'écran, d'où le manque de fluidité.
        const zAxis = new THREE.Vector3().subVectors(endPos, center).normalize();
        const xAxis = new THREE.Vector3().crossVectors(north, zAxis).normalize();
        const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

        const finalMatrix  = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
        const targetQuat   = new THREE.Quaternion().setFromRotationMatrix(finalMatrix);
        const startQuat    = this.camera.quaternion.clone();

        if (startQuat.dot(targetQuat) < 0) { targetQuat.x *= -1; targetQuat.y *= -1; targetQuat.z *= -1; targetQuat.w *= -1; }

        const startPos    = this.camera.position.clone();
        const startTarget = this.controls.target.clone();
        const workingQuat = new THREE.Quaternion();

        // `up` posé UNE FOIS avant l'animation, jamais interpolé.
        //
        // L'ancienne version faisait `up.lerpVectors(this.camera.up, cameraUp, t)`,
        // c'est-à-dire une interpolation depuis SA PROPRE valeur de la frame
        // précédente : le résultat dépendait du nombre de frames écoulées, donc de
        // la cadence de rendu. Même trajectoire demandée, chemin différent selon la
        // machine. C'est aussi ce que fait l'animation des POI, qui est fluide.
        this.camera.up.copy(cameraUp);

        // Les entrées sont neutralisées pour que l'utilisateur ne lutte pas contre
        // l'animation, mais ATTENTION : `enabled` ne gouverne que les gestionnaires
        // d'événements. `OrbitControls.update()` s'exécute quoi qu'il arrive, et la
        // boucle de rendu l'appelle à chaque frame.
        this.controls.enabled = false;

        this.tegula3d._animateur.animer({
            duree: 1.2, ease: "power2.inOut",
            onUpdate: (t) => {
                this.camera.position.lerpVectors(startPos, endPos, t);
                workingQuat.copy(startQuat).slerp(targetQuat, t);
                this.camera.quaternion.copy(workingQuat);
                this.controls.target.lerpVectors(startTarget, center, t);
                this.camera.updateMatrixWorld(true);
                // RÉCONCILIATION À CHAQUE FRAME — c'est la correction du saccadement.
                // Sans cet appel, la boucle de rendu appelait `controls.update()`
                // juste après ce onUpdate, et celui-ci recalculait position et
                // orientation depuis sa représentation sphérique, écrasant ce que
                // l'animation venait de poser. Les deux se disputaient la caméra à chaque
                // image. En réconciliant ici, l'appel suivant de la boucle devient
                // sans effet. Même schéma que POIManager.loadCameraFromPOI, fluide.
                this.controls.update();
            },
            onComplete: () => {
                this.camera.position.copy(endPos);
                this.camera.quaternion.copy(targetQuat);
                this.camera.up.copy(cameraUp);
                this.controls.target.copy(center);
                this.camera.updateMatrixWorld(true);
                this.controls.enabled = true;
                this.controls.update();
            }
        });
    }

    setMeasureToolActive(state) { this.measureManager.setActive(state); }

    dispose() {
        this.measureManager?.dispose?.();

        const el = this.renderer?.domElement;
        if (el) {
            el.removeEventListener("pointermove",   this._onPointerMove);
            el.removeEventListener("mousedown",     this._onMouseDown);
            el.removeEventListener("mouseup",       this._onMouseUp);
            el.removeEventListener("dblclick",      this._onDoubleClick);
            el.removeEventListener("pointerdown",   this._onPointerDown);
            el.removeEventListener("pointerup",     this._onPointerUp);
            el.removeEventListener("pointercancel", this._onPointerCancel);
            el.removeEventListener("pointerleave",  this._onPointerCancel);
            el.removeEventListener("pointerout",    this._onPointerCancel);
            el.removeEventListener("contextmenu",   this._onContextMenu);
            // ⚠️ `wheel` etait pose au constructeur et jamais retire : il retenait
            // le gestionnaire (donc le viewer) par le canevas, qu'un ecouteur
            // vivant garde accessible apres destroy().
            el.removeEventListener("wheel",         this._onWheel);
        }

        window.removeEventListener("keydown", this._onKeyDown);
        window.removeEventListener("keyup",   this._onKeyUp);
        window.removeEventListener("blur",    this._onBlur);

        this._detachMiddleClickZoom?.();

        const toolElem = document.getElementById("TegulaActiveTool");
        if (toolElem) toolElem.removeEventListener("change", this._onToolChange);

        // Le seul ecouteur que `dispose` ne savait pas retirer , et c'etait
        // celui qui retenait tout le reste. Voir `observeToolChanges`.
        if (this._surChangementOutil) {
            this.toolManager?.off?.("toolChange", this._surChangementOutil);
            this._surChangementOutil = null;
        }

        this.removeAllListeners();
        this._activePointers.clear();
        this._lastTapPos = null;
        this.isDestroyed = true;

        this.scene    = null;
        this.renderer = null;
        this.camera   = null;
        this.controls = null;
        this.tilesRenderer = null;
        this.poiManager    = null;
        this.measureManager = null;

        console.debug("🧹 EventManager disposed");
    }
}
