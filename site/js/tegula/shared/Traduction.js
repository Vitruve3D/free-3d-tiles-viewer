/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Traduction.js , point d'injection de la traduction dans le cœur du viewer
 * ============================================================================
 *
 * Rôle : les fichiers du cœur traduisent leurs textes par `t()` sans connaître
 * le dictionnaire du produit. Le produit (Tegula, `site/js/i18n.js`) s'y
 * branche une fois, par `definirTraducteur`, dès l'évaluation de son module.
 *
 * Sans traducteur branché, chaque fonction rend une valeur neutre : la clé pour
 * `t()`, le nombre brut pour les formateurs. Ce sont des replis, pas une règle
 * de traduction ni de ponctuation : celles-ci vivent dans le traducteur.
 *
 * Dépendances : aucune. ⚠️ Ce fichier ne doit rien importer : `i18n.js`
 * l'importe, et toutes les pages importent `i18n.js`.
 *
 * ⚠️ Aucun fichier du cœur n'appelle `t()` pendant l'évaluation de son module :
 * l'ordre dans lequel le navigateur évalue `i18n.js` et le cœur n'a donc pas
 * d'effet. Un appel au chargement recevrait la clé, comme avant le chargement
 * du dictionnaire.
 *
 * ==========================================================================*/

/**
 * Le traducteur branché par le produit, ou null.
 * @type {{ t: Function, traduire: Function, formaterNombre: Function, formaterPixels: Function } | null}
 */
let _traducteur = null;


/**
 * Branche le traducteur du produit. Un second appel remplace le premier.
 *
 * @param {{ t: Function, traduire: Function, formaterNombre: Function, formaterPixels: Function }} traducteur
 *   les quatre fonctions, au contrat de `site/js/i18n.js`
 */
export function definirTraducteur(traducteur) {
    _traducteur = traducteur || null;
}


/**
 * Le texte d'une clé dans la langue courante, paramètres `{nom}` remplacés.
 * Sans traducteur : la clé elle-même.
 *
 * @param {string} cle      clé littérale du dictionnaire
 * @param {object} [params] valeurs à interpoler
 * @returns {string}
 */
export function t(cle, params) {
    return _traducteur ? _traducteur.t(cle, params) : cle;
}


/**
 * Traduit les attributs `data-i18n*` d'un fragment de DOM déjà inséré.
 * Sans traducteur : rien n'est touché.
 *
 * @param {ParentNode} [racine]
 * @returns {ParentNode} la racine reçue
 */
export function traduire(racine) {
    return _traducteur ? _traducteur.traduire(racine) : racine;
}


/**
 * Un nombre avec les séparateurs de milliers de la langue courante.
 * Sans traducteur : le nombre écrit tel quel.
 *
 * @param {number} n
 * @returns {string}
 */
export function formaterNombre(n) {
    return _traducteur ? _traducteur.formaterNombre(n) : String(n);
}


/**
 * Un nombre de pixels de texture en unité lisible (Mpx, Gpx).
 * Sans traducteur : le nombre écrit tel quel.
 *
 * @param {number} n
 * @returns {string}
 */
export function formaterPixels(n) {
    return _traducteur ? _traducteur.formaterPixels(n) : String(n);
}
