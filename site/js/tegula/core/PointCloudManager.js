/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PointCloudManager.js – Gestion des nuages de points denses
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Application des matériaux spécifiques aux nuages de points (PointsMaterial
 *     avec éclairage Lambert factice et rendu circulaire par point).
 *   - Proxy THREE.Points pour les tiles chargées comme Mesh sans index.
 *   - Choix des points visés (picking en espace écran, normale locale) :
 *     exposé ici, calculé dans `PickingNuage.js`.
 *   - Désactivation des fonctionnalités incompatibles (Hillshade,
 *     SSAO, ombres) lors du chargement d'un nuage de points.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaPointCloudManager
 *       • applyMaterial(mesh)
 *       • setPointSize(size)
 *       • _materiauPoints()       — LE materiau, partage par toutes les tuiles
 *       • dispose()
 *       • setDecimation(level)   — budget d'affichage par setDrawRange
 *       • _probeOrder(geom)      — garde : l'ordre du buffer est-il brassé ?
 *       • pick, intersectFast, normaleLocale : délégations vers
 *         `PickingNuage.js` (choix des points visés, fonctions pures)
 *       • disableIncompatibleFeatures()
 *
 *  Dépendances :
 *  -------------
 *   - Three.js
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { espacementMedian, MIN_POINTS_MESURABLES } from '../shared/EspacementPoints.js';
import {
    isPointCloudTile, positionsDeLObjet, ATTR_POSITION_INSTANCE,
    TAILLE_POINT_MIN_PX, TAILLE_POINT_MAX_PX, RAPPORT_TAILLE_DEFAUT,
    RAPPORT_TAILLE_MIN, RAPPORT_TAILLE_MAX, TAILLE_AUTO,
} from '../shared/Utils.js';
// ⚠️ SOURCE UNIQUE, PAS UNE RECOPIE : `resteDuTravail` compte `currJobs` ET
// `items.length`, et distingue ce comptage de `travauxEnCours`. Les confondre a
// déjà coûté un chargement ralenti , voir « Huit gardes morts du chargement ».
import { resteDuTravail } from '../shared/FilesTuiles.js';
import { profilTactile } from '../shared/ReglagesEssai.js';
import { COUCHE_OCCLUSION } from '../tools/Occlusion.js';
import { majUniformesTuile, majTaillesTuiles, mandatairesDeLaTuile, brancherTailleParTuile } from './TailleParTuile.js';
import { ajusterMateriauPoints } from './AjusteursPoints.js';
import { choisirPointVise, intersectionRapide, normaleLocale as normaleLocaleDuPoint } from './PickingNuage.js';


/**
 * Le rapport visé entre la taille d'un point et l'espacement mesuré.
 *
 * ⚠️ CALIBRÉ PAR MESURE, sur 804 tuiles d'« Arbanats » et 1 062 de « Coirac » :
 * en deçà de 0,9 la surface se troue, au-delà de 3 elle vire aux pastilles.
 * 1,5 est le milieu de cette fenêtre, et c'est le rapport auquel Arbanats
 * s'affichait déjà correctement , 2,2 mesuré, jugé bon à l'œil.
 */
/**
 * Préréglage de finesse par défaut des nuages , « Équilibré » (`errorTarget` 15).
 *
 * ⚠️ IL EST ICI ET NON DANS L'INTERFACE : c'est `_tuneQueuesForPointCloud` qui
 * l'applique, à la détection du type, bien avant que le panneau existe. Le
 * panneau le LIT pour se placer, il ne le décide pas.
 *
 * ⚠️⚠️ IL DOIT CORRESPONDRE À UNE ENTRÉE DE `PRESETS` (`UIManager.js`).
 * Sinon le curseur du panneau ne se place sur rien et l'interface annonce un
 * état qui n'existe pas. Les trois valeurs sont 20 / 15 / 8.
 */
export const PRESET_DEFAUT_NUAGE = 15;

// ⚠️ SOURCE UNIQUE : le défaut vit dans `shared/ReglagesNuage.js`, avec les bornes
// du curseur qui le porte. Deux valeurs finiraient par diverger.
const FACTEUR_TAILLE_ESPACEMENT = RAPPORT_TAILLE_DEFAUT;

export class TegulaPointCloudManager {

    constructor(viewer) {
        this.v          = viewer;
        this._pointSize = 0.08;
        // Calibration automatique de la taille sur la densité réelle du
        // nuage , voir `calibrerTaille()`.
        this._tailleImposee      = false;
        this._tailleCalibree     = false;
        this._derniereCalibration = 0;

        // ⚠️⚠️ LE CURSEUR RÈGLE UN RAPPORT, PLUS UNE LONGUEUR.
        //
        // La densité d'un relevé n'est pas la même partout. Mesuré sur « Église
        // d'Arbanats », même modèle, même session : l'espacement des points
        // AFFICHÉS vaut 0,072 m depuis la vue extérieure et 0,018 m depuis la
        // nef, soit un facteur QUATRE. Une taille en mètres, calibrée une fois
        // à la révélation, est donc quatre fois trop grosse dès qu'on entre.
        //
        // Le réglage porte donc sur « combien d'espacements fait un disque »,
        // grandeur qui décide réellement de la couverture, et la taille en
        // mètres s'en déduit à chaque arrêt de caméra. Le réglage manuel est
        // intégralement conservé , il change simplement d'unité.
        this._rapportTaille = FACTEUR_TAILLE_ESPACEMENT;
        // Une taille en mètres restituée depuis `light_settings`, en attente de
        // conversion en rapport , voir `_convertirTailleHeritee`.
        this._tailleHeritee = null;
        // L'espacement d'une tuile est une CONSTANTE : elle ne bouge pas, ses
        // points ne changent pas, sa matrice non plus. Mesuré une fois, jamais
        // recalculé , c'est ce qui rend l'agrégat gratuit (0,1 ms mesuré sur
        // 482 tuiles, contre 22 ms pour la mesure directe).
        this._cacheEspacement = new WeakMap();
        this._dernierAjustement = 0;
        this._espacementFrustum = 0;

        // Taille PAR TUILE , voir `_majTaillesTuiles`. L'espacement propre de
        // chaque tuile, et l'étalonnage « erreur géométrique / espacement ».
        this._espPropre    = new WeakMap();
        this._mandataires  = new WeakMap();
        this._etalonGE     = [];
        this._kGE          = null;
        this._tailleTuileBranchee = false;
        this._derniereMajTuiles   = 0;
        this._minuteurTuiles      = null;

        // ⚠️⚠️ UN SEUL MATÉRIAU POUR TOUTES LES TUILES DU NUAGE.
        // Voir `_materiauPoints()`. Libéré par `dispose()`, appelé depuis
        // `Tegula3D.destroy()`.
        this._materiauPartage = null;
        this._minuteurRecalibration = null;

        // Budget d'affichage (voir la section « Décimation » plus bas).
        this._decimation     = 1;
        this._orderVerdict   = null;   // null | 'brasse' | 'spatial'
        this._orderSamples   = [];

        this.v.on('modelTypeDetected', ({ type }) => {
            if (type === 'pointCloud') {
                this.disableIncompatibleFeatures();
                this._tuneQueuesForPointCloud();
            }
            // Nouveau modèle : le verdict d'ordre et la décimation ne sont plus valides.
            // ⚠️ ET LA CALIBRATION NON PLUS : un chapiteau et une église
            // n'ont pas la même densité, à trois ordres de grandeur près.
            this._tailleImposee       = false;
            this._tailleCalibree      = false;
            this._derniereCalibration = 0;
            this._decimation   = 1;
            this._orderVerdict = null;
            this._orderSamples = [];
            // ⚠️ L'ÉTALONNAGE EST PROPRE AU MODÈLE : le rapport « erreur
            // géométrique / espacement » vaut 4,7 sur Saint-Émilion et autre
            // chose ailleurs, selon le producteur et la calibration.
            this._etalonGE = [];
            this._kGE      = null;
            // ⚠️ Un modèle peut arriver pendant qu'une recalibration attend son
            // silence : le minuteur viserait alors le nuage suivant.
            this._annulerRecalibration();
        });
    }

    // =========================================================================
    //  Recalibration de la taille après un changement de FINESSE DE DÉTAIL
    // =========================================================================
    //
    // ⚠️⚠️ LE PRÉRÉGLAGE CHANGE L'ESPACEMENT, PAS LA TAILLE , et sans cela il ne
    // pouvait pas tenir sa promesse. La calibration est FIGÉE dès que le modèle
    // est visible, à raison : une taille qui bouge pendant qu'on manipule fait
    // respirer le modèle, 103 % d'amplitude mesurée. Mais elle reste alors calée
    // sur l'espacement du niveau affiché À CET INSTANT. Mesuré sur « Moulin de
    // Musset », vue d'ouverture : passer à « Précision » divise l'espacement par
    // six , 0,588 px à « Rapide » contre 0,096 px , sans que le disque
    // rétrécisse, et les points ajoutés se cachent sous leurs voisins.
    //
    // ⚠️ CE N'EST PAS LA RÉVISION CONTINUE QU'ON A RETIRÉE. Celle-ci suivait les
    // tuiles visibles, donc la caméra : la taille changeait pendant un simple
    // geste. Ici on ne recalibre que sur un geste DÉLIBÉRÉ et PONCTUEL de
    // l'utilisateur, jamais sur un mouvement de vue.
    //
    // ⚠️⚠️ ET ON ATTEND LE SILENCE DES FILES, sinon on mesure l'ANCIEN niveau :
    // au moment du clic, les tuiles visibles sont encore celles d'avant. C'est
    // aussi pourquoi le gel n'est levé qu'à l'instant du calcul , `calibrerTaille`
    // le repose aussitôt, donc une seule passe, pas une série.

