/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaRendererManager.js – Gestion du renderer WebGL du moteur Tegula3D
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Création et configuration du WebGLRenderer principal.
 *   - Paramétrage du canvas, du pixelRatio et des options GPU.
 *   - Gestion du cycle de rendu (requestAnimationFrame).
 *   - Gestion des événements de redimensionnement.
 *   - Support du contexte WebGL perdu / restauré.
 *   - Mise à disposition du renderer pour les autres modules (tiles, UI, outils).
 *
 *  Contenu :
 *  ---------
 *   - class TegulaRendererManager
 *       • constructor(params)
 *       • init(container)
 *       • startLoop(callback)
 *       • render(scene, camera)
 *       • resize(width, height)
 *       • setPixelRatio(value)
 *       • dispose()
 *
 *  Dépendances :
 *  -------------
 *   - Three.js (WebGLRenderer)
 *   - TegulaSceneManager (pour le rendu)
 *   - TegulaCameraManager (caméra utilisée pour drawFrame)
 *
 *  Notes :
 *  -------
 *   Ce module encapsule toutes les interactions directes avec WebGLRenderer
 *   afin que le moteur reste modulaire et indépendant de l’implémentation
 *   du renderer.
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */
import { rapportPixels } from '../shared/Utils.js';
import * as THREE from 'three';
import { toHexColor } from '../shared/Utils.js';

/**
 * Gestionnaire du WebGLRenderer pour Tegula3D.
 * Encapsule l'instance du renderer + sa configuration + la destruction.
 */
export class TegulaRendererManager {

    /**
     * @param {HTMLElement} container  Conteneur DOM où attacher le canvas
     * @param {object} params          Paramètres du viewer (backgroundColor, etc.)
     */
    constructor(container, params = {}) {
        this.container = container;
        this.params = params;

        /** @type {THREE.WebGLRenderer|null} */
        this.renderer = null;

        // Cadence et gel de la carte d'ombre, construits par initRenderer() et
        // lus par la boucle de rendu.
        this._shadowCtl = null;
    }

