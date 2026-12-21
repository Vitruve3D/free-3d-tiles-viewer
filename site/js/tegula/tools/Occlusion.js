/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ÉLAGAGE PAR OCCLUSION DES TUILES : réglage « Ne pas charger ce
 * qui est caché » du panneau Réglages, inactif par défaut.
 *
 * La bibliothèque n'écarte une tuile que par le TRONC DE VUE : tout ce qui est
 * dans le champ est chargé et raffiné, même derrière un mur ou une butte.
 * Mesuré (`outils/sondes/sonde_occlusion_interieur.mjs`) : dans la nef d'Arbanats,
 * 52 à 66 % des octets chargés dans le champ ne s'affichent sur AUCUN pixel ;
 * 22 à 34 % en vue d'extérieur.
 *
 * Principe : une petite carte de profondeur du groupe des tuiles, capturée au
 * plus quatre fois par seconde, relue de façon asynchrone. À chaque parcours, la
 * boîte englobante de chaque tuile , chargée OU NON, c'est ce qui évite de
 * télécharger ce qui est caché , est projetée sur la carte. Si son point le
 * plus proche est plus loin que la géométrie la plus LOINTAINE des cases
 * qu'elle couvre, la tuile est entièrement cachée : ses enfants ne sont pas
 * chargés. Sur un maillage, une tuile dont TOUS les enfants sont cachés ne mérite
 * pas davantage d'être raffinée : leurs boîtes serrent mieux la matière.
 *
 * ⚠️⚠️ LES OUVERTURES SONT GÉRÉES PAR CONSTRUCTION, et c'est le cœur du choix.
 * La carte est réduite en pyramide en retenant, pour chaque case, la valeur la
 * plus LOINTAINE de ses pixels. Une case qui voit à travers une ouverture ,
 * fût-ce sur un seul pixel , porte donc la profondeur de ce qui est derrière,
 * et rien de ce qui se trouve derrière l'ouverture ne peut être déclaré caché.
 * Le seul cas qui échappe est une ouverture plus étroite qu'un pixel de la
 * carte (la moitié de la résolution d'affichage) : le mur en couvre alors le
 * centre et la ferme.
 *
 * ⚠️ TOUT DOUTE SE RÉSOUT EN « VISIBLE » : boîte qui déborde de la carte, coin
 * derrière la caméra, case vide, caméra trop déplacée depuis la capture. Une
 * erreur dans ce sens charge un peu trop ; l'autre sens trouerait le modèle.
 *
 * ⚠️ LE MOUVEMENT : une ROTATION seule ne change rien à l'occlusion (même
 * centre de projection) ; on teste toujours avec les matrices DE LA CAPTURE.
 * Une TRANSLATION crée de la parallaxe : la boîte est dilatée de
 * `déplacement × focale / profondeur du plus proche occultant`, ce dernier étant
 * cherché AUTOUR DE LA BOÎTE et non dans toute l'image, sans quoi un seul objet
 * au premier plan interdirait de juger tout le reste. Au-delà du dernier rayon de
 * `RAYONS_PX`, la carte est tenue pour périmée à cet endroit.
 *
 * ⚠️ UNE CARTE PÉRIMÉE N'EFFACE PAS LE DERNIER VERDICT : une tuile jugée cachée
 * il y a moins de `SURSIS_CARTES` cartes le reste, le temps qu'une carte neuve
 * tranche. Sinon chaque déplacement redemande au réseau tout ce qui était caché.
 * Pour un nuage, ce sursis ne vaut que pour une tuile pas encore chargée : une
 * tuile chargée s'affiche dans le doute.
 *
 * ⚠️ LA MARGE : une tuile fine peut se trouver légèrement DERRIÈRE la surface
 * grossière de son parent, qui l'approche à son erreur géométrique près. D'où
 * une marge d'une erreur du parent, plus 1 % de la distance. Mesuré sur la nef
 * d'Arbanats : même à marge nulle, aucune tuile visible n'est masquée.
 *
 * ⚠️⚠️ LES NUAGES DE POINTS. Trois différences, détaillées
 * plus bas : un matériau de points dédié (les quads instanciés ne passent pas
 * par le matériau de substitution des maillages), un disque recalé sur la
 * résolution de la carte, et le comblement des interstices entre points, sans
 * lequel la pyramide « la plus lointaine » ne masquait rien. Mesuré dans la nef
 * de Saint-Émilion, préréglage « Détaillé » : 31 % d'octets et 37 % de requêtes
 * en moins, 774 → 379 tuiles affichées, image identique au pixel près. En mode
 * Rayons X on voit au travers des murs : l'élagage s'y suspend (`enService`).
 */
