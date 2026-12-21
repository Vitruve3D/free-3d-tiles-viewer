/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Geodesie.js , coordonnées géographiques, verticale de la scène, contrainte d'axes
 * ============================================================================
 *
 * Rôle : ECEF vers latitude/longitude/hauteur WGS84, matrice ENU d'un point, reconnaissance d'une
 * translation ECEF, verticale de la scène selon le mode de géoréférencement, projection d'un point
 * sur les axes horizontal et vertical.
 *
 * Dépendances : Three.js.
 * ⚠️ `translationEstECEF` se décide sur la NORME (rayon terrestre), jamais sur une composante : Lambert 93
 * a une fausse origine à 6 600 000 m. ⚠️ La verticale n'est pas toujours Z (3D Tiles 1.0 géoréférencé).
 *
 * ==========================================================================*/

import * as THREE from 'three';

// ──────────────────────────────────────────────────────────────────────────────
// Coordonnées géographiques
// ──────────────────────────────────────────────────────────────────────────────

/**
 * ECEF (EPSG:4978) vers latitude / longitude / hauteur ellipsoïdale WGS84.
 * Méthode de Bowring.
 *
 * ⚠️ NE PAS ÉCRIRE e² À LA PLACE DE e'².
 * Le numérateur de `lat` exigeait l'excentricité SECONDE au carré,
 * e'² = (a²-b²)/b² = 0,006739497, et employait l'excentricité première,
 * e² = 0,006694380. Les deux ne diffèrent que de 0,7 %, mais :
 *
 *   - la latitude sortait fausse de 0,00063°, soit environ 70 m au sol ;
 *   - `alt` étant une différence de deux nombres de l'ordre de 6 380 km, cette
 *     erreur d'angle y était amplifiée : mesuré sur l'origine du tileset
 *     d'Arbanats, -54,16 m au lieu de +15,57 m, soit 70 m d'écart.
 *
 * Vérifié contre pyproj (4978 vers 4979) : écart désormais inférieur au
 * centimètre. Découvert parce que le fond cartographique WMTS
 * (tools/Basemap.js) est le premier code à se servir de `alt` ; les
 * appelants historiques ne lisent que lat et lon, dont ils tirent une simple
 * orientation ENU, et l'erreur y restait invisible (1 cm de basculement sur
 * 1 km).
 */
export function ecefToLatLonAlt(x, y, z) {
    const a = 6378137.0;
    const e = 8.1819190842622e-2;
    const b = Math.sqrt(a * a * (1 - e * e));
    const ep2 = (a * a - b * b) / (b * b);   // e'², excentricité seconde au carré
    const p = Math.sqrt(x * x + y * y);
    const th = Math.atan2(a * z, b * p);
    const lon = Math.atan2(y, x);
    const lat = Math.atan2(z + ep2 * b * Math.sin(th) ** 3, p - e * e * a * Math.cos(th) ** 3);
    const N = a / Math.sqrt(1 - e * e * Math.sin(lat) * Math.sin(lat));
    const alt = p / Math.cos(lat) - N;
    return { lat: THREE.MathUtils.radToDeg(lat), lon: THREE.MathUtils.radToDeg(lon), alt };
}

/**
 * Longitude, latitude (radians) et hauteur ellipsoïdale WGS84 vers ECEF.
 * @returns {[number, number, number]}
 */
export function ecefDepuisRadians(lon, lat, alt) {
    const a = 6378137.0, e2 = 0.00669437999014;
    const sinLat = Math.sin(lat), cosLat = Math.cos(lat);
    const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
    return [
        (N + alt) * cosLat * Math.cos(lon),
        (N + alt) * cosLat * Math.sin(lon),
        (N * (1 - e2) + alt) * sinLat,
    ];
}

export function enuMatrixFromLatLon(latDeg, lonDeg) {
    const lat = THREE.MathUtils.degToRad(latDeg);
    const lon = THREE.MathUtils.degToRad(lonDeg);
    const east = new THREE.Vector3(-Math.sin(lon), Math.cos(lon), 0);
    const north = new THREE.Vector3(
        -Math.sin(lat) * Math.cos(lon),
        -Math.sin(lat) * Math.sin(lon),
        Math.cos(lat)
    );
    const up = new THREE.Vector3(
        Math.cos(lat) * Math.cos(lon),
        Math.cos(lat) * Math.sin(lon),
        Math.sin(lat)
    );
    const mat = new THREE.Matrix4();
    mat.makeBasis(east, north, up);
    return mat;
}

