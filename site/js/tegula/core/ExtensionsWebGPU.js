/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ExtensionsWebGPU.js , les fabriques à nœuds que les modules posent sur le moteur
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : un module dont le matériau a une version TSL ne peut pas l'importer
 *  depuis le paquet principal (elle tire `three/tsl`, tout le système de
 *  nœuds). Il inscrit ici un chargeur, qui importe sa version TSL À LA DEMANDE
 *  et rend les fabriques à déposer sur le moteur :
 *
 *    inscrireExtensionWebGPU('ombrage', async () => {
 *        const m = await import('../layers/HillshadeTSL.js');
 *        return { __tegulaHillshadeTSL: m.creerMateriauHillshadeTSL };
 *    });
 *
 *  `creerRendererWebGPU` lance les chargeurs avant `renderer.init()` et les
 *  attend avant de rendre le moteur : une fabrique est donc toujours posée
 *  avant le premier modèle, comme celles que pose `RendererWebGPU.js` lui-même.
 *
 *  ⚠️ Sous le `WebGLRenderer` classique, rien n'est chargé : ces fabriques ne
 *  servent qu'au moteur unifié.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** @type {Map<string, () => Promise<object>>} */
const chargeurs = new Map();

/**
 * Inscrit le chargeur d'un module ; une seconde inscription du même nom le
 * remplace.
 *
 * @param {string} nom
 * @param {() => Promise<object>} charger  rend `{ nomSurLeMoteur: fabrique }`
 */
export function inscrireExtensionWebGPU(nom, charger) {
    chargeurs.set(nom, charger);
}

/**
 * Lance tous les chargeurs et réunit leurs fabriques.
 *
 * @returns {Promise<object>} les fabriques, à déposer sur le moteur
 */
export async function chargerLesExtensionsWebGPU() {
    const lots = await Promise.all([...chargeurs.values()].map((charger) => charger()));
    return Object.assign({}, ...lots);
}
