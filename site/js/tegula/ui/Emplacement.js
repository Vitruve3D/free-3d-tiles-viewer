/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Emplacement.js , une place ordonnée de l'interface où l'on inscrit des parts
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `Emplacement`, une liste ordonnée de parts d'interface (sections d'un
 *  panneau, groupes). Chaque part porte un nom (une seconde inscription du même
 *  nom la remplace), un ordre (le plus petit est monté le premier) et une
 *  fonction `monter(ui, racine, partage)`.
 *
 *  `partage` est un objet commun à toutes les parts d'un même montage : une
 *  part y dépose ce que les suivantes relisent (une section en alimente une
 *  autre).
 *
 *  ⚠️ L'ordre de montage compte : une part peut poser sur le viewer un état ou
 *  un écouteur que les suivantes relisent.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

export class Emplacement {
    constructor() {
        /** @type {{ nom: string, ordre: number, monter: Function }[]} */
        this._parts = [];
    }

    /**
     * Inscrit une part.
     *
     * @param {{ nom: string, ordre: number, monter: Function }} part
     */
    inscrire(part) {
        this._parts = this._parts.filter((p) => p.nom !== part.nom);
        this._parts.push(part);
        this._parts.sort((a, b) => a.ordre - b.ordre);
    }

    /**
     * Monte toutes les parts, dans l'ordre.
     *
     * @param {object}      ui
     * @param {HTMLElement} racine
     * @returns {object} l'objet `partage` rempli par les parts
     */
    monter(ui, racine) {
        const partage = {};
        for (const part of this._parts) part.monter(ui, racine, partage);
        return partage;
    }
}
