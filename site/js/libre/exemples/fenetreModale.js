/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/fenetreModale.js , une question posée dans une fenêtre modale
 *
 * `zone` : l'élément de la page où vit l'exemple ; il porte un bouton et une
 * ligne `output` où s'écrit la réponse.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaPopup } from '../../widgets/inca.window.js';
import { APPARENCE } from './apparence.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const fenetre = new IncaPopup(document.body, {
        id: 'fenetre-modale',
        title: texte('ex.modale.titre'),
        width: 'min(380px, 90vw)',
        modal: true,
        closeOnOverlayClick: true,
        animation: 'zoom',
        autoOpen: false,
        displayFooter: true,
        buttons: [
            { text: texte('ex.modale.garder'), onClick: () => repondre(texte('ex.modale.garde')) },
            { text: texte('ex.modale.archiver'), onClick: () => repondre(texte('ex.modale.archive')) },
        ],
        ...APPARENCE,
    });
    fenetre.setContent(texte('ex.modale.contenu'));

    function repondre(reponse) {
        zone.querySelector('output').textContent = reponse;
        fenetre.closePopup();
    }

    zone.querySelector('button').addEventListener('click', () => fenetre.openPopup());
}
