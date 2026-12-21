/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PointsDeBoucle.js , ce qui s'exécute à chaque tour de la boucle de rendu
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `PointsDeBoucle`, les points où un module s'accroche à la boucle sans
 *  que celle-ci le nomme :
 *
 *   - `avantControles` : avant `controls.update()`, qui relit la caméra (les
 *     animations et la navigation lissée la posent) ;
 *   - `avantRendu`     : après la régulation des tuiles, avant les plans de
 *     coupe et le rendu (sol des ombres, fond cartographique) ;
 *   - `apresRendu`     : après le rendu (échelle des cotes) ;
 *   - `facteurPlanLointain` : multiplicateur du plan lointain, le plus grand
 *     l'emporte (le fond cartographique s'étend au-delà du modèle).
 *
 *  Une entrée porte un nom (une seconde inscription du même nom la remplace)
 *  et une priorité (la plus petite s'exécute la première).
 *
 *  ⚠️ `avantControles` est aussi joué sur une image SAUTÉE, mais seulement pour
 *  les entrées marquées `imageSautee` : sur ces images, la boucle ne fait que
 *  tenir les contrôles à jour.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** Facteur du plan lointain quand aucune entrée ne l'élargit. */
export const FACTEUR_PLAN_LOINTAIN_BASE = 3;

export class PointsDeBoucle {
    constructor() {
        this._listes = { avantControles: [], avantRendu: [], apresRendu: [], facteurPlanLointain: [] };
    }

    /**
     * Inscrit une entrée.
     *
     * @param {string}   point     `avantControles`, `avantRendu`, `apresRendu`
     *                             ou `facteurPlanLointain`
     * @param {object}   entree
     * @param {string}   entree.nom
     * @param {number}   entree.priorite
     * @param {Function} entree.fn         `(now, contexte) => void`, ou pour le
     *                                     plan lointain `() => number`
     * @param {boolean}  [entree.imageSautee=false]  jouée aussi sur une image
     *                                     sautée (`avantControles` seulement)
     */
    inscrire(point, entree) {
        const liste = this._listes[point];
        if (!liste) throw new Error(`PointsDeBoucle : point inconnu « ${point} »`);
        const i = liste.findIndex((e) => e.nom === entree.nom);
        if (i >= 0) liste.splice(i, 1);
        liste.push(entree);
        liste.sort((a, b) => a.priorite - b.priorite);
    }

    /**
     * Joue les entrées d'un point.
     *
     * @param {string} point
     * @param {number} now
     * @param {object} [contexte]  `{ onLogo, … }` passé tel quel
     */
    jouer(point, now, contexte) {
        for (const e of this._listes[point]) e.fn(now, contexte);
    }

    /** Joue les entrées `avantControles` marquées `imageSautee`. */
    jouerSurImageSautee(now) {
        for (const e of this._listes.avantControles) if (e.imageSautee) e.fn(now);
    }

    /** Le multiplicateur du plan lointain : le plus grand des facteurs inscrits. */
    facteurPlanLointain() {
        let f = FACTEUR_PLAN_LOINTAIN_BASE;
        for (const e of this._listes.facteurPlanLointain) f = Math.max(f, e.fn() || 0);
        return f;
    }
}
