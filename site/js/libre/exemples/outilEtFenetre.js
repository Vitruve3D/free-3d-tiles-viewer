/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/outilEtFenetre.js , un outil qui ouvre sa fenêtre
 *
 * `zone` : l'élément de la page qui reçoit la barre.
 * ⚠️ `bascule: false` : recliquer le bouton rouvre la fenêtre sans désarmer
 *    l'outil ; c'est la fermeture de la fenêtre qui le désarme.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaPopup } from '../../widgets/inca.window.js';
import { IncaToolbar, IncaTool } from '../../widgets/inca.tools.js';
import { APPARENCE } from './apparence.js';
import { ICONES } from './icones.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const barre = new IncaToolbar({ container: zone });

    const fenetre = new IncaPopup(document.body, {
        id: 'fenetre-mesure',
        title: texte('ex.duo.titre'),
        width: 'min(320px, 90vw)',
        draggable: true,
        autoOpen: false,
        onClose: () => barre.clearActiveTool(),
        ...APPARENCE,
    });
    fenetre.setContent(texte('ex.duo.contenu'));

    new IncaTool({
        container: barre.getToolbar(),
        type: 'tool',
        name: 'mesurer',
        tooltip: texte('ex.barre.mesurer'),
        svg: ICONES.regle,
        bascule: false,
        action: () => fenetre.openPopup(),
    });
}
