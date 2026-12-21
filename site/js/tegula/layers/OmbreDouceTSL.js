/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/* ============================================================================
 *  OmbreDouceTSL.js : une ombre dont la penombre GRANDIT avec la distance
 *  a l'objet, pour le moteur unifie.
 *
 *  Le filtre natif (PCF, 5 echantillons) floute d'un rayon fixe EN TEXELS de la
 *  carte d'ombre : sur un petit objet un texel mesure moins d'un millimetre, donc
 *  la penombre est nulle et l'ombre tombe comme un decoupage a l'emporte-piece.
 *  Une vraie ombre est nette au contact et douce loin de l'objet.
 *
 *  ⚠️ APPROXIMATION ASSUMEE DE PCSS. Un vrai PCSS cherche d'abord les occulteurs
 *  (profondeur brute de la carte) pour en tirer la largeur de penombre. Ici la
 *  largeur se tire de la PROFONDEUR DU RECEPTEUR seule, entre celle de l'objet
 *  (net) et celle du sol (le plus doux). C'est exact pour ce qu'on veut , un
 *  objet qui flotte au-dessus d'un plan , et ca evite de lire la carte a la
 *  fois par comparaison ET en brut :
 *
 *  ⚠️⚠️ UNE MEME TEXTURE DE PROFONDEUR NE PEUT PAS ETRE LIEE A LA FOIS A UN
 *  ECHANTILLONNEUR DE COMPARAISON ET A UN ECHANTILLONNEUR ORDINAIRE. Essaye
 *  (recherche d'occulteurs par `textureLoad`), mesure : le pipeline devient
 *  INVALIDE (`textureSampleCompare ... sampler_comparison`), les recepteurs ne
 *  sont plus dessines , le MODELE DISPARAIT, sans une exception. Ne rouvrir qu'en
 *  sachant contourner la liaison.
 *
 *  ⚠️ CE MODULE TIRE `three/tsl` : il ne doit JAMAIS etre importe depuis le
 *  tronc commun. Il est depose sur le moteur (`renderer.__tegulaOmbreDouceTSL`),
 *  comme les autres fabriques TSL du depot.
 *
 *  ⚠️ LE PLAN RECEPTEUR EST PRIS EN COMPTE : sur un sol incline par rapport a la
 *  lumiere, la profondeur varie le long du rayon de filtrage, et comparer des
 *  echantillons voisins a UNE seule profondeur de recepteur fait s'ombrer le sol
 *  par lui-meme (acne, en bandes). Le gradient de profondeur est tire des
 *  derivees ecran, et chaque echantillon est compare a la profondeur du plan AU
 *  point echantillonne.
 * ==========================================================================*/
import {
    Fn, uniform, float, texture, screenCoordinate,
    interleavedGradientNoise, vogelDiskSample, dFdx, dFdy, clamp,
} from 'three/tsl';

const N_FILTRE = 16;

/**
 * @returns {{ filtre: Function, uniformes: object }}
 *   `filtre` se pose sur `light.shadow.filterNode` ; `uniformes` se met a jour
 *   depuis la camera d'ombre (voir `majOmbreDouce`).
 */
export function creerFiltreOmbreDouceTSL() {
    const zObjet = uniform(0.4);       // profondeur (carte d'ombre) du centre de l'objet
    const zPlan  = uniform(0.7);       // profondeur du plan
    const minUV  = uniform(0.0006);    // net, au niveau de l'objet
    const maxUV  = uniform(0.02);      // doux, au niveau du plan

    const filtre = Fn(({ depthTexture, shadowCoord, depthLayer }) => {
        const echantillon = (uv) => {
            let d = texture(depthTexture, uv);
            if (depthTexture.isArrayTexture) d = d.depth(depthLayer);
            return d;
        };

        const z = shadowCoord.z;
        const uv0 = shadowCoord.xy;
        const phi = interleavedGradientNoise(screenCoordinate.xy).mul(6.28318530718);

        // Gradient de profondeur du recepteur par rapport a l'uv (derivees
        // ecran, a faire AVANT toute branche : elles exigent un flot uniforme).
        const duvdx = dFdx(uv0), duvdy = dFdy(uv0);
        const dzdx = dFdx(z), dzdy = dFdy(z);
        const det = duvdx.x.mul(duvdy.y).sub(duvdx.y.mul(duvdy.x));
        const sur = det.abs().greaterThan(1e-12);
        const gu = sur.select(dzdx.mul(duvdy.y).sub(dzdy.mul(duvdx.y)).div(det), float(0));
        const gv = sur.select(dzdy.mul(duvdx.x).sub(dzdx.mul(duvdy.x)).div(det), float(0));
        const pente = (o) => clamp(gu.mul(o.x).add(gv.mul(o.y)), -0.05, 0.05);

        // Largeur : nette a la profondeur de l'objet, douce a celle du plan.
        const t = clamp(z.sub(zObjet).div(zPlan.sub(zObjet).max(1e-5)), 0, 1);
        const largeur = minUV.add(maxUV.sub(minUV).mul(t.mul(t)));

        const lumiere = float(0).toVar();
        for (let i = 0; i < N_FILTRE; i++) {
            const o = vogelDiskSample(i, N_FILTRE, phi).mul(largeur);
            lumiere.addAssign(echantillon(uv0.add(o)).compare(z.add(pente(o))));
        }
        return lumiere.div(N_FILTRE);
    });

    return { filtre, uniformes: { zObjet, zPlan, minUV, maxUV } };
}

/**
 * Cale les uniformes sur la camera d'ombre COURANTE. A rappeler a chaque image
 * de rotation (le plan et la lumiere bougent) , c'est bon marche.
 *
 * @param {object} u              `uniformes` renvoye par `creerFiltreOmbreDouceTSL`
 * @param {THREE.Camera} cam      `light.shadow.camera` (orthographique)
 * @param {THREE.Vector3} objet   centre de l'objet, repere monde
 * @param {THREE.Vector3} plan    un point du plan, repere monde
 * @param {number} maxMetres      demi-largeur de penombre au niveau du plan, en metres
 * @param {boolean} webgpu        profondeur en [0,1] (sinon [-1,1])
 */
export function majOmbreDouce(u, cam, objet, plan, maxMetres, webgpu = true) {
    const largeur = Math.abs(cam.right - cam.left) / (cam.zoom || 1);
    if (!(largeur > 0)) return;
    cam.updateMatrixWorld?.(true);
    const prof = (p) => {
        const q = p.clone().applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
        return webgpu ? q.z : q.z * 0.5 + 0.5;
    };
    u.zObjet.value = prof(objet);
    u.zPlan.value = prof(plan);
    u.maxUV.value = Math.min(0.08, maxMetres / largeur);
    u.minUV.value = 1.2 / 2048;
}
