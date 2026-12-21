/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  CouleursClasses.js , la couleur de chaque classe d'un nuage LiDAR
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : la classe d'un point est un code (sol, végétation, bâti…). Les teintes
 *  suivent la norme ASPRS et les ajouts de l'IGN pour le LiDAR HD. Source unique,
 *  lue par l'affichage d'un COPC et par les filtres de classes.
 *
 *  ⚠️ Une couleur vive ne dépasse pas 227 : le rendu tonal du viewer ne saurait
 *     pas la montrer telle qu'une légende l'annonce.
 *
 *  Dépendances : aucune.
 * ==========================================================================*/

/** Nombre de codes qu'une classe peut prendre (un octet). */
export const NOMBRE_CODES = 256;

/** Couleur sRVB des classes dont l'usage est fixé. */
export const COULEURS = {
    0: [150, 150, 150],    // jamais classé
    1: [190, 190, 190],    // non classé
    2: [166, 112, 58],     // sol
    3: [163, 214, 100],    // végétation basse
    4: [74, 166, 70],      // végétation moyenne
    5: [24, 104, 48],      // végétation haute
    6: [214, 62, 46],      // bâtiment
    7: [214, 60, 200],     // bruit bas
    9: [40, 112, 214],     // eau
    10: [120, 84, 150],    // voie ferrée
    11: [96, 96, 104],     // route
    13: [226, 206, 32],    // câble de garde
    14: [226, 160, 20],    // conducteur
    15: [150, 60, 20],     // pylône
    16: [210, 130, 90],    // isolateur
    17: [60, 190, 196],    // tablier de pont
    18: [150, 40, 140],    // bruit haut
    64: [227, 130, 40],    // sursol pérenne
    65: [120, 130, 30],    // artefact
    66: [130, 190, 227],   // point virtuel
    67: [227, 120, 150],   // divers bâti
};

/** Teintes tournantes des codes sans couleur fixée. */
const COULEURS_LIBRES = [
    [200, 90, 90], [90, 160, 200], [180, 150, 60], [140, 100, 190],
    [80, 180, 140], [210, 120, 180], [120, 150, 90], [100, 110, 180],
];

/** @returns {[number, number, number]} couleur sRVB d'une classe */
export function couleurClasse(code) {
    return COULEURS[code] ?? COULEURS_LIBRES[code % COULEURS_LIBRES.length];
}
