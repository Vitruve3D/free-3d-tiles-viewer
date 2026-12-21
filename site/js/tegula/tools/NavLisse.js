/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  NavLisse.js , navigation lissée dans le temps et guidée par la surface
 * ============================================================================
 *
 *  Rôle
 *    Donne au zoom, à la rotation et au panoramique un mouvement court, continu
 *    et indépendant de la cadence d'affichage.
 *
 *  ⚠️ ALLUMÉ PAR DÉFAUT. `&nav=0` rend la navigation des contrôleurs de three,
 *  qui sert de témoin à toute comparaison ; `&nav=nira` a le même effet que
 *  l'absence de paramètre.
 *
 *  Pourquoi, avec OrbitControls seul :
 *    - `_scale` est remis à 1 à chaque `update()` : un cran de molette déplace
 *      la caméra de près de 10 % EN UNE SEULE IMAGE ;
 *    - `dampingFactor` est une fraction PAR IMAGE : la glissade dépend de la
 *      cadence, donc change quand un gros modèle ralentit ;
 *    - une image lente devient un saut, tout étant calculé par image.
 *
 *  PHASE 1, dans le TEMPS :
 *    A. le zoom accumule les crans dans une cible, que la caméra rejoint par
 *       une exponentielle en temps (`1 - exp(-dt/tau)`) ;
 *    B. l'amortissement de rotation et de panoramique est une constante de
 *       temps : `dampingFactor = 1 - exp(-dt/tau)` recalculé à chaque image ;
 *    C. le pas de zoom par image est borné, et `dt` l'est aussi : une image
 *       lente ne fait pas de bond, un blocage ne se rattrape pas d'un coup.
 *
 *  PHASE 2, la SURFACE (famille OrbitControls, `&surface=0` la coupe) : le pas
 *  de zoom est une part de la distance au point de matière visé sous le curseur,
 *  et le pivot suit la profondeur de la surface (début d'un glissé, fin d'un
 *  panoramique), toujours posé sur l'axe de visée pour que la vue ne saute pas.
 *
 *  Réglages d'essai : `&zoom_tau=<ms>`, `&zoom_pas=<ln par cran>`,
 *  `&zoom_accel=<facteur>`, `&inertie_tau=<ms>`, `&rot=` et `&pan=` (facteurs),
 *  `&pivot_delai=<ms>`.
 *
 *  ⚠️ LA MOLETTE EST INTERCEPTÉE EN CAPTURE sur le canevas, avec
 *  `stopImmediatePropagation` : OrbitControls et ArcballControls posent chacun
 *  leur propre écouteur, et les laisser agir doublerait le zoom. Le réveil de
 *  la boucle (`_pokeActivity`) est donc rejoué ici, l'écouteur d'activité du
 *  canevas ne recevant pas l'événement.
 *
 *  Dépendances : three, OrbitControls, `shared/Utils.js` (dont `seuilLocal`),
 *  `shared/Pointeur.js`.
 * ==========================================================================*/

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { isPointCloudTile, getModelSize, navigationConfisquee, seuilLocal } from '../shared/Utils.js';
import { pointeurGrossier } from '../shared/Pointeur.js';

// ---------------------------------------------------------------------------
//  Réglages
// ---------------------------------------------------------------------------

function _reglage(nom, defaut) {
    try {
        const q = new URLSearchParams(location.search).get(nom);
        const n = Number(q);
        if (q !== null && Number.isFinite(n) && n > 0) return n;
    } catch { /* hors navigateur */ }
    return defaut;
}

export function navLisseDemandee() {
    try { return new URLSearchParams(location.search).get('nav') !== '0'; }
    catch { return false; }
}

/** Constante de temps du zoom, en ms. */
export const ZOOM_TAU_MS = 80;
/** Logarithme du rapport de distance par cran (0,10 ≈ 9,5 %). */
export const ZOOM_PAS_LN = 0.10;
/**
 * Constante de temps de la glissade, en ms. 75 ms vaudraient la fraction de 0,2
 * par image d'OrbitControls à 60 im/s ; la valeur retenue glisse plus longtemps.
 */
export const INERTIE_TAU_MS = 180;
/** Idem au doigt (`pointer: coarse`). */
export const INERTIE_TAU_TACTILE_MS = 220;
/** Facteur de rotation au doigt (0,5 à la souris) : vitesse effective 0,45. */
export const ROT_FACTEUR_TACTILE = 0.6;
/** Facteurs sur rotateSpeed / panSpeed (réglage perceptif). */
export const ROT_FACTEUR = 0.5;
export const PAN_FACTEUR = 0.4;
/**
 * Borne de `dt`, en ms : après un blocage (onglet masqué, long ramasse-miettes)
 * on ne rattrape pas tout d'un coup.
 *
 * ⚠️ Une borne trop basse ralentit le mouvement sur une machine lente : à
 * 10 im/s, borner `dt` à 50 ms le ferait avancer deux fois moins vite que le
 * temps réel. C'est `PAS_MAX_LN` qui empêche les bonds, pas cette borne.
 */
export const DT_MAX_MS = 100;
/** Pas de zoom maximal par image, en logarithme (≈ 14 %). */
export const PAS_MAX_LN = 0.15;
/**
 * Une grande cible (clic molette, ×1,8, soit 0,59 en logarithme : six crans
 * d'un coup) allonge la constante de temps, jusqu'à ×1,6, sans quoi son premier
 * pas dépasse 11 % par image. Au-delà de ~0,5 de cible, plus de gain.
 */