    /** Arrête l'attente en cours, s'il y en a une. */
    _annulerRecalibration() {
        if (this._minuteurRecalibration) {
            clearTimeout(this._minuteurRecalibration);
            this._minuteurRecalibration = null;
        }
    }

    /**
     * Demande UNE recalibration, dès que les tuiles du nouveau niveau sont là.
     * Sans effet si l'utilisateur a posé la taille à la main : un réglage
     * explicite l'emporte, c'est déjà la règle de `setPointSize`.
     */
    demanderRecalibration() {
        if (this._tailleImposee || !TAILLE_AUTO) return;
        this._annulerRecalibration();
        const depart = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const tour = () => {
            this._minuteurRecalibration = null;
            const tr = this.v?.tilesRenderer;
            if (!tr || this.v?._isDestroyed) return;
            const maintenant = (typeof performance !== 'undefined' ? performance.now() : Date.now());
            // ⚠️ GARDE-FOU DE 20 s, et il n'est pas facultatif : sur un très gros
            // nuage les files peuvent ne jamais se taire complètement, et un
            // minuteur qui se replanifie sans fin retiendrait le gestionnaire
            // pour toute la session.
            if (resteDuTravail(tr) > 0 && (maintenant - depart) < 20000) {
                this._minuteurRecalibration = setTimeout(tour, 400);
                return;
            }
            // ⚠️ RELU ICI : l'utilisateur a pu toucher le curseur de taille
            // pendant l'attente, et sa valeur doit alors l'emporter.
            if (this._tailleImposee) return;
            this._tailleCalibree      = false;
            this._derniereCalibration = 0;
            this.calibrerTaille();
        };
        this._minuteurRecalibration = setTimeout(tour, 400);
    }

    // =========================================================================
    // Matériaux
    // =========================================================================

    /**
     * Applique un matériau points au mesh/objet donné.
     * Si l'objet n'est pas un THREE.Points natif (tile chargée comme Mesh sans
     * index), un proxy THREE.Points est créé et le mesh original est masqué.
     * Appelé depuis TegulaMaterialManager.updateTileMaterial().
     */
    applyMaterial(mesh) {
        // ── Moteur unifié : quads instanciés ─────────────────────────────────
        //
        // ⚠️ UN SEUL POINT DE CHOIX, et il est ici. WGSL n'a pas de
        // `gl_PointSize` : sous ce moteur, un `THREE.Points` se dessine à UN
        // pixel par point, quoi qu'on règle. Voir `PointsTSL.js`.
        //
        // ⚠️ LA PRÉSENCE DE LA FABRIQUE FAIT FOI, pas `isWebGPURenderer` : elle
        // n'est déposée que par `creerRendererWebGPU`, donc elle prouve à la
        // fois le moteur ET le chargement effectif du lot à nœuds. Tester le
        // drapeau seul ferait prendre ce chemin si le module échouait à charger,
        // et le nuage disparaîtrait au lieu de retomber sur l'ancien rendu.
        if (this.v.renderer?.__tegulaPointsTSL && this.v.renderer?.__tegulaPointsGeom) {
            return this._appliquerQuads(mesh);
        }

        let pts = mesh;

        if (!mesh.isPoints) {
            if (!mesh.userData.pointsProxy) {
                pts = new THREE.Points(mesh.geometry, null);
                // ⚠️ MÊME CORRECTIF QUE `_appliquerQuads` : copier `matrix` ne
                // sert à rien tant que `matrixAutoUpdate` reste vrai, la matrice
                // étant alors recalculée depuis un `position`/`quaternion`/
                // `scale` restés à l'identité. Défaut latent ici , ce mandataire
                // n'est créé que pour une tuile qui n'est pas déjà un
                // `THREE.Points`, ce qui n'arrive sur aucun de nos nuages , mais
                // il a coûté cher sur le chemin des quads, où il est systématique.
                mesh.updateMatrix();
                pts.matrixAutoUpdate = false;
                pts.matrix.copy(mesh.matrix);
                pts.castShadow    = false;
                pts.receiveShadow = false;
                pts.userData._isPointProxy = true;
                if (mesh.parent) mesh.parent.add(pts);
                mesh.visible = false;
                mesh.userData.pointsProxy = pts;
            }
            pts = mesh.userData.pointsProxy;
        }

        // Marqueur de porteur de nuage, seul repère qui survivra au passage aux
        // quads instanciés de la migration WebGPU (voir isPointCloudTile).
        pts.userData.isPointCloud = true;

        // Fallback couleur blanche si aucun attribut color
        const g = pts.geometry;
        if (!g.getAttribute('color')) {
            const count = g.getAttribute('position').count;
            const white = new Float32Array(count * 3);
            white.fill(1.0);
            g.setAttribute('color', new THREE.BufferAttribute(white, 3));
        }

        // ⚠️ AUCUN `needsUpdate` ICI. Le matériau est partagé et déjà compilé :
        // le marquer à chaque tuile ferait recompiler son programme en rafale
        // pendant tout le chargement, et reconstruire son pipeline sous le
        // moteur unifié. Le seul `needsUpdate` légitime est à la création.
        pts.material = this._materiauPoints();

        // Décimation : sonder l'ordre des points sur les premières tuiles, puis
        // faire hériter à cette tuile le niveau courant.
        this._probeOrder(g);
        if (this._decimation > 1) this._applyDrawRange(g, this._decimation);
    }

