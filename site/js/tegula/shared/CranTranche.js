/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * Cran de finesse « Tranche » des nuages à profondeur (géoradar).
 *
 * Pourquoi : de loin, un nuage ne charge qu'un échantillon de ses points et la
 * tranche n'en garde qu'une petite part ; elle sort trouée et les structures
 * enterrées ne se voient pas. Ce cran demande beaucoup plus de points. Il est
 * choisi par l'utilisateur, jamais appliqué d'office, et n'est jamais
 * enregistré avec le modèle : un visiteur à la machine modeste le subirait.
 *
 * Ce que fait ce fichier : le calcul pur du cran (quand le proposer, ce qu'il
 * pose dans la régulation de finesse, comment revenir en arrière, ce qu'il faut
 * enregistrer). Le curseur est dans `ui/UIManager.js`.
 *
 * Dépendances : aucune.
 *
 * Pièges :
 *   ⚠️ le coût est élevé : sur un relevé de 200 millions de points vu en entier,
 *      environ 30 millions de points affichés et 3 Go de mémoire ;
 *   ⚠️ sans tranche active il ne sert à rien (les points ajoutés se cachent
 *      les uns les autres) : il est alors retiré et la finesse d'avant revient.
 */

/** Erreur à l'écran demandée par le cran : plus petite = plus de points. */
export const SEUIL_TRANCHE = 4;

/** Plafond de la finesse pendant les gestes, commun aux nuages. */
const PLAFOND_EN_MOUVEMENT = 12;

/** Cache de tuiles minimal pour proposer le cran (3 Go). */
const CACHE_MINIMAL = 3 * 1024 * 1024 * 1024;

/**
 * Le cran peut-il être proposé ?
 *
 * @param {object} etat
 * @param {string|null} etat.nature ce que la tranche coupe (`profondeur`…)
 * @param {boolean} etat.trancheActive une tranche est-elle affichée ?
 * @param {boolean} etat.tactile téléphone ou tablette
 * @param {number} etat.cacheMaximal octets accordés au cache de tuiles
 * @returns {boolean}
 */
export function cranTrancheProposable({ nature, trancheActive, tactile, cacheMaximal }) {
    return nature === 'profondeur' && trancheActive && !tactile
        && cacheMaximal >= CACHE_MINIMAL;
}

/**
 * Pose le cran dans la régulation de finesse, en retenant le réglage d'avant.
 *
 * @param {{min: number, max: number, preset: (number|null),
 *     avantTranche?: object}} finesse état de la régulation, modifié sur place
 */
export function poserCranTranche(finesse) {
    // Reposé deux fois, le cran ne doit pas se prendre pour le réglage d'avant.
    if (finesse.preset !== SEUIL_TRANCHE) {
        const { min, max, preset } = finesse;
        finesse.avantTranche = { min, max, preset };
    }
    finesse.min = SEUIL_TRANCHE;
    finesse.max = Math.max(SEUIL_TRANCHE, PLAFOND_EN_MOUVEMENT);
    finesse.preset = SEUIL_TRANCHE;
}

/**
 * Rend la finesse d'avant le cran, s'il est posé.
 *
 * @param {object} finesse état de la régulation, modifié sur place
 * @returns {boolean} vrai si quelque chose a été rendu
 */
export function quitterCranTranche(finesse) {
    if (finesse.preset !== SEUIL_TRANCHE || !finesse.avantTranche) return false;

    Object.assign(finesse, finesse.avantTranche);
    delete finesse.avantTranche;
    return true;
}

/**
 * La finesse à enregistrer avec le modèle : jamais le cran « Tranche ».
 *
 * @param {object|undefined} finesse état de la régulation
 * @returns {number|null} préréglage choisi, ou null
 */
export function finesseAEnregistrer(finesse) {
    if (finesse?.preset !== SEUIL_TRANCHE) return finesse?.preset ?? null;

    return finesse.avantTranche?.preset ?? null;
}