export const TAU_GRANDE_CIBLE = 1.6;
/** Cible de zoom maximale accumulée, en logarithme (≈ ×2,5). */
export const CIBLE_MAX_LN = Math.log(2.5);

/** Distance minimale à une surface, en mètres, quand `minDistance` vaut 0. */
export const DIST_SURFACE_MIN_M = 0.02;
/** Une visée ne dure pas plus de ça (ms) : au-delà on n'attend plus la touche. */
export const BUDGET_VISER_MS = 25;
/** Nombre maximal de tuiles dont on parcourt la géométrie par visée. */
export const MAX_TUILES_VISEES = 10;
/** Le point visé reste valable ce temps après le dernier cran (ms). */
export const DEBUT_GESTE_MS = 500;
/** Déplacement du curseur (px) au-delà duquel on vise de nouveau. */
export const DEPL_CURSEUR_PX = 14;
/** Accélération maximale des crans consécutifs, en mode surface. */
export const ACCEL_MAX = 3;
/** Cosinus minimal entre la visée et le rayon du curseur (rayon très oblique). */
export const COS_MIN = 0.2;
/** Recentrage du pivot après un panoramique : délai sans mouvement (ms). */
export const PIVOT_DELAI_MS = 0;
/** Déplacement minimal (px) pour qu'un glissé droit compte comme un geste. */
export const PIVOT_PAN_PX = 6;
/**
 * Déplacement de la caméra, en part de la plus grande dimension du MODÈLE,
 * au-dessous duquel le pivot ne bouge pas. Proportionnel à la taille de la
 * scène : 2 cm sont un vrai déplacement sur un biface, 2 cm ne sont rien sur
 * une cathédrale.
 */
export const PIVOT_DEPL_FRAC = 0.01;
/** Écart relatif de profondeur sous lequel le pivot ne bouge pas (anti-tremblement). */
export const PIVOT_SEUIL = 0.10;

// ---------------------------------------------------------------------------
//  Mathématiques pures (éprouvées sans navigateur)
// ---------------------------------------------------------------------------

const borner = (x, a, b) => Math.min(Math.max(x, a), b);

/**
 * Fraction du chemin restant parcourue en `dtMs`, pour une constante de temps
 * `tauMs`. Indépendante de la cadence : deux demi-pas de 8 ms valent un pas
 * de 16 ms.
 */
export function fractionTemporelle(dtMs, tauMs) {
    if (!(dtMs > 0) || !(tauMs > 0)) return 0;
    return 1 - Math.exp(-dtMs / tauMs);
}

/**
 * Constante de temps adaptée à l'AMPLITUDE de la cible : celle d'un cran
 * jusqu'à 0,1, puis croissante jusqu'à `TAU_GRANDE_CIBLE` à 0,5.
 *
 * ⚠️ ELLE SE FIGE À LA SAISIE, jamais à chaque image : recalculée sur le reste
 * qui diminue, elle rendrait le mouvement DÉPENDANT DE LA CADENCE, ce que tout
 * ce module existe pour supprimer.
 */
export function tauPourCible(cibleAbs, tauBase) {
    const x = borner((cibleAbs - 0.1) / 0.4, 0, 1);
    return tauBase * (1 + (TAU_GRANDE_CIBLE - 1) * x);
}

/**
 * Un pas de zoom lissé. `restant` est le logarithme du rapport de distance
 * encore à parcourir (négatif = on s'approche).
 * Rend `{ pas, restant }` : ce qu'on applique à cette image, et ce qui reste.
 */
export function pasZoomLisse(restant, dtMs, tauMs, pasMax = PAS_MAX_LN) {
    if (Math.abs(restant) < 1e-5) return { pas: 0, restant: 0 };
    let pas = restant * fractionTemporelle(dtMs, tauMs);
    pas = borner(pas, -pasMax, pasMax);
    let reste = restant - pas;
    // Sous 1e-4 on termine d'un coup : l'exponentielle n'arrive jamais à zéro.
    if (Math.abs(reste) < 1e-4) { pas += reste; reste = 0; }
    return { pas, restant: reste };
}

/**
 * Nouvelle distance après un pas, bornée par `min` et `max`.
 * ⚠️ ON NE POUSSE JAMAIS DEHORS : si la caméra est déjà sous `min` (ou au-delà
 * de `max`), on ne la ramène pas brutalement dans la plage, on la laisse où
 * elle est. Rend `{ distance, bloque }`.
 */
export function distanceApresPas(d, pas, min, max) {
    const nd = d * Math.exp(pas);
    if (pas < 0) {
        // Plancher : `min`, sauf si l'on est déjà dessous, auquel cas on reste.
        const plancher = Math.min(d, min);
        return nd <= plancher ? { distance: plancher, bloque: true }
                              : { distance: nd, bloque: false };
    }
    if (pas > 0) {
        const plafond = Math.max(d, max);
        return nd >= plafond ? { distance: plafond, bloque: true }
                             : { distance: nd, bloque: false };
    }
    return { distance: d, bloque: false };
}

