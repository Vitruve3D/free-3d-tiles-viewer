/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  EnveloppeModele.js , l'enveloppe du modèle : plans de coupe, bornes de distance, cadrage
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : tout ce que le viewer déduit de la TAILLE du modèle une fois que ses
 *  tuiles arrivent, et qu'il doit réviser tant que la boîte grandit :
 *
 *    - les plans de coupe (`_clipBbox`, `_clipDiameter`, `_clipSphere`), lus à
 *      chaque image par `_updateClipPlanes` (RenderLoop.js) ;
 *    - les bornes de distance de la caméra (`minDistance`, `maxDistance`) ;
 *    - les intensités des lumières, quand le modèle n'a pas de réglage enregistré ;
 *    - le cadrage de la vue, tant que personne n'a pris la main.
 *
 *  Il porte aussi la constante du plafond d'éloignement et `poserBornesDistance`,
 *  l'unique façon de poser « cible, distance minimale, distance maximale » à
 *  partir d'un centre et d'un rayon (`MiseEnPlace.js` l'appelle dans cinq branches).
 *
 *  Dépend de : `three`, `shared/Utils.js` (`boiteDuModele`).
 *
 *  ⚠️ CE MODULE N'A PAS D'ÉTAT : tout est lu et écrit sur le viewer `v`. La
 *  révision est appelée par `MiseEnPlace.js`, en fin de chaque `tiles-load-end`.
 * ==========================================================================*/

import * as THREE from 'three';
import { boiteDuModele } from '../shared/Utils.js';

/**
 * Plafond d'éloignement de la caméra, en multiples du rayon du modèle.
 *
 * Relevé de 20 à **30**, après un essai à 100 jugé beaucoup trop large.
 *
 * Ordre de grandeur pour choisir, en fraction de la largeur d'écran occupée par le
 * modèle à la distance maximale (FOV 60°, fraction ≈ 1 / (0,577 × facteur)) :
 *   facteur  20 →  8,7 %      facteur  50 → 3,5 %
 *   facteur  30 →  5,8 %      facteur 100 → 1,7 %  (le modèle est un point)
 *
 * L'ANOMALIE RÉELLE n'était pas ce facteur mais **l'absence totale de plancher en mode
 * local et none** : voir le bloc de `tiles-load-end`, où le plancher ne s'appliquait
 * qu'au mode global. Ces modèles restaient plafonnés à `s × 2,5`, deux fois et demie
 * leur propre taille, ce qui est la vraie sensation de « vue collée au modèle ».
 * Corriger cela suffisait ; multiplier le facteur par cinq était une sur-correction.
 *
 * Signalé comme « la vue est collée au modèle et je ne peux pas m'éloigner », et
 * d'abord imputé à tort à la porte de rendu à la demande. Le test A/B a montré un
 * plafond identique porte active ou non : le défaut est ici, et il préexistait.
 *
 * Sans risque côté profondeur : `_updateClipPlanes` recalcule near/far à chaque frame
 * et le rapport far/near reste de l'ordre de 100, très loin des 100 000 qui dégradent
 * la précision du tampon. Une seule constante pour les cinq branches (local/global ×
 * py3dtiles/Mago/repli), qui divergeaient sans raison.
 *
 * `minDistance` reste tel quel, entre 0,05 et 0,2 × rayon selon la branche. Cette
 * incohérence n'a pas été touchée, faute de mesure justifiant un changement.
 */
export const CAM_MAX_DISTANCE_FACTOR = 30;

/**
 * Pose la cible des contrôles sur un centre, et leurs distances minimale et
 * maximale d'après un rayon. Rend la main aux contrôles par `update()`.
 *
 * ⚠️ LE PLAFOND EST TOUJOURS `rayon × CAM_MAX_DISTANCE_FACTOR` ; seule la distance
 * minimale varie d'une branche à l'autre (0,05 × rayon pour un cadrage de repli
 * ou de région, 0,2 × rayon pour un modèle global).
 *
 * @param {object}         v           viewer (`controls`)
 * @param {THREE.Vector3}  centre      point regardé
 * @param {number}         rayon       rayon du modèle, en mètres
 * @param {number}         facteurMin  `minDistance = rayon × facteurMin`
 */
export function poserBornesDistance(v, centre, rayon, facteurMin) {
    if (v.controls) {
        v.controls.target.copy(centre);
        v.controls.minDistance = rayon * facteurMin;
        v.controls.maxDistance = rayon * CAM_MAX_DISTANCE_FACTOR;
        v.controls.update();
    }
}

// Révision de l'enveloppe, des plans de coupe et du cadrage
//
// ⚠️⚠️ LE DÉFAUT QUE CECI CORRIGE. Le bloc de mise en place ci-dessous
// décide EN UNE FOIS, au premier `tiles-load-end` dont la boîte n'est
// pas vide, du cadrage, des bornes de distance, des plans de coupe ET
// des lumières , et rien ne révise ensuite. Sur un modèle qui diffuse
// pendant une minute, tout reste donc calibré sur ce qui était arrivé
// dans la première seconde.
//
// `_clipBbox` est le plus grave : écrit une seule fois, il est lu à
// CHAQUE image par `_updateClipPlanes` (RenderLoop.js). Mesuré sur
// « moulin » : plan lointain à **26 m pour un modèle de 54 m**, et un
// rapport far/near de **30 854**, soit **28 mm de résolution de
// profondeur à 20 m**. C'est cela, et rien d'autre, qui fait se
// traverser les surfaces , le symptôme se lit comme un défaut de
// géométrie alors que la géométrie est intacte.
//
// ⚠️ ET `near = 0` N'A JAMAIS EXISTÉ : les trois écrivains de
// `camera.near` sont planchérés à 1e-4. La valeur réelle mesurée était
// 8,5e-4, arrondie à zéro par la sonde qui l'affichait au dixième. Ne
// pas repartir en chasse de ce zéro.
//
// ⚠️⚠️ CE QUI EST INCONDITIONNEL, ET CE QUI NE L'EST PAS. Les plans de
// coupe et les bornes de distance sont de purs recalculs, invisibles :
// ils se rafraîchissent toujours. Le CADRAGE, lui, déplace la vue :
// il ne se révise que si le modèle n'a pas de vue enregistrée et que
// la caméra est encore exactement là où on l'a posée.
//
// ⚠️⚠️ NE JAMAIS APPELER `centerOnRealMesh` ICI. Elle DÉPLACE LE GROUPE
// des tuiles, et les POI vivent dans la scène, pas dans le groupe : ils
// se retrouveraient décalés du modèle. On ne touche qu'à la caméra.
//
// ⚠️ NE PAS DÉCIDER EN COMPARANT DES VOLUMES. L'union des volumes des
// enfants ne vaut déjà que 0,037 à 0,50 du volume racine déclaré selon
// le producteur, INDÉPENDAMMENT de tout chargement : un seuil de
// couverture y est inatteignable. C'est ce qui a condamné une première
// tentative, qui laissait blasimon, biface et menhir sans cadrage ET
// SANS LUMIÈRE, donc entièrement noirs.
// ──────────────────────────────────────────────────────

/**
 * Révise l'enveloppe, les plans de coupe et le cadrage d'après la boîte du modèle.
 *
 * Appelée en fin de chaque `tiles-load-end`, cadencée à 250 ms puis 2 s une
 * fois la taille stabilisée. Ne fait rien avant la mise en place initiale.
 *
 * @param {object} v  viewer
 */
export function reviserEnveloppe(v) {
    if (v._isDestroyed || !v.tilesRenderer || !v.camera) return;

    // Tant que la mise en place initiale n'a pas eu lieu, il n'y a rien
    // à réviser , et surtout rien à devancer.
    if (!v._miseEnPlaceFaite) return;

    const maintenant = performance.now();
    // 21 ms par recalcul de boîte à 10 000 tuiles, mesuré. À 250 ms
    // pendant la croissance c'est 8 % d'un cœur, sur quelques secondes ;
    // une fois la taille stabilisée on espace, car une boîte peut
    // encore grandir quand l'utilisateur navigue vers du contenu neuf.
    const periode = (v._revisionsStables >= 3) ? 2000 : 250;
    if (maintenant - (v._derniereRevision || 0) < periode) return;
    v._derniereRevision = maintenant;

    const boite = boiteDuModele(v.tilesRenderer.group, v.tilesRenderer, 'enveloppe');
    if (boite.isEmpty()) return;

    const taille = boite.getSize(new THREE.Vector3());
    const diametre = taille.length();
    if (!(diametre > 0)) return;

    const ancien = v._diametreRevision || 0;
    if (diametre <= ancien * 1.01) {
        v._revisionsStables = (v._revisionsStables || 0) + 1;
        return;                       // rien de neuf : on ne repeint rien
    }
    v._revisionsStables = 0;
    v._diametreRevision = diametre;

    // ── A2, inconditionnel : les plans de coupe ──────────────────
    v._clipBbox     = boite;
    v._clipDiameter = diametre;
    v._clipSphere   = boite.getBoundingSphere(new THREE.Sphere());

    // ── A3, inconditionnel : les bornes de distance ──────────────
    const s = Math.max(taille.x, taille.y, taille.z, 1e-6);
    const physicalMin = Math.min(Math.max(Math.pow(s, 0.7) * 0.008, 0.0001), 2.0);
    v._physicalMinDist = physicalMin;
    // Le rayon racine, quand il est connu, l'emporte : il décrit le
    // modèle ENTIER, là où la boîte ne décrit que ce qui est chargé.
    const rayon = v._loadTilesetRadius || (s * 0.5);
    const maxDist = rayon * CAM_MAX_DISTANCE_FACTOR;
    if (v.controls?.setZoomLimits) {
        v.controls.setZoomLimits(physicalMin, maxDist);
    } else if (v.controls && 'minDistance' in v.controls) {
        v.controls.minDistance = physicalMin;
        if (v.controls.maxDistance < maxDist) v.controls.maxDistance = maxDist;
    }

    // ── A4 : les intensités, seulement sans réglage enregistré ────
    //
    // Un modèle porteur de `light_settings` a des valeurs choisies à
    // l'œil : elles ne dépendent pas de la taille et n'ont donc rien à
    // recalculer. Et on s'arrête à la levée du voile : au-delà,
    // l'utilisateur peut avoir orienté la lumière au glissé, geste
    // disponible dès la première image.
    if (!v.params?.lightsSettings && !v._logoHidden) {
        try { v.lights?.recalibrerSurTaille?.(v.tilesRenderer); } catch (e) {
            console.warn('recalibration des lumières impossible :', e);
        }
    }

    // ── A5, SEUL étage conditionnel : le cadrage ──────────────────
    //
    // ⚠️ BORNÉ DANS LE TEMPS, en plus de la garde sur la caméra. Sur un
    // très gros modèle la boîte grandit encore longtemps après la
    // révélation , « Arbanats » compte 53 455 tuiles , et un spectateur
    // qui n'a touché à rien verrait la vue reculer toute seule plusieurs
    // minutes après l'ouverture. Une minute couvre tout chargement
    // réaliste ; au-delà, ce qui arrive n'est plus du chargement initial.
    if (performance.now() - (v._debutChargement || 0) > 60000) return;
    if (v.params?.camSettings || !v._poseCamera || !v.controls) return;
    const epsilon = Math.max(1e-4, diametre * 1e-4);
    if (v.camera.position.distanceTo(v._poseCamera) > epsilon) return;   // l'utilisateur a pris la main

    const centre = boite.getCenter(new THREE.Vector3());
    const direction = v.camera.position.clone().sub(v.controls.target);
    if (direction.lengthSq() < 1e-12) return;
    direction.normalize();

    // Même règle de cadrage que les branches de `load-tileset` : trois
    // rayons. On ne recalcule que la DISTANCE et la CIBLE, jamais
    // l'orientation , sans quoi une vue déjà correcte se mettrait à
    // pivoter sous les yeux de l'utilisateur.
    v.controls.target.copy(centre);
    v.camera.position.copy(centre).addScaledVector(direction, Math.max(diametre * 1.5, physicalMin * 2));
    v.camera.lookAt(centre);
    v.controls.update();
    v._poseCamera = v.camera.position.clone();
    v.requestRender?.();

    console.info(`🎥 cadrage révisé : diamètre ${diametre.toFixed(1)} m, `
        + `recul ${(diametre * 1.5).toFixed(1)} m, plafond ${maxDist.toFixed(0)} m`);
}
