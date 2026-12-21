/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/fenetreSimple.js , une fenêtre déplaçable et redimensionnable
 *
 * `zone` : l'élément de la page où vit l'exemple ; il porte un bouton.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaPopup } from '../../widgets/inca.window.js';
import { APPARENCE } from './apparence.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const fenetre = new IncaPopup(document.body, {
        id: 'fenetre-simple',
        title: texte('ex.simple.titre'),
        width: 'min(360px, 90vw)',
        height: '260px',
        draggable: true,
        resizable: true,
        autoOpen: false,
        ...APPARENCE,
    });
    fenetre.setContent(texte('ex.simple.contenu'));

    zone.querySelector('button').addEventListener('click', () => fenetre.openPopup());
}