import * as THREE from 'three';
import { TAILLE_POINT_MIN_PX } from '../shared/Utils.js';
import { estUnGlbEntier } from '../shared/TuileUnique.js';
import {
    codeExtreme, construirePyramide, distanceDuCode, largeurRelisible, lignesSansBourrage,
} from '../shared/PyramideProfondeur.js';

const ECHELLE = 0.5;
// Délai minimal entre deux captures. ⚠️ En mouvement, il reste sous les 250 ms du
// parcours de l'arbre (`RenderLoop`) : une carte neuve déclenche son parcours,
// qui remet l'horloge à zéro ; plus lent, l'arbre serait parcouru deux fois par
// carte.
const INTERVALLE_MOUVEMENT_MS = 230;
// À l'arrêt, seules les tuiles qui arrivent changent la carte, et peu : redessiner
// toute la scène à chaque arrivée coûterait plus que ce qu'on y gagne.
const INTERVALLE_ARRET_MS = 750;
// Nombre de cases par côté pour juger une boîte : plus fin, l'empreinte suit
// mieux la forme réelle et l'on masque davantage. Mesuré : 4 → 115 tuiles
// cachées attrapées sur 213, 16 → 152, sans aucune fausse occlusion.
const CASES_MAX = 8;
// Rayons essayés, en pixels de la carte, pour absorber la parallaxe d'un
// déplacement : on garde le premier que les occultants voisins n'obligent pas à
// dépasser. Plus grand, le test reste juste mais cache de moins en moins.
const RAYONS_PX = [8, 24, 64];
// Nombre de cartes pendant lequel un verdict « cachée » survit à une carte
// périmée : environ une seconde de déplacement.
const SURSIS_CARTES = 4;
// Niveau le plus fin de la pyramide d'un maillage : des cases de 4 × 4 pixels.
// Une tuile sur le point d'être raffinée couvre au moins 80 pixels de la carte,
// lus par cases de 8 ou 16 : les niveaux plus fins ne serviraient pas. Un nuage
// masque aussi ses petites tuiles, il garde le pixel.
const BASE_MAILLAGE = 2;
// `LOADED` de la bibliothèque : contenu de la tuile en mémoire.
const CHARGEE = 4;
// Bande de garde : la carte est capturée avec un champ 25 % plus large que
// l'écran. Une boîte qui déborde de la VUE déborde rarement de la carte, et la
// part qui déborde encore est hors de la vue , on peut la rogner, tant que la
// caméra n'a pas tourné au-delà de la bande depuis la capture.
const GARDE = 1.25;
// Couche réservée aux tuiles pendant la passe de profondeur. Les autres
// couches : 0 modèle, 1 ciel, 2 annotations.
export const COUCHE_OCCLUSION = 5;

// ── Nuages de points ─────────────────────────────────────────────────────────
// Un nuage n'écrit dans la carte qu'une pulvérisation de disques : entre deux
// points, on voit au travers, et la pyramide « la plus lointaine » ne déclare
// alors plus rien caché. Deux réglages, mesurés sur Saint-Émilion :
//
// ⚠️ LE DISQUE EST CELUI QUI EST AFFICHÉ, ramené à la résolution de la carte.
// Rendu tel quel dans une cible réduite, il y sortirait 2 à 4 fois trop gros
// (le moteur le compte en pixels LOGIQUES de l'écran, puis le multiplie par
// la densité de pixels) : chaque occultant grossirait d'autant, et les
// ouvertures se refermeraient. `_calerPoints` recale échelle et plancher.
//
// ⚠️ LES INTERSTICES SONT COMBLÉS, PAS LES OUVERTURES : un pixel vide n'est
// rempli que s'il a de la géométrie DES DEUX CÔTÉS, à `COMBLE_PX` pixels de la
// carte au plus, et il prend alors la valeur la plus LOINTAINE des deux , une
// erreur dans ce sens charge un peu trop, jamais ne troue.
const COMBLE_PX = (() => {
    try { const q = parseFloat(new URLSearchParams(location.search).get('occ_comble')); if (Number.isFinite(q) && q >= 0) return Math.round(q); } catch { }
    return 2;
})();
const FACTEUR_DISQUE = (() => {
    try { const q = parseFloat(new URLSearchParams(location.search).get('occ_disque')); if (Number.isFinite(q) && q > 0) return q; } catch { }
    return 1.0;
})();

