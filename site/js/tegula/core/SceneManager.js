/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaSceneManager.js – Gestion de la scène Three.js du moteur Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Création et configuration de la scène Three.js principale.
 *   - Gestion du fond de scène (couleur, ciel).
 *   - Ajout et retrait des groupes 3D principaux (tiles, glTF, outils, UI 3D).
 *   - Gestion des helpers éventuels (axes, grid, debug).
 *   - Mise à disposition d’un accès centralisé à la scène pour tous les modules.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaSceneManager
 *       • constructor(params)
 *       • add(object3D)
 *       • remove(object3D)
 *       • clear()
 *       • dispose()
 *       • get scene()
 *
 *  Dépendances :
 *  -------------
 *   - Three.js (Scene, Color…)
 *   - Utilisé par : TegulaRendererManager, TegulaLightsManager,
 *     outils et couches visuelles.
 *
 *  Notes :
 *  -------
 *   Ce module ne gère pas le rendu ; il centralise uniquement la structure
 *   de la scène afin d’assurer une organisation cohérente des objets 3D.
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */


import * as THREE from 'three';
import { pointeurGrossier } from '../shared/Pointeur.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { toHexColor, compenserFondPourMoteurUnifie } from '../shared/Utils.js';
import { poserEnvironnement } from '../shared/Environnement.js';
import { CielEnvironnement } from '../shared/CielEnvironnement.js';

/**
 * Lit un réglage numérique dans l'adresse. Même convention que
 * `ControlsManager.js::_reglage` , le temps de calibrer à l'œil un défaut
 * qu'aucune mesure de bureau ne peut trancher.
 *
 * ⚠️ ZÉRO EST UNE VALEUR VALIDE ICI (`&ciel=0` éteint le ciel), contrairement à
 * l'autre helper qui exige `n > 0` : ses réglages à lui sont des vitesses, où
 * zéro n'a pas de sens.
 */
function _reglageCiel(nom, defaut) {
    try {
        const q = new URLSearchParams(location.search).get(nom);
        const n = Number(q);
        if (q !== null && Number.isFinite(n) && n >= 0) return n;
    } catch { /* hors navigateur */ }
    return defaut;
}

/**
 * ⚠️⚠️ LE CIEL EST ÉTEINT PAR DÉFAUT SUR APPAREIL TACTILE, PARTOUT.
 *
 * Contournement du clignotement du fond sur smartphone, qui n'est PAS réglé
 * (voir CLAUDE.md, « Le fond qui clignote sur mobile ») : il ne valait jusqu'ici
 * que pour les fenêtres intégrées (`embed.js`), et le défaut se voyait aussi dans
 * la galerie et l'espace de travail. `&ciel=1` rétablit le ciel pour l'éprouver.
 * Le critère est le POINTEUR, jamais la largeur : le défaut est matériel.
 */
const CIEL_PAR_DEFAUT = pointeurGrossier() ? 0 : 1;

export class TegulaSceneManager {