    /**
     * Initialise le WebGLRenderer et son canvas.
     */
    initRenderer() {
        if (!this.container) {
            console.warn('TegulaRendererManager.initRenderer() : container manquant');
            return;
        }

        const { width, height } = this.container.getBoundingClientRect();

        // ⚠️⚠️ UN MOTEUR PEUT ÊTRE FOURNI, ET C'EST LE PRÉALABLE DE LA MIGRATION
        // WEBGPU. `WebGPURenderer.render()` LÈVE une exception avant `init()` ,
        // « Renderer: .render() called before the backend is initialized », écrit
        // tel quel dans la source de r184 , et `init()` est asynchrone. Or ce
        // gestionnaire est construit depuis le CONSTRUCTEUR de `Tegula3D`, qui ne
        // peut rien attendre.
        //
        // La sortie n'est donc pas de rendre le constructeur asynchrone , il fait
        // cent soixante lignes et tout ce qui suit dépend de `this.renderer` ,
        // mais de laisser l'appelant préparer le moteur AVANT, et le passer par
        // les paramètres. C'est exactement ce que `RendererWebGPU.js` prévoit
        // dans son en-tête : « la préparation du moteur doit précéder
        // `new Tegula3D` ».
        //
        // ⚠️ TOUT CE QUI SUIT S'APPLIQUE À L'IDENTIQUE au moteur fourni , taille,
        // espace colorimétrique, rendu tonal, tri, ombres, événements du canvas.
        // Un moteur passé ici n'est donc PAS un moteur non configuré : il ne
        // court-circuite que sa propre construction.
        //
        // Sans `renderer` dans les paramètres, rien ne change : `this.params` est
        // un simple étalement sans liste blanche, donc l'absence de la clé rend
        // `undefined` et l'on retombe sur la construction d'origine, à l'octet
        // près.
        this.renderer = this.params.renderer ?? new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance',
        });

        const dom = this.renderer.domElement;
        dom.__threeRenderer = this.renderer;
        dom.classList.add('webgl-canvas');
        dom.style.touchAction = 'none';

        // Taille & DPI
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(rapportPixels());

        // Espace colorimétrique
        if ('outputColorSpace' in this.renderer) {
            // Three r152+
            this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        } else {
            // Compat anciennes versions Three.js < r152
            this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        }

        // Rendu tonal : Khronos PBR Neutral, choisi après essai
        // comparatif d'Olivier sur ses modèles de référence.
        //
        // ACESFilmicToneMapping était le défaut historique. C'est un opérateur
        // CINÉMATOGRAPHIQUE : il ne se contente pas de compresser les hautes
        // lumières, il désature progressivement vers le blanc et vire dans les
        // tons chauds. Sur de la documentation patrimoniale, où la couleur de la
        // pierre est une donnée et non une intention esthétique, ce traitement
        // n'est pas justifiable. S'y ajoutait un double traitement tonal, la
        // texture photogrammétrique étant déjà développée par l'appareil.
        //
        // NeutralToneMapping préserve la teinte des matériaux tout en évitant le
        // clipping des hautes lumières : il n'oblige donc pas à choisir entre
        // fidélité et brûlures.
        //
        // Repli sur ACES si l'opérateur manque : il n'existe que depuis r166.
        this.renderer.toneMapping = THREE.NeutralToneMapping ?? THREE.ACESFilmicToneMapping;

        // 0,83 et non 0,5 : l'implémentation ACES de Three.js applique un GAIN
        // INTERNE, `color *= toneMappingExposure / 0.6`, là où Neutral se
        // contente de `color *= toneMappingExposure`. L'ancien 0,5 sous ACES
        // valait donc un facteur réel de 0,5/0,6 = 0,833, quasiment le neutre.
        // Conserver 0,5 avec Neutral aurait assombri tout le catalogue de 0,74
        // diaphragme, alors que les light_settings ont été calés sous ACES.
        this.renderer.toneMappingExposure = 0.83;

        if ('useLegacyLights' in this.renderer) {
            this.renderer.useLegacyLights = false;
        } else {
            this.renderer.physicallyCorrectLights = true;
        }

        // Optim : pas de tri systématique des objets
        this.renderer.sortObjects = false;

        const bg = toHexColor(this.params.backgroundColor, 0x0f0f0f);
        this.renderer.setClearColor(bg, 1);

        // Ombres
        //
        // ⚠️ ELLES ONT ÉTÉ NEUTRALISÉES SOUS LE MOTEUR UNIFIÉ,
        // puis RÉTABLIES le jour même, la cause du gel ayant été trouvée : ce
        // n'était pas les ombres, c'était `light.castShadow` bascule À FAUX,
        // qui DÉTRUIT le nœud d'ombre sous ce moteur. Tout passe désormais par
        // `poserOmbrePortee` , voir `shared/Ombres.js`, qui porte la
        // démonstration et les numéros de ligne.
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.shadowMap.autoUpdate = true;

        // Contrôle interne des ombres, utilisé par la boucle de rendu
        this._shadowCtl = {
            lastUpdate: 0,
            minInterval: 250,
            lastCamPos: new THREE.Vector3(),
            lastCamQuat: new THREE.Quaternion(),
            frozen: false,
        };

        // UX
        // ⚠️ Reference gardee pour pouvoir le retirer dans `dispose()` : un
        // ecouteur anonyme reste pose sur le canevas d'un viewer detruit et
        // retient, par la fermeture, tout ce qu'elle capture.
        this._onContextMenuCanvas = (e) => e.preventDefault();
        dom.addEventListener('contextmenu', this._onContextMenuCanvas);
        this._domCanvas = dom;
        this.container.appendChild(dom);

        // Canvas caché jusqu’à la fermeture de l’aide
        dom.style.opacity = '1';
        dom.style.pointerEvents = 'auto';

        const overlay = document.getElementById("help-overlay");
        if (overlay) overlay.style.opacity = '0';
    }

    /**
     * Resize du renderer lorsque le container change de taille.
     * Correspond à la partie renderer de onWindowResize().
     */
    resize(width, height) {
        if (!this.renderer) return;

        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(rapportPixels());
    }

    /**
     * Accès aux infos d’ombre utilisées dans la boucle de rendu.
     * (Pour Tegula3D / TegulaPerformanceManager)
     */
    get shadowCtl() {
        return this._shadowCtl;
    }

    set shadowCtl(value) {
        this._shadowCtl = value;
    }

    /**
     * Raccourcis pratiques.
     */
    get domElement() {
        return this.renderer?.domElement || null;
    }

    /** Retire les ecouteurs poses sur le canevas (idempotent). */
    retirerEcouteurs() {
        try { this._domCanvas?.removeEventListener('contextmenu', this._onContextMenuCanvas); } catch { /* deja detruit */ }
        this._domCanvas = null;
        this._onContextMenuCanvas = null;
    }

    /**
     * Libère proprement le renderer WebGL.
     */
    dispose() {
        if (!this.renderer) return;
        this.retirerEcouteurs();
        disposeRenderer(this.renderer);
        this.renderer = null;
    }
}

/**
 * Fonction utilitaire de destruction d’un WebGLRenderer.
 */
export function disposeRenderer(renderer) {
    if (!renderer) return;

    const gl = renderer.getContext();
    const loseContext = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');

    if (loseContext) {
        console.log('🔁 Forcer la libération du contexte WebGL');
        // Invalide définitivement le contexte, comme dans le code original
        loseContext.loseContext();
    }

    // Nettoyage interne du renderer
    if (typeof renderer.dispose === 'function') {
        renderer.dispose();
    }
}
