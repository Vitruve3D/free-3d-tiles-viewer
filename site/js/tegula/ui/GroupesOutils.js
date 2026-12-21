/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  GroupesOutils.js , l'emplacement des groupes du panneau Outils
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : l'`Emplacement` (ui/Emplacement.js) où chaque groupe du panneau Outils
 *  (ombrage, occlusion, modes d'affichage, champs scalaires…) s'inscrit avec son
 *  ordre. `TegulaUIManager._monterPanneauOutils` le monte sur `.tools-content`
 *  une fois le gabarit `tpl/panel.tools.htm` inséré.
 *
 *  Un module inscrit son groupe sans importer `UIManager` :
 *  `groupesOutils.inscrire({ nom, ordre, monter(ui, content, partage) })`.
 *
 *  Dépendances : ui/Emplacement.js.
 * ==========================================================================*/

import { Emplacement } from './Emplacement.js';

/** Les groupes du panneau Outils, par ordre croissant. */
export const groupesOutils = new Emplacement();