    /**
     * @param {object} params – paramètres globaux d’Tegula3D
     */
    constructor(params = {}) {
        this.params = params;

        // ============================================================================
        // 🌤️ PARAMÈTRES SKY (modifiables facilement)
        // ============================================================================
        // ⚠️ SOUS LE MOTEUR UNIFIÉ, LE CIEL EXIGE `SkyMesh`, sa version TSL :
        // `Sky` est un `ShaderMaterial`, et comme il vit dans la scène son
        // refus fait échouer le rendu ENTIER. La classe est déposée sur le
        // moteur par `creerRendererWebGPU` — voir le commentaire là-bas, il
        // explique pourquoi elle voyage ainsi plutôt que d'être importée ici.
        //
        // Le test porte sur sa PRÉSENCE et non sur le mode : si la préparation
        // du moteur a échoué et qu'on est retombé en WebGL, `Sky` reprend la
        // main sans que cette ligne ait à le savoir.
        this.SKY_ENABLED     = params.georefMode != null && params.georefMode !== "none"
                               && (params.renderer?.isWebGPURenderer !== true
                                   || typeof params.renderer.__tegulaSkyMesh === 'function')
                               && _reglageCiel('ciel', CIEL_PAR_DEFAUT) !== 0;
        // ⚠️ RETENU POUR LA COMPENSATION DU FOND, qui doit savoir quel moteur
        // tourne. `params.renderer` vaut `null` sur le chemin WebGL d'origine ,
        // `compenserFondPourMoteurUnifie` rend alors la couleur telle quelle.
        this.renderer        = params.renderer ?? null;
        /**
         * ⚠️⚠️ 450 000 CONTRE UN PLAN LOINTAIN DE QUELQUES CENTAINES DE MÈTRES ,
         * mesuré sur « Moulin de Musset » : demi-taille 225 000 m
         * pour un `far` de 234,3 m, soit **960 fois au-delà**.
         *
         * Le ciel ne survit alors que parce que son shader force
         * `position.z = position.w` (`SkyMesh.js:222`), c'est-à-dire qu'il pose
         * chaque sommet PILE sur la frontière du volume de clipping. Sur une
         * machine de bureau la précision suffit ; sur un GPU mobile, la moindre
         * imprécision fait basculer certains triangles d'une image à l'autre ,
         * signalé à l'usage comme un fond qui « clignote quand on bouge » et se
         * « détériore à l'arrêt », avec des dents de scie caractéristiques.
         *
         * ⚠️ LA TAILLE NE CHANGE PAS L'ASPECT : le shader du ciel ne lit que la
         * DIRECTION du regard (`vWorldPosition` normalisée). Elle ne décide que
         * de la précision de l'interpolation , et de l'englobement de la caméra,
         * qui est la seule vraie contrainte.
         *
         * `&ciel_taille=<n>` pour éprouver, `&ciel=0` pour l'éteindre.
         */
        this.SKY_SIZE        = _reglageCiel('ciel_taille', params.skySize ?? 450000);
        // ⚠️ Une taille FORCÉE par l'adresse ne doit plus être recalée : c'est
        // tout l'objet du réglage d'essai.
        this._cielTailleForcee = _reglageCiel('ciel_taille', 0) > 0;
        this._cielSuitCamera   = _reglageCiel('ciel_suit', 1) !== 0;
        this.SKY_TURBIDITY   = params.skyTurbidity ?? 0.5;
        /**
         * Couverture nuageuse, de 0 (dégagé) à 1 (entièrement couvert).
         *
         * ⚠️ LE DÉFAUT EST ZÉRO, ET C'EST UN CHOIX REVENU SUR LUI-MÊME.
         *
         * Il avait d'abord été calé sur 0,4, celui du shader de Three.js, pour
         * ne pas changer l'aspect du ciel des modèles existants. Mauvais
         * raisonnement : depuis que la couverture pilote aussi l'éclairage,
         * 0,4 ampute le soleil de 56 % et floute l'ombre portée par 3,8 dès
         * qu'on lie l'éclairage au ciel — les ombres semblaient disparaître.
         * On ne préserve rien en gardant le ciel intact si l'on assombrit la
         * scène par la même occasion.
         *
         * Et ces nuages n'avaient jamais été choisis : ils sont apparus seuls
         * avec la montée en Three.js r184, qui les a ajoutés au modèle de
         * Preetham. Un ciel dégagé est le neutre attendu pour de la
         * documentation patrimoniale, et lier l'éclairage au soleil ne doit
         * rien changer d'autre que le soleil.
         */
        this.SKY_CLOUDS      = params.skyClouds ?? 0;
        /** Teinte des nuages, `0xRRGGBB`. Blanc cassé par défaut. */
        this.SKY_CLOUD_COLOR = params.skyCloudColor ?? 0xf2f2f2;
        this.SKY_RAYLEIGH    = params.skyRayleigh ?? 0.5;
        this.SKY_MIE_COEFF   = params.skyMieCoefficient ?? 0.003;
        this.SKY_MIE_G       = params.skyMieDirectionalG ?? 0.5;
        this.SKY_ELEVATION   = params.skyElevation ?? 20;
        this.SKY_AZIMUTH     = params.skyAzimuth ?? 150;

        // ============================================================================
        // 🎨 PARAMÈTRES BACKGROUND
        // ============================================================================
        this.BG_COLOR = toHexColor(params.backgroundColor, 0x0f0f0f);

        /** @type {THREE.Scene|null} */
        this.scene = null;

        /** @type {Sky|null} */
        this.sky = null;
    }