/**
 * La VERTICALE de la scene, en espace monde.
 *
 * ⚠️⚠️ ELLE EST EXTRAITE DE `InteriorDetector.js`, JAMAIS RECOPIEE. Deux
 *    implementations de la meme question divergeraient au premier ajustement ,
 *    c est la regle deja posee pour `ajusterPlan`, partagee par le calage, la
 *    lumiere rasante et la normale d un point d interet. Le detecteur avait
 *    d ailleurs deja paye cette question DEUX FOIS, et les deux corrections
 *    sont ici :
 *
 * ⚠️ UNE TRANSLATION LOCALE N EST PAS UNE POSITION ECEF. Deriver la verticale
 *    de `normalize(translation)` n a de sens que si celle-ci designe un point
 *    du globe. Mesure en base : « chateau de Labatut » porte (−21,5 ; −4,8 ;
 *    6,6), un recentrage local, d ou une « verticale » de (−0,94 ; −0,21 ;
 *    0,29), presque HORIZONTALE. Le discriminant est la NORME , une position
 *    ECEF vaut le rayon terrestre , et c est le critere qu emploie deja
 *    `convert.py::detect_tileset_georef`.
 *
 * ⚠️ NI `transform` NI `region` NE SIGNIFIE PAS « on ne sait pas » : c est
 *    exactement ce que py3dtiles ecrit pour un nuage sans systeme declare. Tout
 *    ce qui n est pas ECEF est Z-UP.
 *
 * ⚠️ POUR UN MODELE `none`, CE N EST PAS UNE VERTICALE PHYSIQUE mais la
 *    verticale de PRESENTATION , celle que l outil de calage a posee, ou celle
 *    du repere du fichier. C est bien celle que l utilisateur voit comme « le
 *    haut », donc celle que la contrainte d axes doit employer ; mais elle ne
 *    dit rien de l aplomb reel, et le calage documente deja pourquoi : sur un
 *    objet mobilier, « il n existe aucune verticale a retrouver ».
 */
const _RAYON_ECEF_MIN = 6.34e6;

const _RAYON_ECEF_MAX = 6.41e6;

/** Cette translation designe-t-elle un point du globe, ou un recentrage local ? */
export function translationEstECEF(t) {
    const n = Math.hypot(t[12], t[13], t[14]);
    return n >= _RAYON_ECEF_MIN && n <= _RAYON_ECEF_MAX;
}

/**
 * La verticale de la scene, telle que L UTILISATEUR LA VOIT.
 *
 * ⚠️⚠️ TOUTE L INTERFACE EST Z-UP, ET C EST MESURE. Une premiere version rendait
 *    Y pour les modeles `none`, en s appuyant sur `CameraManager`, qui pose bien
 *    `camera.up = (0,1,0)` a la construction pour ce mode. C ETAIT CONFONDRE
 *    DEUX QUESTIONS :
 *
 *      ou placer la CAMERA au demarrage   -> convention 3D Tiles 1.0, Y-up
 *      ou est le HAUT de la SCENE         -> Z, dans toute l interface
 *
 *    La seconde se mesure : on projette les trois axes du monde a l ecran et
 *    l on regarde lequel y monte , `outils/sondes/sonde_axe_haut_ecran.mjs`. Sur
 *    « biface », modele `none` s il en est, l axe Z sort a **83,1 degres de
 *    l horizontale** quand Y n est qu a 59,7. C est donc Z, et la vue
 *    enregistree du modele , celle que son proprietaire a calee , le confirme.
 *
 * ⚠️ ON NE LIT PAS `camera.up` : sous `ArcballControls`, la bibliotheque y range
 *    le HAUT DE L ECRAN et non la verticale du monde , piege deja paye, et
 *    consigne, lors du chantier du calage. Il vaut d ailleurs
 *    (-0,114 ; -0,099 ; -0,989) sur « biface » : dominé par Z, mais NEGATIF.
 *
 * ⚠️ LE SIGNE NE COMPTE PAS : `contraindreAuxAxes` projette sur un AXE, elle ne
 *    se soucie pas de son sens. Z et -Z y sont equivalents.
 *
 * La regle, enoncee par l utilisateur : « pour un modele
 * georeference les axes vertical et horizontal sont ceux du systeme de
 * projection ; pour les autres ce sont les axes de la scene ».
 */
