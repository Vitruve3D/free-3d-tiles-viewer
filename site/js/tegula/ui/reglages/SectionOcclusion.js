/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionOcclusion.js, panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Élagage par occlusion (interrupteur du groupe « Occlusion »).
 *
 *  Fonctionnement :
 *   `monter()` câble les commandes de la section sur le gabarit déjà inséré
 *   dans la page (tpl/panel.settings.htm). Le panneau est construit une seule
 *   fois alors que le viewer, lui, est recréé à chaque modèle : les
 *   gestionnaires relisent donc `v.*` au moment du geste, jamais à la
 *   construction.
 *
 *  Dépendances :
 *   - le viewer `ui.v` et le gabarit `racine` ;
 *   - ⚠️ appelée par `PanneauReglages.monter()`, dans l'ordre des sections.
 * ============================================================================
 */

import { definirOcclusionPreferee, occlusionPreferee } from '../../tools/Occlusion.js';

export class SectionOcclusion {
    /**
     * @param {object} ui      Le TegulaUIManager (porte les états partagés du panneau).
     * @param {HTMLElement} racine Le panneau Réglages, `v.settingsPanel`.
     */
    constructor(ui, racine) {
        this.ui = ui;
        this.v = ui.v;
        this.racine = racine;
    }

    /** Câble la section. Aucune valeur de retour : l'état vit dans le viewer. */
    monter() {
        const v = this.v;

        // Élagage par occlusion (tools/Occlusion.js). Comme le sol :
        // le module est reconstruit avec chaque viewer, le panneau non ,
        // on relit `v._occlusion` au clic, jamais à la construction. La
        // section est MASQUÉE quand le module n'existe pas (GLB
        // conservé, moteur WebGL) : un réglage sans effet se lit comme
        // une panne.
        const occSection = v.settingsPanel.querySelector('#occlusion-section');
        const occToggle = v.settingsPanel.querySelector('#toggleOcclusion');
        const majOcclusion = () => {
            const o = v._occlusion;
            if (occSection) occSection.style.display = o ? '' : 'none';
            if (occToggle) occToggle.checked = o ? o.actif : occlusionPreferee();
        };
        occToggle?.addEventListener('change', () => {
            definirOcclusionPreferee(occToggle.checked);
            v._occlusion?.activer(occToggle.checked);
        });
        v.on?.('modelTypeDetected', majOcclusion);
        v.on?.('modelReady', majOcclusion);
        majOcclusion();

    }
}