    // ============================================================================
    // 🏞️ SCÈNE PRINCIPALE
    // ============================================================================

    initMainScene() {
        this.scene = new THREE.Scene();
        this.scene.background = compenserFondPourMoteurUnifie(
            new THREE.Color(this.BG_COLOR), this.renderer);

        // -- Sky -----------------------------------------------------
        if (this.SKY_ENABLED) this.enableSky();

        // -- Lumière globale ----------------------------------------
        // ⚠️ L'`AmbientLight` d'intensité 0,8 A ÉTÉ SUPPRIMÉE.
        // NE PAS LA RÉINTRODUIRE.
        //
        // Elle faisait double emploi avec la `HemisphereLight` de
        // `LightsManager`, qui représente déjà la lumière diffuse du ciel —
        // à ceci près qu'elle éclairait TOUTES les faces identiquement, sans
        // égard pour leur orientation, ce qui aplatit le relief. Et elle
        // n'était réglable dans aucun panneau : personne ne pouvait ni la voir
        // ni la corriger.
        //
        // Poids mesuré avant retrait, en part de l'éclairage total : 21 % sur
        // un objet de 30 cm, 7 % sur un édifice de 30 m, 5 % sur un site. Ses
        // 0,8 sont reportés sur l'intensité par défaut de l'hémisphérique
        // (`applyDefaultLighting`), donc un modèle SANS réglage enregistré
        // reçoit autant de lumière qu'avant — mais elle varie enfin selon
        // l'orientation des faces.
        //
        // Les modèles qui portent des `light_settings` enregistrés, eux,
        // s'assombrissent d'autant : leurs intensités avaient été calées à
        // l'œil en présence de cette ambiante.

        return this.scene;
    }

    // ============================================================================
    // 🌤️ SKY
    // ============================================================================

    /**
     * Les uniformes du ciel, quelle que soit sa variante.
     *
     * ⚠️ LES DEUX CLASSES LES RANGENT AILLEURS : `Sky` dans
     * `material.uniforms`, `SkyMesh` **sur l'objet lui-même**, chacun étant un
     * noeud `uniform()` de TSL. Les deux exposent `.value`, donc tout le code
     * appelant reste identique , c'est précisément ce que cet accesseur
     * achète.
     *
     * ⚠️ `cloudTint` N'A PAS D'ÉQUIVALENT et n'est pas listé : c'est un
     * uniforme que NOUS ajoutons par greffe de shader, et la greffe n'existe
     * pas sous le moteur unifié. La commande correspondante est masquée par
     * `UIManager`.
     */
    _uCiel() {
        if (!this.sky) return null;
        if (!this._cielTSL) return this.sky.material.uniforms;
        const s = this.sky;
        return {
            turbidity:       s.turbidity,
            rayleigh:        s.rayleigh,
            mieCoefficient:  s.mieCoefficient,
            mieDirectionalG: s.mieDirectionalG,
            cloudCoverage:   s.cloudCoverage,
            cloudDensity:    s.cloudDensity,
            sunPosition:     s.sunPosition,
        };
    }

