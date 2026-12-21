/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  SortieTSL.js , la compensation de la passe de sortie du moteur unifié
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : rendre à un matériau ou à une couche à nœuds la couleur que son
 *  équivalent GLSL écrivait à l'écran. Sous le moteur unifié, le rendu tonal et
 *  l'encodage sRVB sont appliqués au CADRE ENTIER par une passe de sortie : ce
 *  module en pose l'inverse, avec des nœuds vivants.
 *
 *  Dépend de : `three`, `three/tsl`. Aucun accès au DOM, aucun état.
 *
 *  Consommé par : `HillshadeTSL` (ombrage), `ScalairesTSL` (champs scalaires),
 *  `EDLTSL` (cartes de normales), `PointsTSL` (couleur des nuages).
 *
 *  ⚠️ Ce module tire `three/tsl` : il ne doit être importé que par des modules
 *  eux-mêmes déposés sur le moteur par `RendererWebGPU.js`, jamais par le
 *  paquet principal.
 * ==========================================================================*/

import * as THREE from 'three';
import {
    vec3, float,
    max, min, colorSpaceToWorking, toneMappingExposure, select, sqrt,
} from 'three/tsl';

/**
 * ⚠️⚠️ POURQUOI IL FAUT COMPENSER LA PASSE DE SORTIE
 *
 * Sous le moteur unifié, le rendu tonal et l'espace colorimétrique ne sont PAS
 * appliqués par le matériau : `Renderer.needsFrameBufferTarget` rend vrai dès
 * que l'un des deux est actif, le cadre ENTIER part alors dans une cible
 * interne, et une passe de sortie unique applique les deux. Aucun matériau ne
 * peut s'en exclure , c'est pourquoi `toneMapped` n'existe même pas dans
 * `three.webgpu.js`, et l'y poser ne fait rien.
 *
 * Or le `ShaderMaterial` GLSL, lui, y ÉCHAPPE sous le moteur classique : il
 * n'inclut ni `<tonemapping_fragment>` ni `<colorspace_fragment>`, donc il
 * écrit `gl_FragColor` tel quel à l'écran. L'écart n'est donc pas un défaut de
 * portage, il est architectural.
 *
 * Mesuré sur « biface », 18 932 pixels du modèle, avant
 * compensation : WebGL 113,4 / 116,5 / 121,8 contre WebGPU 154,7 / 156,9 /
 * 160,5 , un tiers trop clair, et un relief nettement aplati.
 *
 * ⚠️ CONTRÔLE QUI A TRANCHÉ : sur le modèle TEXTURÉ, sans ombrage, les deux
 * moteurs sont identiques au pixel près (139,2 contre 139,4). Les moteurs
 * s'accordent donc parfaitement sur un matériau ordinaire : c'est bien le
 * chemin de l'ombrage, et lui seul, qui diffère.
 *
 * On applique donc l'inverse de la passe, avec des nœuds VIVANTS et non des
 * constantes :
 *
 *  - `colorSpaceToWorking(c, SRGB)` est l'inverse exact de l'encodage final ;
 *  - `toneMappingExposure` est une `rendererReference` : elle suit le curseur
 *    d'exposition du panneau Réglages à l'exécution, sans recréer le matériau.
 *
 * ⚠️ LE TERME DE 0,04 EST PROPRE À L'OPÉRATEUR NEUTRAL, et il n'est appliqué
 * que pour lui. Sa courbe retranche `offset = x < 0,08 ? x − 6,25x² : 0,04`,
 * où `x` est la plus petite composante après exposition. Nos teintes tombent
 * au-dessus de ce seuil ou tout contre , la fonction étant continue en 0,08,
 * où elle vaut exactement 0,04 , donc la constante suffit. La compression du
 * haut de courbe n'intervient qu'au-delà de 0,76 et ne nous concerne pas.
 *
 * ⚠️ ET SI L'OPÉRATEUR CHANGE, on ne compense que ce qu'on sait inverser : le
 * terme est omis, l'image sera un peu plus sombre, jamais fausse. Mieux vaut
 * cela qu'une inversion inventée pour une courbe qu'on n'a pas lue.
 *
 * ==========================================================================
 * ATTENTION : DEUX CONTRATS D'ENTREE, ET LES CONFONDRE ASSOMBRIT D'UN TIERS
 * ==========================================================================
 *
 * Ce qu'il faut compenser depend de ce que le materiau GLSL equivalent ecrivait
 * REELLEMENT a l'ecran, et les deux cas existent chez nous :
 *
 *  - un `ShaderMaterial` brut , l'ombrage directionnel , ecrit `gl_FragColor`
 *    tel quel : il n'inclut ni `<tonemapping_fragment>` ni
 *    `<colorspace_fragment>`, donc sa couleur EST la valeur d'ecran. Il faut
 *    alors tout compenser, encodage sRVB compris ;
 *
 *  - un materiau Three ordinaire a `toneMapped: false` , le nuage de points ,
 *    echappe au rendu tonal MAIS PAS a `<colorspace_fragment>`, que le shader
 *    generique inclut toujours. Sa couleur est donc LINEAIRE, et le moteur
 *    l'encode pour lui. Il ne faut compenser que le rendu tonal.
 *
 * ⚠️⚠️ DECODER UNE COULEUR DEJA LINEAIRE LA DE-GAMME DEUX FOIS. Mesure sur
 * « Arbanats » en vue rapprochee : luminance 124,3 sous WebGPU contre 167,6
 * sous WebGL, soit ×0,74 , et l'ecart ne bougeait pas d'un iota quand on
 * changeait la taille des points, ce qui excluait toute cause geometrique.
 * Le calcul le donne d'avance : une couleur lineaire de 0,5 ressortait a 0,5
 * a l'ecran au lieu de sRVB(0,5) = 0,735.
 *
 * @param {Node}        couleur  la couleur telle que le GLSL l'ecrirait
 * @param {object|null} renderer le moteur, pour lire ses reglages de sortie
 * @param {boolean}     entreeLineaire  vrai si la couleur est deja en espace
 *        lineaire et que le moteur classique l'encodait lui-meme , cas de tout
 *        materiau Three ordinaire, par opposition a un `ShaderMaterial` brut
 * @param {boolean}     exacte  inverse la courbe Neutral sans approximation
 *        (`inverserNeutral`), pour une couleur qui porte une mesure
 * @returns {Node} la couleur a emettre pour que la passe rende `couleur`
 */
