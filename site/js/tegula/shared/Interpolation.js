/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Interpolation.js , courbes d'accélération et interpolation de poses
 * ============================================================================
 *
 *  Rôle
 *  ----
 *  Le calcul PUR de tout mouvement du viewer : transformer une progression
 *  linéaire `t` (0 à 1) en progression accélérée, et interpoler une pose de
 *  caméra entre deux états. Ni DOM, ni horloge, ni three : seulement des
 *  nombres et des objets `{x, y, z}` / `{x, y, z, w}`.
 *
 *  Pourquoi pur
 *  ------------
 *  La même fonction sert l'interface (une image à la fois, en temps réel) et,
 *  plus tard, la production de séquences vidéo (l'image n, à un temps imposé).
 *  `interpolerPose(a, b, t)` rend le même résultat pour le même `t`, quel que
 *  soit l'appelant : c'est ce qui rend une séquence reproductible.
 *
 *  Format de pose
 *  --------------
 *  Celui que la base enregistre pour chaque point d'intérêt
 *  (`ConfigCamera.getCameraConfig`, colonnes `camera` et `controls`) :
 *
 *      {
 *        camera:   { position: {x,y,z}, quaternion: {x,y,z,w}, fov? },
 *        controls: { type: 'MapControls' | 'ArcballControls',
 *                    target?: {x,y,z}, pivot?: {x,y,z} },
 *      }
 *
 *  ⚠️ Ces clés sont vues de l'extérieur (base, API) : elles ne se renomment
 *  pas. Tout champ que la pose porte en plus (`near`, `far`, `rotation`…) est
 *  ignoré ici et n'est pas recopié dans le résultat.
 *
 *  Courbes
 *  -------
 *  Les noms et les formules sont ceux de GSAP, que ce module remplace, pour
 *  que les mouvements gardent exactement le même ressenti.
 *  ⚠️ `power1` est QUADRATIQUE, `power2` CUBIQUE, `power3` quartique, `power4`
 *  quintique : l'exposant vaut `n + 1`. Écrire `2t²` pour `power2.inOut` est
 *  l'erreur naturelle, et elle change visiblement la durée perçue.
 * ==========================================================================*/

/* ── Courbes ───────────────────────────────────────────────────────────── */

/** Puissances de GSAP : `power1` → exposant 2, …, `power4` → exposant 5. */
const EXPOSANT_PAR_PUISSANCE = { power1: 2, power2: 3, power3: 4, power4: 5 };

/** Les trois profils de chaque famille. */
const SENS = ['in', 'out', 'inOut'];

/**
 * Applique un profil à une courbe « entrée » `f` (qui part lentement).
 *  - `in`    : `f(t)`
 *  - `out`   : le miroir, qui arrive lentement
 *  - `inOut` : `f` sur la première moitié, son miroir sur la seconde
 */
function profil(f, sens, t) {
    if (sens === 'in') return f(t);
    if (sens === 'out') return 1 - f(1 - t);
    return t < 0.5 ? f(2 * t) / 2 : 1 - f(2 * (1 - t)) / 2;
}

/** Courbe en puissance : `t` élevé à `exposant`. */
function puissance(exposant) {
    return (t) => t ** exposant;
}

/** Courbe sinusoïdale d'entrée : part lentement, arrive à pleine vitesse. */
function sinus(t) {
    return 1 - Math.cos((t * Math.PI) / 2);
}

/**
 * Évalue une courbe nommée comme dans GSAP (`'power2.inOut'`, `'sine.out'`…).
 * `'none'` et `'linear'` rendent `t` inchangé.
 *
 * @param {string} nom
 * @param {number} t  progression linéaire, bornée à [0, 1]
 * @returns {number}
 * @throws {Error} sur un nom inconnu : un nom mal écrit ne doit pas rendre un
 *         mouvement linéaire sans le dire.
 */
export function accelerer(nom, t) {
    const x = t <= 0 ? 0 : t >= 1 ? 1 : t;

    if (nom === 'none' || nom === 'linear') return x;

    const [famille, sens] = nom.split('.');
    if (!SENS.includes(sens)) throw new Error(`Courbe inconnue : « ${nom} ».`);

    if (famille === 'sine') return profil(sinus, sens, x);

    const exposant = EXPOSANT_PAR_PUISSANCE[famille];
    if (!exposant) throw new Error(`Courbe inconnue : « ${nom} ».`);
    return profil(puissance(exposant), sens, x);
}

/* ── Vecteurs et quaternions ───────────────────────────────────────────── */

/** Interpolation linéaire entre deux nombres. */
export function melanger(a, b, t) {
    return a + (b - a) * t;
}

/** Interpolation linéaire de deux vecteurs `{x, y, z}`. */
export function melangerVecteur(a, b, t) {
    return {
        x: melanger(a.x, b.x, t),
        y: melanger(a.y, b.y, t),
        z: melanger(a.z, b.z, t),
    };
}

/**
 * Interpolation sphérique de deux quaternions, par le CHEMIN LE PLUS COURT.
 *
 * ⚠️ `q` et `-q` désignent la même rotation. Sans la correction de signe,
 * deux poses voisines enregistrées avec des signes opposés feraient tourner la
 * caméra de presque un tour complet. C'est le comportement de
 * `THREE.Quaternion.slerp`, que les anciens appels employaient.
 */
export function melangerQuaternion(a, b, t) {
    let produit = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;

    // Signe de b ramené du côté de a.
    const signe = produit < 0 ? -1 : 1;
    produit *= signe;

    // Quasi colinéaires : sin(angle) tend vers 0, la formule sphérique devient
    // instable. On interpole alors linéairement, puis on renormalise.
    const SEUIL_COLINEAIRE = 0.9995;
    let poidsA;
    let poidsB;
    if (produit > SEUIL_COLINEAIRE) {
        poidsA = 1 - t;
        poidsB = t * signe;
    } else {
        const angle = Math.acos(produit);
        const sinus = Math.sin(angle);
        poidsA = Math.sin((1 - t) * angle) / sinus;
        poidsB = (Math.sin(t * angle) / sinus) * signe;
    }

    const x = a.x * poidsA + b.x * poidsB;
    const y = a.y * poidsA + b.y * poidsB;
    const z = a.z * poidsA + b.z * poidsB;
    const w = a.w * poidsA + b.w * poidsB;

    const norme = Math.hypot(x, y, z, w) || 1;
    return { x: x / norme, y: y / norme, z: z / norme, w: w / norme };
}

/* ── Pose de caméra ────────────────────────────────────────────────────── */

/**
 * Interpole deux poses de caméra au format de la base.
 *
 *  - position et cible (`target`) / pivot (`pivot`) : linéaire ;
 *  - orientation : sphérique, chemin le plus court ;
 *  - champ de vision : linéaire, s'il figure dans les deux poses.
 *
 * Les vecteurs de cible et de pivot ne sont interpolés que s'ils existent dans
 * les DEUX poses ; un seul côté renseigné est recopié tel quel depuis `b`.
 *
 * ⚠️ Deux types de contrôles différents ne s'interpolent pas : les repères
 * n'ont pas la même verticale (`MapControls` est Z-up, `ArcballControls` suit
 * la vue). On refuse plutôt que de deviner. Tous les points d'intérêt d'un
 * modèle partagent le même type, donc le cas ne survient que sur une erreur
 * de données.
 *
 * @param {object} a  pose de départ
 * @param {object} b  pose d'arrivée
 * @param {number} t  progression, normalement dans [0, 1]
 * @returns {object} une pose neuve, sans lien avec `a` ni `b`
 * @throws {Error} si les types de contrôles diffèrent
 */
export function interpolerPose(a, b, t) {
    if (a.controls.type !== b.controls.type) {
        throw new Error(
            `Poses incompatibles : ${a.controls.type} et ${b.controls.type}.`,
        );
    }

    const camera = {
        position: melangerVecteur(a.camera.position, b.camera.position, t),
        quaternion: melangerQuaternion(a.camera.quaternion, b.camera.quaternion, t),
    };
    if (typeof a.camera.fov === 'number' && typeof b.camera.fov === 'number') {
        camera.fov = melanger(a.camera.fov, b.camera.fov, t);
    }

    const controls = { type: b.controls.type };
    for (const cle of ['target', 'pivot']) {
        if (a.controls[cle] && b.controls[cle]) {
            controls[cle] = melangerVecteur(a.controls[cle], b.controls[cle], t);
        } else if (b.controls[cle]) {
            controls[cle] = { ...b.controls[cle] };
        }
    }

    return { camera, controls };
}