    /**
     * Place le soleil, dans le repère qu'attend la variante de ciel employée.
     *
     * ⚠️⚠️ LES DEUX N'ATTENDENT PAS LE MÊME REPÈRE, et c'est ce qui rendait le
     * ciel NOIR sous le moteur unifié.
     *
     * `Sky` : la greffe ramène les positions du monde dans le repère Y-up
     * INTERNE du ciel, donc `sunPosition` s'y donne aussi , c'est tout le
     * propos d'`azimutCiel`, et `setFromSphericalCoords` rend précisément un
     * vecteur Y-up.
     *
     * `SkyMesh` : rien n'est ramené nulle part, `upUniform` déclare simplement
     * que la verticale du monde est Z. Le shader travaille donc en
     * coordonnées MONDE, et `sunPosition` doit y être **un vecteur monde**.
     *
     * Le passage de l'un à l'autre est l'inverse de la matrice de la greffe :
     * elle envoie `(x, y, z)` du monde sur `(x, z, −y)` de l'interne, donc
     * l'interne `(X, Y, Z)` revient au monde en `(X, −Z, Y)`.
     *
     * Symptôme quand on l'oublie : à 20° d'élévation et 150° d'azimut, le
     * shader lit la hauteur sur Z et trouve `cos(20°)·cos(150°) = −0,81`,
     * c'est-à-dire un soleil bien SOUS l'horizon. D'où un ciel de nuit, donc
     * noir, sur un modèle par ailleurs éclairé.
     */
    _majSoleilCiel() {
        const u = this._uCiel();
        if (!u?.sunPosition) return;
        const phi   = THREE.MathUtils.degToRad(90 - this.SKY_ELEVATION);
        const theta = THREE.MathUtils.degToRad(this.SKY_AZIMUTH);
        const v = u['sunPosition'].value.setFromSphericalCoords(1, phi, theta);
        if (this._cielTSL) v.set(v.x, -v.z, v.y);
        v.multiplyScalar(700000);
    }

    /**
     * Cale le ciel SUR la caméra, et lui donne une taille tirée du plan
     * lointain. Appelée à chaque image par `_updateClipPlanes`.
     *
     * ⚠️⚠️ CELA NE CHANGE RIEN À L'IMAGE, et ce n'est pas une supposition : les
     * deux implémentations du ciel calculent leur direction par
     * `normalize(positionWorld - cameraPosition)` (`SkyMesh.js:246`,
     * `Sky.js:240`). La couleur d'un pixel ne dépend donc QUE de la direction
     * du regard , déplacer le cube avec l'observateur laisse chaque rayon sur
     * la même direction. Mesuré par ailleurs : écart d'image **0,000** entre une
     * demi-taille de 225 000 m et de 250 m, contre 87,0 ciel éteint.
     *
     * ⚠️⚠️ CE QUE CELA CORRIGE : le cube faisait **225 000 m de demi-taille pour
     * un plan lointain de 234 m**, soit 960 fois au-delà. Il ne survivait à ce
     * placement que parce que son shader force `position.z = position.w`,
     * c'est-à-dire qu'il posait chaque sommet PILE sur la frontière du volume de
     * clipping. Sur une machine de bureau la précision suffit ; sur un GPU
     * mobile, la moindre imprécision faisait basculer des triangles d'une image
     * à l'autre , signalé comme un fond qui « clignote quand on bouge » et se
     * « détériore à l'arrêt », avec des dents de scie caractéristiques, et
     * reproduit aussi bien sur un maillage que sur un nuage.
     *
     * ⚠️ LA CAMÉRA AU CENTRE PLUTÔT QU'UNE TAILLE DÉRIVÉE DE `maxDistance` :
     * le ciel est en `BackSide`, donc il disparaît dès qu'on en sort. Une taille
     * calculée sur la borne d'éloignement tiendrait tant que personne ne
     * déplace la cible , or le panoramique le fait. Au centre, la question ne
     * se pose plus.
     */
    majCielSurCamera(camera) {
        if (!this.sky || !camera || !this._cielSuitCamera) return;

        this.sky.position.copy(camera.position);

        if (this._cielTailleForcee) return;

        // ⚠️ BORNÉ DES DEUX CÔTÉS. Trop petit, les faces du cube tombent devant
        // le plan rapproché et sont tranchées ; trop grand, on retombe dans le
        // défaut qu'on répare. La caméra étant au centre, `demi` est la distance
        // à chaque face.
        const near = camera.near || 0.01;
        const far  = camera.far  || 1000;
        const demi = Math.min(Math.max(far * 0.25, near * 20), far * 0.4);
        const cote = demi * 2;
        // On n'écrit que si la valeur a bougé de plus de 5 % : `scale` invalide
        // la matrice du monde, et le far ne varie que lentement.
        if (Math.abs(this.sky.scale.x / cote - 1) > 0.05) {
            this.sky.scale.setScalar(cote);
        }
    }