export function compenserPasseDeSortie(couleur, renderer, entreeLineaire = false,
                                       exacte = false) {
    if (!renderer) return couleur;

    const rendaTonal = renderer.toneMapping !== undefined
        && renderer.toneMapping !== THREE.NoToneMapping;
    const espaceConverti = renderer.outputColorSpace === THREE.SRGBColorSpace;

    // La passe n'existe pas : rien à compenser, on écrit comme le GLSL.
    if (!rendaTonal && !espaceConverti) return couleur;
    // Entrée linéaire sans rendu tonal : le moteur encode, nous n'avons rien
    // à faire , et surtout pas à décoder ce qui est déjà linéaire.
    if (entreeLineaire && !rendaTonal) return couleur;

    // ⚠️ `.rgb` N'EST PAS DÉCORATIF : `ColorSpaceNode` est typé `vec4`
    // (`super('vec4')` dans sa définition), donc sans lui l'appelant construit
    // un `vec4(vec4, 1.0)` , cinq composantes , et TSL refuse : « Length of
    // parameters exceeds maximum length of function 'vec4()' ». La conversion
    // ne porte de toute façon que sur les trois canaux de couleur.
    let sortie = (espaceConverti && !entreeLineaire)
        ? colorSpaceToWorking(couleur, THREE.SRGBColorSpace).rgb
        : couleur;

    if (rendaTonal) {
        if (renderer.toneMapping === THREE.NeutralToneMapping) {
            sortie = exacte ? inverserNeutral(sortie) : sortie.add(0.04);
        }
        sortie = sortie.div(max(toneMappingExposure, 0.0001));
    }

    return sortie;
}

/**
 * Réciproque EXACTE du rendu tonal « Neutral » (Khronos PBR Neutral), exposition
 * non comprise : rend la valeur qui, passée dans la courbe, redonne `voulue`.
 *
 * Pour les couleurs qui portent une MESURE (palette d'un champ scalaire) :
 * l'approximation de `compenserPasseDeSortie` éclaircit les teintes presque
 * noires et assombrit les teintes presque blanches.
 *
 * La courbe : un décalage tiré de la plus petite composante, puis, au-delà d'un
 * pic de 0,76, une compression du pic accompagnée d'une désaturation. On défait
 * les deux dans l'ordre inverse.
 *
 * @param {Node} voulue couleur linéaire attendue à la sortie, entre 0 et 1
 * @returns {Node} couleur linéaire à fournir à la courbe
 */
export function inverserNeutral(voulue) {
    const DEBUT = 0.76;                 // pic à partir duquel la courbe comprime
    const MARGE = 1 - DEBUT;
    const DESATURATION = 0.15;
    const PIC_MAXIMAL = 0.999;          // un blanc pur demanderait une valeur infinie

    // 1. Compression du haut : la plus grande composante de la sortie est le
    //    pic comprimé, d'où l'on retrouve le pic d'origine.
    const picSortie = min(max(voulue.r, max(voulue.g, voulue.b)), PIC_MAXIMAL);
    const pic = float(MARGE * MARGE).div(float(1).sub(picSortie)).sub(MARGE).add(DEBUT);
    const part = float(1).sub(float(1).div(pic.sub(picSortie).mul(DESATURATION).add(1)));
    const comprimee = min(voulue, vec3(PIC_MAXIMAL))
        .sub(picSortie.mul(part)).div(float(1).sub(part))
        .mul(pic.div(picSortie));
    const apres = select(picSortie.greaterThan(DEBUT), comprimee, voulue);

    // 2. Décalage : sous 0,04, la plus petite composante de sortie vaut
    //    6,25 × entrée² ; au-delà, le décalage est la constante 0,04.
    const bas = max(min(apres.r, min(apres.g, apres.b)), 0);
    const decalage = select(bas.lessThan(0.04), sqrt(bas.div(6.25)).sub(bas), float(0.04));

    return apres.add(decalage);
}