    /**
     * Le pendant de `applyMaterial` sous le moteur unifié : la tuile est rendue
     * par un `Mesh` de QUADS INSTANCIÉS, un par point.
     *
     * ⚠️ UN `Mesh`, ET NON UN `Sprite`, malgré ce que suggère la documentation
     * de `PointsNodeMaterial`. Deux raisons, l'une de performance et l'autre de
     * correction , voir l'en-tête de `PointsTSL.js` : un `Sprite` n'accepte
     * pas de géométrie, donc pas d'attributs d'instance, et surtout
     * `masquerAnnotations` masque tout `isSprite`, ce qui viderait la capture
     * d'écran et la vignette d'un nuage.
     *
     * ⚠️ L'OBJET D'ORIGINE EST MASQUÉ, JAMAIS RETIRÉ. Il appartient au
     * `TilesRenderer`, qui le libère dans `disposeTile` ; le retirer de son
     * parent lui ferait perdre la trace de sa géométrie et de son matériau.
     */
    _appliquerQuads(mesh) {
        // ⚠️⚠️ JAMAIS UN PROXY DE PROXY. Le mandataire est ajouté au parent du
        // maillage d'origine, donc il entre dans la scène de la tuile , et
        // `updateTileMaterial` la parcourt. Sans cette garde, il serait pris
        // pour une tuile de nuage à son tour, et l'on bâtirait une géométrie
        // instanciée sur les QUATRE COINS DU QUAD : un nuage de quatre points,
        // sans la moindre erreur.
        //
        // Le chemin WebGL n'a pas ce défaut par chance : `applyMaterial` sur un
        // `THREE.Points` ne recrée rien, il repose seulement le matériau.
        if (mesh.userData._isQuadsProxy) return;

        const creerMat  = this.v.renderer.__tegulaPointsTSL;
        const creerGeom = this.v.renderer.__tegulaPointsGeom;

        // Repli de couleur : posé sur la géométrie SOURCE, donc avant de bâtir
        // l'attribut d'instance qui la référence.
        const src = mesh.geometry;
        if (src && !src.getAttribute('color')) {
            const n = src.getAttribute('position')?.count ?? 0;
            if (n) {
                const blanc = new Float32Array(n * 3);
                blanc.fill(1.0);
                src.setAttribute('color', new THREE.BufferAttribute(blanc, 3));
            }
        }

        let quads = mesh.userData.quadsProxy;
        if (!quads) {
            const geom = creerGeom(src);
            if (!geom) return;
            // Le matériau d'un modèle à champs scalaires lit un attribut que
            // chaque tuile doit porter.
            this.v.scalaires?.preparerTuile(geom);
            if (!this._materiauPartage) {
                this._materiauPartage = creerMat(this._pointSize, this.v.renderer, true,
                    undefined, { scalaires: this.v.scalaires?.affichage });
                // ⚠️ Un mode a pu être allumé avant la première tuile : les
                // ajusteurs des modules posent leur état sur le matériau neuf.
                ajusterMateriauPoints(this.v, this._materiauPartage);
            }
            quads = new THREE.Mesh(geom, this._materiauPartage);
            // ⚠️⚠️ ENFANT DU MAILLAGE D'ORIGINE, ET NON SON FRÈRE.
            //
            // Le frère semblait naturel , c'est ce que fait le chemin WebGL ,
            // mais il exige un parent, et une tuile `.pnts` N'EN A PAS : le
            // `PNTSLoader` rend un `THREE.Points` qui EST la racine de la scène
            // de la tuile. `mesh.parent` vaut donc `null`, le mandataire n'était
            // jamais ajouté, et le nuage restait entièrement invisible.
            //
            // Mesuré sur « arbanats_eglise » : 691 tuiles visibles
            // pour le moteur de tuiles, ZÉRO objet porteur de points dans la
            // scène. Aucune erreur , l'écran montrait simplement le vide, et
            // `zzz`, dont les tuiles sont des GLB donc pourvues d'un parent,
            // fonctionnait parfaitement. Un seul chemin évite cette asymétrie.
            //
            // ⚠️ EN ENFANT, LA MATRICE DE LA TUILE EST HÉRITÉE : celle du
            // mandataire reste l'identité. C'est décisif sur nos nuages, où
            // cette matrice porte la DÉQUANTIFICATION , les positions arrivent
            // en `Int16` normalisé, donc dans [−1, 1] (`KHR_mesh_quantization`),
            // et c'est elle qui leur rend leur échelle et leur place. En frère
            // avec `matrixAutoUpdate` laissé à vrai, elle était perdue et le
            // nuage s'écrasait dans un cube de deux unités , mesuré exactement
            // 2,00 × 2,00 × 2,00 sur un modèle de 1,90 × 0,90 × 0,87 m. L'image
            // restait plausible, simplement déformée.
            quads.castShadow = false;
            quads.receiveShadow = false;
            // ⚠️ AUCUN CULLING PAR THREE : le `TilesRenderer` pose déjà
            // `frustumCulled = false` sur toutes les tuiles
            // (`autoDisableRendererCulling`, vrai par défaut), et la sphère
            // englobante d'un quad unité n'aurait aucun sens ici.
            quads.frustumCulled = false;
            // ⚠️⚠️ LE RAYCAST DE THREE EST NEUTRALISÉ, et ce n'est pas une
            // économie : `Mesh.raycast` testerait les DEUX TRIANGLES DU QUAD
            // UNITÉ, à l'origine de la tuile. Il rendrait donc un point
            // parfaitement faux, à quelques centimètres de l'origine, sans rien
            // signaler , et c'est exactement ce que lit le détecteur
            // intérieur/extérieur (`intersectObject(group, true)`). Le picking
            // juste passe par `intersectFast`, en espace écran.
            quads.raycast = () => {};
            quads.userData._isQuadsProxy = true;
            quads.userData.isPointCloud = true;
            // Visible de la passe de l'élagage par occlusion (`tools/Occlusion.js`),
            // qui ne rend que cette couche. Posé ICI et non à `load-model` : le
            // mandataire peut naître après l'écouteur du module.
            quads.layers.enable(COUCHE_OCCLUSION);
            mesh.add(quads);

            // ⚠️⚠️ `material.visible`, ET SURTOUT PAS `mesh.visible = false`.
            // Un objet masqué masque TOUTE sa descendance : le mandataire
            // disparaîtrait avec son porteur. `material.visible = false` ne
            // retire que CET objet de la liste de rendu , c'est ce qui vaut
            // déjà aux hitboxes de mesure d'échapper aux modes d'affichage.
            //
            // ⚠️ Le matériau d'origine appartient à la tuile , chaque tuile a
            // le sien, posé par son chargeur , donc l'éteindre n'atteint aucune
            // autre. Le nôtre, lui, est partagé : on n'y touche jamais ici.
            if (mesh.material && !Array.isArray(mesh.material)) mesh.material.visible = false;
            else if (Array.isArray(mesh.material)) mesh.material.forEach(m => { if (m) m.visible = false; });

            // ⚠️⚠️ LES DEUX CHEMINS DOIVENT APPELER CECI, et l'oublier ici ne se
            // voit PAS : `applyMaterial` sort tôt vers cette branche sous le
            // moteur unifié, donc `_materiauPoints()` n'y est jamais atteinte.
            // Posées là-bas seules, l'échelle du canevas et la calibration de
            // taille ne s'appliquaient qu'à WebGL , silencieusement.
            this._majEchellePoints();
            this.calibrerTaille();
            mesh.userData.quadsProxy = quads;
        }

        quads.userData.isPointCloud = true;
        this._probeOrder(src);
        if (this._decimation > 1) this._applyDrawRange(quads.geometry, this._decimation);
    }

    // =========================================================================
    // Décimation par budget de points
    // =========================================================================
    //
    // Levier de débit d'affichage indépendant du LOD. `errorTarget` décide quelles
    // TUILES se chargent ; en raffinement ADD, une fois chargées elles s'affichent
    // toutes, donc le coût GPU d'un nuage stabilisé est figé. Réduire la plage de
    // dessin donne un second levier, instantané et réversible, sans réseau ni
    // déchargement.
    //
    // Choix de conception : `setDrawRange(0, count/N)` plutôt qu'un rejet
    // `gl_VertexID % N` dans le vertex shader (l'approche de giro3D). Trois raisons :
    //   - aucun shader touché, donc aucune dette pour la migration WebGPU ;
    //   - les points écartés ne sont ni lus ni invoqués, là où un `discard`
    //     paie encore la lecture de sommet ;
    //   - WGSL n'ayant PAS de `gl_PointSize`, nos deux matériaux de nuages sont
    //     déjà à réécrire en Q1 2027 : ne rien y ajouter.
    //
    // Condition de validité, VÉRIFIÉE À L'EXÉCUTION et non supposée : prendre les
    // N premiers points n'échantillonne uniformément que si l'ordre du buffer est
    // brassé. Mesuré sur le catalogue :
    //   Mago (.glb)      distance entre points consécutifs / entre points au hasard
    //                    = 1,000 ; les 10 % premiers couvrent 99 % du volume
    //                    -> brassé (Mago fait 7 passes de « Point Cloud Shuffling »)
    //   py3dtiles (.pnts) = 0,408 ; les 10 % premiers couvrent 8 à 80 % du volume,
    //                    centroïde décalé de 8 à 33 % de la diagonale
    //                    -> ORDRE SPATIAL, la décimation découperait une sous-région
    // D'où `_probeOrder` : on refait la mesure sur les premières tuiles du modèle
    // chargé. Un producteur non brassé désactive la décimation de lui-même, sans
    // liste de producteurs à maintenir.

    /** Niveau courant : 1 = tous les points, N = un point sur N. */
    get decimation() { return this._decimation; }

    /**
     * Applique un niveau de décimation à toutes les tuiles chargées.
     * Sans effet si l'ordre des points du modèle n'est pas brassé.
     * @param {number} level entier ≥ 1
     * @returns {number} le niveau réellement appliqué
     */
    setDecimation(level) {
        const wanted = Math.max(1, Math.round(level) || 1);
        // Tant que le verdict est inconnu on ne décime pas : mieux vaut une frame
        // lente qu'un modèle tronqué.
        const allowed = this._orderVerdict === 'brasse' ? wanted : 1;
        if (allowed === this._decimation) return this._decimation;
        this._decimation = allowed;

        const root = this.v.tilesRenderer?.group || this.v.scene;
        if (root) root.traverse(child => {
            if (isPointCloudTile(child) && child.geometry) this._applyDrawRange(child.geometry, allowed);
        });
        return this._decimation;
    }

    /**
     * `setDrawRange` ne touche ni la bounding sphere ni notre picking
     * (`intersectFast` lit `posAttr.count`), donc le culling de frustum et la
     * sélection restent calculés sur la totalité des points. Voulu : on ne veut
     * pas qu'un réglage d'affichage change la géométrie sélectionnable.
     */
    _applyDrawRange(geom, level) {
        // ⚠️⚠️ SUR DES QUADS INSTANCIÉS, `setDrawRange` NE DÉCIME PLUS RIEN.
        //
        // `RenderObject.getDrawParameters` (three r184, sa ligne 571) tire le
        // nombre d'instances de `geometry.instanceCount`, et n'applique
        // `drawRange` qu'aux SOMMETS , ici les quatre coins du quad. Le laisser
        // tel quel aurait donc découpé le quad au lieu d'éclaircir le nuage, et
        // le seul symptôme aurait été des points en triangles.
        const inst = geom.getAttribute(ATTR_POSITION_INSTANCE);
        if (inst) {
            const n = inst.count;
            if (!n) return;
            geom.instanceCount = level <= 1 ? n : Math.max(1, Math.ceil(n / level));
            return;
        }

        const count = geom.getAttribute('position')?.count ?? 0;
        if (!count) return;
        geom.setDrawRange(0, level <= 1 ? count : Math.max(1, Math.ceil(count / level)));
    }

