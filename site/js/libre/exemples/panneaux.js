/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * exemples/panneaux.js , deux panneaux qui se partagent une zone
 *
 * `zone` : l'élément de la page que les panneaux remplissent.
 * ⚠️ `closeOnEscape: false` : la touche Échap fermerait sinon un panneau.
 * ⚠️ Le gestionnaire ne surveille pas la taille de la zone : on le lui signale.
 * ⚠️ Le corps de `essayer` est affiché tel quel dans la page (codeAffiche.js).
 */
import { IncaPopup, LayoutManager } from '../../widgets/inca.window.js';
import { APPARENCE } from './apparence.js';
import { texte } from '../textes.js';

export function essayer(zone) {
    const commun = { closeButton: false, closeOnEscape: false, minWidth: 110, ...APPARENCE, borderRadius: '0' };

    const liste = new IncaPopup(zone, {
        id: 'panneau-liste',
        title: texte('ex.panneaux.liste'),
        resizable: true,
        layout: { left: 0, width: '40%', top: 0, bottom: 0 },
        ...commun,
    });
    liste.setContent(texte('ex.panneaux.liste.contenu'));

    const fiche = new IncaPopup(zone, {
        id: 'panneau-fiche',
        title: texte('ex.panneaux.fiche'),
        layout: { left: { ref: 'panneau-liste', edge: 'right' }, right: 0, top: 0, bottom: 0 },
        ...commun,
    });
    fiche.setContent(texte('ex.panneaux.fiche.contenu'));

    new ResizeObserver(() => LayoutManager.forContainer(zone).relayout()).observe(zone);
}
