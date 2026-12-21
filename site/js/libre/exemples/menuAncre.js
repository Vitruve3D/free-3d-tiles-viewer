/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/menuAncre.js , un menu accroché à un bouton
 *
 * `zone` : l'élément de la page où vit l'exemple ; il porte un bouton et une
 * ligne `output` où s'écrit le choix.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaPopup } from '../../widgets/inca.window.js';
import { APPARENCE } from './apparence.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const bouton = zone.querySelector('button');
    const menu = new IncaPopup(document.body, {
        id: 'menu-ancre',
        width: '200px',
        anchorTo: bouton,
        anchorPosition: 'bottom-left',
        anchorOffset: 8,
        animation: 'slide-down',
        autoOpen: false,
        ...APPARENCE,
    });
    menu.setContent(texte('ex.menu.contenu'));

    bouton.addEventListener('click', () => {
        if (menu.isOpen()) menu.closePopup();
        else menu.openPopup();
    });
    menu.getContent().addEventListener('click', (e) => {
        if (!e.target.matches('button')) return;
        zone.querySelector('output').textContent = e.target.textContent;
        menu.closePopup();
    });
}
