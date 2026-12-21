/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  libre/BarreNavigation.js , vues standard, recentrage et plein écran
 * ============================================================================
 *
 *  Rôle : une barre `IncaToolbar` horizontale posée dans la colonne de la page.
 *  Elle agit sur le modèle ouvert au moment du clic.
 *
 *  Dépendances : widgets/inca.tools.js, js/tegula/tools/{VuesStandard,Recenter}.js,
 *  libre/textes.js.
 *
 *  ⚠️ Le moteur est recréé à chaque modèle : il se demande au clic (`moteur()`),
 *     jamais à la construction.
 * ==========================================================================*/

import { IncaToolbar, IncaTool } from '../widgets/inca.tools.js';
import { vueStandard } from '../tegula/tools/VuesStandard.js';
import { recenterOnModel } from '../tegula/tools/Recenter.js';
import { texte } from './textes.js';

/** Enveloppe d'une icône de 24 unités, au trait. */
const icone = (corps) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${corps}</svg>`;

/**
 * Une vue latérale, lue comme un plan : le modèle au centre (le carré), et une
 * flèche qui part de l'observateur. `angle` tourne la flèche autour du modèle,
 * 0 pour un observateur en bas du plan (la face).
 */
const iconeVue = (angle) => icone(`
    <rect x="8.5" y="8.5" width="7" height="7" rx="1"/>
    <g transform="rotate(${angle} 12 12)"><path d="M12 22v-4M10 19.8l2-2 2 2"/></g>`);

/** Vue de dessus : le même plan, l'observateur à l'aplomb (un point). */
const ICONE_DESSUS = icone(`
    <rect x="5" y="5" width="14" height="14" rx="1.5"/>
    <circle cx="12" cy="12" r="1.8" fill="currentColor"/>`);

const ICONE_RECENTRER = icone(`
    <path d="M4 8.5V5a1 1 0 0 1 1-1h3.5M15.5 4H19a1 1 0 0 1 1 1v3.5M20 15.5V19a1 1 0 0 1-1 1h-3.5M8.5 20H5a1 1 0 0 1-1-1v-3.5"/>
    <circle cx="12" cy="12" r="2.6"/>`);

const ICONE_PLEIN_ECRAN = icone(`
    <path d="M9 4H4v5M15 4h5v5M20 15v5h-5M4 15v5h5"/>
    <path d="M4 4l5.5 5.5M20 4l-5.5 5.5M20 20l-5.5-5.5M4 20l5.5-5.5"/>`);

/** Les vues, dans l'ordre de la barre : nom de `vueStandard` et icône. */
const VUES = [
    ['face', iconeVue(0)],
    ['arriere', iconeVue(180)],
    ['gauche', iconeVue(90)],
    ['droite', iconeVue(-90)],
    ['dessus', ICONE_DESSUS],
];

export class BarreNavigation {
    /**
     * @param {HTMLElement} conteneur   où poser la barre
     * @param {HTMLElement} zoneVue     l'élément à montrer en plein écran
     * @param {() => object|null} moteur  le moteur du modèle ouvert
     */
    constructor(conteneur, zoneVue, moteur) {
        this.moteur = moteur;
        this.zoneVue = zoneVue;
        this.barre = new IncaToolbar({ container: conteneur, layout: 'horizontal', top: null, left: null });

        // 1. Les vues.
        for (const [vue, svg] of VUES) {
            this._ajouter(`vue-${vue}`, `vue.${vue}`, svg, (v) => vueStandard(v, vue));
        }

        // 2. Le recentrage, qui garde l'angle de vue.
        this._ajouter('recentrer', 'vue.recentrer', ICONE_RECENTRER, (v) => recenterOnModel(v));

        // 3. Le plein écran, si le navigateur l'accorde.
        if (document.fullscreenEnabled) {
            this._ajouter('plein-ecran', 'vue.pleinEcran', ICONE_PLEIN_ECRAN, () => this._basculerPleinEcran());
        }
        this.barre.disable();
    }

    /** Pose un bouton dont l'action reçoit le moteur courant. */
    _ajouter(nom, cle, svg, action) {
        new IncaTool({
            container: this.barre.getToolbar(),
            type: 'button',
            name: nom,
            tooltip: texte(cle),
            svg,
            action: () => {
                const v = this.moteur();
                if (v) action(v);
            },
        });
    }

    /** Rend la barre active, ou la grise pendant un chargement. */
    activer(active) {
        if (active) this.barre.enable(); else this.barre.disable();
    }

    _basculerPleinEcran() {
        const demande = document.fullscreenElement
            ? document.exitFullscreen()
            : this.zoneVue.requestFullscreen();
        demande.catch((e) => console.warn('[libre] plein écran refusé :', e));
    }
}
