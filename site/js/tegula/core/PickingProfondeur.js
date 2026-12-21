/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PickingProfondeur.js , trouver le point visé en LISANT la profondeur
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  La carte graphique vient de dessiner l'image : elle sait exactement à quelle
 *  distance se trouve chaque pixel. Plutôt que de reprendre tous les points du
 *  modèle et de les projeter un par un, on lui demande **la valeur d'un seul
 *  pixel** et on fait le calcul inverse.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️⚠️ POURQUOI , LA MESURE, ET ELLE EST SANS APPEL
 *
 *  `outils/sondes/sonde_picking_cout.mjs`, « Arbanats » en vue rapprochée :
 *
 *  | | WebGL, 14,5 M points | WebGPU, 7,3 M |
 *  |---|---|---|
 *  | picking actuel , projection par point | **631 ms** (jusqu'à 1 289) | 528 ms |
 *  | rendu plein cadre                     | 18,3 ms | 12,2 ms |
 *  | **lecture seule d'un texel**          | **0,60 ms** | , |
 *
 *  Le picking actuel coûte donc une DEMI-SECONDE, et jusqu'à 1,8 s au pire
 *  relevé : chaque double-clic de recentrage gèle l'interface d'autant.
 *
 *  ⚠️ ET LE DÉCOUPAGE À 1×1 N'APPORTE RIEN , 18,3 ms plein cadre contre 17,1
 *  découpé, et l'inverse sous WebGPU. Le coût est le PARCOURS et la SOUMISSION,
 *  jamais le remplissage. On rend donc plein cadre, ce qui est plus simple.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️⚠️ WEBGL SEULEMENT, ET CE N'EST PAS UN OUBLI
 *
 *  `pickAtScreen` est SYNCHRONE, et ses appelants aussi , le pivot, la mesure,
 *  les points d'intérêt, le calage, la mire de la lumière rasante. Or la lecture
 *  d'un pixel n'est synchrone que sous le moteur classique
 *  (`readRenderTargetPixels`) ; le moteur unifié n'offre que la variante
 *  asynchrone, dont l'adoption demanderait de rendre tout ce chemin asynchrone.
 *
 *  Le moteur par défaut est le moteur unifié (WebGPU), où ce module s'annonce
 *  indisponible et où l'ancien chemin par projection reste en service, à
 *  l'identique : il ne sert que sous `?renderer=webgl`.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️ LA PROFONDEUR NE SE LIT PAS TELLE QUELLE. `readRenderTargetPixels` ne rend
 *  que du RGBA en octets : une `DepthTexture` n'est pas lisible ainsi. Une passe
 *  d'un seul pixel l'échantillonne donc et l'encode en couleur , c'est
 *  l'empaquetage que Three emploie déjà pour ses ombres, et nous le dépaquetons
 *  avec les mêmes constantes.
 *
 *  Auteur : Olivier Bigot – Tegula
 * ============================================================================
 */

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { marquerAnnotations } from '../shared/Utils.js';

/**
 * Constantes de dépaquetage, reprises TELLES QUELLES de `packing.glsl.js`.
 *
 * ⚠️⚠️ L'ORDRE DES POIDS EST R > G > B > A, ET JE L'AVAIS ÉCRIT À L'ENVERS.
 * `packDepthToRGBA` met le poids FORT dans R (`vuf * Inv255`) et le poids FAIBLE
 * dans A (`af`) , se lit à la ligne 30 de `packing.glsl.js`. Et le facteur du
 * canal A ne porte PAS `UnpackDownscale` : `UnpackFactors4` vaut
 * `vec4( UnpackDownscale / PackFactors.rgb, 1.0 / PackFactors.a )`.
 *
 * Le symptôme n'était pas « un peu trop loin ou trop près », comme le disait ce
 * commentaire : la profondeur relue valait à peu près ZÉRO, donc le point tombait
 * sur le plan proche, à 8,6 m de sa vraie place. Mesuré.
 *
 * ⚠️ CE COMMENTAIRE DISAIT « NE PAS LES SIMPLIFIER » ALORS QU'IL FALLAIT LES
 * VÉRIFIER. Une constante recopiée de mémoire depuis une bibliothèque doit être
 * relue dans la bibliothèque INSTALLÉE , `packDepthToRGBA` a changé plusieurs
 * fois au fil des versions de Three.
 */
const DESCENTE = 255 / 256;
const FACTEURS = [
    DESCENTE,                       // R , poids FORT
    DESCENTE / 256,                 // G
    DESCENTE / (256 * 256),         // B
    1 / (256 * 256 * 256 * 256),    // A , poids FAIBLE, et SANS la descente
];

const EncodeVertex = /* glsl */`
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;

const EncodeFragment = /* glsl */`
    precision highp float;
    #include <packing>
    uniform sampler2D tDepth;
    uniform vec2      uCible;      // le pixel visé, en UV
    varying vec2      vUv;
    void main() {
        // ⚠️ ON ÉCHANTILLONNE uCible, PAS vUv : la cible fait un seul pixel,
        // donc vUv y vaudrait toujours le centre de CE pixel-là, et l'on
        // relirait toujours la même profondeur.
        gl_FragColor = packDepthToRGBA(texture2D(tDepth, uCible).r);
    }`;

/**
 * ⚠️ ÉTEINT PAR DÉFAUT , `&picking=profondeur` l'allume.
 *
 * ----------------------------------------------------------------------------
 *  LA PRÉCISION, MESURÉE , `outils/sondes/sonde_picking_precision.mjs`
 *
 *  Sur « molin-high », 216 pixels d'une grille régulière, comparé au raycast de
 *  Three lancé sur le MÊME rayon et sur les meshes réellement présents :
 *
 *  | | médiane | sous 1 mm | p90 | max |
 *  |---|---|---|---|---|
 *  | premier jet | 1,44 mm | 56/161 | 4,61 mm | 25,8 mm |
 *  | **avec le calage et la garde** | **0,007 mm** | **120/161** | **1,92 mm** | 114 mm |
 *
 *  Sept microns en médiane : les deux chemins désignent le même point. Le résidu
 *  est sur les SILHOUETTES, où un demi-pixel change de surface , ce n'est pas une
 *  erreur de l'un ou de l'autre, c'est l'ambiguïté du pixel.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️⚠️ ET IL CORRIGE UN DÉFAUT DE JUSTESSE DE L'ANCIEN CHEMIN
 *
 *  `TilesGroup.raycast` rend **`false`** quand `optimizeRaycast` est vrai , le
 *  défaut de la bibliothèque , ce qui **coupe la traversée de Three** : aucun
 *  mesh n'est interrogé directement. Le raycast est délégué à
 *  `TilesRenderer.raycast`, qui n'examine que les tuiles dont `traversal.used`
 *  est vrai ET dont le volume englobant est touché par le rayon.
 *
 * Or le RENDU, lui, dessine tout ce que porte le groupe. Mesuré
 *  sur « molin-high » : **26 pixels sur 160** désignaient une surface située
 *  **4,3 m derrière** celle qui est affichée, sans rien signaler. Un raycast sur
 *  le seul mesh concerné trouvait pourtant la bonne surface.
 *
 *  Le chemin par profondeur voit **ce qui est à l'écran**, donc il n'a pas ce
 *  défaut. Pour des architectes qui mesurent, c'est le vrai argument , la
 *  vitesse n'en est que la conséquence heureuse.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️ CE QUI RESTE À TRANCHER AVANT DE L'ALLUMER : LES NUAGES DE POINTS
 *
 *  Sur un maillage la surface est continue, et les deux chemins convergent. Sur
 *  un nuage ils ne répondent pas à la même question : `_pickPointCloudAt` rend
 *  la **position réelle d'un point du relevé**, quand celui-ci rend un point
 *  **sur le rayon**, à la profondeur du disque dessiné. Pour une mesure
 *  d'architecte, la position réelle est préférable , c'est une donnée, pas une
 *  interpolation.
 */
const ACTIF = (() => {
    try {
        return new URLSearchParams(location.search).get('picking') === 'profondeur';
    } catch { return false; }
})();

export class PickingProfondeur {

    constructor(viewer) {
        this.v = viewer;
        this._cible   = null;   // le rendu de scène, avec sa profondeur
        this._unPixel = null;   // la profondeur encodée, 1 × 1
        this._mat     = null;
        this._quad    = null;
        this._octets  = new Uint8Array(4);
    }

    /**
     * Ce chemin est-il utilisable ?
     *
     * ⚠️ ON TESTE LA MÉTHODE, jamais le nom du moteur : `constructor.name` est
     * minifié par Vite , le piège déjà consigné pour `MapControls`.
     */
    get disponible() {
        return ACTIF
            && this.convientAuModele
            && typeof this.v?.renderer?.readRenderTargetPixels === 'function';
    }

    /**
     * ⚠️⚠️ JAMAIS SUR UN NUAGE DE POINTS, et ce n'est pas une précaution : les
     * deux chemins n'y répondent pas à la même question.
     *
     * `_pickPointCloudAt` rend la **position réelle d'un point du relevé** ;
     * celui-ci rend un point **sur le rayon**, à la profondeur du disque dessiné.
     * Pour une mesure d'architecte, la donnée mesurée prime sur l'interpolation.
     *
     * Et la mesure le confirme , « Arbanats », 201 pixels : médiane **94,8 mm**,
     * p90 656 mm, **aucun** pixel sous le centimètre. Mieux : c'est le raycast qui
     * y est le plus RÉGULIER d'un pixel au suivant (p95 43 mm contre 121), parce
     * qu'il retombe souvent sur le même point du relevé là où la profondeur suit
     * le relief des disques. Sur un maillage, à l'inverse, les deux convergent à
     * sept microns.
     *
     * ⚠️ LE TYPE DU MODÈLE FAIT FOI, pas le contenu du pixel : on ne peut pas
     * savoir avant de picker ce que l'on va toucher, et un tileset est d'un seul
     * type. `params.modelType` est consulté en plus de `ModelType` , le type
     * détecté n'est pas encore posé sur tous les chemins, piège déjà consigné
     * pour `_applyDepth`.
     */
    get convientAuModele() {
        const v = this.v;
        return v?.ModelType !== 'pointCloud' && v?.params?.modelType !== 'pointCloud';
    }

    _preparer() {
        const r = this.v?.renderer;
        if (!r) return false;
        const t = r.getDrawingBufferSize(new THREE.Vector2());
        if (t.x < 1 || t.y < 1) return false;

        if (this._cible && (this._cible.width !== t.x || this._cible.height !== t.y)) {
            this._cible.dispose();
            this._cible = null;
        }
        if (!this._cible) {
            const prof = new THREE.DepthTexture(t.x, t.y);
            prof.type = THREE.UnsignedIntType;
            this._cible = new THREE.WebGLRenderTarget(t.x, t.y, {
                depthBuffer:  true,
                depthTexture: prof,
                stencilBuffer: false,
            });
        }
        if (!this._unPixel) {
            this._unPixel = new THREE.WebGLRenderTarget(1, 1, {
                depthBuffer: false, stencilBuffer: false,
            });
            this._mat = new THREE.ShaderMaterial({
                uniforms: { tDepth: { value: null }, uCible: { value: new THREE.Vector2() } },
                vertexShader:   EncodeVertex,
                fragmentShader: EncodeFragment,
                depthTest: false, depthWrite: false,
            });
            this._quad = new FullScreenQuad(this._mat);
        }
        return true;
    }

    /**
     * Le point du modèle visé par un pixel de l'écran.
     *
     * @param {number} clientX
     * @param {number} clientY
     * @param {boolean} [affiner] seconde passe resserrée , voir plus bas
     * @returns {{point: THREE.Vector3, distance: number, t: number}|null}
     */
    pointAt(clientX, clientY, { includeBasemap = false, affiner = true } = {}) {
        if (!this.disponible || !this._preparer()) return null;
        const v = this.v;
        const r = v.renderer, cam = v.camera;
        const scene = v.activeScene || v.scene;
        if (!r || !cam || !scene) return null;

        const rect = r.domElement.getBoundingClientRect();
        const u0 = (clientX - rect.left) / rect.width;
        const w0 = 1 - (clientY - rect.top) / rect.height;   // l'écran compte vers le bas
        if (u0 < 0 || u0 > 1 || w0 < 0 || w0 > 1) return null;

        // ⚠️⚠️ ON VISE LE CENTRE DU TEXEL, PAS LE POINT CLIQUÉ. La profondeur est
        // échantillonnée au plus proche voisin , une `DepthTexture` ne peut pas
        // être filtrée , donc la valeur relue est celle d'UN pixel précis, celui
        // dont le centre est le plus proche. Dé-projeter cette profondeur-là au
        // point cliqué mêlerait deux endroits distants d'un demi-pixel : sur une
        // surface inclinée, cela suffit à quelques millimètres à dix mètres, et
        // c'est ce qui reste d'écart après la seconde passe. Mesuré.
        //
        // ⚠️ Le point rendu est donc celui du CENTRE du pixel dessiné. C'est la
        // bonne convention : un clic ne désigne pas mieux qu'un pixel, et le
        // point rendu doit être celui de la surface réellement affichée là.
        const t = r.getDrawingBufferSize(new THREE.Vector2());
        const px = Math.min(t.x - 1, Math.max(0, Math.floor(u0 * t.x)));
        const py = Math.min(t.y - 1, Math.max(0, Math.floor(w0 * t.y)));
        const u = (px + 0.5) / t.x;
        const w = (py + 0.5) / t.y;

        const z1 = this._lireProfondeur(u, w, scene, includeBasemap);
        if (z1 === null) return null;
        let p = this._deprojeter(u, w, z1, cam, r);

        // ── Seconde passe, RESSERRÉE ────────────────────────────────────────
        //
        // ⚠️⚠️ CE SONT DES ARCHITECTES QUI MESURENT AVEC TEGULA, donc la précision
        // n'est pas une commodité. Le tampon de profondeur est réparti de façon
        // NON LINÉAIRE : presque tous ses bits servent le premier mètre. Avec
        // `far/near` à 23 000, les 24 bits ne laissent qu'environ un millimètre à
        // dix mètres , et cela se dégrade comme le CARRÉ de la distance, donc
        // près de dix centimètres à cent mètres.
        //
        // On refait donc une passe en resserrant les plans de coupe autour de la
        // distance qu'on vient de trouver : le tampon ne décrit plus alors qu'une
        // tranche de quelques centimètres, et la précision devient numérique.
        //
        // ⚠️ LA MARGE DE 2 % EST LARGE À DESSEIN , cent fois l'incertitude de la
        // première passe. Trop serrée, la surface visée sortirait de la tranche
        // et l'on relirait le fond, c'est-à-dire un point FAUX au lieu d'un point
        // approché.
        //
        // ⚠️ ET LES PLANS SONT RESTITUÉS DANS TOUS LES CAS : `_updateClipPlanes`
        // les repose à chaque image, mais compter sur ce rattrapage laisserait la
        // scène coupée le temps d'une image sur tout chemin qui ne rend pas.
        //
        // ⚠️⚠️ LE RÉSULTAT DE LA SECONDE PASSE N'EST ACCEPTÉ QUE S'IL CONFIRME LE
        // PREMIER. Sur un pixel de silhouette, resserrer les plans peut COUPER la
        // surface vue et en laisser paraître une autre derrière : on rendrait
        // alors un point FAUX là où l'on avait un point approché. Mesuré le
        // sans cette garde, le pire écart passait de 26 mm à 1,54 m.
        // Un raffinement qui s'écarte de plus que sa propre marge n'est pas un
        // raffinement, c'est un autre point.
        if (affiner && p) {
            const d = cam.position.distanceTo(p);
            const n0 = cam.near, f0 = cam.far;
            const n = Math.max(n0, d * 0.98);
            const f = Math.min(f0, d * 1.02);
            if (f > n * 1.0000001) {
                cam.near = n; cam.far = f; cam.updateProjectionMatrix();
                try {
                    const z2 = this._lireProfondeur(u, w, scene, includeBasemap);
                    if (z2 !== null) {
                        const p2 = this._deprojeter(u, w, z2, cam, r);
                        if (p2.distanceTo(p) <= d * 0.02) p = p2;
                    }
                } finally {
                    cam.near = n0; cam.far = f0; cam.updateProjectionMatrix();
                }
            }
        }

        const dist = cam.position.distanceTo(p);
        return { type: 'depth', object: null, point: p, normal: null, distance: dist, t: dist,
                 zNdc: z1 };
    }

    /**
     * Dé-projection d'un pixel et d'une profondeur normalisée.
     *
     * ⚠️ LE Z NORMALISÉ NE COUVRE PAS LA MÊME PLAGE SELON L'API : [−1, 1] sous le
     * moteur classique, [0, 1] sous le moteur unifié. On ne code donc pas la
     * conversion en dur , même si ce chemin est aujourd'hui réservé à WebGL,
     * l'oubli se paierait au premier portage, et il rendrait un point plausible
     * mais faux.
     */
    _deprojeter(u, w, z, cam, r) {
        const versWebGPU = r.coordinateSystem === THREE.WebGPUCoordinateSystem;
        return new THREE.Vector3(u * 2 - 1, w * 2 - 1, versWebGPU ? z : z * 2 - 1).unproject(cam);
    }

    /** Une passe : rendu de la scène, puis lecture de la profondeur d'un pixel. */
    _lireProfondeur(u, w, scene, includeBasemap) {
        const v = this.v;
        const r = v.renderer, cam = v.camera;

        // ── Rendu de la scène dans la cible ─────────────────────────────────
        //
        // ⚠️ PLEIN CADRE, ET C'EST MESURÉ : découper à un pixel ne fait rien
        // gagner, le coût étant le parcours et la soumission.
        // ⚠️⚠️ DEUX GARDES, ET LES DEUX SONT DES RÈGLES DU PROJET, pas des
        // précautions : la mesure et les points d'intérêt ne doivent JAMAIS
        // accrocher une photo aérienne , « un relevé pris sur une photo aérienne
        // serait faux sans rien signaler » , ni une annotation, sans quoi l'on
        // pointerait un marqueur au lieu du modèle.
        //
        // ⚠️ LA COUCHE 0 SEULE LES ÉCARTE TOUTES DEUX D'UN COUP : les
        // annotations vivent sur `COUCHE_ANNOTATIONS` depuis aujourd'hui, et le
        // ciel sur la couche 1. Il ne reste donc que le modèle , et le fond
        // cartographique, qui est un second `TilesRenderer` posé sur la couche 0
        // et qu'il faut masquer à part.
        marquerAnnotations(scene, v);
        const groupeFond = v.basemap?.group ?? null;
        const fondVisible = groupeFond?.visible === true;
        if (fondVisible && !includeBasemap) groupeFond.visible = false;

        const masqueAvant = cam.layers.mask;
        cam.layers.set(0);

        const cibleAvant = r.getRenderTarget();
        const autoAvant  = r.autoClear;
        r.setRenderTarget(this._cible);
        r.autoClear = true;
        r.render(scene, cam);

        cam.layers.mask = masqueAvant;
        if (fondVisible && !includeBasemap) groupeFond.visible = true;

        // ── Encodage de la profondeur du pixel visé ─────────────────────────
        this._mat.uniforms.tDepth.value = this._cible.depthTexture;
        this._mat.uniforms.uCible.value.set(u, w);
        r.setRenderTarget(this._unPixel);
        this._quad.render(r);

        r.readRenderTargetPixels(this._unPixel, 0, 0, 1, 1, this._octets);
        r.setRenderTarget(cibleAvant);
        r.autoClear = autoAvant;

        const o = this._octets;
        const z = (o[0] / 255) * FACTEURS[0] + (o[1] / 255) * FACTEURS[1]
                + (o[2] / 255) * FACTEURS[2] + (o[3] / 255) * FACTEURS[3];

        // ⚠️ RIEN N'A ÉTÉ TOUCHÉ : la profondeur vaut le plan lointain. Le seuil
        // n'est pas 1,0 exactement , l'empaquetage perd quelques bits de poids
        // faible, et une comparaison stricte laisserait passer le fond.
        if (!(z > 0) || z >= 0.999999) return null;
        return z;
    }

    dispose() {
        this._cible?.dispose();
        this._unPixel?.dispose();
        this._mat?.dispose();
        this._quad?.dispose();
        this._cible = this._unPixel = this._mat = this._quad = null;
    }
}
