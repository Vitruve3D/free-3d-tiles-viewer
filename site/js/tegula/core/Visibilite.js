/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Visibilite.js , ce que le modèle montre entre deux traversées de tuiles
 *  Tegula , (c) 2025
 * ============================================================================
 *
 * Rôle : corriger l'affichage des tuiles décidé par la bibliothèque :
 *  - `reconcilierVisibilite` montre, à chaque image, les tuiles chargées et
 *    actives que la dernière traversée a laissées hors d'un champ périmé ;
 *  - `installerEtalementBascules` étale les premières apparitions sur plusieurs
 *    images.
 *
 * Dépendances : Three.js, et le `TilesRenderer` porté par le viewer. Lit aussi
 * `v._logoHidden` (voile levé), `v._lastDeferPulse` (dernière traversée) et
 * `v._occlusion` (`tools/Occlusion.js`) ; écrit `v._vidangerBascules`,
 * `v._etalement` et `v._needsRedraw`.
 *
 * Réglages d'adresse, lus ici : `reconcilier`, `bascules`.
 *
 * ⚠️ `reconcilierVisibilite` et la vidange `v._vidangerBascules` doivent précéder
 * `ombreSuitLesBascules` dans la boucle : ce sont les derniers à changer la scène
 * avant le rendu.
 *
 * Auteur : Olivier Bigot , Tegula
 * Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import * as THREE from 'three';
import { Fondu, dureeDuFondu } from './Fondu.js';

// ⚠️⚠️ LA VISIBILITE D'UNE TUILE SE DECIDE SUR UN FRUSTUM PERIME.
//
// `tilesRenderer.update()` ne tourne qu'a 4 Hz (`pulseDue`, 250 ms), et c'est lui
// seul qui pose `traversal.visible = ... && traversal.inFrustum && ...`. Le culling
// de Three etant desactive (`autoDisableRendererCulling`), ce qui s'affiche est
// donc la selection de la derniere traversee, calculee pour une camera qui peut
// avoir 250 ms de retard. Pendant une translation rapide, la zone qui ENTRE dans
// le champ contient des tuiles deja CHARGEES, SELECTIONNEES (`active`) et en
// cache , mais marquees hors frustum au dernier passage, donc invisibles : le
// viewer montre du vide jusqu'a la traversee suivante.
//
// Mesure sur « Vesone » (id 635), 6 m en 0,9 s a 2 m du mur, tuiles de profondeur
// 4 croisant le frustum REEL sans aucune tuile affichee : pic 14,3 %, 0,0 % avec
// cette reconciliation. Un socle de niveau 3 sans AUCUNE tuile ajoutee donnait le
// meme resultat : les tuiles etaient la, il ne manquait que leur affichage.
//
// On ne reparcourt PAS l'arbre (quatre passes recursives, ~9 800 visites de noeud
// sur « Blasimon », mesure comme poste dominant) : on ne parcourt que `usedSet`
// et l'on ne teste que les tuiles `active` chargees non encore visibles, contre le
// frustum recalcule depuis la camera de CETTE image. On ne CACHE rien : une tuile
// devenue hors champ sera retiree a la traversee suivante, qui reste maitresse.
//
// `&reconcilier=0` rend exactement l'ancien comportement.
//
// ⚠️⚠️ LE TEST DE CHAMP EST CELUI DE LA BIBLIOTHÈQUE, PAS UN SIMPLE
// `intersectsFrustum`. `markUsedTiles` pose `inFrustum = false` sur
// un parent REPLACE dont AUCUN enfant ne croise le champ, quand bien même son
// propre volume le croise , les volumes des enfants sont plus serrés que celui
// du parent. Tester le seul volume du parent faisait RÉAFFICHER à chaque image
// ce que la traversée venait de masquer : sur « Arbanats » vue de l'intérieur,
// `lod3_9` (le haut du clocher) basculait 19 fois en 4 s avec la réconciliation,
// 1 fois sans. Et chaque bascule redessinant la carte d'ombre, celle-ci sortait
// tantôt avec, tantôt sans ce projecteur , les ombres de l'intérieur
// « s'éteignaient puis se dessinaient », signalé.
//
// La règle est appliquée RÉCURSIVEMENT et sans tenir compte de `canTraverse`, ce
// qui est le côté sûr : la réconciliation n'AJOUTE jamais ce que la traversée
// refuserait, et ce qu'elle manque arrive à la traversée suivante.
function dansLeChampSelonLaBibliotheque(t, f) {
    const bv = t.engineData?.boundingVolume;
    if (!bv || !bv.intersectsFrustum(f)) return false;
    const enfants = t.children;
    if (t.refine !== 'REPLACE' || !enfants || enfants.length === 0) return true;
    for (let i = 0; i < enfants.length; i++) {
        if (dansLeChampSelonLaBibliotheque(enfants[i], f)) return true;
    }
    return false;
}