    enableSky() {
        if (!this.scene) return;

        // ⚠️⚠️ LE GARDE EST ICI, ET PAS SEULEMENT SUR `SKY_ENABLED`. Posé sur
        // ce seul drapeau, `&ciel=0` était INOPÉRANT : `light_settings
        // .environnement.ciel.actif` rappelle `enableSky()` à la restitution
        // (`LightsManager.js`), donc le ciel revenait sur tout modèle qui
        // en porte un enregistré , c'est-à-dire la plupart. Mesuré en
        // production : `&ciel=0` rendait une demi-taille de 225 000 m, soit un
        // ciel bien présent.
        //
        // Cette méthode est le point de passage UNIQUE de la création du ciel :
        // le garde y couvre les deux chemins sans qu'on ait à les énumérer.
        if (_reglageCiel('ciel', CIEL_PAR_DEFAUT) === 0) return;

        // `SkyMesh` sous le moteur unifié, `Sky` partout ailleurs. Les deux
        // sont des `Mesh`, donc tout ce qui suit — échelle, couche, rotation,
        // ajout à la scène — leur vaut à l'identique. Seul l'ACCÈS AUX
        // UNIFORMES diffère, et `_uCiel` s'en charge.
        const CielTSL = this.params?.renderer?.__tegulaSkyMesh;
        this._cielTSL = typeof CielTSL === 'function';
        this.sky = this._cielTSL ? new CielTSL() : new Sky();
        this.sky.name = "TegulaSky";
        this.sky.scale.setScalar(this.SKY_SIZE);
        this.sky.layers.set(1); // layer 1 = sky uniquement — exclus du rendu EDL (layer 0)

        // ⚠️⚠️ TOURNER LE MAILLAGE DU CIEL NE FAIT RIEN. C'EST UNE
        // IMPASSE, NE PAS LA RETENTER.
        //
        // Le raisonnement etait : le shader lit `vWorldPosition = modelMatrix *
        // position`, donc poser la rotation sur l'objet revient a la poser dans
        // le shader. **Il oublie que `gl_Position` change aussi.**
        //
        // La boite du ciel est un CUBE, donc invariante par une rotation de
        // 90 degres : elle occupe exactement la meme region du monde. Un rayon
        // parti de la camera touche donc le meme point du monde qu'avant, et
        // `vWorldPosition` etant la vraie position monde de ce point, le shader
        // recoit la meme direction. Geometrie et couleur tournent ENSEMBLE et
        // s'annulent.
        //
        // La greffe, elle, tourne la COULEUR SEULE en laissant la geometrie en
        // place. C'est tout l'ecart, et c'est ce qui la rend necessaire.
        //
        // Symptome quand on se trompe : l'horizon devient VERTICAL. Le ciel
        // reste alors calcule avec son +Y interne, qui vaut le NORD dans notre
        // repere ENU, donc le degrade varie d'est en ouest.

        const u = this._uCiel();
        u['turbidity'].value       = this.SKY_TURBIDITY;
        u['rayleigh'].value        = this.SKY_RAYLEIGH;
        u['mieCoefficient'].value  = this.SKY_MIE_COEFF;
        u['mieDirectionalG'].value = this.SKY_MIE_G;
        // ⚠️ LA DENSITÉ SUIT LA COUVERTURE, elle n'est pas réglée à part.
        //
        // Le shader distingue la SURFACE couverte de l'OPACITÉ des nuages
        // formés. Les laisser indépendants exposerait deux curseurs pour une
        // seule idée, et surtout permettrait un « ciel entièrement couvert »
        // qui resterait translucide, donc pas couvert du tout. Les égaler
        // décrit la réalité : quelques cirrus sont ténus, une couche complète
        // est opaque. Au passage, cela reconduit exactement l'aspect actuel,
        // les deux uniformes valant 0,4 par défaut dans Three.js.
        u['cloudCoverage'].value   = this.SKY_CLOUDS;
        u['cloudDensity'].value    = this.SKY_CLOUDS;

        this._majSoleilCiel();
        if (this._expoCiel != null) this.setExpositionCiel(this._expoCiel);

        // ⚠️ LA GREFFE NE VAUT QUE POUR `Sky`. `SkyMesh` est un
        // `NodeMaterial` : `onBeforeCompile` n'y existe pas, et poser la
        // propriete ne leverait rien , elle serait simplement ignoree, ce
        // qui est exactement le genre de silence qu'on ne veut pas.
        if (this._cielTSL) {
            // ⚠️ SOUS `SkyMesh`, LA VERTICALE PASSE PAR `upUniform`, et c'est
            // le SEUL levier : `onBeforeCompile` n'existe pas sur un
            // `NodeMaterial`, et la rotation d'objet est sans effet (ci-dessus).
            //
            // (Historique : en 0.184 la couche de nuages ignorait cet uniforme
            // et ne dessinait rien, three.js#34352. Elle le lit maintenant, par
            // la copie locale `vendor/SkyMesh.js` : les nuages s'affichent.)
            // ⚠️⚠️ PAS DE `?.` ICI, ET C EST LE COEUR DU CORRECTIF DU
            // la 0.186 avait supprime cet uniforme, l appel
            //    optionnel ne faisait plus rien, et le ciel est parti de
            //    travers EN PRODUCTION sans qu aucune trace ne le dise.
            //    S il disparaissait de nouveau, mieux vaut echouer fort.
            this.sky.upUniform.value.set(0, 0, 1);
            this.scene.add(this.sky);
            return;
        }

        const rotationFix = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
        this.sky.material.onBeforeCompile = (shader) => {
            shader.uniforms.rotationFix = { value: rotationFix };

            // ── Nuages : correctif d'ÉCHELLE, et teinte ────────────────────
            //
            // ⚠️ DÉFAUT DE THREE.JS r184, pas un choix de couleur. Son shader
            // fait `cloudColor *= vSunE * 0.00002`, soit 1000 × 0,00002 = 0,02,
            // là où le ciel qu'ils recouvrent sort autour de 0,1 à 0,5. Les
            // nuages ressortent donc une dizaine de fois trop sombres, ce qui
            // passe inaperçu tant qu'ils sont épars et rend le ZÉNITH NOIR dès
            // que la couverture est totale. Signalé.
            //
            // L'échelle retenue s'aligne sur la LUMINANCE DU CIEL au même point
            // plutôt que sur une constante : elle se recale donc d'elle-même
            // avec la hauteur du soleil, la turbidité et le Rayleigh, et elle ne
            // peut pas produire de nuage noir sur un ciel clair. Le `max` garde
            // l'ancienne valeur comme plancher pour la nuit, où le ciel est
            // légitimement sombre.
            shader.uniforms.cloudTint = { value: new THREE.Color(this.SKY_CLOUD_COLOR) };
            shader.fragmentShader = `uniform vec3 cloudTint;\n` + shader.fragmentShader;
            const avant = 'cloudColor *= vSunE * 0.00002;';
            if (!shader.fragmentShader.includes(avant)) {
                console.warn('[Sky] calcul des nuages introuvable : Three.js a changé, le zénith risque le noir.');
            }
            shader.fragmentShader = shader.fragmentShader.replace(avant,
                `float lumCiel = dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) );
                 cloudColor *= cloudTint * max( vSunE * 0.00002, lumCiel * 1.6 );`);
            this._skyShader = shader;
            shader.vertexShader = `uniform mat4 rotationFix;\n` + shader.vertexShader;
            // ⚠️⚠️ ON TOURNE LA DIFFÉRENCE, JAMAIS LE POINT. Le fragment calcule
            // `direction = normalize( vWorldPosition - cameraPosition )`
            // (`Sky.js:241`), et `cameraPosition` est en repère MONDE. Tourner
            // le seul `vWorldPosition` mélange donc deux repères : on obtient
            // `R·P − C` là où il faut `R·(P − C)`, soit une erreur de
            // `(R − I)·C`, c'est-à-dire DE L'ORDRE DE LA DISTANCE DE LA CAMÉRA
            // À L'ORIGINE DU MONDE.
            //
            // ⚠️ CETTE FAUTE EST INVISIBLE avec un grand cube, et c'est ce
            // qui la rend difficile à voir : à 225 000 m de demi-taille, le cube
            // 225 000 m de demi-taille, donc l'erreur pesait 15 m sur 225 000,
            // soit 0,007 %. Depuis qu'il suit la caméra à ~12 m, elle est du
            // même ordre que le rayon du cube , le dégradé GLISSE et s'aplatit
            // au fil de l'orbite SANS QUE SON AXE BOUGE, ce qui égare le
            // diagnostic. Mesuré sur « menhir », haut du ciel pendant une
            // rotation : 234, 115, 75, 98, 184, 242, 237 , contre 89, 102, 145,
            // 165, 144, 100, 89 sous le moteur unifié. Cube géant rétabli
            // (`&ciel_taille=450000`), WebGL retombe au point près sur ces
            // dernières valeurs : c'est ce qui établit le mécanisme.
            //
            // ⚠️ LE MOTEUR UNIFIÉ N'EST PAS CONCERNÉ : `SkyMesh` travaille en
            // coordonnées monde et n'a aucune greffe. Le défaut ne se voit donc
            // qu'en WebGL , en pratique, après un repli.
            const poseMonde = 'vWorldPosition = worldPosition.xyz;';
            if (!shader.vertexShader.includes(poseMonde)) {
                console.warn('[Sky] pose de vWorldPosition introuvable : Three.js a changé, le ciel glissera pendant les rotations.');
            }
            shader.vertexShader = shader.vertexShader.replace(poseMonde,
                `vec3 relatifCamera = worldPosition.xyz - cameraPosition;
                 vWorldPosition = ( rotationFix * vec4( relatifCamera, 0.0 ) ).xyz + cameraPosition;`
            );
        };

        this.scene.add(this.sky);
    }

