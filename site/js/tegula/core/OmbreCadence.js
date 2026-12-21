/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  OmbreCadence.js , quand la carte d'ombre doit-elle être redessinée ?
 *  Tegula , (c) 2025
 * ============================================================================
 *
 * Rôle : décider des rendus de la carte d'ombre hors de la cadence de la boucle :
 *  - redessin dans l'image même où une tuile apparaît ou disparaît
 *    (`ombreSuitLesBascules`) ;
 *  - bascules trop petites pour déplacer l'ombre, ignorées (`basculeChangeLOmbre`) ;
 *  - tuiles arrivées en mouvement, qui ne projettent qu'au repos (`differerOmbre`,
 *    `rendreOmbresDifferees`) ;
 *  - compteurs de diagnostic (`statsOmbre`) et intervalle en mouvement sous la
 *    navigation lissée (`navOmbreMouvement`).
 *
 * Dépendances : `travauxEnCours` (shared/FilesTuiles.js), `lireOmbrePortee`
 * (shared/Utils.js). Aucune dépendance à la boucle de rendu.
 *
 * Réglages d'adresse, lus ici : `ombre_mouv`, `ombre_diff`, `ombre_seuil`,
 * `ombre_bascule`.
 *
 * ⚠️ Effets de bord :
 *  - sur le viewer : `_shadowCtl` (créé par `core/RendererManager.js`),
 *    `_ombreStats`, `_ombresDifferees`, `_ombreReposDepuis`,
 *    `_ombreSuitBascules`, et `_basculesDepuisOmbre`, incrémenté par
 *    `core/ModelLoader.js` et remis à zéro ici ;
 *  - sur la scène : `castShadow` des maillages, `shadow.needsUpdate` des
 *    lumières et `renderer.shadowMap.needsUpdate`.
 *
 * Auteur : Olivier Bigot , Tegula
 * Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import { lireOmbrePortee } from '../shared/Utils.js';
import { travauxEnCours } from '../shared/FilesTuiles.js';

/* ── ⚠️⚠️ LA CARTE D'OMBRE SUIT LA SCÈNE AFFICHÉE, DANS LA MÊME IMAGE ──
 *
 * La carte d'ombre est la profondeur vue depuis la lumière. Elle n'est juste que
 * pour la géométrie qui s'y trouvait au moment où elle a été dessinée. Or ce que
 * le modèle MONTRE change à d'autres instants que la cadence de `_shadowCtl` :
 * à chaque traversée (4 Hz), et à chaque image , étalement
 * des premières apparitions, réconciliation en translation. Un enfant fin qui
 * remplace son parent grossier se retrouvait donc éclairé contre la profondeur
 * DU PARENT : ce qui est devant cette profondeur sort lit, ce qui est derrière
 * sort ombré, puis tout se recale au rendu d'ombre suivant, 250 à 800 ms plus
 * tard. Signalé ainsi : « quand les tuiles s'affinent les ombres clignotent ».
 *
 * Mesuré avant correctif (`outils/sondes/sonde_coherence_ombres.mjs`) : sur
 * « molin-high », 116 images sur 136 où la scène affichée change SANS rendu
 * d'ombre dans la même image, carte périmée 138 ms en médiane, 573 ms au pire.
 *
 * ⚠️⚠️ LA RÈGLE EST UN INVARIANT, PAS UNE CADENCE : toute image où une tuile
 * est apparue ou a disparu redessine la carte AVANT le rendu principal. Une
 * cadence, quelle qu'elle soit, laisse une fenêtre d'incohérence , c'est
 * précisément ce qu'on vient de mesurer.
 *
 * ⚠️ ELLE S'APPLIQUE APRÈS `_vidangerBascules` ET `reconcilierVisibilite`, qui
 * sont les derniers à changer la scène avant le rendu. Posée dans le bloc de
 * cadence (étape « Ombres » de `RenderLoop.js`), elle s'exécuterait AVANT eux et manquerait leurs bascules.
 *
 * ⚠️ `lastUpdate` EST REPOSÉ : sans cela, la cadence ajouterait un second rendu
 * d'ombre quelques images plus tard pour rien.
 *
 * ⚠️ RIEN N'EST FORCÉ QUAND L'OMBRE EST ÉTEINTE : sous le moteur unifié
 * `castShadow` reste vrai en permanence (le nœud doit vivre) et c'est
 * `shadow.intensity` qui dit l'intention , `lireOmbrePortee` fait foi.
 *
 * `?ombre_bascule=0` rétablit l'état (cadence seule), pour l'A/B.
 */
