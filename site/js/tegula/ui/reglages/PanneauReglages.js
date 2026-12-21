/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/PanneauReglages.js, orchestrateur des sections du panneau Réglages
 * ============================================================================
 *
 *  Rôle :
 *   Inscrit les sections du produit dans l'emplacement du panneau
 *   (`SectionsReglages.js`), et les monte une fois le gabarit
 *   tpl/panel.settings.htm inséré.
 *
 *  Pièges :
 *   - ⚠️ L'ORDRE EST CELUI DU CODE D'ORIGINE : les sections posent des
 *     écouteurs et des états partagés sur le viewer (`v._majSolUI`,
 *     `v._soleilUI`...) que les suivantes ou le reste de l'application relisent.
 *   - Trois sections en alimentent d'autres : Taille des points et Finesse
 *     exposent leurs commandes à l'EDL (ordre 100, `modules/edl.js`), Taille
 *     des points à la section Splat (ordre 110, `modules/splat.js`), par l'objet
 *     `partage`,
 *     Aspect et HDRI exposent leur mise à jour à l'avis `environnementApplique`.
 *   - La section « Actions du propriétaire » (ordre 130) appartient à la coque,
 *     qui l'inscrit (`Tegula3DWindow.js`).
 * ============================================================================
 */

import { SectionDefinitionRendu } from './SectionDefinitionRendu.js';
import { SectionOcclusion } from './SectionOcclusion.js';
import { SectionFinesse } from './SectionFinesse.js';
import { SectionTaillePoints } from './SectionTaillePoints.js';
import { SectionCiel } from './SectionCiel.js';
import { SectionHdri } from './SectionHdri.js';

import { sectionsReglages } from './SectionsReglages.js';

/*
 * Les sections du produit, inscrites ici tant qu'elles n'ont pas rejoint leurs
 * modules (lot 4), dans l'ordre du code d'origine. Les ordres sont espacés de
 * dix pour qu'un module s'intercale sans renuméroter.
 *
 * `partage` porte ce qu'une section expose aux suivantes : Taille des points et
 * Finesse (à l'EDL et au Splat), Aspect et HDRI (à l'avis
 * `environnementApplique`).
 */
sectionsReglages.inscrire({ nom: 'definition-rendu', ordre: 10, monter: (ui, racine) => new SectionDefinitionRendu(ui, racine).monter() });
sectionsReglages.inscrire({ nom: 'occlusion', ordre: 20, monter: (ui, racine) => new SectionOcclusion(ui, racine).monter() });
sectionsReglages.inscrire({
    nom: 'finesse', ordre: 40,
    monter: (ui, racine, partage) => { partage.finesse = new SectionFinesse(ui, racine); partage.finesse.monter(); },
});
sectionsReglages.inscrire({
    nom: 'taille-points', ordre: 50,
    monter: (ui, racine, partage) => { partage.taillePoints = new SectionTaillePoints(ui, racine); partage.taillePoints.monter(); },
});
sectionsReglages.inscrire({ nom: 'ciel', ordre: 60, monter: (ui, racine) => new SectionCiel(ui, racine).monter() });
sectionsReglages.inscrire({
    nom: 'hdri', ordre: 80,
    monter: (ui, racine, partage) => { partage.hdri = new SectionHdri(ui, racine); partage.hdri.monter(); },
});
sectionsReglages.inscrire({
    nom: 'avis-environnement', ordre: 90,
    // La restitution de `light_settings` arrive à `tiles-load-end`, bien
    // après la construction du panneau : sans cet avis, les curseurs
    // afficheraient leurs valeurs par défaut sur un modèle déjà réglé, et le
    // PREMIER GLISSÉ écraserait tout.
    //
    // ⚠️ SUR `document`, DONC STOCKÉ POUR POUVOIR ÊTRE RETIRÉ : ce
    //    gestionnaire est reconstruit à chaque `new Tegula3D`, et un
    //    écouteur anonyme empilait un exemplaire par modèle ouvert, chacun
    //    retenant le panneau détaché d'un viewer mort.
    monter: (ui, _racine, partage) => {
        if (ui._surEnvironnementApplique) {
            document.removeEventListener('environnementApplique', ui._surEnvironnementApplique);
        }
        const { aspect, hdri } = partage;
        // `aspect` est absent sans le module aspect (modules/aspect.js).
        ui._surEnvironnementApplique = () => { aspect?.majEtat(); hdri.maj(); };
        document.addEventListener('environnementApplique', ui._surEnvironnementApplique);
    },
});

export class PanneauReglages {
    /**
     * @param {object} ui      Le TegulaUIManager.
     * @param {HTMLElement} racine Le panneau Réglages inséré dans la page.
     */
    constructor(ui, racine) {
        this.ui = ui;
        this.racine = racine;
    }

    /** Monte toutes les sections inscrites, dans l'ordre du panneau. */
    monter() {
        sectionsReglages.monter(this.ui, this.racine);
    }
}