    disableSky() {
        if (!this.sky || !this.scene) return;
        this.scene.remove(this.sky);
        this.sky.material?.dispose?.();
        this.sky.geometry?.dispose?.();
        this.sky = null;
        // Le shader compilé appartenait au matériau libéré : le garder ferait
        // écrire `setSkyParams` dans un uniforme mort après un rallumage.
        this._skyShader = null;
    }

    /**
     * Réglage à chaud du ciel. Les valeurs absentes ne sont pas touchées.
     *
     * Les quatre premières sont des uniforms : les changer ne recompile RIEN,
     * contrairement à l'opérateur tonal (voir « Rendu tonal » dans CLAUDE.md).
     * Le soleil, lui, se recalcule depuis élévation et azimut.
     */
    setSkyParams(params = {}) {
        for (const [cle, prop] of [
            ['turbidity', 'SKY_TURBIDITY'], ['rayleigh', 'SKY_RAYLEIGH'],
            ['mieCoefficient', 'SKY_MIE_COEFF'], ['mieDirectionalG', 'SKY_MIE_G'],
            ['clouds', 'SKY_CLOUDS'], ['cloudColor', 'SKY_CLOUD_COLOR'],
            ['elevation', 'SKY_ELEVATION'], ['azimuth', 'SKY_AZIMUTH'],
        ]) {
            if (params[cle] != null) this[prop] = params[cle];
        }
        if (!this.sky) return;

        const u = this._uCiel();
        u['turbidity'].value       = this.SKY_TURBIDITY;
        u['rayleigh'].value        = this.SKY_RAYLEIGH;
        u['mieCoefficient'].value  = this.SKY_MIE_COEFF;
        u['mieDirectionalG'].value = this.SKY_MIE_G;
        // ⚠️ LA DENSITÉ SUIT LA COUVERTURE, elle n'est pas réglée à part.
        //
        // Le shader distingue la SURFACE couverte de l'OPACITÉ des nuages
        // formés. Les laisser indépendants exposerait deux curseurs pour une
        // seule idée, et surtout permettrait un « ciel entièrement couvert »
        // qui resterait translucide, donc pas couvert du tout. Les égaler
        // décrit la réalité : quelques cirrus sont ténus, une couche complète
        // est opaque. Au passage, cela reconduit exactement l'aspect actuel,
        // les deux uniformes valant 0,4 par défaut dans Three.js.
        u['cloudCoverage'].value   = this.SKY_CLOUDS;
        u['cloudDensity'].value    = this.SKY_CLOUDS;
        // L'uniforme vit dans le shader compilé, pas dans `material.uniforms`.
        this._skyShader?.uniforms?.cloudTint?.value.setHex(this.SKY_CLOUD_COLOR);

        this._majSoleilCiel();
        this.cielEnv?.invalider();
    }

