/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/SectionsReglages.js , l'emplacement des sections du panneau Réglages
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : l'`Emplacement` (ui/Emplacement.js) où chaque section du panneau
 *  Réglages s'inscrit avec son ordre. `PanneauReglages.monter()` le monte une
 *  fois le gabarit `tpl/panel.settings.htm` inséré.
 *
 *  Un module inscrit sa section sans importer le panneau :
 *  `sectionsReglages.inscrire({ nom, ordre, monter(ui, racine, partage) })`.
 *
 *  Dépendances : ui/Emplacement.js.
 * ==========================================================================*/

import { Emplacement } from '../Emplacement.js';

/** Les sections du panneau Réglages, par ordre croissant. */
export const sectionsReglages = new Emplacement();