    /**
     * Mesure l'ordre du buffer sur les 3 premières tuiles du modèle : distance
     * moyenne entre points consécutifs, rapportée à la distance moyenne entre
     * points tirés au hasard. Proche de 1 = brassé, nettement sous 1 = spatial.
     *
     * Coût : ~1 500 distances par tuile sondée, une seule fois par modèle.
     * Tirage déterministe (générateur congruentiel) pour que deux sessions
     * concluent pareil sur le même modèle.
     */
    _probeOrder(geom) {
        const NB_TUILES_SONDEES = 3;
        const SEUIL_BRASSE      = 0.85;

        if (this._orderVerdict || this._orderSamples.length >= NB_TUILES_SONDEES) return;

        const pos = geom.getAttribute('position');
        if (!pos || pos.count < 512) return;   // trop peu de points pour conclure

        const n = pos.count;
        const m = Math.min(n - 1, 1500);
        const pas = Math.max(1, Math.floor((n - 1) / m));

        const d2 = (i, j) => {
            const dx = pos.getX(i) - pos.getX(j);
            const dy = pos.getY(i) - pos.getY(j);
            const dz = pos.getZ(i) - pos.getZ(j);
            return Math.sqrt(dx * dx + dy * dy + dz * dz);
        };

        let consecutif = 0, aleatoire = 0, k = 0;
        let graine = 1013904223;                      // LCG : reproductible
        const suivant = () => {
            graine = (graine * 1664525 + 1013904223) >>> 0;
            return graine % n;
        };
        for (let i = 0; i + 1 < n && k < m; i += pas, k++) {
            consecutif += d2(i, i + 1);
            aleatoire  += d2(suivant(), suivant());
        }
        if (!k || aleatoire === 0) return;

        this._orderSamples.push((consecutif / k) / (aleatoire / k));

        if (this._orderSamples.length < NB_TUILES_SONDEES) return;

        const moyenne = this._orderSamples.reduce((a, b) => a + b, 0) / this._orderSamples.length;
        this._orderVerdict = moyenne > SEUIL_BRASSE ? 'brasse' : 'spatial';
        console.info(
            `[PointCloud] ordre du buffer : ${this._orderVerdict} (ratio ${moyenne.toFixed(3)}) ` +
            `-> décimation ${this._orderVerdict === 'brasse' ? 'disponible' : 'désactivée'}`
        );
    }

    /**
     * Le matériau de points du modèle courant , UN SEUL, partagé par toutes ses
     * tuiles.
     *
     * ⚠️⚠️ IL EN ÉTAIT CRÉÉ UN PAR TUILE, soit 4 215 sur « zzz » et 64 594 sur
     * « test-e57 ». Rien ne le justifiait : ce matériau ne porte aucun état
     * propre à une tuile , sa taille de point et sa direction de lumière valent
     * pour la scène entière, et `setPointSize` les repose d'ailleurs sur toutes
     * les tuiles à la fois.
     *
     * ⚠️ ET ILS FUYAIENT. `disposeTile` ne libère que les matériaux collectés
     * dans `tile.engineData.materials`, or cette liste est bâtie AVANT
     * l'événement `load-model` , c'est-à-dire avant que `applyMaterial` ne
     * remplace le matériau. Le nôtre n'y a donc jamais figuré, et pas un seul
     * n'était disposé de la session entière.
     *
     * ⚠️⚠️ SOUS LE MOTEUR UNIFIÉ, LE COÛT CHANGE DE NATURE. Le
     * `WebGLRenderer` classique indexe son cache de programmes par empreinte du
     * source : N matériaux identiques y partagent un programme, et le surcoût
     * se limite aux objets. Un `NodeMaterial` fait construire un graphe et
     * compiler un PIPELINE par instance , c'est le défaut déjà mesuré sur le
     * cadran de l'ombrage, 76 ms par mouvement de curseur ramenés à 0,5 ms par
     * un matériau partagé. À 64 594 tuiles, la bascule WebGPU l'aurait payé au
     * prix fort.
     */
    _materiauPoints() {
        if (!this._materiauPartage) {
            this._materiauPartage = this._createPointsMaterial();
            ajusterMateriauPoints(this.v, this._materiauPartage);
            this._materiauPartage.needsUpdate = true;
        }
        // La taille est un réglage d'interface : elle a pu changer avant que la
        // première tuile n'arrive.
        if (this._materiauPartage.size !== this._pointSize) {
            this._materiauPartage.size = this._pointSize;
        }
        this._majEchellePoints();
        // ⚠️ APPELÉE ICI, ET C'EST DÉLIBÉRÉ : ce point est traversé par CHAQUE
        // tuile qui arrive, donc la calibration suit naturellement le
        // raffinement , plus on s'approche, plus les tuiles sont fines, plus la
        // taille descend. Sa cadence de deux secondes en fait le coût.
        this.calibrerTaille();
        return this._materiauPartage;
    }

    /**
     * ========================================================================
     *  ⚠️⚠️ LA TAILLE SE DÉDUIT DE LA DENSITÉ, ELLE NE SE DEVINE PAS
     * ========================================================================
     *
     * Une taille fixe en mètres ne peut pas servir deux relevés dont les
     * espacements diffèrent d'un facteur mille. Mesuré à la vue
     * d'ouverture, sur toutes les tuiles chargées :
     *
     *  | modèle                | espacement médian | taille posée | rapport |
     *  |-----------------------|-------------------|--------------|---------|
     *  | Chapiteaux de Coirac  | **1 mm**          | 80 mm        | **56**  |
     *  | Église d'Arbanats     | 36 mm             | 80 mm        | 2,2     |
     *
     * Le premier s'affiche en pastilles, le second correctement. C'est la
     * limite déjà consignée , « une taille de point fixe en mètres ne peut pas
     * servir les deux échelles » , et le cas s'est présenté.
     *
     * On vise donc un rapport constant entre la taille et l'espacement mesuré.
     * À 1,5 la surface se couvre sans que les points se noient les uns dans les
     * autres.
     *
     * ⚠️ ET ELLE SE RÉVISE EN CONTINU, ce qui répond à la question posée à
     * l'usage , « sont-ils proportionnels à l'échelle ? ». En s'approchant, le
     * raffinement ajoute des tuiles plus fines : la médiane des espacements
     * affichés descend, donc la taille descend avec elle. C'est précisément le
     * « quand je m'approche les points sont beaucoup trop gros » qui disparaît.
     *
     * ⚠️ TROIS GARDES CONTRE L'OSCILLATION, et les trois sont nécessaires : une
     * cadence de deux secondes, un seuil de 25 % d'écart en deçà duquel on ne
     * bouge pas, et un lissage à parts égales. Sans eux la taille changerait à
     * chaque tuile qui arrive, ce qui se lit comme un clignotement.
     *
     * ⚠️ AUCUN FACTEUR D'ÉCHANTILLONNAGE. Le piège est déjà consigné pour
     * `sonde_pixels` : corriger un espacement mesuré sur un sous-ensemble par
     * `n_total / n_échantillon` ne vaut que si l'échantillon est UNIFORME, et
     * rien ne le garantit. On indexe donc TOUS les points retenus dans une
     * grille de hachage ; seuls les points INTERROGÉS sont tirés, et leur plus
     * proche voisin est cherché parmi tous.
     *
     * `&taille_auto=0` rétablit exactement le comportement d'avant.
     */
    calibrerTaille() {
        // ⚠️ UNE TAILLE HÉRITÉE EST RESPECTÉE TELLE QUELLE jusqu'à la
        // révélation : c'est l'aspect que le propriétaire a enregistré, et le
        // remplacer par une mesure faite sur des tuiles grossières le
        // trahirait. Elle devient un rapport au premier arrêt de caméra.
        if (this._tailleImposee || this._tailleCalibree || !TAILLE_AUTO) return;
        if (this._tailleHeritee != null) return;
        const t = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        if (t - this._derniereCalibration < 2000) return;
        this._derniereCalibration = t;

        // ⚠️⚠️ UN SEUL CHEMIN DE MESURE, `espacementDuFrustum` : deux fonctions
        // qui répondent à la même question finissent toujours par diverger, et
        // celle-ci s'appuie en plus sur le cache, donc elle ne repaie jamais
        // deux fois la même tuile.
        //
        // ⚠️ LE BUDGET EST GÉNÉREUX TANT QUE LE VOILE EST LÀ : rien ne se voit
        // derrière lui, et c'est ce qui fait converger la valeur avant la
        // révélation. Une fois le modèle visible, on revient au budget d'arrêt.
        const esp = this.espacementDuFrustum(this.v?._logoHidden === true ? 8 : 25);
        if (!(esp > 0)) return;
        this._espacementFrustum = esp;
        this._convertirTailleHeritee(esp);
        this.v?.emit?.('nuageEspacement', { espacement: esp, rapport: this._rapportTaille });

        // ⚠️⚠️ ON FIGE DÈS QUE LE MODÈLE EST VISIBLE, ET C'EST LE CŒUR DU
        // CORRECTIF. La calibration mesure les tuiles VISIBLES : une rotation
        // change lesquelles le sont, donc la médiane change, donc la taille
        // changeait sous les yeux. Signalé à l'usage , « la taille des points
        // varie quand je manipule le modèle » , et mesuré sur « Moulin de
        // Musset » : 0,042 à 0,086 m au fil d'une séance, soit une amplitude de
        // 103 %. Le modèle RESPIRAIT.
        //
        // ⚠️ LE RAISONNEMENT QUI L'AVAIT VOULUE CONTINUE ÉTAIT JUSTE ET LE
        // RÉSULTAT MAUVAIS : « en s'approchant, les tuiles sont plus fines, donc
        // la taille doit descendre ». C'est vrai, et cela ne vaut pas qu'une
        // grandeur visible bouge pendant qu'on manipule. Le besoin d'origine ,
        // « quand je m'approche les points sont trop gros » , est de toute façon
        // couvert par le PLANCHER EN PIXELS, qui évite d'avoir à grossir les
        // points pour voir un modèle de loin.
        //
        // Les calibrations d'AVANT la révélation, elles, sont conservées : elles
        // ont lieu derrière le voile, où rien ne se voit, et c'est ce qui fait
        // converger la valeur.
        if (this.v?._logoHidden === true) this._tailleCalibree = true;

        // ⚠️ LE RAPPORT DE L'UTILISATEUR, PAS LA CONSTANTE : sans cela un
        // réglage manuel serait effacé par la première tuile qui arrive.
        const cible  = esp * this._rapportTaille;
        const actuel = this._pointSize;
        if (!(actuel > 0) || Math.abs(cible - actuel) / actuel < 0.25) return;

        // ⚠️⚠️ ON VISE LA CIBLE DIRECTEMENT, SANS LISSAGE, et un lissage à parts
        // égales a été écrit puis retiré le jour même : la calibration n'avance
        // qu'à l'arrivée d'une TUILE, donc elle s'arrête net quand les files se
        // taisent. De 0,08 m vers 0,0015 il faut six divisions par deux ; le
        // chargement se terminait avant, et la taille restait à mi-chemin ,
        // mesuré 4,1 px au lieu de 1,5 sur « Coirac ».
        //
        // Le seuil de 25 % et la cadence de deux secondes suffisent contre le
        // tremblement : ce qu'il fallait amortir, c'est la FRÉQUENCE des
        // changements, pas leur amplitude.
        this.setPointSize(cible, { auto: true });
        this.v?.emit?.('nuageTailleAuto', {
            taille: cible, espacement: esp, rapport: this._rapportTaille,
        });
    }

