/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Demontage.js , libérer ce qu'un viewer a posé sur la carte graphique
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : les gestes de démontage d'un viewer (`Tegula3D.destroy()`) qui
 *  comptent quand le MOTEUR DE RENDU EST GARDÉ d'un modèle à l'autre par la
 *  façade (`TegulaViewer`). Un moteur de rendu détruit avec le viewer libérait
 *  tout d'un coup ; gardé, il ne libère que ce qu'on lui annonce.
 *
 *  Dépendances : `ReglagesTuiles.js` (libération des tuiles),
 *  `RendererManager.js` (`disposeRenderer`).
 *
 *  ⚠️ Un moteur de rendu partagé (`params.moteurRenduPartage`) appartient à la
 *  façade : le viewer ne le libère jamais, la façade le fait à la fermeture.
 * ==========================================================================*/

import { libererLesTuiles } from './ReglagesTuiles.js';
import { disposeRenderer } from './RendererManager.js';

/**
 * Annonce `dispose` à chaque objet dessinable d'une scène.
 *
 * ⚠️ Sous le moteur unifié, un objet de rendu ne quitte la liste interne du
 * moteur (`_renderObjects`) que si son objet ou son matériau reçoit `dispose` ;
 * libérer la géométrie ne suffit pas. Le `WebGLRenderer` classique n'écoute pas
 * `dispose` sur l'objet : l'appel n'y fait rien.
 *
 * @param {THREE.Object3D|null} racine  la scène à purger
 */
function annoncerLiberation(racine) {
    racine?.traverse?.((o) => {
        if (o.isMesh || o.isPoints || o.isLine || o.isSprite) o.dispatchEvent({ type: 'dispose' });
    });
}

/**
 * Purge les objets de rendu de tout ce que le viewer a dessiné (sa scène, la
 * scène du logo de chargement et celle de la boussole) et libère les cartes
 * d'ombre de ses lumières.
 *
 * À appeler en tête du démontage, avant que les gestionnaires ne retirent
 * leurs objets de la scène : lumières et objets n'y seraient plus atteints.
 *
 * @param {Tegula3D} v
 */
export function annoncerLiberationDuViewer(v) {
    try {
        v.scene?.traverse?.((o) => { if (o.isLight) o.shadow?.dispose?.(); });
        annoncerLiberation(v.scene);
        annoncerLiberation(v.sceneLogo);
        annoncerLiberation(v.compass?.scene);
    } catch (_) { /* scène déjà vidée */ }
}

/**
 * Libère la scène et les tuiles du viewer.
 *
 * Avant `scene.clear()`, ce que ni les tuiles ni le vidage ne libèrent : le
 * ciel, les géométries et matériaux de la scène et l'environnement
 * (`SceneManager.dispose()`).
 *
 * @param {Tegula3D} v
 */
export function libererLaScene(v) {
    try { v.sceneManager?.dispose?.(); } catch (_) { /* déjà libéré */ }
    v.scene?.clear?.();
    try { libererLesTuiles(v.tilesRenderer); } catch (_) { /* déjà libérées */ }
}

/**
 * Libère les chargeurs DRACO et KTX2 (workers de décodage compris), sauf s'ils
 * sont partagés : ils appartiennent alors à la façade (`TegulaViewer`), qui les
 * garde pour le modèle suivant. Les références sont oubliées dans les deux cas.
 *
 * @param {object} v  viewer en cours de destruction
 */
export function libererLesChargeurs(v) {
    if (!v._chargeursPartages) {
        try { v.ktx2Loader?.dispose?.(); } catch (_) { /* déjà libéré */ }
        try { v.dracoLoader?.dispose?.(); } catch (_) { /* déjà libéré */ }
    }
    v.ktx2Loader = v.dracoLoader = null;
}

/**
 * Libère le moteur de rendu du viewer, sauf s'il est partagé.
 *
 * @param {Tegula3D} v
 * @param {boolean} [contexte=false]  passer aussi par `disposeRenderer`, qui
 *        invalide le contexte WebGL (dernière phase du démontage)
 */
export function libererLeRendererPropre(v, contexte = false) {
    if (v.params?.moteurRenduPartage) return;
    if (contexte) {
        try { disposeRenderer(v.renderer); } catch (_) { /* déjà libéré */ }
        return;
    }
    v.renderer?.dispose?.();
    v.renderer?.forceContextLoss?.();
}
