/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * Borne verticale : la caméra ne passe pas sous le sol du modèle.
 *
 * Modèles `local` et `global` seulement (MapControls, Z-up). Avec
 * `MAX_POLAR = 90°` la caméra est toujours au-dessus de la CIBLE ; borner
 * `target.z` borne donc aussi `camera.z`. Le panoramique vers le bas
 * (`screenSpacePanning`) bute simplement sur le plancher : la cible et la
 * caméra sont remontées du même écart, la vue ne change pas d'orientation.
 *
 * Le sol est `estimerSolZ` (2e centile, seul exemplaire, partagé avec le fond
 * cartographique). C'est le point le plus bas du MODÈLE, jamais un terrain
 * extérieur : un souterrain (Saint-Émilion) ou un sous-sol BIM reste
 * parcourable. Contrepartie assumée : un seul Z pour tout le modèle, donc sur un
 * site en pente la borne protège le bas du site, pas l'amont.
 *
 * ⚠️ Le sol ne fait que DESCENDRE (cliquet) : une estimation précoce, faite sur
 * des tuiles grossières, ne doit jamais remonter la caméra sous les doigts de
 * l'utilisateur quand elle se précise.
 *
 * Inactive pendant le calage (qui relâche `MAX_POLAR` exprès pour pointer une
 * dalle vue de dessous), en navigation intérieure, et hors MapControls.
 * `?borne_sol=0` la désactive.
 */
import { estimerSolZ } from '../shared/Utils.js';

const INTERVALLE_MS = 2000;     // au plus une réestimation toutes les 2 s
const CROISSANCE = 1.10;        // ...et seulement si le cache a grandi de 10 %

let _desactivee = null;
function desactivee() {
    if (_desactivee === null) {
        try { _desactivee = new URLSearchParams(location.search).get('borne_sol') === '0'; }
        catch { _desactivee = false; }
    }
    return _desactivee;
}

export function appliquerBorneSol(v, now) {
    if (desactivee()) return;
    const c = v.controls;
    const mode = v.params?.georefMode;
    if (!c || (mode !== 'local' && mode !== 'global')) return;
    // Famille OrbitControls uniquement (ArcballControls n'a pas de maxPolarAngle).
    if (c.maxPolarAngle === undefined || !c.target) return;
    if (v.calageManager?.actif || v._interiorState === 'inside') return;
    const group = v.tilesRenderer?.group;
    if (!group) return;

    const etat = (v._borneSol ||= { z: null, t: 0, n: 0 });
    const n = v.tilesRenderer.lruCache?.itemSet?.size ?? 0;
    const dueParTemps = now - etat.t >= INTERVALLE_MS;
    if (dueParTemps && (etat.z === null || n > etat.n * CROISSANCE)) {
        etat.t = now;
        etat.n = n;
        const z = estimerSolZ(group);
        if (z !== null && Number.isFinite(z)) etat.z = etat.z === null ? z : Math.min(etat.z, z);
    }
    if (etat.z === null) return;

    const deficit = etat.z - c.target.z;
    if (deficit > 0) {
        c.target.z += deficit;
        v.camera.position.z += deficit;
        v.camera.updateMatrixWorld?.();
    }
}