    // ⚠️ IL N'Y A QU'UN CHEMIN DE MESURE, `espacementDuFrustum` : deux
    // implémentations de la même mesure finissent par diverger, et celle-ci
    // s'appuie sur le cache, donc elle ne repaie jamais deux fois la même
    // tuile.
    //
    // ⚠️ ELLE LIT `visibleTiles` ET NON LES `o.visible` DU GRAPHE : sous le
    // moteur unifié une tuile compte DEUX objets (le porteur et son
    // mandataire de quads, tous deux visibles).


    /** L'espacement médian d'UNE tuile, en mètres (0 s'il n'est pas mesurable). */
    _espacementTuile(obj, attr) {
        obj.updateWorldMatrix(true, false);
        return espacementMedian(attr, obj.matrixWorld.elements);
    }

    /**
     * L'objet porteur de points d'une tuile, et son attribut de positions.
     *
     * ⚠️ SOUS LE MOTEUR UNIFIÉ UNE TUILE EST DEUX OBJETS , le porteur
     * `THREE.Points` et son mandataire de quads, qui en est l'enfant. Les deux
     * sont `visible` (le porteur n'est éteint que par `material.visible`), donc
     * un parcours naïf les compte tous les deux. On s'arrête au premier : ils
     * portent les mêmes points.
     */
    _objetDeLaTuile(tuile) {
        const sc = tuile?.engineData?.scene;
        if (!sc) return null;
        let trouve = null;
        sc.traverse(o => {
            if (trouve) return;
            if (!isPointCloudTile(o)) return;
            const a = positionsDeLObjet(o);
            if (a && a.count >= MIN_POINTS_MESURABLES) trouve = { obj: o, attr: a };
        });
        return trouve;
    }

    /**
     * =========================================================================
     *  L'espacement entre points de ce qui est AFFICHÉ, en mètres
     * =========================================================================
     *
     * Agrégat sur les tuiles du frustum. Trois choses le rendent abordable :
     *
     *  - **le frustum est gratuit** : `tilesRenderer.visibleTiles` est un Set
     *    que la bibliothèque tient à jour, et `traversal.visible` exige
     *    `traversal.inFrustum`. Il n'y a rien à calculer pour l'obtenir ;
     *  - **l'espacement d'une tuile est une constante**, donc mémorisable. Une
     *    fois le cache chaud, l'agrégat coûte 0,1 ms sur 482 tuiles , mesuré ,
     *    contre 22 ms pour la mesure directe de huit tuiles ;
     *  - **l'amorçage est borné** par un budget en millisecondes. Les tuiles
     *    non encore mesurées le seront aux passes suivantes.
     *
     * ⚠️⚠️ LE BUDGET SE DÉPENSE À L'ARRÊT DE LA CAMÉRA, et c'est ce qui le rend
     * gratuit PERCEPTIVEMENT : une image à 24 ms au lieu de 16 ne se voit pas
     * quand rien ne bouge à l'écran. Le dépenser pendant un geste serait une
     * saccade.
     *
     * ⚠️ ON NE SOUS-ÉCHANTILLONNE PAS pour aller plus vite. Mesuré : à 600
     * points lus par tuile au lieu de 4 000, l'espacement rendu passe de 0,018
     * à 0,031 m, soit +72 % , moins de points dans la même boîte, plus proche
     * voisin plus loin.
     *
     * ⚠️ LE PREMIER QUARTILE :
     * le terme en mètres ne décide de la taille que là où le plancher en pixels
     * ne mord pas, c'est-à-dire de très près, sur les tuiles les plus FINES.
     *
     * @param {number} budgetMs    temps accordé à l'amorçage du cache
     * @param {number} maxMesures  taille de l'échantillon de tuiles
     * @returns {number} espacement en mètres, ou 0 si trop peu de tuiles
     */
    espacementDuFrustum(budgetMs = 8, maxMesures = 48) {
        const tr = this.v?.tilesRenderer;
        const set = tr?.visibleTiles;
        if (!set || set.size === 0) return 0;

        // ⚠️⚠️ ON NE MESURE PAS TOUT LE FRUSTUM : à environ 1 ms la tuile et des
        // centaines de tuiles, le budget se dépenserait à chaque passe sans
        // aboutir. Un quartile n'a pas besoin de la population entière, il a
        // besoin d'un échantillon REPRÉSENTATIF.
        //
        // ⚠️ ET LE PAS EST RÉGULIER, JAMAIS LES PREMIÈRES. `visibleTiles` est
        // ordonné par insertion, donc ses premières entrées sont les tuiles
        // devenues visibles en premier , les plus grossières. Les prendre
        // seules surestimerait l'espacement, c'est le piège déjà payé sur
        // `sonde_espacement`, qui annonçait 2 cm là où le vrai était 11.
        const tuiles = Array.from(set);
        const pas = Math.max(1, Math.floor(tuiles.length / maxMesures));

        const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        const vals = [];
        let restantes = 0;
        for (let i = 0; i < tuiles.length; i += pas) {
            const tuile = tuiles[i];
            const connu = this._cacheEspacement.get(tuile);
            if (connu !== undefined) {
                if (connu > 0) vals.push(connu);
                continue;
            }
            const maintenant = (typeof performance !== 'undefined' ? performance.now() : Date.now());
            if (maintenant - t0 >= budgetMs) { restantes++; continue; }
            const cible = this._objetDeLaTuile(tuile);
            if (!cible) { this._cacheEspacement.set(tuile, 0); continue; }
            const e = this._espacementTuile(cible.obj, cible.attr);
            this._cacheEspacement.set(tuile, e);
            if (e > 0) vals.push(e);
        }
        this._tuilesRestantes = restantes;
        this._valeursUtilisees = vals.length;

        // ⚠️ UN QUARTILE SUR TROIS VALEURS N'EST QUE LE MINIMUM, donc du bruit :
        // la moindre tuile fine aberrante ferait plonger la taille de tout le
        // modèle. Huit valeurs, c'est le minimum pour que le quartile en soit
        // un ; en deçà on préfère ne rien rendre plutôt qu'un chiffre instable
        // qui déplacerait une grandeur que l'utilisateur voit.
        if (vals.length < 8) return 0;
        vals.sort((a, b) => a - b);
        return vals[Math.floor(vals.length * 0.25)];
    }

    /** Le rapport « un disque vaut N espacements ». */
    getRapportTaille() { return this._rapportTaille; }

    /**
     * Pose le rapport voulu par l'utilisateur, et applique aussitôt.
     *
     * ⚠️ IL N'ARRÊTE RIEN : la valeur posée est un point de référence que la
     * densité affichée module, pas un VERROU (`_tailleImposee`). Sans quoi le
     * réglage manuel interdirait de suivre un modèle dont la densité varie
     * d'un facteur quatre entre deux zones.
     */
    setRapportTaille(r) {
        if (!(r > 0)) return;
        this._rapportTaille = Math.min(Math.max(r, RAPPORT_TAILLE_MIN), RAPPORT_TAILLE_MAX);
        this._tailleHeritee = null;
        this._dernierAjustement = 0;
        this.ajusterTailleAuFrustum({ force: true });
        this._majUniformesTuile();
    }

