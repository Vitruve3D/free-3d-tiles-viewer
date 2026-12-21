/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  echapper.js , échappement d'un texte avant son insertion dans du HTML.
 * ============================================================================
 *
 *  Rôle : rendre inoffensif un texte qui vient d'une saisie (nom de compte,
 *  titre, mot-clé, propriété IFC) quand il doit entrer dans un gabarit HTML
 *  posé par `innerHTML`, contenu comme valeur d'attribut.
 *
 *  Dépendances : aucune. Importé par les pages (cat.html, workspace.html,
 *  index.html) et par le moteur (ui/UIManager.js), comme i18n.js.
 *
 *  ⚠️ Quand l'élément se construit en DOM, `textContent` reste préférable :
 *  il ne passe par aucun analyseur HTML, donc rien à échapper. Cette fonction
 *  sert là où un gabarit chaîne est déjà la forme du code.
 *
 *  ⚠️ Les cinq caractères sont nécessaires : `&`, `<` et `>` pour le contenu,
 *  `"` et `'` pour une valeur d'attribut, quel que soit son délimiteur.
 * ============================================================================
 */

/** Table de remplacement : caractère → entité HTML. */
const ENTITES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Échappe un texte pour le HTML.
 * @param {*} valeur  texte à échapper ; `null` et `undefined` rendent une chaîne vide
 * @returns {string}  le texte, ses cinq caractères spéciaux remplacés par leur entité
 */
export function echapperHTML(valeur) {
    // [&<>"'] : les cinq caractères qui ont un sens en HTML, contenu ou attribut.
    return String(valeur ?? '').replace(/[&<>"']/g, c => ENTITES[c]);
}