    /**
     * Gain d'exposition du ciel, lie a l'adaptation de l'oeil des lumieres
     * (`LightsManager.lierAuCiel`) : sans lui le ciel garde une luminosite
     * physique pendant que les modeles sont releves, d'ou la deconnexion entre
     * les deux. Seule la variante du moteur unifie (`SkyMesh`) le porte.
     */
    setExpositionCiel(g = 1) {
        this._expoCiel = g;
        const e = this.sky?.exposition;
        if (e) e.value = g;
    }

    /** Le ciel est-il affiché ? */
    isSkyEnabled() { return !!this.sky; }

    /**
     * Le ciel cuit en ambiance (voir `CielEnvironnement.js`), créé à la demande.
     * Rend `null` quand il n'y a pas de ciel à cuire (modèle « none », `&ciel=0`).
     */
    getCielEnv() {
        if (this.cielEnv) return this.cielEnv;
        // ⚠️ JAMAIS SUR ÉCRAN TACTILE : un rendu de cubemap et une lecture de pixels à
        //    chaque changement de ciel n'ont rien à faire sur un téléphone , même
        //    critère que le ciel des fenêtres intégrées, le DISPOSITIF DE POINTAGE
        //    et non la largeur. `&ciel_ambiance=1` force, pour l'essai.
        if (pointeurGrossier() && !/[?&]ciel_ambiance=1/.test(location.search)) return null;
        if (!this.SKY_ENABLED || !this.scene) return null;
        const r = this.params?.renderer ?? null;
        const tsl = typeof r?.__tegulaSkyMesh === 'function';
        this.cielEnv = new CielEnvironnement({
            scene: this.scene, renderer: this.rendererRef || r,
            ClasseCiel: tsl ? r.__tegulaSkyMesh : Sky, tsl,
            CubeRT: tsl ? (r.__tegulaCubeRenderTarget || null) : null,
            lireCiel: () => ({
                turbidity: this.SKY_TURBIDITY, rayleigh: this.SKY_RAYLEIGH,
                mieCoefficient: this.SKY_MIE_COEFF, mieDirectionalG: this.SKY_MIE_G,
                clouds: this.SKY_CLOUDS, elevation: this.SKY_ELEVATION, azimuth: this.SKY_AZIMUTH,
            }),
        });
        this.cielEnv.onChange = () => { this.viewerRef?._pokeActivity?.(); this.viewerRef?.requestRender?.(); };
        return this.cielEnv;
    }