/** Intervalle (ms) entre deux rendus d'ombre EN MOUVEMENT sous `&nav=nira` (1500, validé à l'œil). */
export const navOmbreMouvement = (() => {
    try { const n = Number(new URLSearchParams(location.search).get('ombre_mouv')); if (n > 0) return n; } catch { /* hors navigateur */ }
    return 1500;
})();

/* ── ⚠️ OMBRE DIFFÉRÉE POUR LES TUILES ARRIVÉES EN MOUVEMENT ─────────
 *
 * Pendant la première translation sur un modèle qui finit de se raffiner, le
 * profil du fil principal donne la passe d'ombre pour 30 % du temps (1 394 ms
 * sur 4 616 ; ombres éteintes, les tâches longues passent de 26-37 à 1-3). Chaque
 * tuile qui apparaît construit un SECOND objet de rendu dans cette passe.
 *
 * Une tuile qui arrive alors que la caméra bouge ne projette donc pas d'ombre
 * tout de suite : `castShadow` reste faux et la tuile est notée. Au repos
 * (caméra immobile 500 ms et files vides) elles le retrouvent toutes, et la
 * carte est redessinée une fois.
 *
 * ⚠️ CONTREPARTIE VISUELLE, assumée : pendant le mouvement, ces tuiles
 * n'ombrent pas, et leur parent grossier a été masqué , l'ombre peut
 * s'éclaircir par endroits, puis revient au repos. Sous `&nav=0` rien ne change.
 * `&ombre_diff=0` rétablit l'ancien comportement.
 */
let _ombreDiffActive = null;
function ombreDiffActive() {
    if (_ombreDiffActive === null) {
        try { _ombreDiffActive = new URLSearchParams(location.search).get('ombre_diff') !== '0'; }
        catch { _ombreDiffActive = true; }
    }
    return _ombreDiffActive;
}

/** Vrai si ce maillage arrive en mouvement et doit attendre le repos pour ombrer. */
export function differerOmbre(v, mesh) {
    if (!v._navLisse || !ombreDiffActive() || !v._navLisse.enMouvement(performance.now())) return false;
    (v._ombresDifferees ||= new Set()).add(mesh);
    return true;
}

/** À appeler à chaque image avec l'état de mouvement de la caméra. */
export function rendreOmbresDifferees(v, now, moving) {
    const S = v._ombresDifferees;
    if (!S || S.size === 0) return;
    if (moving) { v._ombreReposDepuis = now; return; }
    if (v._ombreReposDepuis === undefined) v._ombreReposDepuis = now;
    if (now - v._ombreReposDepuis < 500 || travauxEnCours(v.tilesRenderer) > 0) return;
    for (const m of S) if (m.parent) m.castShadow = true;
    S.clear();
    v._shadowCtl.frozen = false;
    v._shadowCtl.lastUpdate = 0;
    v.requestRender?.();
}

