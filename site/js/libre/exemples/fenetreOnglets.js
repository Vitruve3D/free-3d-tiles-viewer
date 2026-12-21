/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/fenetreOnglets.js , une fenêtre à onglets
 *
 * `zone` : l'élément de la page où vit l'exemple ; il porte un bouton.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaPopup } from '../../widgets/inca.window.js';
import { APPARENCE } from './apparence.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const fenetre = new IncaPopup(document.body, {
        id: 'fenetre-onglets',
        title: texte('ex.onglets.titre'),
        width: 'min(380px, 90vw)',
        height: '240px',
        draggable: true,
        autoOpen: false,
        tabs: [
            { label: texte('ex.onglets.a'), content: texte('ex.onglets.a.contenu') },
            { label: texte('ex.onglets.b'), content: texte('ex.onglets.b.contenu') },
            { label: texte('ex.onglets.c'), content: texte('ex.onglets.c.contenu') },
        ],
        ...APPARENCE,
    });

    zone.querySelector('button').addEventListener('click', () => fenetre.openPopup());
}
