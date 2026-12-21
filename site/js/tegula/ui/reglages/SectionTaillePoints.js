/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionTaillePoints.js, panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Taille des points : curseur (rapport à l'espacement) et ses miroirs.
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

import { formaterRapportTaille, formaterTaillePoint } from '../../shared/Utils.js';
import { t } from '../../shared/Traduction.js';

export class SectionTaillePoints {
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

        // ── Taille des points ─────────────────────────────────────
        const pointSizeSection = v.settingsPanel.querySelector('#point-size-section');
        const pointSizeSlider  = v.settingsPanel.querySelector('#pointSizeSlider');
        const pointSizeValue   = v.settingsPanel.querySelector('#pointSizeValue');
        const pointSizeHint    = v.settingsPanel.querySelector('#pointSizeHint');

        const updatePointSizeSectionState = () => {
            const isPC = v.ModelType === 'pointCloud';
            if (pointSizeSlider) pointSizeSlider.disabled = !isPC;
            if (pointSizeSection) pointSizeSection.style.opacity = isPC ? '1' : '0.35';
        };
        updatePointSizeSectionState();
        v.on('modelTypeDetected', updatePointSizeSectionState);

        /**
         * ⚠️⚠️ UN SEUL ECRIVAIN, DEUX MIROIRS.
         *
         * La taille des points se regle depuis DEUX endroits : ce
         * curseur, et celui du bloc Splat. C'est la MEME grandeur , le
         * disque d'un splat vaut la taille du point, et la tolerance de
         * surface en vaut trois fois , donc il n'y en a qu'une a
         * ecrire, et l'autre curseur doit la refleter. Sans ce miroir,
         * sortir du mode Splat montrerait une valeur perimee, et le
         * premier contact avec le curseur des Reglages TELEPORTERAIT la
         * taille , exactement le defaut deja consigne pour les curseurs
         * de direction du panneau Lumieres.
         *
         * @param {number} val    taille en metres
         * @param {'reglages'|'splat'} source  le curseur qui l'a voulue
         */
        v._poserTaillePoints = (val, source) => {
            if (!(val > 0)) return;
            // ⚠️⚠️ `val` EST UN RAPPORT, PAS DES METRES.
            // La longueur s en deduit a chaque arret de camera, depuis
            // l espacement des points REELLEMENT AFFICHES : mesure sur
            // « Arbanats », il vaut 0,072 m dehors et 0,018 m dans la
            // nef, un facteur quatre qu aucune longueur unique ne peut
            // servir. Voir `RAPPORT_TAILLE_DEFAUT`.
            v.pointCloudManager?.setRapportTaille?.(val);
            // Réglée à la main : elle sera enregistrée (voir `tailleAEnregistrer`).
            v.tailleNuageReglee = true;
            const m = v.pointCloudManager?.getPointSize?.();
            if (source !== 'reglages') {
                if (pointSizeSlider) pointSizeSlider.value = String(val);
                if (pointSizeValue) pointSizeValue.textContent = formaterRapportTaille(val);
            }
            if (source !== 'splat') v.ssaoPanel?.refleterRapport?.(val, m);
            v.setLowPowerMode?.(false);
            v._exitSuperLowAndWake?.('point-size');
        };

        pointSizeSlider?.addEventListener('input', (e) => {
            const val = parseFloat(e.target.value);
            if (pointSizeValue) pointSizeValue.textContent = formaterRapportTaille(val);
            v._poserTaillePoints(val, 'reglages');
        });

        // ⚠️⚠️ LA PLAGE DU CURSEUR SUIT LA TAILLE CALIBRÉE, sans quoi le
        // réglage devient INATTEIGNABLE. Les bornes du gabarit , 0,02 à
        // 0,30 m , conviennent à un bâtiment ; sur les « Chapiteaux de
        // Coirac », dont l'espacement mesuré est de 1 mm, la taille juste
        // vaut 3 mm, soit SEPT FOIS sous le minimum. L'utilisateur ne
        // pouvait pas corriger les pastilles, quoi qu'il fasse.
        //
        // ⚠️ ET LE PAS SUIT AUSSI : au centième, un curseur allant de
        // 0,0004 à 0,024 n'aurait que deux crans utiles.
        v.on?.('nuageTailleAuto', ({ taille, rapport }) => {
            if (!pointSizeSlider || !(rapport > 0)) return;
            // ⚠️⚠️ IL N Y A PAS DE BORNES A RECALCULER : c est
            // le gain principal du rapport : une
            // grandeur SANS DIMENSION a la meme plage sur tous les
            // nuages, du chapiteau au millimetre a l eglise au
            // decimetre. Les bornes en metres, elles, devaient suivre la
            // taille calibree sous peine de rendre le reglage
            // INATTEIGNABLE, et il fallait les recentrer sans les faire
            // deriver , deux mecanismes distincts, supprimes avec elles.
            pointSizeSlider.value = String(rapport);
            if (pointSizeValue) pointSizeValue.textContent = formaterRapportTaille(rapport);
            // Le curseur du bloc Splat regle la MEME grandeur.
            v.ssaoPanel?.refleterRapport?.(rapport, taille);
        });

        // ⚠️⚠️ L'AIDE AFFICHE L'ESPACEMENT MESURE, PAS UNE TAILLE.
        // En taille par tuile chaque tuile a la sienne,
        // donc une longueur unique serait fausse partout sauf sur une.
        // Ce qui vaut pour tout le nuage, c'est le MULTIPLE, et ce qui
        // l'eclaire c'est la donnee dont il est le multiple.
        v.on?.('nuageEspacement', ({ espacement, rapport }) => {
            if (!(espacement > 0)) return;
            if (pointSizeSlider && rapport > 0) {
                pointSizeSlider.value = String(rapport);
                if (pointSizeValue) pointSizeValue.textContent = formaterRapportTaille(rapport);
            }
            if (pointSizeHint) {
                pointSizeHint.textContent = t('reglages.taillePoints.aide') + ' , '
                    + t('reglages.taillePoints.espacement', { e: formaterTaillePoint(espacement) });
            }
            v.ssaoPanel?.refleterEspacement?.(espacement, rapport);
        });

        this.section = pointSizeSection;
        this.curseur = pointSizeSlider;
        this.valeur = pointSizeValue;
    }
}