// ⚠️ UNE PRÉFÉRENCE DE MACHINE, PAS UNE PROPRIÉTÉ DU MODÈLE : elle suit le
// visiteur d'un modèle à l'autre, comme la définition de rendu. Mémorisée dans
// le navigateur (un oubli n'y coûte rien : on retombe sur le défaut), jamais
// en base. `?occlusion=1` ou `=0` l'emporte, pour les sondes.
const CLE_PREFERENCE = 'tegula.occlusion';

export function occlusionPreferee() {
    try {
        const q = new URLSearchParams(location.search).get('occlusion');
        if (q === '1' || q === '0') return q === '1';
        return localStorage.getItem(CLE_PREFERENCE) === '1';
    } catch { return false; }
}

export function definirOcclusionPreferee(oui) {
    try { localStorage.setItem(CLE_PREFERENCE, oui ? '1' : '0'); } catch { /* stockage refusé */ }
}

export class TegulaOcclusion {
    /** Rend l'instance, ou null si le contexte ne s'y prête pas. */
    static creer(v) {
        const R = v.renderer, tr = v.tilesRenderer;
        if (!R?.isWebGPURenderer || !tr) return null;
        if (typeof R.__tegulaMateriauProfondeur !== 'function') return null;
        // Un nuage dessine ses points en quads instanciés : il lui faut sa
        // propre variante du matériau des points, qui sait lire ses attributs.
        if (v.params?.modelType === 'pointCloud' && typeof R.__tegulaPointsTSL !== 'function') return null;
        // Une tuile unique n'a rien à élaguer.
        if (estUnGlbEntier(v.params)) return null;
        return new TegulaOcclusion(v);
    }

    constructor(v) {
        this.v = v;
        this.nuage = v.params?.modelType === 'pointCloud';
        // `?occ_masque=1` : l'ancien régime des maillages (tuile cachée masquée
        // comme hors champ), gardé pour l'avant/après de la mesure des ombres.
        let masque = this.nuage;
        try { if (new URLSearchParams(location.search).get('occ_masque') === '1') masque = true; } catch { }
        this.masque = masque;
        // ⚠️ 'occlusion' ÉCRIT EN TOUTES LETTRES, sans importer `MODE_POINTS` :
        // ce module vit dans le tronc commun, et importer `PointsTSL.js`
        // ferait entrer le système de nœuds dans le paquet de tous les visiteurs.
        this.mat = this.nuage
            ? v.renderer.__tegulaPointsTSL(0.08, v.renderer, false, 'occlusion')
            : v.renderer.__tegulaMateriauProfondeur();
        this.rt = null;
        this.carte = null;
        // Piloté par le réglage « Ne pas charger ce qui est caché » du panneau
        // Réglages. Inactif, le module ne capture rien et ne masque rien : il ne
        // coûte qu'un test de booléen par tuile parcourue.
        this.actif = occlusionPreferee();
        this._enCours = false;
        this._derniere = -Infinity;
        this._sale = true;
        this._neuve = false;      // une carte est arrivée depuis le dernier parcours
        this._pose = new Float64Array(16);
        this._cc = new THREE.Color();
        this._verdict = new WeakMap();   // tuile → numéro de la carte qui l'a jugée cachée
        this.stats = {
            captures: 0, testees: 0, cachees: 0, perimees: 0, sursis: 0,
            erreursRelecture: 0, msCapture: 0, msCarte: 0,
        };
        this._onBascule = () => { this._sale = true; };
        v.tilesRenderer.addEventListener('tile-visibility-change', this._onBascule);
        // Les tuiles rejoignent la couche réservée À LEUR ARRIVÉE, en plus de la
        // couche 0 : la passe se limite à elle, donc ni lumières, ni ciel, ni
        // annotations, ni fond cartographique n'y entrent.
        const marquer = (sc) => sc?.traverse?.((o) => { if (o.isMesh) o.layers.enable(COUCHE_OCCLUSION); });
        this._onCharge = (e) => marquer(e.scene);
        v.tilesRenderer.addEventListener('load-model', this._onCharge);
        marquer(v.tilesRenderer.group);
        const self = this, tr = v.tilesRenderer;
        if (this.masque) {
            // NUAGE : la tuile cachée est MASQUÉE, traitée comme hors champ. Un
            // nuage ne projette pas d'ombre, et en raffinement `ADD` ses
            // ancêtres restent affichés : rien ne se troue.
            this.plugin = {
                name: 'TEGULA_OCCLUSION',
                calculateTileViewError(tile, target) {
                    if (!self.estCachee(tile)) return false;   // « aucune opération »
                    target.inView = false;                      // masque la tuile
                    return true;
                },
            };
            tr.registerPlugin(this.plugin);
        } else {
            // ⚠️⚠️ MAILLAGE : LA TUILE CACHÉE RESTE AFFICHÉE, SEULEMENT DÉCLARÉE
            // ASSEZ PRÉCISE (erreur nulle), donc jamais raffinée. Exigence de
            // produit : les ombres se calculent TOUJOURS sur le modèle entier.
            // Masquée comme hors champ, la toiture vue d'une nef perdait ses
            // enfants raffinés avant que la tuile grossière ne soit rechargée ,
            // et en dernière priorité, celle des tuiles hors champ : le soleil
            // entrait dans l'église le temps du rechargement. Ici la tuile reste dans le jeu affiché, à priorité
            // de chargement ordinaire, et la bibliothèque garde les enfants à
            // l'écran tant qu'elle n'est pas prête, comme pour tout passage à un
            // niveau plus grossier. Seuls ses descendants ne sont plus chargés.
            //
            // ⚠️ PAR LA MÉTHODE DE BASE ET NON PAR UN GREFFON : un greffon ne
            // peut que RELEVER l'erreur (`Math.max` dans
            // `calculateTileViewErrorWithPlugin`), jamais l'abaisser.
            const orig = tr.calculateTileViewError;
            this._erreurOrig = orig;
            tr.calculateTileViewError = function (tile, target) {
                orig.call(this, tile, target);
                if (!target.inView || !self._verdictUtile(tile, target.error)) return;
                if (self.estCachee(tile)) target.error = 0;
            };
        }
        v._occlusion = this;
    }

