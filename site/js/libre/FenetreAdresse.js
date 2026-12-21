/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/FenetreAdresse.js , ouvrir un modèle par son adresse
 * ============================================================================
 *
 *  Rôle : la fenêtre `IncaPopup` où l'on colle l'adresse d'un tileset ou d'un
 *  .glb et où l'on dit comment le poser. Le formulaire est le gabarit
 *  `#gabarit-adresse` de libre.html.
 *
 *  Dépendances : widgets/inca.window.js, libre/textes.js.
 * ==========================================================================*/

import { IncaPopup } from '../widgets/inca.window.js';
import { texte, traduireFragment } from './textes.js';

export class FenetreAdresse {
    /**
     * @param {(descripteur: {source: string, georef: string}) => void} ouvrir
     *        appelée quand le formulaire est validé
     */
    constructor(ouvrir) {
        this.fenetre = new IncaPopup(document.body, {
            id: 'fenetre-adresse',
            title: texte('adresse.titre'),
            width: 'min(440px, calc(100vw - 24px))',
            modal: true,
            autoOpen: false,
            draggable: true,
            borderRadius: '12px',
            // Les couleurs viennent de la feuille de la page (css/libre.css).
            themeFontFamily: 'var(--font-brand)',
            themeHeaders: { background: 'var(--surface-2)', border: 'none' },
            themeHeadersFontColor: 'var(--text)',
            themeContentBackground: 'var(--surface)',
            themeContentFontColor: 'var(--text)',
        });

        const gabarit = document.getElementById('gabarit-adresse').content.cloneNode(true);
        const formulaire = traduireFragment(gabarit).querySelector('form');
        this.fenetre.setContent(formulaire);

        formulaire.addEventListener('submit', (e) => {
            e.preventDefault();
            const { source, georef } = Object.fromEntries(new FormData(formulaire));
            this.fenetre.closePopup();
            ouvrir({ source: source.trim(), georef });
        });
    }

    montrer() {
        this.fenetre.openPopup();
    }
}
