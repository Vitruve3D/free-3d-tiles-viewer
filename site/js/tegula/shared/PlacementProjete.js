/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PlacementProjete.js , poser sur le globe un nuage en coordonnées projetées
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : à partir du système de coordonnées écrit dans un fichier (texte WKT),
 *  calculer la matrice qui place son contenu en coordonnées terrestres (ECEF),
 *  celles qu'attend un tileset géoréférencé.
 *
 *  La projection courbe la Terre en plan ; on l'approche par la meilleure
 *  transformation affine autour du centre.
 *
 *  Pièges :
 *    ⚠️ l'écart grandit avec le carré de la taille : 4 cm aux coins d'une dalle
 *       de 1 km, 4 m à 7 km du centre ;
 *    ⚠️ l'altitude est prise telle quelle, comme pour nos autres nuages : une
 *       altitude NGF n'est pas une hauteur au-dessus de l'ellipsoïde, et le nuage
 *       est donc posé environ 50 m trop bas en France.
 *
 *  Dépend de : proj4 (conversion de projection), shared/Geodesie.js.
 * ==========================================================================*/

import proj4 from 'proj4';

import { ecefDepuisRadians } from './Geodesie.js';

const RADIANS_PAR_DEGRE = Math.PI / 180;

/**
 * Le système HORIZONTAL d'un WKT, débarrassé de son enveloppe : un système
 * composé (`COMPD_CS`, `COMPOUNDCRS`) y ajoute un système d'altitude, que proj4
 * ne lit pas.
 *
 * @param {string} wkt
 * @returns {string|null}
 */
export function systemeHorizontal(wkt) {
    // Regex : le premier système projeté ou géographique du texte.
    const debut = String(wkt).search(/\b(?:PROJCS|PROJCRS|GEOGCS|GEOGCRS|GEODCRS)\[/i);
    if (debut < 0) return null;

    // Jusqu'au crochet qui ferme ce système, sans compter ceux des chaînes.
    let ouverts = 0;
    let dansUneChaine = false;
    for (let i = debut; i < wkt.length; i++) {
        const c = wkt[i];
        if (c === '"') dansUneChaine = !dansUneChaine;
        if (dansUneChaine) continue;
        if (c === '[') ouverts++;
        if (c === ']' && --ouverts === 0) return wkt.slice(debut, i + 1);
    }
    return null;
}

/**
 * Le convertisseur des coordonnées du fichier vers l'ECEF, ou `null` si le
 * système est absent ou inconnu.
 *
 * @param {string|null} wkt
 * @returns {((point: number[]) => number[])|null}
 */
function versEcef(wkt) {
    const systeme = wkt && systemeHorizontal(wkt);
    if (!systeme) return null;
    try {
        const versLonLat = proj4(systeme, 'WGS84');
        return ([x, y, z]) => {
            const [lon, lat] = versLonLat.forward([x, y]);
            return ecefDepuisRadians(lon * RADIANS_PAR_DEGRE, lat * RADIANS_PAR_DEGRE, z);
        };
    } catch (e) {
        console.warn('[placement] système de coordonnées illisible :', e);
        return null;
    }
}

/**
 * La matrice qui place en ECEF un contenu exprimé en coordonnées projetées,
 * comptées depuis `origine`.
 *
 * @param {string|null} wkt   le système de coordonnées du fichier
 * @param {number[]} origine  le point du fichier pris pour origine
 * @param {number} demi       demi-côté de l'emprise, en unités du fichier
 * @returns {number[]|null} seize nombres, colonne par colonne ; `null` sans
 *          système lisible, ou si le point tombe hors de son domaine
 */
export function matriceEcef(wkt, origine, demi) {
    const convertir = versEcef(wkt);
    if (!convertir) return null;

    // Chaque colonne : ce que devient un pas d'une unité le long d'un axe,
    // mesuré d'un bord à l'autre de l'emprise.
    const colonnes = [0, 1, 2].map((axe) => {
        const avant = [...origine];
        const apres = [...origine];
        avant[axe] -= demi;
        apres[axe] += demi;
        const a = convertir(avant);
        return convertir(apres).map((v, i) => (v - a[i]) / (2 * demi));
    });
    const centre = convertir(origine);

    const matrice = [...colonnes[0], 0, ...colonnes[1], 0, ...colonnes[2], 0, ...centre, 1];
    return matrice.every(Number.isFinite) ? matrice : null;
}