    // ---------------------------------------------------------------- capture

    /** Actif ET utile : en mode Rayons X on voit au travers des murs, rien n'est caché. */
    get enService() {
        // Des points filtrés par les champs scalaires ne cachent rien : la carte
        // d'occlusion, elle, ne connaît pas les filtres.
        return this.actif && !this.v?.xrayMode && !this.v?.scalaires?.filtreActif;
    }

    /**
     * Le verdict changerait-il quelque chose pour cette tuile d'un maillage ? Oui
     * si elle va être raffinée, ou si elle attend d'être chargée (cachée, elle
     * passe après les tuiles visibles dans la file).
     */
    _verdictUtile(tile, erreur) {
        if (tile.internal?.loadingState !== CHARGEE) return true;
        return tile.children.length > 0 && erreur > this.v.tilesRenderer.errorTarget;
    }

    /** Vrai une seule fois par carte reçue : l'arbre est alors à reparcourir. */
    carteNeuve() {
        const neuve = this._neuve;
        this._neuve = false;
        return neuve;
    }

    tick(now) {
        const cam = this.v.camera;
        if (!this.enService || this._enCours || !cam || !this.v.tilesRenderer) return;
        const e = cam.matrixWorld.elements;
        let bouge = false;
        for (let i = 0; i < 16; i++) if (this._pose[i] !== e[i]) { bouge = true; break; }
        if (!bouge && !this._sale) return;
        if (now - this._derniere < (bouge ? INTERVALLE_MOUVEMENT_MS : INTERVALLE_ARRET_MS)) return;
        this._capturer(now);
    }