// ⚠️⚠️ UNE TUILE GROSSIÈRE N'EST PAS RÉAFFICHÉE SI SES ENFANTS SONT CHARGÉS.
// `traversal.active` date de la dernière traversée, jusqu'à 250 ms
// plus tôt. Une tuile qui était affichée, puis sortie du champ, puis rentrée
// par un pivot, porte encore `active = true` alors que, pour la caméra de CETTE
// image, la traversée la remplacerait par ses enfants. La réafficher faisait
// reparaître pendant quelques images un morceau d'église au niveau de détail 3
// ou 4 , 15 m de côté , dont la géométrie grossière referme l'ouverture d'une
// porte ou d'une fenêtre. La carte d'ombre étant désormais redessinée dans la
// même image, la tache de soleil au sol disparaissait puis revenait : signalé
// (« les ombres s'éteignent, se dessinent, puis s'éteignent »).
//
// La réconciliation n'a de sens que pour une tuile qui est AU BON niveau de
// détail : l'erreur à l'écran sous la caméra courante tient dans le seuil. Une
// tuile plus grossière n'est qu'un REPLI (ses enfants ne sont pas chargés, ou la
// traversée va les préférer) : la traversée la montrera elle-même si elle en a
// besoin, au plus 250 ms plus tard. Mesuré sur « Arbanats » : `lod3_1`, un
// morceau de façade au niveau 3, montré par la réconciliation puis retiré cinq
// images plus tard , la tache de soleil de la nef disparaissait, à chaque
// passage du pivot au même endroit. Sans enfant chargé, le vide possible est
// borné à 250 ms ; un morceau de paroi qui change de forme se voit bien plus.
function tropGrossierPourLaVue(tr, t) {
    const enfants = t.children;
    if (t.refine !== 'REPLACE' || !enfants || enfants.length === 0) return false;
    const info = tr.cameraInfo[0], bv = t.engineData?.boundingVolume;
    if (!info || !bv || !(info.sseDenominator > 0)) return false;
    const d = bv.distanceToPoint(info.position);
    const erreur = d === 0 ? Infinity : t.geometricError / (d * info.sseDenominator);
    return erreur > tr.errorTarget;
}

