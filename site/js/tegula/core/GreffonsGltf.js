/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  GreffonsGltf.js , les greffons glTF que les modules ajoutent au chargeur
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : un module qui lit une extension glTF propre à ses données (les
 *  métadonnées structurelles d'une maquette BIM, par exemple) inscrit ici la
 *  fabrique de son greffon. `brancherLeChargeurGltf` (core/ReglagesTuiles.js)
 *  les enregistre sur le chargeur de chaque moteur, dans l'ordre
 *  d'inscription, avant les greffons du cœur.
 *
 *    inscrireGreffonGltf('bim', (parser) => makeStructuralMetadataPlugin(parser));
 *
 *  ⚠️ Un greffon s'exécute pour TOUTES les tuiles de tous les modèles : il doit
 *  ne rien faire quand l'extension qu'il lit est absente.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** @type {Map<string, (parser: object) => object>} */
const fabriques = new Map();

/**
 * Inscrit la fabrique d'un greffon ; une seconde inscription du même nom la
 * remplace.
 *
 * @param {string} nom
 * @param {(parser: object) => object} fabrique  reçoit le `GLTFParser`
 */
export function inscrireGreffonGltf(nom, fabrique) {
    fabriques.set(nom, fabrique);
}

/** Les fabriques inscrites, dans l'ordre d'inscription. */
export function greffonsGltf() {
    return [...fabriques.values()];
}