    _capturer(now) {
        const v = this.v, R = v.renderer, tr = v.tilesRenderer, cam = v.camera, g = tr.group;
        const el = R.domElement;
        const W = Math.max(64, largeurRelisible(el.clientWidth * ECHELLE * GARDE));
        const H = Math.max(48, Math.round(el.clientHeight * ECHELLE * GARDE));
        if (!this.rt || this.rt.width !== W || this.rt.height !== H) {
            this.rt?.dispose();
            // Un seul canal : c'est tout ce qu'écrit le matériau, et la relecture
            // traverse le bus quatre fois plus légère.
            this.rt = new THREE.RenderTarget(W, H, {
                format: THREE.RedFormat, type: THREE.HalfFloatType, depthBuffer: true,
                minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
            });
        }
        const t0 = performance.now();
        cam.updateMatrixWorld();
        g.updateMatrixWorld();
        // ⚠️ UNE CAMÉRA PROPRE À LA CAPTURE : champ élargi de la bande de garde,
        // et couche des tuiles seule. La caméra du viewer n'est jamais touchée.
        const cc = this.camCap || (this.camCap = new THREE.PerspectiveCamera());
        cc.position.copy(cam.position); cc.quaternion.copy(cam.quaternion); cc.up.copy(cam.up);
        cc.near = cam.near; cc.far = cam.far; cc.aspect = cam.aspect;
        const demi = THREE.MathUtils.degToRad(cam.fov) / 2;
        const demiCap = Math.atan(Math.tan(demi) * GARDE);
        cc.fov = THREE.MathUtils.radToDeg(2 * demiCap);
        cc.updateProjectionMatrix(); cc.updateMatrixWorld(true);
        cc.layers.set(COUCHE_OCCLUSION);
        const M = new THREE.Matrix4().multiplyMatrices(cc.projectionMatrix, cc.matrixWorldInverse).multiply(g.matrixWorld);
        const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
        const avant = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
        const haut = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
        const fpx = H / (2 * Math.tan(demiCap));
        // Rotation tolérée depuis la capture : la largeur de la bande, côté
        // vertical (le plus étroit), avec une marge de moitié.
        const rotMax = 0.5 * (demiCap - demi);
        const cosVisee = Math.cos(rotMax);
        const cosRoulis = Math.cos(2 * rotMax);
        const near = cam.near;
        for (let i = 0; i < 16; i++) this._pose[i] = cam.matrixWorld.elements[i];
        this._sale = false;
        this._derniere = now;

        // ⚠️⚠️ ON REND LA SCÈNE, CAMÉRA LIMITÉE À LA COUCHE DES TUILES, et non le
        // groupe comme racine : rendu comme racine, le groupe ressort NOIR (même
        // ses matériaux d'origine), mesuré. La couche écarte tout le reste, et le
        // fond est retiré le temps de la passe : l'effacement à zéro vaut
        // « infiniment loin ».
        if (this.nuage) this._calerPoints();
        const sc = v.activeScene || v.scene;
        const prevRT = R.getRenderTarget();
        R.getClearColor(this._cc); const ca = R.getClearAlpha();
        const bg = sc.background, ov = sc.overrideMaterial;
        sc.overrideMaterial = this.mat; sc.background = null;
        R.setRenderTarget(this.rt);
        R.setClearColor(0x000000, 0);
        try { R.render(sc, cc); }
        finally {
            sc.overrideMaterial = ov; sc.background = bg;
            R.setRenderTarget(prevRT);
            R.setClearColor(this._cc, ca);
        }
        this.stats.captures++;
        this.stats.msCapture = +(performance.now() - t0).toFixed(2);

        this._enCours = true;
        const id = this.stats.captures;
        R.readRenderTargetPixelsAsync(this.rt, 0, 0, W, H)
            .then((buf) => { if (this.v) this._construire(buf, W, H, { M, camPos, avant, haut, cosVisee, cosRoulis, fpx, near, id }); })
            // Sans carte, tout reste visible : l'échec se compte, il ne se propage pas.
            .catch(() => { this.stats.erreursRelecture++; })
            .finally(() => { this._enCours = false; });
    }

    /**
     * Recale le disque de la carte sur le disque AFFICHÉ. Le moteur compte la
     * taille en pixels logiques puis la multiplie par la densité de pixels ;
     * la carte, elle, vaut `ECHELLE` pixel par pixel logique. D'où l'échelle et
     * le plancher divisés par `densité / ECHELLE`.
     *
     * ⚠️ Le champ de la caméra de capture est élargi de `GARDE`, sa focale est
     * donc divisée d'autant : l'échelle la compense, pour que le disque garde
     * sa taille en pixels de la vue. Le plancher, en pixels, n'en dépend pas.
     */
    _calerPoints() {
        const v = this.v, u = this.mat?.userData?.tegulaPointsUniformes;
        if (!u) return;
        const pcm = v.pointCloudManager;
        const src = pcm?._materiauPartage?.userData?.tegulaPointsUniformes;
        const dpr = v.renderer.getPixelRatio?.() || 1;
        const k = ECHELLE / dpr;
        u.uTaille.value = src?.uTaille?.value ?? pcm?._pointSize ?? 0.08;
        const demiHauteur = src?.uEchelle?.value ?? (v.renderer.domElement.clientHeight / 2);
        u.uEchelle.value = demiHauteur * k * GARDE;
        u.uFacteur.value = FACTEUR_DISQUE;
        if (u.uPlancher) u.uPlancher.value = TAILLE_POINT_MIN_PX * k;
    }