export function reconcilierVisibilite(v) {
    const tr = v.tilesRenderer, cam = v.camera;
    if (!tr || !cam || v._logoHidden !== true || !tr.cameraInfo?.length) return 0;
    if (v._reconcilier === undefined) {
        v._reconcilier = true;
        try {
            const r = new URLSearchParams(location.search).get('reconcilier');
            v._reconcilier = r !== '0';
            // `&reconcilier=brut` : le seul volume de la tuile, l'état du
            // test de la bibliothèque, pour mesurer ce que sa règle change.
            v._reconcBrut = r === 'brut';
        } catch { /* hors navigateur */ }
    }
    if (!v._reconcilier) return 0;

    // Camera immobile et aucune traversee depuis : rien n'a pu changer.
    const e = cam.matrixWorld.elements, p = cam.projectionMatrix.elements;
    const pose = v._poseReconc || (v._poseReconc = new Float64Array(19));
    let change = pose[16] !== p[0] || pose[17] !== p[5] || pose[18] !== (v._lastDeferPulse || 0);
    for (let i = 0; i < 16 && !change; i++) if (pose[i] !== e[i]) change = true;
    if (!change) return 0;
    for (let i = 0; i < 16; i++) pose[i] = e[i];
    pose[16] = p[0]; pose[17] = p[5]; pose[18] = v._lastDeferPulse || 0;

    cam.updateMatrixWorld(true);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const f = v._frustumReconc || (v._frustumReconc = new (tr.cameraInfo[0].frustum.constructor)());
    const m = v._matReconc || (v._matReconc = new THREE.Matrix4());
    m.copy(tr.group.matrixWorld).premultiply(cam.matrixWorldInverse).premultiply(cam.projectionMatrix);
    f.setFromProjectionMatrix(m, cam.coordinateSystem, cam.reversedDepth);

    let n = 0;
    tr.usedSet.forEach((t) => {
        const T = t.traversal;
        // ⚠️ `visible`, pas `wasSetVisible` : en 0.4 `wasSetVisible` était écrit en
        // FIN de traversée (état courant) ; en 0.5 il est recopié en DÉBUT de
        // traversée, donc il porte l'état d'AVANT. `traversal.visible`, posé en fin
        // de `toggleTiles` dans les deux versions, est l'état affiché.
        if (!T || !T.active || T.visible || tr.visibleTiles.has(t)) return;
        if (!t.internal.hasRenderableContent || t.internal.loadingState !== 4) return;
        // Une tuile que l'élagage par occlusion vient de masquer ne se rallume pas ici.
        if (v._occlusion?.cachee(t)) return;
        if (v._reconcBrut ? !t.engineData?.boundingVolume?.intersectsFrustum(f) : !dansLeChampSelonLaBibliotheque(t, f)) return;
        if (!v._reconcBrut && tropGrossierPourLaVue(tr, t)) return;
        // Memes ecritures que `toggleTiles` : la traversee suivante reste coherente
        // (wasSetVisible vrai contre visible calcule : elle retire la tuile si besoin).
        if (v._reconcLog) {
            const u = (x) => (x?.content?.uri || '').split('/').pop();
            v._reconcLog.push({ t: Math.round(performance.now()), u: u(t), d: t.internal.depth, p: u(t.parent), pActive: !!t.parent?.traversal?.active, pVis: !!t.parent?.traversal?.wasSetVisible,
                enfants: t.children.map((c) => `${u(c)}:${c.internal.loadingState}${c.traversal.wasSetVisible ? 'V' : '-'}${c.traversal.inFrustum ? 'F' : '-'}`).join(','), refine: t.refine, usedLast: !!T.usedLastFrame });
        }
        T.visible = true;
        T.wasSetVisible = true;
        tr.invokeOnePlugin((pl) => pl.setTileVisible && pl.setTileVisible(t, true));
        n++;
    });
    if (n > 0) { v.requestRender?.(); v._reconcAjouts = (v._reconcAjouts || 0) + n; }
    return n;
}

/* ── ⚠️⚠️ PREMIÈRES APPARITIONS ÉTALÉES SUR PLUSIEURS IMAGES ──────
 *
 * Sous WebGPU, une tuile montrée pour la PREMIÈRE fois fait créer ses objets de
 * rendu, ses groupes de liaison et ceux de la passe d'ombre au rendu suivant.
 * La bibliothèque bascule d'un coup toutes les tuiles prêtes , avec
 * `loadAncestors`, un parent n'est remplacé qu'une fois TOUTES ses filles
 * prêtes , si bien que 20 à 40 premières apparitions tombent dans une seule
 * image. Mesuré sur Vésone : jusqu'à 38 premières apparitions dans une image de
 * 384 ms, dont 520 ms de rendu ; la bascule elle-même ne coûte que 8 à 11 ms.
 *
 * On ne laisse donc passer qu'un BUDGET de premières apparitions par image.
 *
 * ⚠️ UNE TUILE DÉJÀ VUE S'AFFICHE TOUT DE SUITE : ses objets de rendu existent,
 * l'afficher ne coûte presque rien.
 *
 * ⚠️⚠️ UN MASQUAGE ATTEND QUE LES APPARITIONS EN ATTENTE SOIENT PASSÉES. En
 * raffinement REPLACE, le parent est masqué dans la même traversée que ses
 * enfants sont montrés : le masquer tout de suite pendant que ses enfants
 * attendent laisserait voir le ciel. On préfère un chevauchement de quelques
 * images (parent et enfants dessinés ensemble) à un trou.
 *
 * ⚠️⚠️ SAUF PENDANT UNE DESTRUCTION. `disposeTile` masque la tuile PUIS libère
 * sa géométrie : différer ce masquage laisserait dans la scène un objet dont
 * les tampons sont détruits, et WebGPU refuserait chaque soumission , l'écran
 * gèlerait sans exception. `disposeTile` est donc enveloppé, et tout passe
 * immédiatement pendant son exécution.
 *
 * ⚠️ RIEN NE CHANGE AVANT LE LEVER DU VOILE : la première image doit être
 * complète, et elle est cachée de toute façon.
 *
 * Toute la bascule de la bibliothèque est différée ensemble , ajout au groupe,
 * `visibleTiles`, événement `tile-visibility-change` , pour que tout ce qui
 * lit ces trois états voie la même chose.
 *
 * `?bascules=0` désactive, `?bascules=<n>` règle le budget par image.
 */
