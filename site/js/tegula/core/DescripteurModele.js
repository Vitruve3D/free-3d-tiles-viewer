/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  DescripteurModele.js , ce que le cœur sait d'un modèle à ouvrir
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `parametresDepuisDescripteur(descripteur)` traduit le descripteur
 *  public d'un modèle en paramètres du moteur (`Tegula3D`). Le descripteur :
 *
 *    {
 *      source:    'https://…/tileset.json',      // obligatoire ; ou un .glb, ou un .copc.laz
 *      georef:    'global' | 'local' | 'none',   // obligatoire
 *      fond:      0x1f3640,       // facultatif, jeton --viewer-bg sinon
 *      eclairage: { … },          // facultatif : light_settings
 *      camera:    { … },          // facultatif : camera_settings
 *      titre:     '…',            // facultatif
 *      boussole:  true,           // facultatif
 *      pbr:       false,          // facultatif ; absent pour un .glb nu, le cœur le classe
 *      type:      'mesh',         // facultatif : 'mesh', 'pointCloud' ou 'bim' ;
 *                                 //   un .copc.laz est toujours un nuage
 *    }
 *
 *  Un `.glb` donné directement est enveloppé par le cœur dans un tileset à
 *  tuile unique (`core/GlbNu.js`), sans rien demander au serveur.
 *
 *  Un nuage COPC (`.copc.laz`) est lu directement, par morceaux
 *  (`core/SourceCopc.js`). Avec `georef: 'global'`, il est posé sur le globe
 *  d'après le système de coordonnées écrit dans le fichier.
 *
 *  Le produit le fabrique depuis son API (`core/ApiModele.js`) et passe le
 *  reste (POI, licences, alignement…) en compléments.
 *
 *  ⚠️ `backgroundColor` est OMIS quand le descripteur n'a pas de fond, jamais
 *  posé à `undefined` : l'étalement d'objet copierait la clé et écraserait le
 *  défaut du moteur. Voir `getModelById`.
 *
 *  Dépend de : shared/Copc.js.
 * ==========================================================================*/

import { estCopc } from '../shared/Copc.js';

/**
 * @param {object|null} d  le descripteur, ou `null` (aucun paramètre)
 * @returns {object} les paramètres du moteur qu'il porte
 */
export function parametresDepuisDescripteur(d) {
    if (!d) return {};
    return {
        title:          d.titre,
        ModelPath:      d.source,
        georefMode:     d.georef,
        showCompass:    d.boussole,
        ...(d.fond ? { backgroundColor: d.fond } : {}),
        camSettings:    d.camera    ?? null,
        lightsSettings: d.eclairage ?? null,
        modelType:      estCopc(d.source) ? 'pointCloud' : d.type,
        pbr:            typeof d.pbr === 'boolean' ? d.pbr : null,
    };
}
