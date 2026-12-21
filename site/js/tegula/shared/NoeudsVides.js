/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/* ============================================================================
 *  NoeudsVides — neutralise les nœuds et les tuiles qui n'affichent rien.
 *
 *  Deux cas, que des exports produisent :
 *    - un nœud sans contenu ni enfant, retiré à la lecture de l'arbre ;
 *    - une tuile dont le fichier ne porte aucun maillage mais qui a des enfants,
 *      traversée à son arrivée.
 *
 *  Un nœud sans contenu ni enfant ne sera jamais « chargé ». En raffinement
 *  REPLACE, `3d-tiles-renderer` attend que tous les enfants le soient avant de
 *  les afficher : un seul nœud vide, même à mi-profondeur, laisse le modèle
 *  entier invisible, sans la moindre erreur. Des exports en produisent.
 *
 *  Calcul pur, sans `three` : éprouvé par `tests/unit/noeuds_vides.test.mjs`.
 *
 *  ⚠️ Un nœud à `implicitTiling` n'a ni contenu ni enfant mais n'est PAS vide :
 *  ses descendants sont fabriqués plus tard.
 * ==========================================================================*/

/**
 * Ce nœud a-t-il quelque chose à montrer, lui-même ou par ses descendants ?
 *
 * @param   {object}  noeud  nœud d'un tileset, déjà élagué
 * @returns {boolean}
 */
function porteQuelqueChose(noeud) {
    return Boolean(
        noeud.content
        || noeud.contents
        || noeud.implicitTiling
        || noeud.children?.length
    );
}

/**
 * Élague sur place les descendants vides d'un nœud.
 *
 * L'élagage remonte : un parent dont tous les enfants sont vides le devient à
 * son tour. L'opération peut être rejouée sans effet.
 *
 * @param {object} noeud  nœud d'un tileset (modifié)
 */
export function elaguerLesNoeudsVides(noeud) {
    if (!noeud?.children?.length) return;

    // Les petits-enfants d'abord, pour que le filtre voie l'état final.
    noeud.children.forEach(elaguerLesNoeudsVides);

    noeud.children = noeud.children.filter(porteQuelqueChose);
}

/**
 * Rend « traversante » une tuile sans maillage qui a des enfants.
 *
 * Le moteur s'arrête à une tuile dès qu'elle est jugée assez précise : vide, elle
 * remplacerait son parent par un trou. Une tuile dont l'erreur géométrique égale
 * celle de son parent est au contraire toujours raffinée, et le parent reste
 * affiché jusqu'à l'arrivée des enfants.
 *
 * @param {object} scene  scène three du contenu chargé
 * @param {object} tuile  tuile du moteur (`geometricError` modifiée)
 */
export function traverserLaTuileVide(scene, tuile) {
    if (!tuile?.parent || !tuile.children?.length) return;

    let maillages = 0;
    scene.traverse((objet) => {
        if (objet.isMesh || objet.isPoints || objet.isLine) maillages += 1;
    });

    if (maillages === 0) tuile.geometricError = tuile.parent.geometricError;
}

/** Greffon de `TilesRenderer` : les deux neutralisations, chacune à son moment. */
export const greffonNoeudsVides = {
    preprocessNode: (noeud) => elaguerLesNoeudsVides(noeud),
    processTileModel: (scene, tuile) => traverserLaTuileVide(scene, tuile),
};
