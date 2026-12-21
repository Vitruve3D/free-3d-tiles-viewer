/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionHdri.js, panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Éclairage d'environnement (HDRI).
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



export class SectionHdri {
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

        // ── ÉCLAIRAGE D'ENVIRONNEMENT (HDRI) ──────────────────────
        //
        // ⚠️ MASQUÉ, JAMAIS GRISÉ, quand il ne vaut pas pour ce modèle :
        //    géoréférencé (il a son ciel), nuage de points, BIM. Un groupe
        //    grisé annonce une possibilité qui n'existe pas, et il faudrait
        //    lui écrire une raison.
        //
        // ⚠️ LES COMMANDES SUIVENT `v.hdri`, JAMAIS L'INVERSE : l'état est
        //    restitué depuis `light_settings` à `tiles-load-end`, bien
        //    après la construction du panneau. Des curseurs laissés sur
        //    leurs défauts afficheraient un réglage faux, puis le premier
        //    glissé l'écraserait.
        const hdriSection = v.settingsPanel.querySelector('#hdri-section');
        const hdriSeg     = v.settingsPanel.querySelector('#hdriSeg');
        const hdriCtl     = v.settingsPanel.querySelector('#hdri-controls');
        const hdriInt     = v.settingsPanel.querySelector('#hdriIntensite');
        const hdriIntVal  = v.settingsPanel.querySelector('#hdriIntensiteValue');
        const hdriRot     = v.settingsPanel.querySelector('#hdriRotation');
        const hdriRotVal  = v.settingsPanel.querySelector('#hdriRotationValue');
        const hdriFond    = v.settingsPanel.querySelector('#hdriFond');
        const hdriFlou    = v.settingsPanel.querySelector('#hdriFlou');
        const hdriFlouVal = v.settingsPanel.querySelector('#hdriFlouValue');
        const hdriFlouWrap = v.settingsPanel.querySelector('#hdriFlouWrap');

        const majHdri = () => {
            const h = v.hdri;
            if (!hdriSection || !h) return;
            hdriSection.style.display = h.disponible ? '' : 'none';
            const e = h.etat;
            hdriSeg?.querySelectorAll('.tg-seg-btn').forEach((b) => {
                b.classList.toggle('is-active', (b.dataset.hdri || null) === e.id);
            });
            if (hdriCtl) hdriCtl.style.display = e.id ? '' : 'none';
            if (hdriInt) hdriInt.value = e.intensite;
            if (hdriIntVal) hdriIntVal.textContent = e.intensite.toFixed(2);
            if (hdriRot) hdriRot.value = e.rotation;
            if (hdriRotVal) hdriRotVal.textContent = String(Math.round(e.rotation));
            if (hdriFond) hdriFond.checked = !!e.fond;
            if (hdriFlou) hdriFlou.value = e.flou;
            if (hdriFlouVal) hdriFlouVal.textContent = e.flou.toFixed(2);
            if (hdriFlouWrap) hdriFlouWrap.style.display = e.fond ? '' : 'none';
        };

        hdriSeg?.addEventListener('click', async (ev) => {
            const b = ev.target.closest?.('.tg-seg-btn');
            if (!b || !v.hdri) return;
            await v.hdri.choisir(b.dataset.hdri || null);
            majHdri();
        });
        hdriInt?.addEventListener('input', (e) => {
            v.hdri?.regler({ intensite: parseFloat(e.target.value) });
            if (hdriIntVal) hdriIntVal.textContent = parseFloat(e.target.value).toFixed(2);
        });
        hdriFond?.addEventListener('change', (e) => {
            v.hdri?.regler({ fond: e.target.checked });
            if (hdriFlouWrap) hdriFlouWrap.style.display = e.target.checked ? '' : 'none';
        });
        hdriFlou?.addEventListener('input', (e) => {
            v.hdri?.regler({ flou: parseFloat(e.target.value) });
            if (hdriFlouVal) hdriFlouVal.textContent = parseFloat(e.target.value).toFixed(2);
        });
        hdriRot?.addEventListener('input', (e) => {
            v.hdri?.regler({ rotation: parseFloat(e.target.value) });
            if (hdriRotVal) hdriRotVal.textContent = String(Math.round(parseFloat(e.target.value)));
        });

        majHdri();
        v.on?.('modelTypeDetected', () => majHdri());
        v.on?.('modelReady', () => majHdri());

        this.maj = majHdri;
    }
}
