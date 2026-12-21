/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  CouchesDeRendu.js , quelles couches de rendu existent, et laquelle dessine
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : en un seul endroit,
 *    1. tenir le registre des couches (`inscrireCouche`), chacune décrite par
 *       son nom, sa priorité et ses deux implémentations ;
 *    2. construire les couches d'un viewer selon son moteur
 *       (`creerCouchesDeRendu`), dans `viewer.couches` triées par priorité ;
 *    3. dessiner l'image courante avec la couche active (`rendreCouche`).
 *
 *  Une couche remplace le rendu ordinaire de la scène par le sien. Son contrat
 *  est écrit dans `layers/CompositionTSL.js`.
 *
 *  Le cœur n'inscrit aucune couche : chaque module inscrit la sienne à son
 *  import (`modules/splat.js`, `rayons-x.js`, `edl.js`, `gtao.js`), avec sa
 *  classe classique. Les classes du moteur unifié ne sont PAS importées : elles
 *  voyagent sur le moteur, déposées par l'extension du module
 *  (`ExtensionsWebGPU.js`), pour que `three/tsl` reste hors du paquet
 *  principal.
 *
 *  Le choix de la couche active vit dans `shared/Couches.js` (`coucheActive`),
 *  lu aussi par la capture d'écran et la vignette : une seule liste, une seule
 *  règle.
 *
 *  ⚠️ Chaque couche reste aussi posée sur le viewer sous son champ historique
 *  (`viewer.edlLayer`, etc.) : les panneaux, la persistance et la capture la
 *  lisent par ce nom.
 * ==========================================================================*/

import { PickingProfondeur } from './PickingProfondeur.js';
import { coucheActive } from '../shared/Couches.js';

/**
 * Description d'une couche de rendu.
 *
 * @typedef {object} DescriptionCouche
 * @property {string}    nom          nom court, pour le diagnostic
 * @property {string}    champ        champ du viewer qui porte la couche
 * @property {number}    priorite     la plus basse dessine en premier choix
 * @property {?Function} classique    classe du moteur classique, ou null
 * @property {string}    fabriqueTSL  nom sous lequel la classe du moteur unifié
 *                                    voyage sur le moteur (`ExtensionsWebGPU.js`)
 * @property {boolean}   [repliSiFaux] vrai si un `renderFrame` qui rend faux
 *                                    rend la main au rendu ordinaire
 */

/**
 * Le registre, dans l'ordre d'inscription. Le tri par priorité se fait à la
 * construction des couches d'un viewer.
 * @type {DescriptionCouche[]}
 */
const REGISTRE = [];

/**
 * Inscrit une couche de rendu. À appeler avant la création du viewer ; une
 * seconde inscription du même nom remplace la première.
 *
 * @param {DescriptionCouche} description
 */
export function inscrireCouche(description) {
    const i = REGISTRE.findIndex((d) => d.nom === description.nom);
    if (i >= 0) REGISTRE[i] = description;
    else REGISTRE.push(description);
}

/**
 * La couche d'un effet, selon le moteur.
 *
 * @param {object}            viewer
 * @param {DescriptionCouche} d
 * @returns {?object} la couche, ou null si ce moteur n'en a pas
 */
function couchePour(viewer, d) {
    if (!viewer.moteurUnifie) {
        return d.classique ? new d.classique(viewer) : null;
    }

    const Fabrique = viewer.params.renderer?.[d.fabriqueTSL];
    return Fabrique ? new Fabrique(viewer) : null;
}

/**
 * Pose sur le viewer `moteurUnifie`, ses couches de rendu (chacune sous son
 * champ, et toutes dans `viewer.couches` par priorité) et le picking par
 * profondeur.
 *
 * ⚠️ Les couches absentes ne sont pas seulement désactivées, elles ne sont pas
 * CONSTRUITES : leur champ vaut `null`, elles n'entrent pas dans
 * `viewer.couches`, et tout code qui les lit garde leur existence. C'est plus
 * sûr qu'un drapeau `enabled` que plusieurs endroits peuvent remettre à vrai.
 *
 * @param {object} viewer
 */
export function creerCouchesDeRendu(viewer) {
    // Le moteur unifié refuse `ShaderMaterial` : il lui faut ses propres
    // couches. ⚠️ On lit le drapeau posé par Three.js, jamais
    // `constructor.name`, que la minification change. Et on le lit sur
    // `params` : `viewer.renderer` n'est pas encore adopté à cet instant.
    viewer.moteurUnifie = viewer.params.renderer?.isWebGPURenderer === true;

    // Deux implémentations au même contrat : leurs appelants n'ont pas à savoir
    // laquelle tourne.
    viewer.couches = [];
    viewer.descriptionsCouches = new Map();
    const parPriorite = [...REGISTRE].sort((a, b) => a.priorite - b.priorite);
    for (const d of parPriorite) {
        const couche = couchePour(viewer, d);
        viewer[d.champ] = couche;
        if (!couche) continue;
        viewer.couches.push(couche);
        viewer.descriptionsCouches.set(couche, d);
    }

    // Il s'annonce lui-même indisponible sous le moteur unifié.
    viewer.pickingProfondeur = new PickingProfondeur(viewer);
}

/**
 * Dessine l'image courante.
 *
 * ⚠️ L'appelant retient la couche rendue : elle seule sait si elle a composé la
 * boussole dans son graphe, et une seconde boussole dessinée par-dessus
 * détruirait l'image sous le moteur unifié.
 *
 * @param {object}       viewer
 * @param {THREE.Camera} camera
 * @param {boolean}      onLogo  vrai pendant l'animation de chargement
 * @returns {?object} la couche qui a rendu, ou null
 */
export function rendreCouche(viewer, camera, onLogo) {
    const couche = coucheActive(viewer, onLogo);

    if (couche) {
        const rendu = couche.renderFrame(viewer.activeScene, camera);

        // Une couche à repli rend la main au rendu ordinaire quand elle rend
        // faux ; les autres gardent la main quel que soit leur retour.
        if (rendu || !viewer.descriptionsCouches?.get(couche)?.repliSiFaux) return couche;
    }

    viewer.renderer.render(viewer.activeScene, camera);
    return null;
}