/* ── ⚠️ UNE BASCULE QUI NE PEUT PAS CHANGER L'OMBRE NE LA FAIT PAS REDESSINER ──
 *
 * La passe d'ombre re-soumet tous les objets des tuiles : mesuré sur Vésone,
 * 5 passes par seconde, ~35 ms de fil principal chacune, 20 % du temps. Or une
 * tuile fine qui remplace sa mère ne déplace l'ombre que si l'écart entre les
 * deux géométries dépasse la taille d'un TEXEL de la carte d'ombre : en deçà,
 * la carte redessinée serait identique au pixel près.
 *
 * `geometricError` d'une tuile majore l'écart entre elle et ses filles. Une
 * bascule est donc ignorée si ni la tuile ni sa mère n'ont une erreur
 * supérieure à `k` texels (la mère d'abord : un enfant qui apparaît est jugé
 * sur l'erreur de ce qu'il remplace, jamais sur la sienne, plus petite).
 *
 * ⚠️ `geometricError` n'est PAS une déviation mesurée : chez nous c'est
 * `étendue / 16`, qui majore largement l'écart réel. Le critère est donc
 * prudent (il redessine trop, jamais trop peu), et `k` se règle par
 * `?ombre_seuil=<k>` (défaut 16) ; `?ombre_seuil=0` rétablit l'état d'avant.
 *
 * Les compteurs `v._ombreStats` disent pourquoi chaque carte a été redessinée.
 */
const ombreSeuil = (() => {
    // Défaut 16 (jugé à l'œil : indiscernable de 4 et de 0, ~68 % de passes d'ombre en moins).
    try { const p = new URLSearchParams(location.search).get('ombre_seuil'); if (p !== null) { const n = Number(p); return n > 0 ? n : 0; } } catch { /* hors navigateur */ }
    return 16;
})();

export function statsOmbre(v) {
    return (v._ombreStats ||= { rendusBascules: 0, rendusCadence: 0, basculesComptees: 0, basculesIgnorees: 0 });
}

/** Taille d'un texel de la carte d'ombre, en unités du monde (0 si inconnue). */
function texelOmbre(v) {
    const L = v.lights?.dirLight;
    const cam = L?.shadow?.camera;
    const taille = L?.shadow?.mapSize?.x;
    if (!cam || !(taille > 0)) return 0;
    return Math.abs(cam.right - cam.left) / (cam.zoom || 1) / taille;
}

/** Vrai si cette bascule de tuile doit faire redessiner la carte d'ombre. */
export function basculeChangeLOmbre(v, tile) {
    const S = statsOmbre(v);
    if (ombreSeuil > 0 && tile) {
        const texel = texelOmbre(v);
        if (texel > 0) {
            const erreur = Math.max(tile.geometricError || 0, tile.parent?.geometricError || 0);
            if (erreur <= ombreSeuil * texel) { S.basculesIgnorees++; return false; }
        }
    }
    S.basculesComptees++;
    return true;
}

export function ombreSuitLesBascules(v, now) {
    if (!(v._basculesDepuisOmbre > 0)) return false;
    v._basculesDepuisOmbre = 0;
    // En geste sous `&nav=nira`, la cadence ralentie décide seule (étape « Ombres »
    // de `RenderLoop.js`).
    if (v._navLisse?.enMouvement(now)) return false;
    if (v._ombreSuitBascules === undefined) {
        v._ombreSuitBascules = true;
        try { v._ombreSuitBascules = new URLSearchParams(location.search).get('ombre_bascule') !== '0'; } catch { /* hors navigateur */ }
    }
    const r = v.renderer;
    if (!v._ombreSuitBascules || !r?.shadowMap?.enabled) return false;
    const lumieres = v.scene?.children;
    if (!lumieres) return false;
    let n = 0;
    for (let i = 0; i < lumieres.length; i++) {
        const o = lumieres[i];
        if (!o.isLight || !o.shadow || !lireOmbrePortee(o, r)) continue;
        // Moteur unifié : c'est ce drapeau-là que `ShadowNode.updateBefore` lit.
        // Moteur classique : `WebGLShadowMap.render` lit `shadowMap.needsUpdate`.
        o.shadow.needsUpdate = true;
        n++;
    }
    if (n === 0) return false;
    statsOmbre(v).rendusBascules++;
    if (r.isWebGPURenderer !== true) r.shadowMap.needsUpdate = true;
    if (v._shadowCtl) v._shadowCtl.lastUpdate = now;
    return true;
}