    // ============================================================================
    // 🎨 BACKGROUND UTILS
    // ============================================================================

    setBackgroundColor(color) {
        if (!this.scene) return;
        this.scene.background = compenserFondPourMoteurUnifie(
            new THREE.Color(toHexColor(color, this.BG_COLOR)), this.renderer);
    }

    // ============================================================================
    // 🧹 DISPOSE GLOBAL
    // ============================================================================

    dispose() {
        const disposeScene = (scene) => {
            if (!scene) return;
            scene.traverse(obj => {
            // ⚠️ JAMAIS la geometrie d'un `Sprite` : elle est PARTAGEE par tous
            // les sprites, au niveau du module `three/src/objects/Sprite.js`.
            // La detruire ici fige le rendu sous le moteur unifie. Voir
            // `tools/mesure/MarqueursMesure.js::libererObjet`.
                if (obj.geometry && !obj.isSprite) obj.geometry.dispose?.();
                if (obj.material) {
                    if (Array.isArray(obj.material)) {
                        obj.material.forEach(m => m.dispose?.());
                    } else {
                        obj.material.dispose?.();
                    }
                }
            });
        };

        // L'environnement des métaux est une texture que nous avons construite :
        // `scene.traverse` ne la voit pas, elle se libère ici et nulle part ailleurs.
        poserEnvironnement(this.scene, null);
        this.cielEnv?.dispose();
        this.cielEnv = null;
        disposeScene(this.scene);

        this.scene = null;
        this.sky = null;
        this._skyShader = null;
    }
}
