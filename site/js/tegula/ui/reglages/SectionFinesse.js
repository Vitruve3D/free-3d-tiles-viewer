/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionFinesse.js, panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Finesse de détail : curseur des préréglages et cran « Tranche ».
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

import { construirePresetsFinesse } from './PresetsFinesse.js';
import { SEUIL_TRANCHE, cranTrancheProposable, poserCranTranche, quitterCranTranche } from '../../shared/CranTranche.js';
import { profilTactile } from '../../shared/ReglagesEssai.js';

export class SectionFinesse {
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
        const PRESETS = construirePresetsFinesse();

        const detailSection = v.settingsPanel.querySelector('#detail-level-section');
        const slider = v.settingsPanel.querySelector('#detailLevelSlider');
        const hint = v.settingsPanel.querySelector('#detailLevelHint');

        // Actif uniquement pour les nuages de points ; grisé pour les mesh
        const updateDetailSectionState = () => {
            const isPC = v.ModelType === 'pointCloud';
            if (slider) slider.disabled = !isPC;
            if (detailSection) detailSection.style.opacity = isPC ? '1' : '0.35';
        };
        updateDetailSectionState();
        v.on('modelTypeDetected', updateDetailSectionState);

        // Cran « Tranche » : montré ou retiré selon la tranche. Retiré
        // alors qu'il est choisi, il rend la finesse d'avant.
        const libelleTranche = v.settingsPanel.querySelector('#detailLevelTranche');
        const majCranTranche = () => {
            if (!slider) return;

            const proposable = cranTrancheProposable({
                nature: v.scalaires?.coordonnee?.nature ?? null,
                trancheActive: Boolean(v.scalaires?.reglage.tranche),
                tactile: profilTactile(),
                cacheMaximal: v.tilesRenderer?.lruCache?.maxBytesSize ?? 0,
            });
            slider.max = String(PRESETS.length - (proposable ? 1 : 2));
            if (libelleTranche) libelleTranche.hidden = !proposable;
            if (proposable || !v._autoSSE || !quitterCranTranche(v._autoSSE)) return;

            // Retour à la finesse d'avant, curseur compris.
            const cible = v._autoSSE.preset ?? v._autoSSE.min;
            const i = PRESETS.findIndex(p => p.errorTarget === cible);
            if (i >= 0) {
                slider.value = String(i);
                if (hint) hint.textContent = PRESETS[i].hint;
            }
            if (v.tilesRenderer) v.tilesRenderer.errorTarget = cible;
            v.pointCloudManager?.demanderRecalibration?.();
            v._exitSuperLowAndWake?.('settings');
        };
        v.on?.('trancheChange', majCranTranche);
        v.on?.('modelReady', majCranTranche);
        majCranTranche();

        slider.addEventListener('input', () => {
            const preset = PRESETS[parseInt(slider.value)];
            if (hint) hint.textContent = preset.hint;
            const tr = v.tilesRenderer;
            if (!tr) return;
            tr.errorTarget = preset.errorTarget;
            if (v._autoSSE && preset.errorTarget === SEUIL_TRANCHE) {
                // Retient le réglage d'avant, rendu à la fin de la tranche.
                poserCranTranche(v._autoSSE);
            } else if (v._autoSSE) {
                v._autoSSE.poserPreset(preset.errorTarget);
                // ⚠️ Le plafond est CONSERVÉ (figer `min = max` supprimerait la montée
                // pendant les gestes) et le choix se DÉCLARE par `preset` : voir
                // `RegulateurSSE.poserPreset`.
            }
            // ⚠️⚠️ ET LA TAILLE DES POINTS SUIT , sans quoi le préréglage
            // ne peut pas tenir sa promesse : il divise l'espacement, pas
            // le disque, et les points ajoutés se cachent sous leurs
            // voisins. Recalibration DIFFÉRÉE au silence des files , au
            // moment du clic, les tuiles visibles sont encore celles de
            // l'ancien niveau. Voir `demanderRecalibration`.
            v.pointCloudManager?.demanderRecalibration?.();
            v.setLowPowerMode?.(false);
            v._exitSuperLowAndWake?.('settings');
        });

        this.curseur = slider;
        this.aide = hint;
        this.presets = PRESETS;
    }
}