/** Variation de distance d'un événement molette, en logarithme. */
export function lnDepuisMolette(deltaY, deltaMode, ctrlKey, pasLn = ZOOM_PAS_LN) {
    const px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY;
    // Un pincement de pavé tactile arrive en `ctrlKey` avec de petits deltas.
    return pasLn * (px * (ctrlKey ? 5 : 1)) / 100;
}

/**
 * Facteur d'accélération des crans CONSÉCUTIFS, 1 pour le premier, jusqu'à `max`.
 *
 * ⚠️ NÉCESSAIRE DÈS QUE LE PAS SUIT LA DISTANCE À LA SURFACE : un cran vaut alors
 * ~10 % d'une distance qui peut être de quelques centimètres, et s'éloigner
 * d'un mur collé demanderait des dizaines de crans. Sans accélération le zoom de
 * près serait doux à l'approche et INTERMINABLE au recul.
 */
export function accelerationMolette(n, max = ACCEL_MAX) {
    return Math.min(max, 1 + 0.35 * Math.max(0, n - 1));
}

/** Profondeur du point `P` sur l'axe de visée `fwd` (négative : derrière). */
export function profondeurSurAxe(cam, fwd, P) {
    return (P.x - cam.x) * fwd.x + (P.y - cam.y) * fwd.y + (P.z - cam.z) * fwd.z;
}

/**
 * Profondeur à laquelle poser le pivot après un panoramique, ou `null` pour
 * ne rien changer.
 *
 *   - une touche au centre de la vue : sa profondeur sur l'axe ;
 *   - rien au centre : on GARDE la profondeur précédente (la cible reste sur
 *     l'axe pendant un panoramique, la vue ne change pas), sauf si elle sort
 *     des bornes du contrôleur, auquel cas on prend l'estimation des volumes
 *     englobants ;
 *   - un écart relatif inférieur à `seuil` ne déplace pas le pivot : sur une
 *     surface rugueuse (ou un nuage, entre deux points) il tremblerait.
 */
export function profondeurPivot({ prec, hit, volumes, min = 0, max = Infinity, seuil = PIVOT_SEUIL }) {
    const valide = (x) => Number.isFinite(x) && x > 1e-6;
    let cible;
    if (valide(hit)) cible = hit;
    else if (valide(prec) && prec >= min && prec <= max) return null;
    else if (valide(volumes)) cible = volumes;
    else return null;
    cible = borner(cible, min, max);
    if (valide(prec) && Math.abs(cible - prec) / prec < seuil) return null;
    return cible;
}

/**
 * Le panoramique a-t-il assez déplacé la caméra pour justifier un recentrage ?
 * `tailleModele` inconnue (modèle pas encore mesuré) : on ne bloque pas.
 */
export function deplacementSuffisant(deplacement, tailleModele, frac = PIVOT_DEPL_FRAC) {
    if (!(tailleModele > 0)) return deplacement > 0;
    return deplacement >= frac * tailleModele;
}

/**
 * Nouvelle position de la caméra qui s'approche (`pas` < 0) ou s'éloigne du
 * point `P` de la SURFACE, en restant sur la droite caméra → `P`.
 *
 * C'est la distance à la SURFACE, pas à la cible du contrôleur, qui fixe le pas :
 * un cran vaut ~10 % de ce qui sépare de la matière. Le pas rétrécit donc en
 * approchant (une asymptote : jamais de traversée) et le zoom converge vers le
 * point visé plutôt que vers le centre du modèle.
 *
 * `standoff` est la distance MINIMALE de la caméra à la surface, mesurée sur
 * l'AXE de visée : le rayon du curseur est oblique, on la rapporte donc à son
 * cosinus pour que la profondeur reste au-dessus de `minDistance` (sans quoi
 * `OrbitControls.update()` repousserait la caméra).
 *
 * Rend `{ position, bloque }` ; `out` est réutilisé.
 */
export function positionApresPasSurface(cam, P, fwd, pas, standoff, out = new THREE.Vector3()) {
    out.copy(cam).sub(P);
    const d = out.length();
    if (!(d > 0)) { out.copy(cam); return { position: out, bloque: true }; }
    const cos = borner(profondeurSurAxe(cam, fwd, P) / d, COS_MIN, 1);
    const r = distanceApresPas(d, pas, standoff / cos, Infinity);
    out.multiplyScalar(r.distance / d).add(P);
    return { position: out, bloque: r.bloque };
}

// ---------------------------------------------------------------------------
//  La classe
// ---------------------------------------------------------------------------

/**
 * La navigation lissée d'un viewer : créée après le chargement d'un modèle,
 * libérée avec le viewer. Exposée en `v._navLisse`.
 *
 * Membres publics : `tick`, `zoomer`, `viser`, `recentrerPivot`, `enMouvement`,
 * `etat` (le zoom en cours), `surface` (le point visé) et `dispose`.
 */
export class NavLisse {
    #v;
    #dom;

    // Réglages, lus une fois à la construction.
    #tauZoom;
    #pasLn;
    #tauInertie;
    #facteurRot;
    #facteurPan;
    #accelMax;

