/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  DecideursMateriau.js , quel matériau porte une tuile de maillage
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : la chaîne des décideurs qui remplacent le matériau d'origine d'une
 *  tuile (modes d'affichage, ombrage directionnel). Un décideur s'inscrit avec
 *  une priorité ; le premier ACTIF dont le matériau n'est pas nul l'emporte.
 *  Sans décideur actif, la tuile garde son matériau d'origine.
 *
 *  Lecteurs : `MaterialManager.updateTileMaterial` (arrivée d'une tuile,
 *  rafraîchissement) et `EcouteursTuile.brancherLeMateriauDeMode` (tuile qui
 *  revient dans le groupe). Une seule liste pour les deux : l'ordre de priorité
 *  ne peut plus diverger.
 *
 *  ⚠️ Les matériaux rendus sont PARTAGÉS par toutes les tuiles : un décideur ne
 *  doit jamais en construire un par appel, sous peine de compiler un pipeline
 *  par tuile sous le moteur unifié.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/**
 * Description d'un décideur.
 *
 * @typedef {object} DecideurMateriau
 * @property {string}   nom
 * @property {number}   priorite            le plus petit décide en premier
 * @property {Function} actif               `(viewer) => boolean`
 * @property {Function} materiau            `(viewer, mesh) => ?THREE.Material`
 * @property {Function} [reconnait]         `(materiau) => boolean` : vrai si le
 *                                          matériau vient de ce décideur, pour
 *                                          ne jamais le mémoriser comme
 *                                          matériau d'origine
 * @property {boolean}  [aLaReapparition=true] faux si le décideur n'est pas
 *                                          consulté pour une tuile qui revient
 *                                          dans le groupe
 */

/** @type {DecideurMateriau[]} triés par priorité croissante */
const DECIDEURS = [];

/**
 * Inscrit un décideur. Une seconde inscription du même nom remplace la
 * première.
 *
 * @param {DecideurMateriau} decideur
 */
export function inscrireDecideurMateriau(decideur) {
    const i = DECIDEURS.findIndex((d) => d.nom === decideur.nom);
    if (i >= 0) DECIDEURS.splice(i, 1);
    DECIDEURS.push(decideur);
    DECIDEURS.sort((a, b) => a.priorite - b.priorite);
}

/**
 * Les décideurs à consulter.
 *
 * @param {boolean} reapparition  vrai pour une tuile qui revient dans le groupe
 * @returns {DecideurMateriau[]}
 */
function consultes(reapparition) {
    return reapparition ? DECIDEURS.filter((d) => d.aLaReapparition !== false) : DECIDEURS;
}

/**
 * Un décideur actif existe-t-il ? Permet de ne pas parcourir une tuile pour
 * rien.
 *
 * @param {object}  viewer
 * @param {boolean} [reapparition=false]
 * @returns {boolean}
 */
export function unDecideurEstActif(viewer, reapparition = false) {
    return consultes(reapparition).some((d) => d.actif(viewer));
}

/**
 * Le matériau qui remplace celui d'origine, ou null pour garder l'origine.
 *
 * @param {object}         viewer
 * @param {THREE.Mesh}     mesh
 * @param {boolean}        [reapparition=false]
 * @returns {?THREE.Material}
 */
export function materiauDecide(viewer, mesh, reapparition = false) {
    for (const d of consultes(reapparition)) {
        if (!d.actif(viewer)) continue;
        const materiau = d.materiau(viewer, mesh);
        if (materiau) return materiau;
    }
    return null;
}

/**
 * Le matériau vient-il d'un décideur ? On ne le mémorise alors jamais comme
 * matériau d'origine, sans quoi l'extinction du mode ne rendrait rien.
 *
 * @param {THREE.Material} materiau
 * @returns {boolean}
 */
export function materiauDeDecideur(materiau) {
    return DECIDEURS.some((d) => d.reconnait?.(materiau));
}
