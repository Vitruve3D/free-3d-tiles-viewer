/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionDefinitionRendu.js, panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Définition de rendu (suréchantillonnage 1×, 2×, 4×).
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

import { definirFacteurSSAA, facteurSSAA } from '../../shared/Utils.js';
import { t } from '../../shared/Traduction.js';

export class SectionDefinitionRendu {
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

        // ── Définition de rendu (suréchantillonnage) ──────────────
        //
        // ⚠️⚠️ OFFERT À TOUS LES TYPES, nuages ET maillages. Ce qu'il
        // corrige n'est pas limité au bord FRANC de chaque disque de
        // point : sa raison d'être est étroite, sa PORTÉE est large.
        //
        // ⚠️⚠️ LE MULTI-ÉCHANTILLONNAGE DU MOTEUR NE SUFFIT PAS, ET
        // C'EST MESURÉ, pas déduit. `antialias: true` pose bien quatre
        // échantillons , relevé, `renderer.samples === 4` et la cible
        // intermédiaire les porte , et il laisse pourtant **41 % des
        // colonnes de silhouette avec une transition FRANCHE**, un seul
        // pixel du ciel au modèle. Au cran 2× elles tombent à **6 %**.
        // Mesuré sur « moulin high » et sur « blasimon », un export
        // Metashape natif, contre un plancher de bruit de 0,000.
        //
        // Et il ne peut rien, par construction, contre le crénelage qui
        // naît DANS la face , moiré de texture, micro-arêtes d'un relevé
        // photogrammétrique, contours d'ombrage , puisqu'il
        // n'échantillonne le fragment qu'une fois. Mesuré : l'énergie
        // des hautes fréquences à l'intérieur du modèle baisse de 16 à
        // 19 % au cran 2×.
        //
        // ⚠️ CE QUI N'A PAS ÉTÉ ÉTABLI, et qui paraissait pourtant
        // acquis : que la couche d'occlusion ambiante aggrave le
        // crénelage. Sa passe est bâtie en `pass(…, { samples: 0 })` ,
        // GTAO lit la profondeur par `textureGather`, qui refuse une
        // texture multi-échantillonnée , donc elle perd bien le
        // multi-échantillonnage. Mais l'image ne bouge pas : 40,9 %
        // de bords francs sans occlusion contre 40,0 % avec. Ce n'est
        // donc PAS l'argument , le suréchantillonnage vaut pour son
        // propre compte, dans tous les modes.
        const ssaaSeg = v.settingsPanel.querySelector('#ssaaSeg');
        const ssaaHint = v.settingsPanel.querySelector('#ssaaHint');
        const majSSAA = (n) => {
            ssaaSeg?.querySelectorAll('.tg-seg-btn').forEach(b =>
                b.classList.toggle('is-active', Number(b.dataset.ssaa) === n));
            if (ssaaHint) ssaaHint.textContent = t(`reglages.ssaa.aide.${n}`);
        };
        majSSAA(facteurSSAA());

        // ⚠️ PLUS AUCUNE REMISE À 1× AU CHANGEMENT DE TYPE. Elle
        // existait parce que le sélecteur se grisait hors nuage : sans
        // elle, un maillage ouvert après un nuage aurait gardé le 4× de
        // celui-ci derrière une commande éteinte, donc sans aucun moyen
        // d'en sortir. La commande restant vivante pour tous les types,
        // le facteur choisi les suit , c'est une préférence de MACHINE,
        // pas une propriété du modèle.
        ssaaSeg?.querySelectorAll('.tg-seg-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const n = definirFacteurSSAA(btn.dataset.ssaa);
                majSSAA(n);
                // ⚠️ ÉCRIRE LE FACTEUR NE SUFFIT PAS : le rapport de
                // pixels ne change qu'au prochain `setPixelRatio`. On
                // relance donc le chemin de redimensionnement, qui le
                // repose ET redimensionne les couches de
                // post-traitement , EDL, occlusion, Rayons X.
                v.onWindowResize?.();
                v.setLowPowerMode?.(false);
                v._exitSuperLowAndWake?.('ssaa');
            });
        });

    }
}
