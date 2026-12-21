/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Eclairage.js , la part PURE de l'éclairage : aucun objet Three.js, aucun
 *  DOM. Tout ce qui se calcule sans scène, donc tout ce qui s'éprouve sans
 *  navigateur (`tests/unit/eclairage.test.mjs`).
 *
 * Extrait de `core/LightsManager.js`, à l'audit de la classe :
 *  les formules y étaient enfouies au milieu de la manipulation de la scène, et
 *  la seule vérification possible était un chargement complet de modèle.
 *
 *  Contenu :
 *   - intensités automatiques selon la taille (`intensitesAuto`) ;
 *   - direction par défaut d'un modèle sans réglage enregistré ;
 *   - conversions azimut et hauteur vers vecteur, et inverse ;
 *   - plages des curseurs du panneau (`plageIntensite`, `plagesPosition`).
 * ============================================================================
 */

const borner = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * ============================================================================
 *  ⚠️⚠️ SUR UN NUAGE, C'EST LE RAPPORT QUI COMMANDE , PAS LE NIVEAU
 * ============================================================================
 *
 * Un point n'a pas de normale : le matériau ne répond à aucune lumière, et son
 * seul terme d'éclairage est un Lambert factice à direction figée. Ce qui
 * répond est le facteur d'ombrage calculé PAR PIXEL depuis la profondeur ,
 * `facteurOmbrageCouleur` , et il ne lit des deux intensités que leur rapport,
 * sous la forme `a = hemi / (hemi + dir)`. Les valeurs absolues n'y entrent
 * pas du tout.
 *
 * Or l'amplitude du modelé est entièrement commandée par ce `a` :
 *
 *     facteur ∈ [ a / ref , 1 / ref ]        avec ref = a + (1 − a)·0,5
 *
 * Mesuré sur « Chapiteaux de Coirac », mode Splat, ombrage à 1
 * , `outils/sondes/sonde_puissance_lumiere.mjs` :
 *
 * | hemi / dir | a | rapport ombre-lumière | écart-type | écrêtage |
 * |---|---|---|---|---|
 * | **1,80 / 3,00** *(l'ancien défaut)* | 0,375 | 2,67 | 56,58 | 0,48 % |
 * | 2 / 10 | 0,167 | 6,00 | 59,68 | 0,44 % |
 * | 1 / 20 | 0,080 | 12,50 | **61,53** | **0,42 %** |
 *
 * ⚠️⚠️ ET LE COÛT EST NÉGATIF : l'écrêtage BAISSE quand on pousse, et aucun
 * pixel ne s'écrase en noir. Le défaut livrait donc les nuages à un rapport de
 * 1,67 quand 12,5 était disponible sans contrepartie , personne ne pouvait
 * trouver cette marge sans qu'on la lui indique.
 *
 * ⚠️⚠️ ON NE VA PAS JUSQU'AU PLANCHER, et c'est délibéré. `majUniformesOmbrage`
 * borne `a` à 0,08 : un défaut posé exactement dessus rendrait le panneau
 * Lumières INERTE dans le sens du contraste , l'utilisateur ne pourrait plus
 * qu'en retirer. C'est la leçon de « menhir », enregistré à 15,0 pile sur une
 * borne de 15 : une valeur épinglée contre son plafond est un symptôme, pas un
 * réglage. À 0,18 on capte l'essentiel du gain et il reste de la course.
 *
 * ⚠️ NE TOUCHE QUE LES NUAGES SANS `light_settings` : ceux qui en ont
 * enregistré écrasent cette valeur au chargement.
 */
export const RAPPORT_DIFFUS_NUAGE = 0.18;

/**
 * Les deux intensités automatiques, EN UN SEUL EXEMPLAIRE.
 *
 * ⚠️ `applyDefaultLighting` et le recalcul sur changement de taille portaient
 * les MÊMES formules, recopiées , et le code disait déjà pourquoi c'était
 * fragile : « deux jeux de coefficients divergeraient au premier réglage, et
 * celui-ci porte des mesures d'éclairement qu'on ne veut pas refaire ». La
 * distinction des nuages en aurait fait un troisième.
 *
 * @param {number} base  la plus grande dimension du modèle, en mètres
 * @param {boolean} estNuage
 */
export function intensitesAuto(base, estNuage) {
    const l = Math.log10(base + 1);
    // Coefficient de 6,5, pour DURCIR LES OMBRES , une
    // `HemisphereLight` n'étant jamais occultée, le levier du contraste est la
    // directionnelle et jamais le diffus.
    const dir = borner(l * 6.5, 2, 30);
    if (estNuage) return { hemi: dir * RAPPORT_DIFFUS_NUAGE, dir };
    // Le `+ 0.8` reste HORS du plafonnement, sans quoi le plancher de 1
    // l'avalerait sur les très petits objets , un biface y perdrait 43 %.
    return { hemi: borner(l * 1.43, 1, 10) + 0.8, dir };
}

/**
 * Direction de la directionnelle d'un modèle SANS `light_settings`, en repère
 * de scène (Z-up) : hauteur au-dessus de l'horizon, et azimut compté depuis le
 * nord vers l'est, comme `lierAuCiel`.
 *
 * ⚠️⚠️ ELLE SERAIT ALÉATOIRE SANS CETTE FONCTION. `applyDefaultLighting` posait la lumière à la verticale,
 * `fitShadowCameraToModel` la déplaçait en diagonale (35°), puis les curseurs du
 * panneau, restés sur les valeurs du PREMIER cadrage, la réécrivaient à leur
 * valeur bornée. Le résultat dépendait de la boîte partielle vue au premier
 * `tiles-load-end` : de l'ordre de 57° de hauteur, mais avec un azimut et une
 * inclinaison différents d'une session à l'autre , c'est la cause du
 * non-déterminisme d'éclairage consigné dans CLAUDE.md désormais.
 *
 * 60° est la hauteur à laquelle les coefficients de `intensitesAuto` ont été
 * calibrés (la mesure « 61° », sur « moulin high »). Plus bas, la
 * lumière rasante allonge les ombres et assombrit les sols ; plus haut, le
 * modelé s'aplatit. L'azimut 45° (nord-est) est celui de l'ancienne diagonale
 * de `fitShadowCameraToModel`. ⚠️ Réglage perceptif : à juger à l'œil.
 */
export const ELEVATION_DEFAUT_DEG = 60;
export const AZIMUT_DEFAUT_DEG = 45;

/**
 * Plafonds des curseurs d'intensité. Ils recopient les attributs du gabarit
 * `lights.control.htm`, que `initializeLightControls` réécrit à chaque modèle :
 * l'hémisphérique plafonnait à 15 dans le code pour 40 dans le gabarit, et
 * « menhir » s'y trouvait épinglé contre la borne, à 15,0 pile.
 */
export const HEMI_INTENSITE_MAX = 40;
export const DIR_INTENSITE_MAX = 50;

/**
 * Direction UNITAIRE vers la lumière d'un modèle sans réglage enregistré, en
 * repère de scène : X = est, Y = nord, Z = haut , la convention de `lierAuCiel`.
 * @returns {[number, number, number]}
 */
export function directionParDefaut() {
    return directionDepuisAzimutElevation(AZIMUT_DEFAUT_DEG, ELEVATION_DEFAUT_DEG);
}

/**
 * Direction UNITAIRE vers un astre, en repère de scène (X = est, Y = nord,
 * Z = haut), depuis son azimut (compté du nord vers l'est, comme en
 * topographie) et sa hauteur au-dessus de l'horizon.
 *
 * ⚠️ UN SEUL EXEMPLAIRE, partagé par l'ombrage de terrain, la liaison au soleil
 * et la direction par défaut. La formule s'écrit mal : `setFromSphericalCoords`
 * de Three.js rend un vecteur Y-up, celui du ciel, et pose la lumière vers le
 * NORD à 90° de hauteur au lieu du zénith.
 * Son inverse est `azimutElevationDepuisDirection`.
 *
 * @returns {[number, number, number]}
 */
export function directionDepuisAzimutElevation(azimutDeg, elevationDeg) {
    const az = azimutDeg * Math.PI / 180;
    const el = elevationDeg * Math.PI / 180;
    return [Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el)];
}