    /**
     * Comble les interstices entre points. Un pixel est un interstice s'il a,
     * à `COMBLE_PX` pixels au plus, de la géométrie NETTEMENT PLUS PROCHE que
     * lui à gauche ET à droite, ou en haut ET en bas , qu'il soit vide ou qu'il
     * laisse voir un point du fond. Il reçoit alors la valeur la plus LOINTAINE
     * de ses voisins retenus, qui reste plus proche que lui.
     *
     * ⚠️⚠️ LES POINTS DU FOND VUS ENTRE LES POINTS PROCHES SONT LE CAS DOMINANT,
     * pas les pixels vides. Mesuré dans la nef de Saint-Émilion : la carte est
     * couverte à 96 %, mais les surfaces proches laissent voir le mur d'en face
     * par des centaines de petits trous, et la pyramide « la plus lointaine »
     * retient précisément ces points-là. Combler les seuls pixels vides ne
     * masquait rien.
     */
    _combler(d, W, H) {   // d : codes 16 bits, comparables sans décodage
        const R = COMBLE_PX;
        if (!R) return d;
        // Distances précalculées une fois (le vide vaut l'infini) : le test
        // « nettement plus proche », de 8 % au moins, devient une comparaison.
        const n = W * H, z = this._z && this._z.length === n ? this._z : (this._z = new Float32Array(n));
        for (let i = 0; i < n; i++) z[i] = distanceDuCode(d[i]);
        // ⚠️ UN TABLEAU NEUF : il devient le niveau 0 de la carte, qu'on ne doit
        // pas réécrire sous les pieds de la précédente.
        const out = d.slice();
        for (let y = 0; y < H; y++) {
            const o = y * W;
            for (let x = 0; x < W; x++) {
                const p = o + x, seuil = 0.92 * z[p];
                let m = Infinity, k, a = 0, b = 0;
                // gauche puis droite
                for (k = 1; k <= R && x - k >= 0; k++) if (z[p - k] < seuil) { a = d[p - k]; break; }
                if (a) for (k = 1; k <= R && x + k < W; k++) if (z[p + k] < seuil) { b = d[p + k]; break; }
                if (a && b) m = a < b ? a : b;
                // haut puis bas
                a = 0; b = 0;
                for (k = 1; k <= R && y - k >= 0; k++) if (z[p - k * W] < seuil) { a = d[p - k * W]; break; }
                if (a) for (k = 1; k <= R && y + k < H; k++) if (z[p + k * W] < seuil) { b = d[p + k * W]; break; }
                if (a && b) { const c = a < b ? a : b; if (c < m) m = c; }
                if (m !== Infinity) out[p] = m;
            }
        }
        return out;
    }

    /** Reçoit la relecture et en fait la carte consultée par les tests. */
    _construire(relu, W, H, meta) {
        const t0 = performance.now();
        // ⚠️ LES LIGNES SONT REMPLIES À 256 OCTETS par la relecture WebGPU.
        const pas = Math.ceil(W * 2 / 256) * 128;
        let codes = lignesSansBourrage(relu, W, H, pas);
        if (this.nuage) codes = this._combler(codes, W, H);
        this.carte = {
            W, H, pyramide: construirePyramide(codes, W, H, this.nuage ? 0 : BASE_MAILLAGE), ...meta,
        };
        this._neuve = true;
        this.stats.msCarte = +(performance.now() - t0).toFixed(2);
    }

    /**
     * Distance de la géométrie la plus lointaine de la carte au pixel (x, y),
     * à la finesse de la pyramide. Pour les bancs.
     */
    distanceEn(x, y) {
        const c = this.carte;
        return distanceDuCode(codeExtreme(c.pyramide, 'loin', x, y, x, y, 1));
    }

    // ------------------------------------------------------------------ tests

    /**
     * Déplacement de la caméra depuis la capture, en unités de la scène ; infini
     * si elle a tourné au-delà de la bande de garde : des régions que la carte n'a
     * jamais vues sont alors entrées dans la vue.
     */
    _deplacement() {
        const c = this.carte, cam = this.v?.camera;
        if (!c || !cam) return Infinity;
        const av = this._av || (this._av = new THREE.Vector3());
        const ht = this._ht || (this._ht = new THREE.Vector3());
        av.set(0, 0, -1).applyQuaternion(cam.quaternion);
        ht.set(0, 1, 0).applyQuaternion(cam.quaternion);
        if (av.dot(c.avant) < c.cosVisee || ht.dot(c.haut) < c.cosRoulis) return Infinity;
        const p = cam.matrixWorld.elements;
        return Math.hypot(p[12] - c.camPos.x, p[13] - c.camPos.y, p[14] - c.camPos.z);
    }

