/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/barreOutils.js , des outils qui s'excluent, et un bouton d'action
 *
 * `zone` : l'élément de la page qui reçoit la barre ; il porte une ligne
 * `output` où s'écrit l'outil en cours.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaToolbar, IncaTool } from '../../widgets/inca.tools.js';
import { ICONES } from './icones.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const sortie = zone.querySelector('output');
    const barre = new IncaToolbar({ container: zone });
    const container = barre.getToolbar();

    new IncaTool({ container, type: 'tool', name: 'mesurer', tooltip: texte('ex.barre.mesurer'), svg: ICONES.regle });
    new IncaTool({ container, type: 'tool', name: 'annoter', tooltip: texte('ex.barre.annoter'), svg: ICONES.note });
    new IncaTool({
        container, type: 'button', name: 'photo', tooltip: texte('ex.barre.photo'), svg: ICONES.photo,
        action: () => { sortie.textContent = texte('ex.barre.photoPrise'); },
    });

    barre.getToolManager().on('toolChange', (nom) => {
        sortie.textContent = nom === 'none' ? texte('ex.barre.aucun') : nom;
    });
    barre.setActiveTool('mesurer');
}