    // PHASE 2, la SURFACE. `&surface=0` la désactive (phase 1 seule, pour
    // comparer). Elle ne vaut que pour la famille OrbitControls : ArcballControls
    // (objets isolés) n'a ni cible reposable ni orbite autour d'un point de la
    // scène.
    #surfaceDemandee = (() => {
        try { return new URLSearchParams(location.search).get('surface') !== '0'; }
        catch { return true; }
    })();

    /** Vitesses d'origine de chaque contrôleur rencontré. */
    #vitessesBase = new WeakMap();

    /** Dernier mouvement de la caméra : date et pose. */
    #mvt = { dernier: -1e9, pos: new THREE.Vector3(), quat: new THREE.Quaternion() };

    /** Le zoom en cours : logarithme restant, horloge, constante de temps. */
    etat;

    // Objets de travail, réutilisés d'un appel à l'autre.
    #tmp = new THREE.Vector3();
    #raycaster = new THREE.Raycaster();
    #rayLocal = new THREE.Ray();
    #origLocale = new THREE.Vector3();
    #ech = new THREE.Vector3();
    #fwd = new THREE.Vector3();
    #ndc = new THREE.Vector2();
    #tmp2 = new THREE.Vector3();

    /** État du point de surface visé pour le geste en cours. */
    surface = {
        P: new THREE.Vector3(), aP: false,
        camEcrite: new THREE.Vector3(),
        tInput: 0, xP: 0, yP: 0,
        nConsec: 0, dir: 0, tCran: 0,
        couts: [], desactive: false, dernierCout: 0,
    };

    /** Un glissé droit (panoramique), suivi d'un repos de `PIVOT_DELAI_MS`. */
    #pan = { actif: false, x: 0, y: 0, bouge: false, minuteur: 0, cam0: new THREE.Vector3() };

    /**
     * Lit les réglages et pose les écouteurs du canevas.
     *
     * ⚠️ Les écouteurs d'une même cible s'exécutent dans leur ordre de pose :
     *    le choix du pivot précède le début du panoramique.
     *
     * @param {object}      v   instance Tegula3D
     * @param {HTMLElement} dom le canevas du renderer
     */
    constructor(v, dom) {
        this.#v = v;
        this.#dom = dom;

        this.#tauZoom   = _reglage('zoom_tau', ZOOM_TAU_MS);
        this.#pasLn     = _reglage('zoom_pas', ZOOM_PAS_LN);
        // Au doigt la glissade est plus longue : le geste paraît plus doux. Une
        // constante de TEMPS, donc la même quelle que soit la cadence.
        this.#tauInertie = _reglage('inertie_tau', pointeurGrossier() ? INERTIE_TAU_TACTILE_MS : INERTIE_TAU_MS);

        // Rotation et panoramique plus lents : 1 tour par hauteur d'écran est trop
        // vif de près. `&rot=` et `&pan=` sont des FACTEURS sur la vitesse de base.
        this.#facteurRot = _reglage('rot', pointeurGrossier() ? ROT_FACTEUR_TACTILE : ROT_FACTEUR);
        this.#facteurPan = _reglage('pan', PAN_FACTEUR);

        this.etat = { restant: 0, dernier: 0, tau: this.#tauZoom };
        this.#accelMax = _reglage('zoom_accel', ACCEL_MAX);

        dom.addEventListener('wheel', this.#onWheel, { capture: true, passive: false });
        dom.addEventListener('pointerdown', this.#onPointerDown, { capture: true, passive: true });
        dom.addEventListener('pointerdown', this.#onPanDown, { capture: true, passive: true });
        dom.addEventListener('pointermove', this.#onPanMove, { capture: true, passive: true });
        dom.addEventListener('pointerup', this.#onPanUp, { capture: true, passive: true });
        dom.addEventListener('pointercancel', this.#onPanCancel, { capture: true, passive: true });

        console.info(`🧭 nav=nira : zoom τ=${this.#tauZoom} ms, pas=${this.#pasLn}, inertie τ=${this.#tauInertie} ms`);
    }

    // ── Conditions et accès ─────────────────────────────────────────────────

    #peutAgir() {
        const v = this.#v;
        const c = v.controls;
        const cam = c?.object || v.camera;
        return !!(c && c.target && cam?.isPerspectiveCamera
            && c.enabled !== false && v._interiorState !== 'inside');
    }

    #estOrbite() {
        const v = this.#v;
        return v.controls instanceof OrbitControls;
    }

    #surfaceOK() {
        return this.#surfaceDemandee && !this.surface.desactive && this.#estOrbite();
    }

    #camDe() {
        const v = this.#v;
        return v.controls?.object || v.camera;
    }

    #bornesDistance(c) {
        return {
            min: Number.isFinite(c.minDistance) ? c.minDistance : 0,
            max: Number.isFinite(c.maxDistance) ? c.maxDistance : Infinity,
        };
    }

    // ── La visée de la surface ──────────────────────────────────────────────

    /**
     * Le premier point de matière sur le rayon du curseur.
     *
     * ⚠️⚠️ DEUX ÉTAGES, comme la sonde du détecteur intérieur : les volumes
     * englobants des tuiles actives éliminent d'abord (la bibliothèque les tient
     * à jour sans lire un sommet), puis on ne parcourt que la géométrie de
     * quelques tuiles, sous un BUDGET. `pickAtScreen`, rapide sur WebGL
     * (profondeur GPU), coûte des centaines de ms sur un gros nuage sous WebGPU.
     *
     * ⚠️ LA DISTANCE D'UN VOLUME EST UNE BORNE INFÉRIEURE de la distance à la
     * matière qu'il contient : sur un maillage on peut donc s'arrêter dès que
     * le prochain volume est plus loin que la meilleure touche. Sur un nuage les
     * tuiles s'EMPILENT (raffinement ADD) et les grossières enveloppent la
     * caméra : on parcourt les plus fines d'abord.
     */
    #tireSurface(clientX, clientY) {
        const v = this.#v;
        const tr = v.tilesRenderer, group = tr?.group, tuiles = tr?.activeTiles;
        const cam = this.#camDe();
        const inverse = group?.matrixWorldInverse;
        if (!group || !tuiles || tuiles.size === 0 || !cam || !inverse) return null;

        const rect = this.#dom.getBoundingClientRect();
        this.#ndc.set(((clientX - rect.left) / rect.width) * 2 - 1,
                -((clientY - rect.top) / rect.height) * 2 + 1);
        this.#raycaster.setFromCamera(this.#ndc, cam);
        const { origin, direction } = this.#raycaster.ray;
        this.#rayLocal.set(origin, direction).applyMatrix4(inverse);
        this.#origLocale.copy(origin).applyMatrix4(inverse);
        this.#ech.setFromMatrixScale(group.matrixWorld);
        const sc = Math.max(this.#ech.x, this.#ech.y, this.#ech.z) || 1;

        const nuage = v.ModelType === 'pointCloud' || v.params?.modelType === 'pointCloud';
        const cands = [];
        for (const tile of tuiles) {
            const bv = tile.engineData?.boundingVolume;
            if (!bv || !tile.engineData?.scene || !bv.intersectsRay(this.#rayLocal)) continue;
            cands.push({ tile, d: bv.distanceToPoint(this.#origLocale) * sc });
        }
        if (cands.length === 0) return null;
        if (nuage) cands.sort((a, b) => (a.tile.geometricError - b.tile.geometricError) || (a.d - b.d));
        else cands.sort((a, b) => a.d - b.d);

        // Seuil de sélection d'un nuage : lié à l'ESPACEMENT mesuré, pas à la
        // taille du modèle (le détecteur intérieur prend 0,3 m, trop large pour
        // viser à quelques centimètres d'une surface).
        let seuil = 0;
        if (nuage) {
            const esp = v.pointCloudManager?.espacementDuFrustum?.(4) || 0;
            seuil = esp > 0 ? borner(1.5 * esp, 0.01, 0.3) : 0.1;
        }
        this.#raycaster.near = 0;
        this.#raycaster.far = Infinity;

        const t0 = performance.now();
        let meilleur = null, n = 0;
        for (const c of cands) {
            if (!nuage && meilleur && c.d > meilleur.distance) break;
            if (n++ >= MAX_TUILES_VISEES || performance.now() - t0 > BUDGET_VISER_MS) break;
            const scene = c.tile.engineData.scene;
            if (nuage) {
                let porteur = null;
                scene.traverse(o => { if (!porteur && o.isPoints) porteur = o; });
                this.#raycaster.params.Points = { threshold: porteur ? seuilLocal(porteur, seuil) : seuil };
            }
            const hits = this.#raycaster.intersectObject(scene, true);
            const hit = nuage ? hits[0] : hits.find(h => !isPointCloudTile(h.object));
            if (hit && (!meilleur || hit.distance < meilleur.distance)) meilleur = hit;
        }
        return meilleur ? { point: meilleur.point.clone(), distance: meilleur.distance } : null;
    }

    /**
     * ⚠️ UNE VISÉE QUI COÛTE TROP SE COUPE ELLE-MÊME : si la médiane des
     * dernières dépasse 45 ms, la phase 2 s'éteint pour ce modèle et l'on
     * retombe sur la phase 1. Mieux vaut un zoom lissé qu'un zoom qui bloque.
     */
    viser(clientX, clientY) {
        if (this.surface.desactive) return null;
        const t0 = performance.now();
        const r = this.#tireSurface(clientX, clientY);
        this.surface.dernierCout = performance.now() - t0;
        this.surface.couts.push(this.surface.dernierCout);
        if (this.surface.couts.length > 8) this.surface.couts.shift();
        if (this.surface.couts.length >= 4) {
            const m = [...this.surface.couts].sort((a, b) => a - b)[this.surface.couts.length >> 1];
            if (m > 45) {
                this.surface.desactive = true;
                this.surface.aP = false;
                console.info(`🧭 nav=nira : visée de surface trop coûteuse (${m.toFixed(0)} ms), phase 1 seule`);
            }
        }
        return r;
    }

    #viserCentre() {
        const r = this.#dom.getBoundingClientRect();
        return this.viser(r.left + r.width / 2, r.top + r.height / 2);
    }

    #cameraIntacte() {
        const cam = this.#camDe();
        return this.surface.aP && !!cam && cam.position.distanceTo(this.surface.camEcrite)
            <= 1e-6 * Math.max(1, cam.position.distanceTo(this.surface.P));
    }

    /**
     * Fixe (ou conserve) le point de surface du geste en cours. Il reste valable
     * `DEBUT_GESTE_MS` après le dernier cran, tant que la caméra n'a été bougée
     * que par nous et que le curseur n'a pas bougé de plus de `DEPL_CURSEUR_PX`.
     * Sans touche sous le curseur (ciel, trou) on vise le centre de l'écran ;
     * sans rien, on retombe sur la phase 1.
     */
    #majSurface(x, y) {
        const now = performance.now();
        const garde = this.surface.aP && now - this.surface.tInput < DEBUT_GESTE_MS && this.#cameraIntacte()
            && Math.hypot(x - this.surface.xP, y - this.surface.yP) < DEPL_CURSEUR_PX;
        this.surface.tInput = now;
        if (garde) return;
        const hit = this.viser(x, y) || this.#viserCentre();
        if (hit) {
            this.surface.P.copy(hit.point); this.surface.aP = true; this.surface.xP = x; this.surface.yP = y;
            this.surface.camEcrite.copy(this.#camDe().position);
        } else {
            this.surface.aP = false;
        }
    }

    // ── Le zoom ─────────────────────────────────────────────────────────────

    #onWheel = (e) => {
        const v = this.#v;
        // On laisse passer ce qu'on ne sait pas lisser (navigation intérieure,
        // caméra orthographique, contrôles désactivés).
        if (!this.#peutAgir()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        let ln = lnDepuisMolette(e.deltaY, e.deltaMode, e.ctrlKey, this.#pasLn);
        if (this.#surfaceOK()) {
            this.#majSurface(e.clientX, e.clientY);
            if (this.surface.aP) {
                const now = performance.now(), sens = Math.sign(ln);
                this.surface.nConsec = (sens !== 0 && sens === this.surface.dir && now - this.surface.tCran < 300) ? this.surface.nConsec + 1 : 1;
                this.surface.dir = sens; this.surface.tCran = now;
                ln *= accelerationMolette(this.surface.nConsec, this.#accelMax);
            }
        }
        this.etat.restant = borner(this.etat.restant + ln, -CIBLE_MAX_LN, CIBLE_MAX_LN);
        this.etat.tau = tauPourCible(Math.abs(this.etat.restant), this.#tauZoom);
        try { v._pokeActivity?.(e); } catch { /* le réveil ne doit pas bloquer */ }
        v.requestRender?.();
    };

    /**
     * À appeler AVANT `controls.update()`, à chaque tour de la boucle, y compris
     * les tours sautés : l'horloge propre du module les compte tous.
     */
    tick(now) {
        const v = this.#v;
        const dtBrut = this.etat.dernier ? now - this.etat.dernier : 1000 / 60;
        this.etat.dernier = now;
        const dt = borner(dtBrut, 0, DT_MAX_MS);
        const c = v.controls;
        if (!c) return;

        // Mouvement de la caméra, à chaque tour de boucle : sert à différer
        // l'ombre des tuiles qui arrivent (voir `differerOmbre`).
        {
            const cam = c.object || v.camera;
            if (cam.position.distanceToSquared(this.#mvt.pos) > 1e-12 || cam.quaternion.angleTo(this.#mvt.quat) > 1e-7) {
                this.#mvt.dernier = now;
                this.#mvt.pos.copy(cam.position); this.#mvt.quat.copy(cam.quaternion);
            }
        }

        // B. Amortissement : une constante de TEMPS, pas une fraction par image.
        //    ArcballControls porte déjà une décélération en rad/s², donc
        //    seule la famille OrbitControls est concernée.
        if (c instanceof OrbitControls && c.enableDamping) {
            c.dampingFactor = fractionTemporelle(dt, this.#tauInertie);
        }

        // Vitesses : un contrôleur neuf (retour de la navigation intérieure,
        // nouveau modèle) reprend ses valeurs de base, qu'on mémorise AVANT de
        // les réduire, sinon le facteur se composerait à chaque image.
        if (c instanceof OrbitControls) {
            let b = this.#vitessesBase.get(c);
            if (!b) {
                b = { rot: c.rotateSpeed, pan: c.panSpeed };
                this.#vitessesBase.set(c, b);
            }
            c.rotateSpeed = b.rot * this.#facteurRot;
            c.panSpeed = b.pan * this.#facteurPan;
        }

        // A. Zoom lissé, C. borné par image.
        if (this.etat.restant !== 0) {
            if (!this.#peutAgir()) { this.etat.restant = 0; return; }
            const { pas, restant } = pasZoomLisse(this.etat.restant, dt, this.etat.tau);
            this.etat.restant = restant;
            if (pas !== 0) {
                const cam = c.object || v.camera;
                if (this.#surfaceOK() && this.surface.aP && this.#cameraIntacte()) {
                    // PHASE 2 : on avance vers le point de SURFACE visé, d'une
                    // part de SA distance. Le pivot suit : posé sur l'axe de
                    // visée, à la profondeur de ce point, il garde l'orientation
                    // de la vue (aucun saut) et rend le rayon d'orbite, donc la
                    // vitesse de rotation et de panoramique, proportionnel à la
                    // distance à la surface.
                    cam.getWorldDirection(this.#fwd);
                    const { min, max } = this.#bornesDistance(c);
                    const standoff = Math.max(min, DIST_SURFACE_MIN_M);
                    const r = positionApresPasSurface(cam.position, this.surface.P, this.#fwd, pas, standoff, this.#tmp2);
                    cam.position.copy(r.position);
                    this.surface.camEcrite.copy(cam.position);
                    const prof = profondeurSurAxe(cam.position, this.#fwd, this.surface.P);
                    if (prof > 1e-6) {
                        c.target.copy(cam.position).addScaledVector(this.#fwd, borner(prof, min, max));
                    }
                    if (r.bloque) this.etat.restant = 0;
                } else {
                    this.surface.aP = false;
                    this.#tmp.copy(cam.position).sub(c.target);
                    const d = this.#tmp.length();
                    if (d > 0) {
                        const { min, max } = this.#bornesDistance(c);
                        const r = distanceApresPas(d, pas, min, max);
                        cam.position.copy(c.target).addScaledVector(this.#tmp, r.distance / d);
                        // Butée atteinte : on abandonne le reste, sans l'accumuler.
                        if (r.bloque) this.etat.restant = 0;
                    }
                }
            }
            v.requestRender?.();
        }
    }

    /**
     * Zoom avant d'un facteur donné (clic molette), par la MÊME cible que la
     * molette : les deux s'ajoutent, s'interrompent et se lissent ensemble.
     * Rend `false` si le lissage ne sait pas agir (navigation intérieure,
     * caméra orthographique) : l'appelant garde alors son chemin d'origine.
     *
     * ⚠️ UNE SEULE CIBLE POUR LA MOLETTE ET LE CLIC : deux animations de la
     * position, dont une depuis un point de départ figé, s'écraseraient l'une
     * l'autre.
     */
    zoomer(facteur, clientX, clientY) {
        const v = this.#v;
        if (!this.#peutAgir() || !(facteur > 0) || facteur === 1) return false;
        if (this.#surfaceOK() && Number.isFinite(clientX) && Number.isFinite(clientY)) this.#majSurface(clientX, clientY);
        this.etat.restant = borner(this.etat.restant - Math.log(facteur), -CIBLE_MAX_LN, CIBLE_MAX_LN);
        this.etat.tau = tauPourCible(Math.abs(this.etat.restant), this.#tauZoom);
        try { v._pokeActivity?.(); } catch { /* le réveil ne doit pas bloquer */ }
        v.requestRender?.();
        return true;
    }

    // ── Le pivot ────────────────────────────────────────────────────────────

    /**
     * Au début d'un glissé (rotation ou panoramique), le pivot passe à la
     * profondeur de la surface sous le curseur : tourner de près ne balaie plus
     * la caméra autour d'un centre lointain.
     *
     * ⚠️ LA CIBLE SE POSE SUR L'AXE DE VISÉE, jamais sur le point visé : la vue
     * regarde déjà dans cette direction, donc AUCUN saut d'orientation (écrire
     * un point hors axe ferait pivoter la vue à l'image suivante).
     * ⚠️ Rien quand un outil confisque la navigation (`navigationConfisquee` :
     * outil armé hors pause de mesure, calage), ni avec un modificateur (Maj
     * pilote la lumière).
     */
    #onPointerDown = (e) => {
        const v = this.#v;
        // ⚠️ AU DOIGT, SEUL LE PREMIER DOIGT CHOISIT LE PIVOT : le
        // second appartient à un geste à deux doigts, qui garde le pivot posé.
        // Le pivot est posé sur la surface avant d'orbiter.
        if (!this.#peutAgir() || (e.pointerType === 'touch' && !e.isPrimary)) return;
        // Objets isolés (`ArcballControls`) : le pivot reste au centre de la boule
        // (le poser sur la surface touchée gêne la manipulation d'un objet).
        if (!this.#estOrbite()) return;
        if (!this.#surfaceOK()) return;
        if (e.button !== 0 && e.button !== 2) return;
        if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
        if (navigationConfisquee(v)) return;
        const c = v.controls, cam = this.#camDe();
        const hit = this.viser(e.clientX, e.clientY) || this.#viserCentre();
        if (!hit) return;
        cam.getWorldDirection(this.#fwd);
        const prof = profondeurSurAxe(cam.position, this.#fwd, hit.point);
        if (!(prof > 1e-6)) return;
        const { min, max } = this.#bornesDistance(c);
        c.target.copy(cam.position).addScaledVector(this.#fwd, borner(prof, min, max));
        this.surface.aP = false;
    };

    /**
     * Distance, sur le rayon du centre de la vue, au volume englobant le plus
     * proche qui ne contient pas la caméra : un ordre de grandeur sans lire un
     * seul sommet (repli quand le raycast du centre ne touche rien).
     */
    #distanceVolumes() {
        const v = this.#v;
        const tr = v.tilesRenderer, group = tr?.group, tuiles = tr?.activeTiles;
        const cam = this.#camDe(), inverse = group?.matrixWorldInverse;
        if (!group || !tuiles || tuiles.size === 0 || !cam || !inverse) return null;
        this.#ndc.set(0, 0);
        this.#raycaster.setFromCamera(this.#ndc, cam);
        this.#rayLocal.set(this.#raycaster.ray.origin, this.#raycaster.ray.direction).applyMatrix4(inverse);
        this.#origLocale.copy(this.#raycaster.ray.origin).applyMatrix4(inverse);
        this.#ech.setFromMatrixScale(group.matrixWorld);
        const sc = Math.max(this.#ech.x, this.#ech.y, this.#ech.z) || 1;
        let best = Infinity;
        for (const tile of tuiles) {
            const bv = tile.engineData?.boundingVolume;
            if (!bv || !bv.intersectsRay(this.#rayLocal)) continue;
            const d = bv.distanceToPoint(this.#origLocale) * sc;
            if (d > 1e-6 && d < best) best = d;
        }
        return Number.isFinite(best) ? best : null;
    }

    /**
     * Après un panoramique : le pivot passe à la profondeur de la matière au
     * CENTRE de la vue. Posé sur l'axe de visée, il ne fait pas bouger l'image ;
     * seul le rayon d'orbite change (donc la vitesse des gestes suivants), c'est
     * pourquoi on ne le fait qu'APRÈS le geste, jamais pendant.
     */
    recentrerPivot() {
        const v = this.#v;
        if (!this.#surfaceOK() || !this.#peutAgir()) return false;
        const c = v.controls, cam = this.#camDe();
        cam.getWorldDirection(this.#fwd);
        const { min, max } = this.#bornesDistance(c);
        const prec = profondeurSurAxe(cam.position, this.#fwd, c.target);
        const h = this.#viserCentre();
        const prof = profondeurPivot({
            prec,
            hit: h ? profondeurSurAxe(cam.position, this.#fwd, h.point) : null,
            volumes: h ? null : this.#distanceVolumes(),
            min, max,
        });
        if (prof === null) return false;
        c.target.copy(cam.position).addScaledVector(this.#fwd, prof);
        this.surface.aP = false;
        v.requestRender?.();
        return true;
    }

    #annulerPivot() {
        clearTimeout(this.#pan.minuteur);
        this.#pan.minuteur = 0;
    }

    #onPanDown = (e) => {
        const v = this.#v;
        this.#annulerPivot();
        // Souris : bouton droit. Doigt : le SECOND doigt ouvre un geste à deux doigts.
        this.#pan.actif = ((e.button === 2 && e.pointerType !== 'touch') || (e.pointerType === 'touch' && !e.isPrimary))
            && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
            && this.#surfaceOK() && this.#peutAgir() && !navigationConfisquee(v);
        this.#pan.x = e.clientX; this.#pan.y = e.clientY; this.#pan.bouge = false;
        if (this.#pan.actif) this.#pan.cam0.copy(this.#camDe().position);
    };

    #onPanMove = (e) => {
        if (this.#pan.actif && Math.hypot(e.clientX - this.#pan.x, e.clientY - this.#pan.y) > PIVOT_PAN_PX) this.#pan.bouge = true;
    };

    #onPanUp = (e) => {
        const v = this.#v;
        if (!this.#pan.actif || (e.button !== 2 && e.pointerType !== 'touch')) return;
        this.#pan.actif = false;
        if (!this.#pan.bouge) return;
        // Seuil proportionnel à la TAILLE DU MODÈLE, pas à l'écran : un glissé
        // qui n'a presque rien déplacé de la scène ne mérite pas de viser.
        const gm = getModelSize(v.tilesRenderer);
        if (!deplacementSuffisant(this.#camDe().position.distanceTo(this.#pan.cam0), gm.connu ? gm.maxSize : 0)) return;
        this.#annulerPivot();
        // `&pivot_delai=<ms>` : repos avant recentrage, 0 = au relâchement.
        // (`_reglage` refuse 0, d'où la lecture à part.)
        let delai = PIVOT_DELAI_MS;
        try {
            const q = new URLSearchParams(location.search).get('pivot_delai');
            const n = Number(q);
            if (q !== null && q !== '' && Number.isFinite(n) && n >= 0) delai = n;
        } catch { /* hors navigateur */ }
        const recentrer = () => { this.#pan.minuteur = 0; if (!v._isDestroyed) this.recentrerPivot(); };
        if (delai === 0) recentrer();
        else this.#pan.minuteur = setTimeout(recentrer, delai);
    };

    #onPanCancel = () => { this.#pan.actif = false; };

    // ── Interrogation et libération ─────────────────────────────────────────

    /** La caméra a bougé dans les `ms` dernières millisecondes. */
    enMouvement(now, ms = 300) {
        return now - this.#mvt.dernier < ms;
    }

    /** Retire les écouteurs, annule le recentrage en attente, quitte le viewer. */
    dispose() {
        const v = this.#v;
        this.#dom.removeEventListener('wheel', this.#onWheel, { capture: true });
        this.#dom.removeEventListener('pointerdown', this.#onPointerDown, { capture: true });
        this.#annulerPivot();
        this.#dom.removeEventListener('pointerdown', this.#onPanDown, { capture: true });
        this.#dom.removeEventListener('pointermove', this.#onPanMove, { capture: true });
        this.#dom.removeEventListener('pointerup', this.#onPanUp, { capture: true });
        this.#dom.removeEventListener('pointercancel', this.#onPanCancel, { capture: true });
        if (v._navLisse === this) v._navLisse = null;
    }
}

// ---------------------------------------------------------------------------
//  Branchement
// ---------------------------------------------------------------------------

/**
 * Installe la navigation lissée sur un viewer (`v._navLisse`). Sans effet si
 * elle est refusée (`&nav=0`), déjà installée, ou si le viewer n'a pas de
 * canevas.
 *
 * @param {object} v instance Tegula3D
 */
export function brancherNavLisse(v) {
    if (!navLisseDemandee() || v._navLisse || v._isDestroyed) return;
    const dom = v.renderer?.domElement;
    if (!dom) return;

    v._navLisse = new NavLisse(v, dom);
}
