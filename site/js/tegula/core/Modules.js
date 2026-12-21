/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Modules.js , les modules du produit, installés sur chaque moteur
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : le registre des modules. Un module s'y inscrit au chargement de son
 *  fichier d'entrée (`modules/<nom>.js`) :
 *
 *    inscrireModule({ nom, installer(v) { … } })
 *
 *  `installer` est appelé sur chaque moteur (`Tegula3D`) créé par la façade
 *  (`TegulaViewer.charger`), juste après sa construction : le module s'y
 *  abonne aux événements du moteur (`modelReady`…) et aux points d'accroche.
 *
 *  ⚠️ Le moteur est recréé à chaque modèle : un module s'installe donc à
 *  chaque ouverture, et ne garde aucune référence à un moteur précédent.
 *
 *  Le cœur n'importe jamais un module : c'est l'assemblage du produit
 *  (`modules/produit.js`) qui importe les fichiers d'entrée.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** @type {{ nom: string, installer: (v: object) => void }[]} */
const modules = [];

/**
 * Inscrit un module ; une seconde inscription du même nom le remplace.
 *
 * @param {{ nom: string, installer: (v: object) => void }} module
 */
export function inscrireModule(module) {
    const i = modules.findIndex((m) => m.nom === module.nom);
    if (i >= 0) modules.splice(i, 1);
    modules.push(module);
}

/**
 * Installe les modules inscrits sur un moteur, dans l'ordre d'inscription.
 *
 * @param {object} v  le moteur (`Tegula3D`)
 */
export function installerLesModules(v) {
    for (const m of modules) m.installer(v);
}
