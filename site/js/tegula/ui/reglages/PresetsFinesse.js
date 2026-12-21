/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  reglages/PresetsFinesse.js, préréglages du curseur « Finesse de détail »
 * ============================================================================
 *
 *  Rôle :
 *   Table des crans du curseur de finesse, partagée par la section Finesse
 *   (qui la câble) et la section EDL (qui resynchronise le curseur).
 *
 *  Pièges :
 *   - `errorTarget` est l'erreur admise à l'écran, en pixels : plus petit,
 *     plus de points.
 *   - Pas de cran permanent sous 8 : à la vue d'ouverture d'un gros nuage, les
 *     points ajoutés se cachent sous leurs voisins, pour des centaines de Mo et
 *     une manipulation saccadée.
 *   - Le plafond en mouvement vaut `Math.max(errorTarget, 12)` : « Rapide » et
 *     « Équilibré » ne montent donc pas pendant les gestes, seul un cran plus
 *     fin que 12 se relâche jusqu'à 12.
 *   - Les libellés passent par `t()` : la table se construit à la création du
 *     panneau, une fois le dictionnaire chargé, jamais à l'import du module.
 * ============================================================================
 */

import { t } from '../../shared/Traduction.js';
import { SEUIL_TRANCHE } from '../../shared/CranTranche.js';

/** @returns {{label: string, errorTarget: number, hint: string}[]} les crans, du plus rapide au plus fin. */
export function construirePresetsFinesse() {
    return [
        { label: t('reglages.finesse.rapide'),    errorTarget: 20, hint: t('reglages.finesse.rapide.aide') },
        { label: t('reglages.finesse.equilibre'), errorTarget: 15, hint: t('reglages.finesse.equilibre.aide') },
        { label: t('reglages.finesse.detaille'),  errorTarget:  8, hint: t('reglages.finesse.detaille.aide') },
        // Proposé seulement sur un nuage à profondeur dont une tranche est
        // affichée (voir `shared/CranTranche.js`). Il reste le DERNIER :
        // le retirer revient à raccourcir le curseur d'un cran.
        { label: t('reglages.finesse.tranche'), errorTarget: SEUIL_TRANCHE,
          hint: t('reglages.finesse.tranche.aide') },
    ];
}