    /**
     * Rayon, en pixels, dont élargir l'empreinte `r` pour absorber un
     * déplacement `t` ; infini si même le plus grand ne suffit pas.
     *
     * Un occultant à la distance z glisse de `t × focale / z` pixels. On cherche le
     * plus proche dans l'empreinte élargie d'un rayon d'essai : si son glissement
     * tient dans ce rayon, aucun autre occultant voisin ne peut faire pire.
     */
    _rayonDeParallaxe(r, t) {
        if (t === 0) return 0;
        const c = this.carte;
        for (const rayon of RAYONS_PX) {
            const x0 = Math.max(0, r.xmin - rayon), x1 = Math.min(c.W - 1, r.xmax + rayon);
            const y0 = Math.max(0, r.ymin - rayon), y1 = Math.min(c.H - 1, r.ymax + rayon);
            if (x0 > x1 || y0 > y1) return 0;   // hors de la carte : rien à juger
            const z = distanceDuCode(codeExtreme(c.pyramide, 'pres', x0, y0, x1, y1, CASES_MAX));
            const glissement = t * c.fpx / z;
            if (glissement <= rayon) return glissement;
        }
        return Infinity;
    }

    estCachee(tile) {
        if (!this.carte || !this.enService) return false;
        const r = this._evaluer(tile);
        if (r.raison === 'perimee') { this.stats.perimees++; return this._enSursis(tile); }
        if (r.raison !== 'teste') { this._verdict.delete(tile); return false; }
        this.stats.testees++;
        if (r.cachee) { this.stats.cachees++; this._verdict.set(tile, this.carte.id); }
        else this._verdict.delete(tile);
        return r.cachee;
    }

    /** Carte périmée : le dernier verdict « cachée » tient encore, s'il est récent. */
    _enSursis(tile) {
        const jugee = this._verdict.get(tile);
        if (jugee === undefined || this.carte.id - jugee > SURSIS_CARTES) return false;
        // Un nuage masque ses tuiles : chargée, elle s'affiche dans le doute.
        if (this.masque && tile.internal?.loadingState === CHARGEE) return false;
        this.stats.sursis++;
        return true;
    }

    /**
     * Le test, détaillé , pour les sondes. Juge la boîte de la tuile, puis, sur un
     * maillage, celles de ses enfants : toutes cachées, il n'y a rien à raffiner.
     * `parEnfants` dit laquelle des deux voies a conclu.
     *
     * ⚠️ PAS POUR UN NUAGE : la tuile y porte ses propres points, affichés en plus
     * de ceux de ses enfants, et un verdict « cachée » la masquerait, elle.
     */
    _evaluer(tile, opts = {}) {
        const r = this._evaluerBoite(tile, opts);
        if (r.raison !== 'teste' && r.raison !== 'case-vide') return r;
        if (r.cachee || this.masque || !tile.children?.length) return r;
        for (const enfant of tile.children) {
            if (!this._evaluerBoite(enfant, opts).cachee) return r;
        }
        return { ...r, raison: 'teste', cachee: true, parEnfants: true };
    }

    /**
     * Juge une boîte. `raison` : pourquoi elle n'a pas pu l'être (`sans-carte`,
     * `perimee`, `sans-volume`, `derriere-camera`, `hors-carte`, `case-vide`) ou
     * `teste`, avec `zmin` (son point le plus proche), `D` (géométrie la plus
     * lointaine sous son empreinte) et `marge`.
     */
    _evaluerBoite(tile, opts) {
        const c = this.carte;
        if (!c) return { raison: 'sans-carte' };
        const pts = this._coinsDe(tile);
        if (!pts) return { raison: 'sans-volume' };
        const t = this._deplacement();
        if (!Number.isFinite(t)) return { raison: 'perimee' };

        // 1. Empreinte de la boîte sur la carte.
        const r = this._projeter(pts);
        if (!r) return { raison: 'derriere-camera' };

        // 2. Élargissement pour la parallaxe, plus un pixel d'arrondi.
        const rayon = this._rayonDeParallaxe(r, t);
        if (!Number.isFinite(rayon)) return { raison: 'perimee' };
        const dil = Math.ceil(rayon) + 1;
        // ⚠️ LA PART D'UNE BOÎTE QUI DÉBORDE DE LA CARTE EST HORS DE LA VUE : la
        // carte couvre la vue PLUS la bande de garde, et la caméra n'a pas tourné
        // au-delà (sinon `_deplacement` aurait rendu l'infini). On la rogne.
        // Une boîte ENTIÈREMENT hors de la carte n'est pas jugée.
        const xmin = Math.max(0, r.xmin - dil), xmax = Math.min(c.W - 1, r.xmax + dil);
        const ymin = Math.max(0, r.ymin - dil), ymax = Math.min(c.H - 1, r.ymax + dil);
        if (xmin > xmax || ymin > ymax) return { raison: 'hors-carte', zmin: r.zmin };

        // 3. Comparaison avec la géométrie la plus lointaine qu'elle couvre.
        const loin = codeExtreme(c.pyramide, 'loin', xmin, ymin, xmax, ymax, opts.cases || CASES_MAX);
        if (loin === 0) return { raison: 'case-vide', zmin: r.zmin };   // on voit au travers
        const D = distanceDuCode(loin);
        const ge = tile.parent?.geometricError ?? tile.geometricError ?? 0;
        const marge = opts.marge ?? ((Number.isFinite(ge) ? ge : 0) + 0.01 * r.zmin);
        return { raison: 'teste', zmin: r.zmin, D, marge, cachee: r.zmin > D + marge };
    }

