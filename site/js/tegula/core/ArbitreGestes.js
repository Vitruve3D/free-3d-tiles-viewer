/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ArbitreGestes.js , à qui va un clic ou une touche
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `ArbitreGestes`, la liste des consommateurs de gestes (sélection
 *  d'une cote, boussole, outils, mesure, raccourcis clavier). Chacun s'inscrit
 *  avec une priorité ; un geste est proposé dans cet ordre, et le premier qui
 *  le CONSOMME (rend vrai) arrête la distribution.
 *
 *  Deux familles de gestes :
 *   - CONSOMMÉS (clic, touche, appui, relâchement) : le premier consommateur
 *     qui rend vrai arrête la distribution ;
 *   - DIFFUSÉS (bouton relâché, perte de focus, changement d'outil) : proposés
 *     à tous, sans réponse attendue.
 *
 *  Créé par `InteractionManager`, qui reste propriétaire des écouteurs du
 *  canevas et de la fenêtre : il ne fait plus que préparer le geste (filtres,
 *  coordonnées) puis le confier à l'arbitre.
 *
 *  ⚠️ LA DISTRIBUTION RESTE SYNCHRONE tant qu'aucun consommateur ne rend de
 *  promesse : un `preventDefault` posé par un consommateur doit l'être pendant
 *  la distribution de l'événement, pas dans une microtâche. Seul un
 *  consommateur qui rend une promesse fait attendre les suivants.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/**
 * Un consommateur de gestes. Chaque méthode est facultative et rend vrai (ou
 * une promesse de vrai) quand elle consomme le geste.
 *
 * @typedef {object} ConsommateurGestes
 * @property {string}   nom
 * @property {number}   priorite      le plus petit est servi le premier
 * @property {Function} [clic]        `(event) => boolean|Promise<boolean>`
 * @property {Function} [touche]      `(event) => boolean`
 * @property {Function} [appui]       `(event) => boolean` , appui d'un bouton
 *                                    de souris, avant tout traitement ; vrai
 *                                    arrête aussi le traitement de l'appui
 * @property {Function} [relache]     `(event) => boolean` , touche relâchée
 * @property {Function} [levee]       `(event) => void` , bouton de souris relâché
 * @property {Function} [perteFocus]  `() => void` , la fenêtre perd le focus
 * @property {Function} [outil]       `(nom) => void` , l'outil actif a changé
 */

export class ArbitreGestes {
    constructor() {
        /** @type {ConsommateurGestes[]} triés par priorité croissante */
        this._consommateurs = [];
    }

    /**
     * Inscrit un consommateur ; une seconde inscription du même nom remplace
     * la première.
     *
     * @param {ConsommateurGestes} consommateur
     */
    inscrire(consommateur) {
        this.retirer(consommateur.nom);
        this._consommateurs.push(consommateur);
        this._consommateurs.sort((a, b) => a.priorite - b.priorite);
    }

    /** Retire un consommateur par son nom. */
    retirer(nom) {
        this._consommateurs = this._consommateurs.filter((c) => c.nom !== nom);
    }

    /**
     * Propose un clic gauche aux consommateurs.
     *
     * @param {MouseEvent} event
     * @returns {boolean|Promise<boolean>} vrai si un consommateur l'a pris
     */
    clic(event) {
        return this._distribuer('clic', event);
    }

    /**
     * Propose une touche aux consommateurs.
     *
     * @param {KeyboardEvent} event
     * @returns {boolean|Promise<boolean>}
     */
    touche(event) {
        return this._distribuer('touche', event);
    }

    /**
     * Propose l'appui d'un bouton de souris, avant la sélection d'un geste.
     * Vrai : un consommateur a pris l'appui, son traitement s'arrête là.
     *
     * @param {MouseEvent} event
     * @returns {boolean}
     */
    appui(event) {
        return this._distribuer('appui', event) === true;
    }

    /**
     * Propose une touche relâchée aux consommateurs.
     *
     * @param {KeyboardEvent} event
     * @returns {boolean}
     */
    relache(event) {
        return this._distribuer('relache', event) === true;
    }

    /**
     * Diffuse le relâchement d'un bouton de souris à tous les consommateurs.
     *
     * @param {MouseEvent} event
     */
    levee(event) {
        this._diffuser('levee', event);
    }

    /** Diffuse la perte de focus de la fenêtre à tous les consommateurs. */
    perteFocus() {
        this._diffuser('perteFocus');
    }

    /**
     * Diffuse un changement d'outil actif à tous les consommateurs.
     *
     * @param {string} nom  nom de l'outil
     */
    outil(nom) {
        this._diffuser('outil', nom);
    }

    /**
     * Appelle une méthode sur tous les consommateurs qui la portent, dans
     * l'ordre des priorités, sans attendre de réponse.
     *
     * @param {string} methode
     * @param {...*}   args
     */
    _diffuser(methode, ...args) {
        for (const c of this._consommateurs) {
            if (typeof c[methode] === 'function') c[methode](...args);
        }
    }

    /**
     * Distribue un geste dans l'ordre des priorités.
     *
     * @param {string} methode  `clic`, `touche`, `appui` ou `relache`
     * @param {Event}  event
     * @returns {boolean|Promise<boolean>}
     */
    _distribuer(methode, event) {
        const liste = this._consommateurs.filter((c) => typeof c[methode] === 'function');
        const aPartirDe = (i) => {
            for (; i < liste.length; i++) {
                const reponse = liste[i][methode](event);
                if (reponse && typeof reponse.then === 'function') {
                    const suivant = i + 1;
                    return reponse.then((pris) => (pris ? true : aPartirDe(suivant)));
                }
                if (reponse) return true;
            }
            return false;
        };
        return aPartirDe(0);
    }
}