    /**
     * Convertit une taille en mètres héritée de `light_settings` en rapport.
     *
     * ⚠️ ON CONVERTIT PLUTÔT QUE D'IGNORER : l'aspect enregistré par le
     * propriétaire est ainsi préservé à l'ouverture, et il devient adaptatif
     * ensuite. Trois nuages sur sept portent `taillePoints: 0.08`, qui est
     * exactement le défaut du code , vraisemblablement enregistré incidemment,
     * tout le bloc « environnement » partant d'un seul bouton , et cette
     * conversion les remet dans le rang sans rien décider à leur place.
     */
    _convertirTailleHeritee(esp) {
        if (this._tailleHeritee == null || !(esp > 0)) return;
        // ⚠️⚠️ ON ATTEND QUE LE MODÈLE SOIT VISIBLE, et ce n'est pas une
        // précaution : pendant le chargement, les tuiles affichées sont les
        // plus GROSSIÈRES, donc l'espacement mesuré est très surestimé.
        // Mesuré sur « Arbanats » : la conversion faite en cours de chargement
        // lisait 0,208 m et rendait un rapport de 0,385, quand la vue
        // stabilisée donne 0,072 m et un rapport de 1,12 , trois fois moins.
        // Le modèle se retrouvait alors sous le plancher en pixels partout, et
        // le réglage devenait inopérant.
        if (this.v?._logoHidden !== true) return;
        // ⚠️⚠️ ET L'ÉCHANTILLON DOIT ÊTRE FOURNI. La conversion ne se fait
        // qu'une fois : sur un échantillon partiel , le budget n'ayant mesuré
        // que quelques tuiles, souvent les plus fines , le quartile bas est
        // minuscule et le rapport explose. Mesuré : un rapport de 12 au lieu
        // de 1,1, donc des points de 0,87 m sur un relevé au centimètre.
        //
        // ⚠️ VINGT-QUATRE VALEURS, ET NON LE CACHE COMPLET : l'exiger complet
        // reportait la conversion au-delà de dix secondes, et le modèle gardait
        // entre-temps un rapport par défaut qui n'était pas le sien.
        if ((this._valeursUtilisees ?? 0) < 24) return;
        const r = this._tailleHeritee / esp;
        // ⚠️ ON BORNE AUX BORNES DU CURSEUR, jamais à des valeurs propres :
        // un rapport hors de sa plage serait INATTEIGNABLE à la main , le
        // curseur ne saurait pas l'afficher, et le premier contact le
        // téléporterait. C'est le défaut déjà consigné pour les curseurs de
        // direction du panneau Lumières.
        this._rapportTaille = Math.min(Math.max(r, RAPPORT_TAILLE_MIN), RAPPORT_TAILLE_MAX);
        this._tailleHeritee = null;
        this._majUniformesTuile();
    }

    /**
     * Règle la taille sur l'espacement de ce qui est affiché.
     *
     * ⚠️⚠️ APPELÉE À L'ARRÊT DE LA CAMÉRA, JAMAIS PENDANT UN GESTE : une
     * révision continue suivrait les tuiles visibles, donc la caméra, et la
     * taille changerait pendant qu'on manipule (le modèle RESPIRERAIT). Ici le
     * changement se produit une fois la vue posée, où il se lit comme « le
     * modèle vient de se raffiner ».
     */
    ajusterTailleAuFrustum(opts = {}) {
        if (!TAILLE_AUTO || this._tailleImposee) return;
        const t = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        if (!opts.force && t - this._dernierAjustement < 700) return;
        this._dernierAjustement = t;

        const esp = this.espacementDuFrustum(opts.budgetMs ?? 25);
        if (!(esp > 0)) return;
        this._espacementFrustum = esp;
        this._convertirTailleHeritee(esp);
        // ⚠️ L'ESPACEMENT S'ANNONCE MÊME QUAND LA TAILLE NE BOUGE PAS : en
        // taille par tuile, c'est lui que les deux curseurs affichent.
        this.v?.emit?.('nuageEspacement', { espacement: esp, rapport: this._rapportTaille });

        const cible  = esp * this._rapportTaille;
        const actuel = this._pointSize;
        // ⚠️ SEUIL DE 12 %, contre 25 % pour la calibration de chargement : ici
        // les passes sont espacées par l'arrêt de la caméra, non par une
        // cadence, donc le tremblement n'est pas le risque , et un seuil large
        // laisserait une erreur permanente qu'aucune passe ne corrigerait.
        if (actuel > 0 && Math.abs(cible - actuel) / actuel < 0.12) return;

        this.setPointSize(cible, { auto: true });
        this.v?.emit?.('nuageTailleAuto', {
            taille: cible, espacement: esp, rapport: this._rapportTaille,
        });
    }

    /**
     * Tient à jour la demi-hauteur du canevas, dont dépend la taille en pixels.
     *
     * ⚠️ ELLE CHANGE AU REDIMENSIONNEMENT, et il n'y a pas de « uniforme
     * magique » : `scale` du moteur classique est posé par `WebGLRenderer`
     * lui-même, mais notre `sizeNode` fait l'atténuation À LA MAIN pour pouvoir
     * la borner (voir `TAILLE_POINT_MIN_PX`), donc c'est à nous de le fournir.
     * Appelée à chaque tuile , c'est une comparaison de nombres , et la fenêtre
     * de mesure ne se redimensionne pas plus souvent que ça.
     */
    _majEchellePoints() {
        const h = this.v.renderer?.domElement?.clientHeight;
        if (!h) return;
        const demi = h / 2;
        // ⚠️ TOUTES LES VARIANTES, pas seulement la partagée : les variantes
        // posées par les modules (les passes du Splat) doivent dilater le quad
        // exactement comme le rendu ordinaire, sinon la profondeur écrite par la
        // passe 1 ne couvre pas ce que la passe 2 accumule , et le bord de chaque
        // splat se fait rejeter.
        for (const mat of this._tousLesMateriauxPoints()) {
            const u = mat?.userData?.tegulaPointsUniformes;
            if (u && u.uEchelle.value !== demi) u.uEchelle.value = demi;
        }
        // ⚠️ Un matériau neuf naît avec le rapport par défaut : c'est ici, appelé
        // à chaque tuile et à chaque création de variante, qu'il le rattrape.
        this._majUniformesTuile();
    }

    /**
     * Le matériau partagé et ses variantes déjà construites.
     *
     * `_variantesPoints` est un dictionnaire de matériaux de points que les
     * modules construisent et y rangent (les passes du Splat,
     * `layers/SplatTSL.js`) : la taille et l'échelle des points y sont tenues à
     * jour comme sur le matériau partagé.
     */
    _tousLesMateriauxPoints() {
        const out = [];
        if (this._materiauPartage) out.push(this._materiauPartage);
        if (this._variantesPoints) for (const k in this._variantesPoints) out.push(this._variantesPoints[k]);
        return out;
    }

    /**
     * PointsMaterial standard avec :
     *  - éclairage Lambert factice via onBeforeCompile (varying vFakeNormal)
     *  - forme circulaire (discard si distance > 0.5 depuis le centre du point)
     *  - vertexColors pour les couleurs RGB du nuage
     *
     * ⚠️ FABRIQUE PURE, APPELÉE UNE SEULE FOIS : passer par `_materiauPoints()`.
     */
    _createPointsMaterial() {
        // transparent: false — la forme circulaire est obtenue par `discard` dans
        // le shader, qui fonctionne sans la passe transparente. Avec transparent:true,
        // Three.js trierait les tiles par centre d'objet (pas par point), ce qui
        // laisse les tiles intérieures saigner à travers les tiles du mur face caméra.
        // ⚠️⚠️ COULEUR BLANCHE, ET TONE MAPPING DÉSACTIVÉ.
        //
        // Un nuage de points n'est pas une scène éclairée : sa couleur EST la
        // donnée, relevée sur le terrain, et rien ne justifie de l'atténuer.
        // Quatre facteurs multiplicatifs assombriraient l'image, aucun n'étant
        // une opération de justesse colorimétrique :
        //
        //   `color` 0,8            une constante, sans justification écrite
        //   Lambert factice        0,70 à 1,00 (voir onBeforeCompile ci-dessous)
        //   rendu tonal Neutral    0,83 et sa courbe , fait pour comprimer les
        //                          hautes lumières d'une scène ÉCLAIRÉE
        //   EDL exp(-60·s)         0,49 à 0,75 MESURÉ , et unilatéral : `s >= 0`
        //                          donc l'ombrage ne peut JAMAIS éclaircir
        //
        // ⚠️ `toneMapped: false` est le point de principe : le rendu tonal
        // suppose une scène éclairée dont il faut comprimer les hautes lumières.
        // Ici la couleur arrive déjà prête à l'affichage. Les maillages, eux, le
        // gardent , voir `RendererManager.js`.
        const mat = new THREE.PointsMaterial({
            size: this._pointSize,
            sizeAttenuation: true,
            vertexColors: true,
            color: new THREE.Color(1, 1, 1),
            toneMapped: false,
            transparent: false,
            depthWrite: true,
        });

        mat.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader.replace(
                `void main() {`,
                `varying vec3 vFakeNormal;
        void main() {
            vFakeNormal = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));`
            );
            shader.fragmentShader = shader.fragmentShader.replace(
                `void main() {`,
                `varying vec3 vFakeNormal;
        uniform vec3 lightDir;
        void main() {`
            );
            shader.fragmentShader = shader.fragmentShader.replace(
                `#include <color_fragment>`,
                `#include <color_fragment>
        float lambert = max(dot(vFakeNormal, normalize(lightDir)), 0.0);
        diffuseColor.rgb *= (0.70 + lambert * 0.30);
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;`
            );
            // ⚠️⚠️ LE MÊME PLANCHER EN PIXELS QUE SOUS LE MOTEUR UNIFIÉ, sans
            // quoi les deux moteurs ne rendent pas la même image , et c'est
            // précisément ce qu'on vient de réparer sur la couleur.
            //
            // Le chunk d'origine est :
            //     gl_PointSize = size;
            //     #ifdef USE_SIZEATTENUATION
            //         ... gl_PointSize *= ( scale / - mvPosition.z );
            //     #endif
            // On borne le résultat de l'atténuation. `scale` INCLUT DÉJÀ le
            // rapport de pixels du moteur classique, d'où le `uDpr` : les bornes
            // sont en pixels logiques, comme sous le moteur unifié.
            shader.vertexShader = shader.vertexShader.replace(
                'gl_PointSize *= ( scale / - mvPosition.z );',
                // `projectionMatrix[1][1]` est la focale, comme sous WebGPU (PointsTSL.js).
                'gl_PointSize = clamp( gl_PointSize * ( scale / - mvPosition.z ) * projectionMatrix[1][1],'
                + ' ' + TAILLE_POINT_MIN_PX.toFixed(2) + ' * uDpr,'
                + ' ' + TAILLE_POINT_MAX_PX.toFixed(2) + ' * uDpr );'
            );
            shader.vertexShader = shader.vertexShader.replace(
                'void main() {',
                'uniform float uDpr;' + String.fromCharCode(10) + '        void main() {'
            );
            shader.uniforms.uDpr = { value: this.v.renderer?.getPixelRatio?.() ?? 1 };
            mat.userData.uniformesGlsl = shader.uniforms;

            shader.uniforms.lightDir = { value: new THREE.Vector3(1, 1, 1).normalize() };
        };