/**
 * Azimut et hauteur d'une direction UNITAIRE : l'inverse exact de
 * `directionDepuisAzimutElevation`, dans le même repère. Sert au cadran de
 * l'ombrage, qui reçoit un vecteur et affiche deux angles.
 *
 * ⚠️ `z` est borné à [-1, 1] : un vecteur normalisé peut dépasser 1 d'un
 * arrondi, et `asin` rendrait alors `NaN`.
 * ⚠️ À la verticale exacte (x = y = 0), l'azimut n'a pas de sens : il vaut ce
 * que rend `atan2`, 0 ou 180.
 *
 * @param {number} x  est
 * @param {number} y  nord
 * @param {number} z  haut
 * @returns {{azimut:number, elevation:number}} degrés ; azimut dans [0, 360[,
 *          hauteur dans [-90, 90]
 */
export function azimutElevationDepuisDirection(x, y, z) {
    const zBorne = Math.max(-1, Math.min(1, z));
    const elevation = Math.asin(zBorne) * 180 / Math.PI;
    const azimut = (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
    return { azimut, elevation };
}

/**
 * Plage d'un curseur d'intensité, qui CONTIENT toujours la valeur : un plafond
 * fixe rabattrait silencieusement une intensité enregistrée plus haute (« menhir »
 * y était épinglé à 15,0 pile) et le premier contact avec le curseur la
 * ferait chuter.
 * @returns {{min:number, max:number, step:number}}
 */
export function plageIntensite(valeur, plafond) {
    return { min: 0, max: Math.max(plafond, Math.ceil(valeur * 1.05)), step: 0.1 };
}

/**
 * Plage d'un curseur de position, étendue pour contenir `valeur`.
 * @returns {{min:number, max:number, step:number}}
 */
export function plageAxe(valeur, min, max) {
    const lo = Math.min(min, valeur), hi = Math.max(max, valeur);
    return { min: lo, max: hi, step: Math.max((hi - lo) / 200, 0.001) };
}

/**
 * Plages des trois curseurs de position de la directionnelle.
 *
 * Centrées sur la CIBLE de la lumière, pas sur l'origine du monde : un modèle
 * placé loin de l'origine (coordonnées de site, recentrage ENU) y aurait sa
 * lumière hors plage. Le rayon vaut une fois et demie la taille du modèle, et
 * s'élargit pour contenir la lumière , le soleil, par exemple, est posé à deux
 * fois la taille.
 *
 * Z ne descend sous la cible que si la lumière y est déjà (lumière rasante,
 * soleil bas) : sous l'horizon du modèle, un curseur n'a pas de sens autrement.
 *
 * @param {{x:number,y:number,z:number}} position  la directionnelle
 * @param {{x:number,y:number,z:number}} cible     sa cible
 * @param {number} maxDimension  plus grande dimension du modèle, en mètres
 */
export function plagesPosition(position, cible, maxDimension) {
    const base = maxDimension > 0 ? maxDimension : 1;
    const rayon = borner(base * 1.5, 0.1, 2000);
    const ecart = Math.max(
        Math.abs(position.x - cible.x),
        Math.abs(position.y - cible.y),
        Math.abs(position.z - cible.z) / 2,
    );
    const r = Math.max(rayon, ecart * 1.05);
    return {
        X: plageAxe(position.x, cible.x - r, cible.x + r),
        Y: plageAxe(position.y, cible.y - r, cible.y + r),
        Z: plageAxe(position.z, cible.z, cible.z + 2 * r),
    };
}