// ⚠️ NE PAS VIDER PAR LOTS. Essayé (`?lot_bascules=150`, au repos,
// 24 tuiles par lot pour ne payer qu'un redessin d'ombre par lot) puis RETIRÉ :
// pire image +20 à 40 ms (un lot crée d'un coup les objets de rendu de 24
// tuiles), flashs visibles au rafraîchissement, aucun gain perçu à l'œil. Voir
// docs/audits/AUDIT_RAFFINEMENT_CHARGEMENT.md, § 10.6.
const BUDGET_PREMIERES_APPARITIONS = 8;

export function installerEtalementBascules(v) {
    const tr = v.tilesRenderer;
    if (!tr || tr.__tegulaEtalement) return;
    let budget = BUDGET_PREMIERES_APPARITIONS;
    try {
        const b = new URLSearchParams(location.search).get('bascules');
        if (b !== null && Number.isFinite(Number(b))) budget = Number(b);
    } catch { /* hors navigateur */ }
    if (budget <= 0) return;

    const origine = tr.setTileVisible.bind(tr);
    const detruire = tr.disposeTile.bind(tr);
    const vues = new WeakSet();          // scènes déjà montrées au moins une fois
    const attente = new Map();           // tuile → visibilité voulue, ordre d'arrivée
    let premieresEnAttente = 0, enDestruction = false;
    // Ce qui est chargé et pas encore montré. Une mesure de fin de raffinement
    // qui ne le compte pas conclut avant que l'écran ait suivi (sonde
    // `sonde_raffinement_leviers.mjs`, essai des lots).
    v._etalement = { budget, get enAttente() { return attente.size + (v._fondu?.attente.size ?? 0); } };

    // ⚠️⚠️ `visibleTiles`, JAMAIS `scene.parent === group` : en 3d-tiles-renderer
    // 0.5, `setTileActive(true)` pose `scene.parent = group` SANS ajouter la scène
    // aux `children` (pour que sa matrice monde soit juste au raycast), et il est
    // appelé AVANT `setTileVisible`. Le test sur le parent répondrait « déjà
    // affichée » et la tuile ne serait jamais ajoutée au groupe, sans erreur.
    // `visibleTiles` est tenu par la base à chaque `origine()` appliqué : c'est
    // exactement ce qui est réellement montré, en 0.4 comme en 0.5.
    const affichee = (t) => tr.visibleTiles.has(t);
    const appliquer = (t, vis) => {
        const sc = t.engineData?.scene;
        if (vis && sc) vues.add(sc);
        origine(t, vis);
    };
    const duree = dureeDuFondu();
    const fondu = duree > 0 && v.renderer?.__tegulaTrame ? new Fondu(v, duree, appliquer) : null;
    v._fondu = fondu;
    const retirer = (t) => {
        if (!attente.has(t)) return;
        if (attente.get(t) === true) premieresEnAttente--;
        attente.delete(t);
    };

    tr.setTileVisible = (t, vis) => {
        if (enDestruction || v._logoHidden !== true) { retirer(t); return appliquer(t, vis); }
        retirer(t);
        if (fondu) return fondu.demander(t, vis, affichee(t));
        // Revenu à l'état réellement affiché avant la vidange : rien à faire.
        if (vis === affichee(t)) return;
        const sc = t.engineData?.scene;
        if (vis) {
            if (sc && vues.has(sc)) return appliquer(t, true);
            attente.set(t, true); premieresEnAttente++;
            return;
        }
        if (premieresEnAttente > 0) { attente.set(t, false); return; }
        return appliquer(t, false);
    };

    tr.disposeTile = (t) => {
        retirer(t);
        fondu?.oublier(t);
        enDestruction = true;
        try { return detruire(t); } finally { enDestruction = false; }
    };

    v._vidangerBascules = () => {
        if (fondu) { fondu.vider(budget, vues); return; }
        if (attente.size === 0) return;
        let n = 0;
        for (const [t, vis] of attente) {
            if (vis !== true) continue;
            attente.delete(t); premieresEnAttente--;
            if (t.internal?.loadingState === 4 && t.engineData?.scene) appliquer(t, true);
            if (++n >= budget) break;
        }
        if (premieresEnAttente === 0) {
            for (const [t, vis] of attente) { attente.delete(t); if (vis === false) appliquer(t, false); }
        }
        if (attente.size > 0) v._needsRedraw = true;
    };
    tr.__tegulaEtalement = true;
}
