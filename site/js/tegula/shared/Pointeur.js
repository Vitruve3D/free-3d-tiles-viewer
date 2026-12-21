/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Pointeur.js , le pointeur PRIMAIRE de la machine est-il un doigt ?
 *
 *  ⚠️ CE MODULE N'A AUCUNE DÉPENDANCE, et il doit le rester : `embed.js` et les
 *  pages de l'espace de travail l'importent AVANT de décider s'ils chargent le
 *  moteur, qui pèse 1,4 Mo. Vite découpe le paquet selon les imports, pas selon
 *  les dossiers : tant que ce fichier n'importe rien, le point d'entrée du
 *  cadre reste à 2,4 ko.
 *
 *  Il n'a donc AUCUNE dépendance, et il est le point de vérité UNIQUE :
 *  `ControlsManager.js` le lit ici plutôt que de le redéfinir, un second
 *  exemplaire de la même requête média finissant toujours par diverger.
 *
 *  Auteur : Olivier Bigot , Tegula
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

/**
 * ⚠️⚠️ `pointer: coarse` ET NON `navigator.userAgent`. La détection par chaîne
 * d'agent ratait l'iPad , depuis iPadOS 13 il se présente comme un Macintosh,
 * qui est son mode par défaut , c'est-à-dire précisément la machine tactile la
 * plus probable pour regarder un modèle 3D. Un iPad
 * moderne recevait les réglages du bureau.
 *
 * ⚠️ `pointer` et non `any-pointer` : un portable à écran tactile garde un
 * trackpad comme pointeur primaire, donc il se règle à la souris , ce qu'on
 * veut. `any-pointer: coarse` y serait vrai et lui imposerait les réglages du
 * doigt.
 *
 * ⚠️⚠️ ET ELLE NE DÉCRIT PAS LE CADRE, contrairement à toutes les requêtes
 * média de LARGEUR, qui portent sur le viewport de l'IFRAME et non sur l'écran
 * , piège déjà payé deux fois ici, sur le bouton de repli du panneau Infos et
 * sur la galerie intégrée. `pointer` décrit le DISPOSITIF DE POINTAGE : elle
 * traverse donc l'intégration et vaut la même chose dans le cadre et dans la
 * page hôte. C'est ce qui la rend utilisable pour « cette machine est un
 * appareil tactile », là où « cadre étroit » ne dirait rien du matériel.
 */
export function pointeurGrossier() {
    try {
        return window.matchMedia('(pointer: coarse)').matches;
    } catch { return false; }
}
