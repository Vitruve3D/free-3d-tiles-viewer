/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/barreGroupes.js , une barre horizontale en groupes, un bouton grisé
 *
 * `zone` : l'élément de la page qui reçoit la barre ; il porte une ligne
 * `output` où s'écrit la dernière action.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaToolbar, IncaTool } from '../../widgets/inca.tools.js';
import { ICONES } from './icones.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const barre = new IncaToolbar({ container: zone, layout: 'horizontal' });
    const container = barre.getToolbar();
    const dire = (message) => () => { zone.querySelector('output').textContent = message; };

    new IncaTool({ container, group: 'vue', groupLabel: texte('ex.groupes.vue'), name: 'plus',
        tooltip: texte('ex.groupes.plus'), svg: ICONES.plus, action: dire(texte('ex.groupes.plus')) });
    new IncaTool({ container, group: 'vue', name: 'moins',
        tooltip: texte('ex.groupes.moins'), svg: ICONES.moins, action: dire(texte('ex.groupes.moins')) });

    new IncaTool({ container, group: 'sortie', groupLabel: texte('ex.groupes.sortie'), name: 'photo',
        tooltip: texte('ex.barre.photo'), svg: ICONES.photo, action: dire(texte('ex.barre.photoPrise')) });
    const partager = new IncaTool({ container, group: 'sortie', name: 'partager',
        tooltip: texte('ex.groupes.partager'), svg: ICONES.partage });
    partager.setDisabled(true, texte('ex.groupes.raison'));
}