export function verticaleDeLaScene(viewer) {
    if (viewer?.params?.georefMode === 'global') {
        // Apres ECEF→ENU, Z est le haut geographique. C est le systeme de
        // projection, et c est deja l axe de la scene.
        return new THREE.Vector3(0, 0, 1);
    }
    const t = viewer?.tilesRenderer?.root?.transform;
    if (t && translationEstECEF(t)) {
        // 3D Tiles 1.0 georeference : la verticale se derive de la position
        // ECEF , c est-a-dire de la normale a l ellipsoide au droit du modele.
        const rootMat = new THREE.Matrix4().fromArray(t);
        const ecefPos = new THREE.Vector3().setFromMatrixPosition(rootMat);
        return ecefPos.normalize().transformDirection(rootMat.clone().invert()).normalize();
    }
    // `local` et `none` : les axes de la scene, qui est Z-up.
    return new THREE.Vector3(0, 0, 1);
}

/**
 * Projette `position` sur l axe VERTICAL ou le plan HORIZONTAL passant par
 * `origine`, selon celui dont le segment brut est le plus proche.
 *
 * ⚠️⚠️ LA REFERENCE EST LA SCENE, JAMAIS L OBJET. `haut` vient de
 *    `verticaleDeLaScene` : c est l axe du monde, pas une orientation deduite
 *    du modele. Un releve pose de travers reste de travers , c est le role de
 *    l outil de CALAGE de le redresser, pas celui de la mesure de deviner.
 *
 * ⚠️⚠️ « HORIZONTAL » EST UN PLAN, PAS UN AXE, et c est la decision de
 *    conception de cette fonction. Contraindre aussi la direction horizontale
 *    sur X ou Y serait absurde : ce sont l Est et le Nord d un repere ENU, qui
 *    n ont aucun rapport avec l orientation du batiment. Une facade orientee a
 *    30 deg du nord verrait sa mesure FAUSSEE d un facteur cos(30), sans que
 *    rien ne le dise. On annule donc la seule composante verticale, et la
 *    direction reste libre dans le plan.
 *
 * ⚠️ LE SEUIL EST A 45 DEG, et il se lit `|dz| >= |horizontale|`. Aucun
 *    reglage : c est la bissectrice, donc le seul partage qui ne privilegie ni
 *    l un ni l autre. A egalite le vertical l emporte , choix explicite.
 *
 * ⚠️ LE SIGNE DE `haut` NE COMPTE PAS : on projette sur un AXE. Z et -Z y sont
 *    equivalents, ce qui evite d avoir a orienter la verticale.
 *
 * ⚠️ LE POINT EST DEPLACE, la distance n est pas seulement projetee. C est ce
 *    que demande « forcer la cote SUR l axe » , le trait doit etre droit , et
 *    cela donne de surcroit les deux lectures : un segment contraint vertical
 *    affiche la hauteur, un horizontal la distance a plat. La contrepartie est
 *    assumee : le second point n est plus sur la matiere, et c est precisement
 *    ce qui elimine le bruit du pointage.
 *
 * Rend `{ point, axe }`, `axe` valant 'vertical' ou 'horizontal'.
 */
export function contraindreAuxAxes(origine, position, haut) {
    const d  = position.clone().sub(origine);
    const dz = d.dot(haut);
    const horizontale = d.clone().addScaledVector(haut, -dz);
    if (Math.abs(dz) >= horizontale.length()) {
        return { point: origine.clone().addScaledVector(haut, dz), axe: 'vertical' };
    }
    return { point: origine.clone().add(horizontale), axe: 'horizontal' };
}