    /** Les huit coins du volume englobant d'une tuile, dans le repère du groupe. */
    _coinsDe(tile) {
        const bv = tile.engineData?.boundingVolume;
        if (!bv) return null;
        const obb = bv.obb || bv.regionObb;
        if (obb?.points) return obb.points;
        if (!bv.sphere) return null;
        const { center, radius: R } = bv.sphere;
        const pts = this._coins || (this._coins = Array.from({ length: 8 }, () => new THREE.Vector3()));
        for (let i = 0; i < 8; i++) {
            pts[i].set(
                center.x + (i & 1 ? R : -R),
                center.y + (i & 2 ? R : -R),
                center.z + (i & 4 ? R : -R),
            );
        }
        return pts;
    }

    /**
     * Rectangle de pixels couvert par huit coins, et distance du plus proche ;
     * null si un coin passe derrière la caméra de la capture.
     */
    _projeter(pts) {
        const c = this.carte, m = c.M.elements;
        let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity, zmin = Infinity;
        for (const p of pts) {
            const w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
            if (!(w > c.near)) return null;
            const x = (m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) / w;
            const y = (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) / w;
            const px = (x * 0.5 + 0.5) * c.W;
            const py = (0.5 - y * 0.5) * c.H;
            xmin = Math.min(xmin, px); xmax = Math.max(xmax, px);
            ymin = Math.min(ymin, py); ymax = Math.max(ymax, py);
            zmin = Math.min(zmin, w);
        }
        return {
            xmin: Math.floor(xmin), xmax: Math.ceil(xmax),
            ymin: Math.floor(ymin), ymax: Math.ceil(ymax), zmin,
        };
    }

    /**
     * Pour la réconciliation : cette tuile doit-elle rester masquée ? Seul un nuage
     * MASQUE ses tuiles cachées ; un maillage les garde affichées (voir le
     * constructeur), la réconciliation n'a rien à écarter.
     */
    cachee(tile) {
        return this.masque && this.enService && !!this._evaluer(tile).cachee;
    }

    /** Bascule depuis le panneau : rend aussitôt les tuiles masquées, ou relance la carte. */
    activer(oui) {
        const v = this.v;
        this.actif = !!oui;
        this.carte = null;
        this._verdict = new WeakMap();
        this._sale = true; this._derniere = -Infinity;
        if (!v) return;
        try { v.tilesRenderer?.update(); } catch { }
        v._pokeActivity?.(); v.requestRender?.();
        v.setLowPowerMode?.(false); v._exitSuperLowAndWake?.('occlusion');
    }

    dispose() {
        const v = this.v;
        if (!v) return;
        try { v.tilesRenderer?.removeEventListener('tile-visibility-change', this._onBascule); } catch { }
        try { v.tilesRenderer?.removeEventListener('load-model', this._onCharge); } catch { }
        try { if (v.tilesRenderer?.plugins?.includes(this.plugin)) v.tilesRenderer.unregisterPlugin(this.plugin); } catch { }
        try { if (this._erreurOrig && v.tilesRenderer) v.tilesRenderer.calculateTileViewError = this._erreurOrig; } catch { }
        try { this.rt?.dispose(); } catch { }
        try { this.mat?.dispose(); } catch { }
        if (v._occlusion === this) v._occlusion = null;
        this.v = null; this.carte = null; this.rt = null;
    }
}