        return mat;
    }

    /**
     * Met à jour la taille des points sur tous les objets point cloud actifs.
     */
    /** Rayon monde du point, en mètres. */
    getPointSize() {
        return this._pointSize;
    }

    setPointSize(size, opts = {}) {
        // ⚠️⚠️ TROIS APPELANTS, TROIS SENS , et les confondre casse tout.
        //
        //  • `{ auto: true }`   , la calibration elle-même. Ne verrouille rien.
        //  • `{ herite: true }` , la restitution de `light_settings`. La valeur
        //    est en MÈTRES et date d'une autre vue que celle qu'on ouvre : elle
        //    est appliquée telle quelle pour préserver l'aspect enregistré, puis
        //    convertie en rapport à la première mesure d'espacement. Elle ne
        //    verrouille pas, sans quoi un modèle qui porte `taillePoints`
        //    n'aurait JAMAIS d'adaptation , c'est le cas de trois nuages sur
        //    sept, dont « Arbanats ».
        //  • sans option , un appel explicite (sonde, console). Verrouille,
        //    comme avant : qui pose une taille à la main veut qu'elle tienne.
        if (opts.herite) this._tailleHeritee = size;
        else if (!opts.auto) this._tailleImposee = true;
        this._pointSize = size;
        this._majUniformesTuile();

        // ⚠️ LE MATÉRIAU PARTAGÉ D'ABORD, ET SANS `needsUpdate` : `size` est un
        // uniforme, le changer ne recompile rien. Le marquer à chaque coup de
        // curseur faisait reconstruire le programme , le défaut mesuré sur le
        // cadran de l'ombrage.
        for (const mat of this._tousLesMateriauxPoints()) {
            mat.size = size;
            const uv2 = mat.userData?.tegulaPointsUniformes;
            if (uv2) uv2.uTaille.value = size;
        }
        if (this._materiauPartage) {
            this._materiauPartage.size = size;
            // ⚠️ SOUS LE MOTEUR UNIFIÉ, `size` NE COMMANDE PLUS RIEN : la taille
            // est calculée en pixels par `sizeNode`, pour pouvoir être bornée
            // (voir `TAILLE_POINT_MIN_PX`). C'est l'uniforme qu'il faut écrire,
            // et l'écrire en place ne recompile aucun pipeline.
            const u = this._materiauPartage.userData?.tegulaPointsUniformes;
            if (u) u.uTaille.value = size;
        }

        // Les tuiles dont le matériau n'est pas le matériau partagé reçoivent la
        // taille directement.
        const root = this.v.tilesRenderer?.group || this.v.scene;
        if (!root) return;
        root.traverse(child => {
            if (!isPointCloudTile(child)) return;
            if (child.material?.isPointsMaterial && child.material !== this._materiauPartage) {
                child.material.size = size;
            }
        });
    }

    /**
     * Libère la géométrie instanciée d'une tuile quand le moteur la décharge.
     *
     * ⚠️ IL FAUT UN ÉCOUTEUR À NOUS : `disposeTile` ne libère que les matériaux
     * et géométries collectés dans `tile.engineData`, une liste bâtie AVANT
     * l'événement `load-model`, donc avant que le mandataire de quads existe.
     * Le même angle mort avait déjà laissé fuir un matériau par tuile.
     *
     * ⚠️ IDEMPOTENT : `_tuneQueuesForPointCloud` peut être rappelée, et deux
     * écouteurs libéreraient deux fois , le second sur une géométrie déjà morte.
     */
    _brancherLiberationQuads(tr) {
        if (this._liberationBranchee || !tr?.addEventListener) return;
        const liberer = this.v.renderer?.__tegulaPointsLibere;
        if (!liberer) return;   // chemin WebGL : rien à libérer de ce genre
        this._liberationBranchee = true;
        tr.addEventListener('dispose-model', ({ scene }) => {
            scene?.traverse?.(o => {
                if (o.userData?._isQuadsProxy && o.geometry) liberer(o.geometry);
            });
        });
    }

    // =========================================================================
    //  LA TAILLE PAR TUILE : voir `TailleParTuile.js`
    // =========================================================================

    /** Pousse les uniformes de taille par tuile. Voir `majUniformesTuile`. */
    _majUniformesTuile() { majUniformesTuile(this); }

    /** Recalcule la taille de chaque tuile affichée. Voir `majTaillesTuiles`. */
    _majTaillesTuiles() { majTaillesTuiles(this); }

    /** Les mandataires de quads d'une tuile. Voir `mandatairesDeLaTuile`. */
    _mandatairesDeLaTuile(tuile) { return mandatairesDeLaTuile(this, tuile); }

    /** Branche le recalcul de la taille par tuile. Voir `brancherTailleParTuile`. */
    _brancherTailleParTuile(tr) { brancherTailleParTuile(this, tr); }

    /**
     * Libère ce que ce gestionnaire possède en propre.
     *
     * ⚠️ APPELÉ DEPUIS `Tegula3D.destroy()`, ET IL NE L'ÉTAIT PAS , cette classe
     * n'avait aucun `dispose`. Tant que chaque tuile avait son matériau,
     * personne ne les libérait non plus (voir `_materiauPoints`) : la fuite
     * était donc entière. Elle se referme des deux côtés à la fois.
     *
     * ⚠️ NE JAMAIS LIBÉRER ICI LES MATÉRIAUX DES TUILES : ils appartiennent au
     * `TilesRenderer`, qui les dispose lui-même dans `disposeTile`. Seul le
     * matériau partagé est à nous.
     */
    dispose() {
        // ⚠️ Le minuteur de recalibration retiendrait le gestionnaire , et donc
        // le viewer , bien après la fermeture du modèle.
        this._annulerRecalibration();
        if (this._minuteurTuiles) { clearTimeout(this._minuteurTuiles); this._minuteurTuiles = null; }
        try { this._materiauPartage?.dispose?.(); } catch { /* déjà libéré */ }
        this._materiauPartage = null;
    }

    // =========================================================================
    // Choix des points visés : voir `PickingNuage.js`
    // =========================================================================

    /** Le point de nuage visé par un rayon. Voir `choisirPointVise`. */
    pick(ray, clientX, clientY, rect, maxPixelDist = 6) {
        return choisirPointVise(this.v, ray, clientX, clientY, rect, maxPixelDist);
    }

    /** Intersection en espace écran avec une seule tuile. Voir `intersectionRapide`. */
    intersectFast(points, ray, clientX, clientY, rect, options = {}) {
        return intersectionRapide(this.v, points, ray, clientX, clientY, rect, options);
    }

    /** Normale locale d'un point de nuage. Voir `normaleLocale` de `PickingNuage.js`. */
    normaleLocale(objet, index, positionCamera, k = 24) {
        return normaleLocaleDuPoint(objet, index, positionCamera, k);
    }

    /**
     * Booste les files de chargement TilesRenderer pour les nuages de points.
     * Les valeurs par défaut (18/4/3) sont calibrées pour des mesh LOD avec peu
     * de tiles parsées simultanément. Les nuages de points chargent beaucoup de
     * tiles feuilles indépendantes : parse et processNode bénéficient de plus de
     * parallélisme.
     * Met aussi à jour _savedQueues pour que la restauration logo-end conserve
     * ces valeurs plutôt que les valeurs initiales mesh.
     *
     * LRU cache : les limites par défaut (8 000 tiles / 400 MB) sont trop basses
     * pour les nuages de points denses. On adapte selon navigator.deviceMemory
     * (Chrome/Edge) avec un fallback conservateur pour les petites machines.
     *
     * displayActiveTiles = true : indispensable pour le picking en navigation intérieure
     * (voir commentaire inline ci-dessous).
     */
    _tuneQueuesForPointCloud() {
        const tr = this.v.tilesRenderer;
        if (!tr) return;

        this._brancherLiberationQuads(tr);
        this._brancherTailleParTuile(tr);

        // Activer EDL — effet visuel dédié aux nuages de points
        if (this.v.edlLayer && !this.v.edlLayer.enabled) {
            this.v.edlLayer.enabled = true;
            console.info('EDL activé (nuage de points)');
        }

        // ── Files : PLUS AUCUN RÉGLAGE ICI ──────────────────
        //
        // ⚠️⚠️ ÉCRIRE LES FILES ICI ÉCRASERAIT LE RÉGLAGE MESURÉ de
        // `ModelLoader.js` (24 / 24 / 12) et neutraliserait
        // `&files=<dl>,<parse>,<node>` : la détection de type arrive APRÈS la
        // construction, donc le drapeau serait écrasé, tout comme
        // `_savedQueues`. Une file d'ANALYSE étroite face à beaucoup de
        // téléchargements est le déséquilibre à éviter, et il pénalise les
        // nuages plus que les maillages : leurs tuiles pèsent environ sept
        // fois plus (248,7 ko contre 36,2 ko), donc chacune coûte davantage
        // à décoder.
        //
        // Les nuages héritent donc du défaut, et le drapeau est opérant pour
        // les deux types.
        //
        // ⚠️ CE N'EST QUE LA VALEUR INITIALE. Un SECOND régulateur, dynamique,
        // vit dans `RenderLoop.js` (« Jobs adaptatifs ») et repose les trois
        // files à chaque changement de zone de FPS. C'est lui qui fait la loi
        // ensuite, et il porte ses propres plafonds par type de modèle : le
        // chercher là, jamais ici.

        // ── LRU cache adaptatif ──
        // navigator.deviceMemory : 0.25 | 0.5 | 1 | 2 | 4 | 8 (GB, arrondi)
        // undefined sur Firefox/Safari → fallback 4 GB (conservateur)
        const ramGB = navigator.deviceMemory ?? 4;
        let maxTiles, maxBytes;
        if      (ramGB >= 16) { maxTiles = 20000; maxBytes = 1.0; }
        else if (ramGB >= 8)  { maxTiles = 15000; maxBytes = 0.7; }
        else if (ramGB >= 4)  { maxTiles = 10000; maxBytes = 0.5; }
        else                  { maxTiles =  6000; maxBytes = 0.3; }

        // ⚠️⚠️ ON PREND LE MAXIMUM, ON N'ECRASE JAMAIS.
        //
        // `ModelLoader` a deja accorde 1,5 a 3 Go selon la RAM, quelques
        // instants plus tot. Ces valeurs-ci, plus anciennes, sont bien plus
        // serrees , 0,5 Go des que `deviceMemory` repond 4, ce que Chrome fait
        // couramment meme sur une machine de 32 Go. Une affectation seche laisse
        // donc gagner le plus petit des deux, sur des nuages de 2,65 Go.
        //
        // Sans cela, le cache evince des tuiles CAMERA IMMOBILE puis les
        // retelecharge aussitot.
        if (tr.lruCache) {
            const avantT = tr.lruCache.maxSize ?? 0;
            const avantB = tr.lruCache.maxBytesSize ?? 0;
            tr.lruCache.maxSize      = Math.max(avantT, maxTiles);
            tr.lruCache.maxBytesSize = Math.max(avantB, maxBytes * 1024 * 1024 * 1024);
            // ⚠️⚠️ TÉLÉPHONE : on n'élargit PAS, on borne. Un très gros nuage
            // (1,34 Md de points) ferait geler tout le téléphone. `deviceMemory`
            // vaut 8 sur un Pixel, mais un onglet Android est tué bien avant.
            // `&mobile=0` rétablit l'ancien comportement.
            if (profilTactile()) {
                tr.lruCache.maxSize = 5000;
                tr.lruCache.maxBytesSize = 0.5 * 1024 * 1024 * 1024;
                tr.lruCache.minSize = 3500;
                tr.lruCache.minBytesSize = 0.35 * 1024 * 1024 * 1024;
            }
            const octets = tr.lruCache.maxBytesSize / (1024 * 1024);
            console.info(`PointCloud : LRU cache → ${tr.lruCache.maxSize} tuiles / `
                       + `${octets.toFixed(0)} Mo (RAM détectée : ${ramGB} Go, `
                       + `demandé ${maxTiles}/${maxBytes * 1024} Mo)`);
        }

        // ── SSE dédié aux nuages de points (ADD refinement) ──
        //
        // Contrairement aux mesh (REPLACE), le raffinement ADD ne retire jamais les tuiles
        // parentes : monter errorTarget pendant un déplacement ne crée aucun trou visuel,
        // seulement des points moins denses. La garde anti-dégradation du SSE mesh (qui
        // bloque la montée quand les tuiles sont settled) est donc inutile ici — voir
        // RenderLoop.js où elle est neutralisée pour isPC=true.
        //
        // Plage [5, 12] — rapport 2.4×, franchit 1 frontière LOD (seuil = rapport 2×) :
        //   min=5  → à l'arrêt  : depth-6 (ge=0.087, ~9 cm)
        //   max=12 → en mouvement : depth-4 (ge=0.350, ~35 cm) — épars mais fluide
        //
        // ⚠️ Pas d'allègement par `min = max` : figer le couple supprime aussi
        // la montée adaptative en déplacement. Un plancher à 7 plutôt qu'à 5
        // ne changerait rien : la sélection de LOD est DISCRÈTE, niveaux
        // espacés d'un facteur 2, donc un rapport de 1,4 ne franchit presque
        // aucune frontière.
        //
        // Le chargement n'est pas un problème en production avec [5, 12] : un
        // très gros nuage s'affiche en quelques secondes. La lenteur vue en dev
        // vient de la limite à 6 connexions HTTP/1.1 de localhost, voir
        // CLAUDE.md, section « Pourquoi les nuages py3dtiles chargent
        // lentement ».
        //
        // Valeurs de référence (FOV 60°, 1080p) — distance_chargement = ge / (et × 0.00107) :
        //   et=12 → à 20 m : depth-4 (ge=0.350, ~35 cm). Fluide pendant navigation.
        //   et=5  → à 20 m : depth-6 (ge=0.087, ~9 cm). Bon détail archi.
        //   et=3  → à 20 m : depth-7 (ge=0.044, ~4 cm). Très dense à l'arrêt.
        if (this.v._autoSSE) {
            // ⚠️⚠️ CE COUPLE **EST** UN PRÉRÉGLAGE, au nombre près : un
            // préréglage pose `min = errorTarget` et
            // `max = max(errorTarget, 12)`. Le défaut n'est donc pas un régime
            // à part , c'est « Équilibré », et `PRESET_DEFAUT_NUAGE` le nomme
            // pour que l'interface l'annonce au lieu de laisser croire à un
            // état flou.
            // Téléphone : « Rapide » (20) au lieu d'« Équilibré » (15), pour charger
            // moins de points. L'utilisateur reste libre de changer de préréglage.
            const defautNuage = profilTactile()
                ? 20 : PRESET_DEFAUT_NUAGE;
            // ⚠️⚠️ LA MÊME FORMULE QUE LE PANNEAU, JAMAIS UN 12 EN DUR : le
            // plancher par défaut vaut désormais 15, donc un plafond figé à 12
            // donnerait `min > max` et INVERSERAIT la régulation.
            // ⚠️ `preset` RESTE NUL : l'utilisateur n'a rien choisi. C'est ce
            // qui empêche `getLightsConfig` d'enregistrer le défaut du jour
            // dans chaque modèle , sans quoi le faire évoluer plus tard ne
            // toucherait plus aucun modèle déjà enregistré.
            this.v._autoSSE.appliquerDefautNuage(defautNuage);
            // ⚠️ ON DÉMARRE AU PLAFOND, jamais sur un 12 en dur : sous le
            // nouveau plancher de 15, partir à 12 démarrerait PLUS FIN que le
            // régime de croisière, c'est-à-dire l'inverse de l'intention.
            const depart = this.v._autoSSE.max;
            if (tr.errorTarget !== depart) tr.errorTarget = depart;  // descend à l'arrêt
        }

        // ── Affichage des tiles actives ──
        // displayActiveTiles=true : les tiles actives (en attente de raffinement) restent
        // visibles pendant que leurs enfants chargent. Cela crée un patchwork de densité
        // (points grossiers + fins simultanés) mais est INDISPENSABLE pour le picking :
        // setTileVisible(false) retire physiquement la tile du group Three.js (group.remove),
        // donc si displayActiveTiles=false, le group est vide pendant les transitions de
        // caméra (navigation intérieure) → `collecterCandidats` rend [] → `pick()` = null.
        // Le patchwork visuel est acceptable ; le picking non-fonctionnel ne l'est pas.
        tr.displayActiveTiles = true;

        const _f = [tr.downloadQueue?.maxJobs, tr.parseQueue?.maxJobs, tr.processNodeQueue?.maxJobs];
        console.info(`PointCloud : files héritées (${_f.join('/')}), SSE adaptatif `
                   + `[${this.v._autoSSE?.min ?? 3}–${this.v._autoSSE?.max ?? 12}]`);
    }

    // =========================================================================
    // Compatibilité UI
    // =========================================================================

    /**
     * Désactive les contrôles UI incompatibles avec les nuages de points :
     * Hillshade, SSAO. Les ombres sont gérées séparément par
     * LightsManager (toggleShadows + initializeLightControls).
     * Méthode idempotente — peut être appelée plusieurs fois sans effet.
     */
    disableIncompatibleFeatures() {
        const disable = (id, tooltip) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.disabled = true;
            el.title = tooltip;
            el.classList.add('incompatible-pointcloud');
        };
        disable('toggleHillshade', 'Hillshade non disponible pour les nuages de points');
        disable('toggleSSAO',      'SSAO non disponible pour les nuages de points');
        disable('toggleReliefMode','Mode relief non disponible pour les nuages de points');
    }
}
