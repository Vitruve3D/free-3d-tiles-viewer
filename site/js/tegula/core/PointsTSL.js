/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PointsTSL.js , les nuages de points pour le MOTEUR UNIFIÉ
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Pendant TSL du `PointsMaterial` + `onBeforeCompile` de
 *  `PointCloudManager.js`. Les deux coexistent, et c'est structurel , même
 *  raison que `HillshadeTSL.js`, cinquième occurrence de la convention.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️⚠️ POURQUOI CE MODULE EXISTE : WGSL N'A PAS DE `gl_PointSize`
 *
 *  WebGPU ne dessine les primitives `point-list` qu'à **un pixel**, sans
 *  exception, et la documentation de `PointsNodeMaterial` le dit mot pour mot :
 *  « Since WebGPU only supports point primitives with a pixel size of 1, it's
 *  not possible to define a size. »
 *
 * Conséquence mesurée, avant ce portage : sous WebGPU, faire
 *  varier la taille des points de 0,02 m à 0,30 m changeait **0,0 % des
 *  pixels**. Le curseur du panneau Réglages était silencieusement inopérant, et
 *  s'y ajoutaient `onBeforeCompile` non honoré , donc ni Lambert factice ni
 *  forme circulaire.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️⚠️ L'ARCHITECTURE : DES QUADS INSTANCIÉS, ET UN SEUL MATÉRIAU
 *
 *  `PointsNodeMaterial.setupVertex` (r184) bascule sur `setupVertexSprite` dès
 *  que `builder.object.isPoints` est FAUX , et ce chemin-là honore la taille,
 *  l'atténuation par la distance et le billboard. La voie officielle suggérée
 *  par la documentation est un `Sprite` avec
 *  `positionNode: instancedBufferAttribute(attr)`.
 *
 *  ⚠️ NOUS NE LA SUIVONS PAS À LA LETTRE, ET POUR DEUX RAISONS MESURABLES :
 *
 *  1. `instancedBufferAttribute(attr)` met l'attribut DANS LE MATÉRIAU, donc il
 *     faut un matériau par tuile. Or `BufferAttributeNode.getHash` indexe par
 *     buffer : deux tuiles donneraient deux graphes, donc deux pipelines. À
 *     4 215 tuiles sur « zzz » et 64 594 sur « test-e57 », c'est exactement le
 *     défaut déjà mesuré sur le cadran de l'ombrage , 76 ms par mouvement de
 *     curseur, ramenés à 0,5 ms par un matériau partagé , et que l'on vient de
 *     corriger côté WebGL. Le réintroduire ici serait absurde.
 *
 *     On met donc les positions dans la GÉOMÉTRIE, sous un NOM
 *     (`instancePosition`), et le matériau les lit par `attribute('…')`. Le
 *     code WGSL est alors identique pour toutes les tuiles : **un matériau, un
 *     pipeline**.
 *
 *  2. `THREE.Sprite` n'accepte PAS de géométrie , son constructeur ne prend
 *     qu'un matériau et impose son quad partagé au niveau du module. Il ne peut
 *     donc pas porter d'attributs d'instance. On emploie un `THREE.Mesh`, que
 *     `setupVertexSprite` traite exactement pareil : ni `SpriteNodeMaterial` ni
 *     `PointsNodeMaterial` ne testent `object.isSprite`, seulement
 *     `object.isPoints`. Vérifié dans la source.
 *
 *  ⚠️ ET C'EST UNE CHANCE : `masquerAnnotations` (shared/Annotations.js) masque
 *  TOUT objet portant `isSprite`, pour retirer les POI et les étiquettes de
 *  cote d'une capture d'écran. Des tuiles de nuage en `Sprite` auraient donc
 *  produit une **capture d'écran et une vignette entièrement VIDES**, sans la
 *  moindre erreur. Un `Mesh` ne tombe pas dans ce filtre.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️ AUCUNE COPIE DE DONNÉES, et c'est la condition pour que ce soit tenable.
 *
 *  `new InstancedBufferAttribute(src.array, src.itemSize, src.normalized)`
 *  réutilise le MÊME `TypedArray`. Nos nuages vont à 321 millions de points
 *  (« arbanats_eglise ») ; les dupliquer était hors de question.
 *
 *  Le quad, lui, est bâti UNE FOIS pour toute l'application : ses quatre
 *  sommets et ses six indices sont partagés par toutes les tuiles.
 *
 * ----------------------------------------------------------------------------
 *  ⚠️ LE NOMBRE D'INSTANCES EST `geometry.instanceCount`
 *  (`RenderObject.getDrawParameters`, sa ligne 571). C'est aussi, et
 *  directement, le levier de DÉCIMATION : `setDrawRange` ne décime plus rien
 *  ici, il ne borne que les sommets du quad.
 * ==========================================================================*/

import * as THREE from 'three';
import { PointsNodeMaterial } from 'three/webgpu';
import {
    attribute, uniform, vec2, vec3, vec4, float, max, dot, uv, Discard, Fn,
    modelViewMatrix, positionView, clamp, select, cameraProjectionMatrix,
} from 'three/tsl';
import { TAILLE_POINT_MIN_PX, TAILLE_POINT_MAX_PX, TAILLE_PAR_TUILE } from '../shared/Utils.js';
import { compenserPasseDeSortie } from '../layers/SortieTSL.js';

/** Nom des attributs d'instance. Lus par le matériau, écrits par la géométrie. */
export const ATTR_POSITION = 'instancePosition';
export const ATTR_COULEUR  = 'instanceColor';

/**
 * Le quad unité, bâti une seule fois et partagé par toutes les tuiles.
 *
 * ⚠️ LES POSITIONS VONT DE −0,5 À +0,5 : `setupVertexSprite` lit
 * `positionGeometry.xy` comme l'offset du coin, puis le multiplie par la taille
 * du point. Un quad de 0 à 1 décalerait donc tous les points d'un demi-point.
 *
 * ⚠️ ET IL PORTE DES `uv` DE 0 À 1, dont dépend la forme circulaire.
 */
let _quad = null;
function quadUnite() {
    if (_quad) return _quad;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
        -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
    ]), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
        0, 0, 1, 0, 1, 1, 0, 1,
    ]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    _quad = g;
    return g;
}

/**
 * Bâtit la géométrie instanciée d'une tuile à partir de sa géométrie de points.
 *
 * @param {THREE.BufferGeometry} source la géométrie de la tuile (points)
 * @returns {THREE.InstancedBufferGeometry|null}
 */
/**
 * Un attribut d'instance dont le pas est ACCEPTABLE PAR WEBGPU.
 *
 * ⚠️⚠️ WEBGPU EXIGE UN `arrayStride` MULTIPLE DE 4, et Three ne rattrape pas
 * notre cas. `WebGPUAttributeUtils.createShaderVertexBuffers` calcule
 * `arrayStride = itemSize × BYTES_PER_ELEMENT`, puis corrige les entiers 16 bits
 * , mais **seulement quand `normalized === false`** (sa ligne 269). Or nos
 * couleurs et, chez Mago, nos positions, sont des entiers NORMALISÉS.
 *
 * Sans cette fonction, le pipeline est refusé et **rien n'est dessiné** :
 *
 *     THREE.Vertex buffer arrayStride (6) is not a multiple of 4.
 *     [Invalid RenderPipeline "renderPipeline_PointsNodeMaterial_43"]
 *
 * Constaté au premier essai du portage : écran vide, et la seule
 * trace était cet avertissement , l'écoute de `uncapturederror` de
 * `creerRendererWebGPU` est ce qui l'a rendu visible. La géométrie, elle, était
 * juste : repeinte avec le matériau de l'ombrage, elle rendait 268 745
 * triangles, soit exactement deux par instance.
 *
 * ⚠️ ET `unorm8x3` N'EXISTE PAS EN WEBGPU : les formats à trois composantes ne
 * sont définis que pour les flottants 32 bits. Une couleur `Uint8` à trois
 * canaux est donc doublement hors-jeu, pas seulement mal alignée.
 *
 * Deux traitements, et ils diffèrent par nature :
 *
 *  - une COULEUR se complète en quatre composantes du même type , l'alpha vaut
 *    l'opaque. Le coût est d'un tiers, et le type reste entier ;
 *  - une POSITION se dé-quantifie en `Float32`. La compléter à quatre
 *    composantes n'aurait aucun sens : le matériau la lit en `vec3`.
 *
 * ⚠️ LE CAS ALIGNÉ NE COPIE RIEN, et c'est le cas courant : des positions en
 * `Float32` font 12 octets. La copie ne frappe que ce qui l'exige.
 *
 * @param {THREE.BufferAttribute} src
 * @param {'couleur'|'position'} role
 * @returns {THREE.InstancedBufferAttribute}
 */
function attributInstance(src, role) {
    const octets = src.array.BYTES_PER_ELEMENT;
    const aligne = (src.itemSize * octets) % 4 === 0;
    // `unorm8x3` et consorts n'existent pas : trois composantes entières sont
    // refusées même quand le pas tombe juste.
    const troisEntiers = src.itemSize === 3 && octets < 4;
    const entrelace = src.isInterleavedBufferAttribute === true;

    // ⚠️⚠️ LE CHEMIN SANS AUCUNE COPIE, ET C'EST LE CAS COURANT.
    // Quand l'attribut est entrelacé à `offset 0` et `stride 4`, ses quatre
    // composantes occupent TOUT le pas : le tampon source est donc déjà,
    // octet pour octet, le tampon à quatre composantes que WebGPU réclame.
    // On le déclare tel quel , aucune allocation, aucune boucle, et le même
    // tampon GPU que le maillage porteur.
    //
    // Mesuré sur « Arbanats », 178 tuiles : `Int16Array x3 pas=4 off=0` pour
    // les positions COMME pour les couleurs. C'est la disposition que produit
    // la quantification glTF, qui aligne déjà ses attributs.
    //
    // ⚠️ `offset === 0` N'EST PAS REDONDANT AVEC `stride === 4` : un attribut
    // logé plus loin dans un pas de 4 déborderait sur le point suivant.
    //
    // ⚠️ ET LE PICKING SUIT SANS RIEN CHANGER : `positionsDeLObjet` lit par
    // `getX/getY/getZ`, qui indexent par `itemSize` , 4 ici , et
    // dénormalisent. La matrice héritée de la tuile fait le reste.
    if (entrelace && src.offset === 0 && src.data.stride === 4
        && src.data.array.length >= src.count * 4) {
        return new THREE.InstancedBufferAttribute(src.data.array, 4, src.normalized);
    }

    // ⚠️ LE RACCOURCI SANS COPIE NE VAUT QUE POUR LA COULEUR. La position est
    // toujours ramenée à quatre composantes , voir plus bas , pour que le
    // matériau partagé ne voie jamais qu'une seule forme d'attribut.
    if (role === 'couleur' && aligne && !troisEntiers && !entrelace) {
        // Aucune copie : le même `TypedArray`, simplement déclaré par instance.
        return new THREE.InstancedBufferAttribute(src.array, src.itemSize, src.normalized);
    }

    // ⚠️⚠️ UN ATTRIBUT ENTRELACÉ SE DÉ-ENTRELACE, ET C'EST LE CAS COURANT.
    // `GLTFLoader` rend un `InterleavedBufferAttribute` dès que le `bufferView`
    // porte un `byteStride` , ce que produisent meshopt et la quantification,
    // donc la totalité de nos tuiles. Mesuré sur « zzz » : couleur `Uint8`,
    // `itemSize` 3, entrelacée au pas de 4 avec un octet de remplissage.
    //
    // Lire un tel attribut au pas de son `itemSize` décale d'un octet de plus à
    // chaque point : le nuage sort en BRUIT MULTICOLORE , magenta, vert, jaune ,
    // et non en tons de pierre. Constaté au troisième essai du portage.
    //
    // ⚠️ `InstancedBufferAttribute` NE PEUT PAS ENVELOPPER UN BUFFER ENTRELACÉ :
    // il faudrait un `InstancedInterleavedBuffer`. Le chemin sans copie existe
    // donc , déclarer quatre composantes quand `offset + 4 <= stride` , mais il
    // demande de raisonner sur chaque disposition possible. Le dé-entrelacement
    // coûte ici quelques milliers d'itérations par tuile, une seule fois, pour
    // une médiane de 5 001 points : ce n'est pas le poste à optimiser.
    const n = src.count;
    // Lecture BRUTE, entrelacement compris. ⚠️ Surtout pas `getX/getY/getZ` :
    // sur un attribut normalisé ils DÉNORMALISENT, et réécrire 0-1 dans un
    // `Uint8Array` rend le nuage entièrement NOIR , essai précédent.
    const lire = entrelace
        ? (i, k) => src.data.array[i * src.data.stride + src.offset + k]
        : (i, k) => src.array[i * src.itemSize + k];
    if (role === 'couleur') {
        const Type = src.array.constructor;
        const plein = src.normalized
            ? (Type === Uint8Array ? 255 : Type === Uint16Array ? 65535 : 1)
            : 1;
        const dst = new Type(n * 4);
        for (let i = 0; i < n; i++) {
            dst[i * 4]     = lire(i, 0);
            dst[i * 4 + 1] = lire(i, 1);
            dst[i * 4 + 2] = lire(i, 2);
            dst[i * 4 + 3] = src.itemSize >= 4 ? lire(i, 3) : plein;
        }
        return new THREE.InstancedBufferAttribute(dst, 4, src.normalized);
    }

    // ── Position ────────────────────────────────────────────────────────────
    //
    // ⚠️⚠️ ON NE DÉ-QUANTIFIE PAS : LE MANDATAIRE HÉRITE LA MATRICE QUI LE FAIT.
    // Il est enfant du maillage porteur, donc il porte sa `matrixWorld` , celle
    // que `KHR_mesh_quantization` renseigne. Un `Int16` normalisé lu par le GPU
    // rend exactement ce que `getX()` rendait, et la matrice rétablit l'échelle
    // dans les deux cas. Convertir en `Float32` ne changeait donc RIEN au
    // résultat et DOUBLAIT le tampon , mesuré sur « Arbanats », 16,8 Mo de
    // positions source téléversées en 33,6 Mo, quand le natif (`(program)`,
    // 16,5 % du fil pendant une orbite) est déjà le premier poste.
    //
    // ⚠️ QUATRE COMPOSANTES TOUJOURS, y compris pour des positions déjà en
    // `Float32`. Le type d'un `attribute()` sans type explicite s'infère de la
    // géométrie : deux formes différentes dans un même modèle donneraient deux
    // graphes pour UN matériau partagé. L'uniformité vaut les quatre octets de
    // remplissage d'un cas que nous n'avons rencontré nulle part , 205 tuiles
    // sur 205 sont quantifiées.
    //
    // ⚠️ LE PICKING EST PRÉSERVÉ, et c'est ce qu'il fallait vérifier :
    // `positionsDeLObjet` lit cet attribut par `getX/getY/getZ`, qui
    // dénormalisent , donc il retrouve les mêmes valeurs qu'avant, et la
    // matrice héritée fait le reste. `sonde_picking_quads` le mesure.
    const Type = src.array.constructor;
    const dst = new Type(n * 4);
    for (let i = 0; i < n; i++) {
        dst[i * 4]     = lire(i, 0);
        dst[i * 4 + 1] = lire(i, 1);
        dst[i * 4 + 2] = src.itemSize > 2 ? lire(i, 2) : 0;
        dst[i * 4 + 3] = 0;
    }
    return new THREE.InstancedBufferAttribute(dst, 4, src.normalized);
}

export function geometrieInstancee(source) {
    const pos = source?.getAttribute?.('position');
    if (!pos) return null;

    const quad = quadUnite();
    const g = new THREE.InstancedBufferGeometry();
    // Attributs du quad : PARTAGÉS, jamais recopiés , un seul tampon GPU pour
    // toutes les tuiles du modèle.
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    g.setAttribute('uv', quad.getAttribute('uv'));

    // ⚠️ MÊME `array`, donc aucune copie. Et `normalized` est REPRIS : nos
    // couleurs sont en `Uint8` ou en `Uint16` normalisés selon le producteur
    // (voir « la profondeur se DÉDUIT » dans CLAUDE.md), et le perdre les
    // lirait comme des entiers 0-65535, donc en blanc saturé.
    g.setAttribute(ATTR_POSITION, attributInstance(pos, 'position'));

    const col = source.getAttribute('color');
    if (col) g.setAttribute(ATTR_COULEUR, attributInstance(col, 'couleur'));

    g.instanceCount = pos.count;
    // La sphère englobante des POINTS, pas celle du quad : elle sert au
    // `TilesRenderer` et à tout code qui mesure le modèle.
    if (!source.boundingSphere) source.computeBoundingSphere();
    g.boundingSphere = source.boundingSphere;
    g.boundingBox = source.boundingBox;

    // Le lien de retour, pour tout ce qui doit lire les points RÉELS : picking,
    // normale locale, sonde d'ordre. Voir `positionsDeLObjet`.
    g.userData.sourcePoints = source;
    return g;
}

/**
 * Libère une géométrie instanciée SANS emporter le quad partagé.
 *
 * ⚠️⚠️ `geometry.dispose()` TEL QUEL DÉTRUIRAIT LE QUAD DE TOUTES LES TUILES.
 * Le moteur libère les tampons de CHAQUE attribut que porte la géométrie, sans
 * savoir qu'ils sont partagés , c'est exactement le piège déjà consigné pour la
 * géométrie d'un `Sprite`, qui est partagée au niveau du module et dont la
 * libération fige le rendu. Le symptôme serait ici que TOUS les nuages
 * disparaissent au premier déchargement de tuile.
 *
 * On retire donc les attributs partagés avant de libérer : seuls les attributs
 * d'INSTANCE, propres à cette tuile, s'en vont.
 *
 * ⚠️ ET IL FAUT LA LIBÉRER : sans cela, un modèle de 64 594 tuiles laisse
 * derrière lui autant de tampons de positions et de couleurs, que rien ne
 * réclame plus. Le `TilesRenderer` ne peut pas s'en charger : sa liste
 * `engineData.geometry` est bâtie AVANT l'événement `load-model`, donc avant que
 * cette géométrie existe.
 *
 * @param {THREE.InstancedBufferGeometry} g
 */
export function libererGeometrieInstancee(g) {
    if (!g || !g.isBufferGeometry) return;
    try {
        // Les partagés d'abord, sinon ils partent avec.
        g.index = null;
        g.deleteAttribute('position');
        g.deleteAttribute('uv');
        // La sphère englobante appartient à la géométrie SOURCE : ne pas la
        // laisser retenir cet objet.
        g.boundingSphere = null;
        g.boundingBox = null;
        g.userData.sourcePoints = null;
        g.dispose();
    } catch { /* déjà libérée */ }
}

/**
 * Les régimes que le cœur connaît.
 *
 * `normal`    , le rendu ordinaire : disque plein, opaque, écrit la profondeur.
 * `occlusion` , carte de profondeur de l'élagage par occlusion
 *               (`tools/Occlusion.js`) : écrit `1 / (1 + z)` en rouge.
 *
 * Un module ajoute les siens par `opts.passe` (voir `PassePoints`).
 */
export const MODE_POINTS = { NORMAL: 'normal', OCCLUSION: 'occlusion' };

/**
 * Une passe de rendu des points fournie par un module (les deux passes du
 * Splat, `layers/PassesSplatTSL.js`). Le matériau garde la taille, la couleur et
 * les uniformes du cœur ; la passe décide du reste.
 *
 * @typedef {object} PassePoints
 * @property {boolean}  transparent    le matériau se mélange, sans écrire la profondeur
 * @property {number}   facteurTaille  multiple de la taille du point, au départ
 * @property {number}   plancher       diamètre minimal du disque, en pixels logiques
 * @property {(mat: object) => void} configurer  mélange et profondeur
 * @property {(mat: object, noeuds: object) => void} habiller  pose `colorNode` et
 *           `opacityNode` depuis `{ couleur, tuileActive, tailleEff, uEchelle }`
 */
// ═══════════════════════════════════════════════════════════════════════════
// LA TAILLE PAR TUILE
// ═══════════════════════════════════════════════════════════════════════════
//
// Signalé ainsi : « sur un nuage, ce que l'on voit se dégrade avant de se
// raffiner, et l'on a l'impression que la précision remplace au lieu de
// s'additionner ». C'était exact, et la cause était UNE TAILLE UNIQUE pour tous
// les points, recalculée à l'arrêt de la caméra sur les tuiles les plus fines
// visibles. Le raffinement étant en `ADD`, les tuiles grossières restent
// affichées SOUS les fines : quand la taille baissait, elles rétrécissaient
// aussi, et leur couverture s'ouvrait avant que la densité fine ait comblé.
// Mesuré sur « Saint-Émilion » : 0,059 → 0,031 m, plusieurs secondes après la
// fin du chargement.
//
// Chaque OBJET porte désormais son espacement (`userData.tegulaEspCible`, posé
// par `TegulaPointCloudManager`), et la taille vaut `rapport × espacement`. Une
// tuile garde donc la taille qui couvre SA densité tant que ses enfants ne la
// relaient pas, puis prend la leur , la précision s'ADDITIONNE.
//
// ⚠️⚠️ UN UNIFORME PAR OBJET, PAS UN MATÉRIAU PAR TUILE. Les uniformes du
// moteur unifié sont dans le groupe « objet » par défaut (`UniformNode`,
// `groupNode = objectGroup`) : la valeur est relue pour chaque objet rendu, le
// matériau reste PARTAGÉ et aucun pipeline n'est compilé en plus. Un matériau
// par tuile coûterait la compilation déjà mesurée à 76 ms sur le cadran de
// l'ombrage, multipliée par des milliers de tuiles.
//
// ⚠️ LA TRANSITION EST AMORTIE DANS LE RAPPEL LUI-MÊME, sur le temps écoulé et
// non par image : il est appelé une fois par passe, donc un pas fixe avancerait
// deux fois plus vite dans un mode à deux passes. Une tuile qui
// apparaît prend sa taille d'emblée : rien n'est à amortir, elle n'était pas là.
//
// `?taille_tuile=0` rétablit la taille unique d'avant, pour l'A/B , le drapeau
// vit dans `shared/ReglagesNuage.js`, le gestionnaire des nuages le lisant aussi.
const TRANSITION_TAILLE_MS = 180;

function espacementObjet({ object, renderer }) {
    const ud = object?.userData;
    if (!ud) return 0;
    const cible = ud.tegulaEspCible;
    if (!(cible > 0)) return 0;
    const maintenant = performance.now();
    let cour = ud.tegulaEsp;
    if (!(cour > 0)) {
        ud.tegulaEsp = cible;
        ud.tegulaEspT = maintenant;
        return cible;
    }
    if (cour !== cible) {
        const dt = Math.min(100, Math.max(0, maintenant - (ud.tegulaEspT ?? maintenant)));
        cour += (cible - cour) * (1 - Math.exp(-dt / TRANSITION_TAILLE_MS));
        if (Math.abs(cour - cible) <= cible * 0.01) cour = cible;
        ud.tegulaEsp = cour;
        // ⚠️ LE RENDU EST À LA DEMANDE : sans cette relance, la transition
        // s'arrêterait à la première image et la tuile resterait à mi-chemin.
        if (cour !== cible) renderer?.__tegulaDemanderRendu?.();
    }
    ud.tegulaEspT = maintenant;
    return cour;
}

/**
 * Taille du point, EN PIXELS, et bornée : uniformes, plancher et noeud `taillePx`.
 * Pose aussi `mat.sizeAttenuation = false`.
 */
function creerLaTailleDuPoint(mat, taille, passe, estOcclusion) {
    // ── Taille du point, EN PIXELS, et bornée ───────────────────────────────
    //
    // ⚠️⚠️ `sizeAttenuation` EST COUPÉE, ET C'EST CE QUI PERMET DE BORNER.
    // Le chemin de la bibliothèque calcule `pointSize × scale / (−z)` APRÈS
    // avoir lu `sizeNode` : impossible d'y intercaler un `clamp`. On fait donc
    // l'atténuation nous-mêmes, et l'on borne le résultat :
    //
    //     pixels = taille × demi-hauteur du canevas × focale / profondeur
    //
    // ⚠️⚠️ LA FOCALE (`1 / tan(champ vertical / 2)`) EST INDISPENSABLE : sans
    // elle le disque ne vaut pas `taille` mètres, il est 2,1 fois trop petit à
    // 50° de champ. Elle est lue dans la projection de la caméra QUI DESSINE
    // (case [1][1]), donc elle suit un changement de champ sans mise à jour.
    //
    // ⚠️ EN PIXELS LOGIQUES : `setupVertexSprite` multiplie ensuite par
    // `screenDPR`. Y mettre des pixels physiques doublerait le point sur un
    // écran à forte densité.
    //
    // ⚠️ ET LES DEUX UNIFORMES SONT ATTACHÉS AU MATÉRIAU, comme pour l'ombrage
    // directionnel : `setPointSize` et le redimensionnement écrivent leur
    // `.value`, aucun graphe n'est reconstruit, aucun pipeline recompilé. Sans
    // eux, chaque mouvement du curseur ferait compiler un pipeline par tuile.
    const uTaille  = uniform(taille);
    const uEchelle = uniform(400);        // demi-hauteur du canevas, en px logiques
    mat.sizeAttenuation = false;
    const plancher = passe?.plancher ?? TAILLE_POINT_MIN_PX;
    // ⚠️⚠️ LE FACTEUR EST UN UNIFORME, PAS UNE CONSTANTE DE CONSTRUCTION : un
    // curseur l'écrit en place. Figé dans le graphe, il ferait recompiler un
    // pipeline à chaque mouvement , exactement le défaut mesuré à 76 ms sur le
    // cadran de l'ombrage.
    const uFacteur = uniform(passe?.facteurTaille ?? 1.0);
    // ⚠️ LA CARTE D'OCCLUSION A SON PROPRE PLANCHER, EN UNIFORME : elle est
    // rendue dans une cible réduite, et le module y recale l'échelle ET le
    // plancher à chaque capture (voir `TegulaOcclusion._calerPoints`). Un plancher
    // constant y vaudrait deux à quatre fois le disque affiché, et chaque
    // occultant y grossirait d'autant , les ouvertures se refermeraient.
    const uPlancher = estOcclusion ? uniform(1.0) : null;
    // La taille par tuile , voir l'encadré au-dessus de `TAILLE_PAR_TUILE`.
    // `uParTuile` vaut 0 quand une taille est imposée à la main (sonde, console)
    // ou quand l'ancienne règle est demandée : on retombe alors sur `uTaille`.
    const uRapport  = uniform(1.5);
    const uParTuile = uniform(TAILLE_PAR_TUILE ? 1 : 0);
    const uEspObjet = uniform(0).onObjectUpdate(espacementObjet);
    const tuileActive = uEspObjet.mul(uParTuile).greaterThan(0);
    const tailleEff = select(tuileActive, uEspObjet.mul(uRapport), uTaille);
    const focale = cameraProjectionMatrix.element(1).element(1);
    const taillePx = clamp(
        tailleEff.mul(uFacteur).mul(uEchelle).mul(focale).div(positionView.z.negate().max(0.0001)),
        uPlancher || plancher, TAILLE_POINT_MAX_PX,
    );
    return { uTaille, uEchelle, uFacteur, uRapport, uParTuile, uPlancher,
             tuileActive, tailleEff, taillePx };
}

/** Couleur du point, assombrie par le Lambert factice (identique au GLSL). */
function creerLaCouleurOmbree(avecCouleur) {
    // ── Couleur du point ────────────────────────────────────────────────────
    //
    // ⚠️ LE TYPE N'EST PAS FORCÉ. Un `COLOR_0` vaut `vec3` ou `vec4` selon le
    // producteur ; l'imposer ferait échouer la compilation sur l'autre cas. Le
    // `.xyz` est valide sur les deux.
    const couleur = avecCouleur ? vec3(attribute(ATTR_COULEUR).xyz) : vec3(1.0, 1.0, 1.0);

    // ── Lambert factice, porté à l'identique du GLSL ────────────────────────
    //
    //     vFakeNormal = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));
    //     diffuseColor.rgb *= (0.70 + max(dot(vFakeNormal, L), 0.0) * 0.30);
    //
    // ⚠️ `modelViewMatrix[2].xyz` EST l'image de (0,0,1) par la partie linéaire
    // de la matrice modèle-vue. Après normalisation, elle égale
    // `normalize(normalMatrix · (0,0,1))` tant que la transformation ne porte
    // pas d'échelle NON UNIFORME , la matrice normale n'étant alors que la
    // rotation à un facteur près. C'est notre cas : le socle de calage applique
    // une échelle scalaire, et l'ENU une rotation. Le jour où une échelle
    // anisotrope apparaîtrait, l'ombrage dériverait sans rien signaler.
    //
    // ⚠️ ET CE TERME N'EST PAS DÉCORATIF : il vaut 0,70 à 1,00. L'omettre
    // rendrait les nuages jusqu'à 43 % plus clairs sous WebGPU que sous WebGL,
    // alors que les deux moteurs doivent rendre la MÊME image.
    const uDir = uniform(new THREE.Vector3(1, 1, 1).normalize());
    const N = vec3(modelViewMatrix[2].xyz).normalize();
    const lambert = max(dot(N, uDir.normalize()), 0.0);
    const ombree = couleur.mul(float(0.70).add(lambert.mul(0.30)));
    return ombree;
}

/**
 * Le matériau des nuages sous le moteur unifié.
 *
 * ⚠️ UN SEUL PAR RÉGIME, partagé par toutes les tuiles : chaque matériau neuf
 * fait compiler un pipeline.
 *
 * @param {number}  taille      diamètre du point, en unités monde (mètres)
 * @param {object}  renderer    le moteur, pour compenser sa passe de sortie
 * @param {boolean} avecCouleur la géométrie porte-t-elle `instanceColor` ?
 * @param {string}  mode        un régime du cœur (`MODE_POINTS`)
 * @param {object}  [opts]
 * @param {PassePoints} [opts.passe]     passe d'un module, à la place du rendu ordinaire
 * @param {object}      [opts.scalaires] filtre et couleur d'un champ scalaire
 *                                       (`{ visible(), couleur(origine, renderer) }`)
 * @returns {PointsNodeMaterial}
 */
export function creerMateriauPointsTSL(taille = 0.08, renderer = null, avecCouleur = true,
                                       mode = MODE_POINTS.NORMAL, opts = {}) {
    const passe = opts.passe ?? null;
    const estOcclusion = mode === MODE_POINTS.OCCLUSION;

    const mat = new PointsNodeMaterial({
        transparent: !!passe?.transparent,
        depthWrite: !passe?.transparent,
    });

    passe?.configurer(mat);
    const { uTaille, uEchelle, uFacteur, uRapport, uParTuile, uPlancher,
            tuileActive, tailleEff, taillePx } =
        creerLaTailleDuPoint(mat, taille, passe, estOcclusion);
    // ⚠️ UN POINT FILTRÉ (champs scalaires) A UNE TAILLE NULLE : il ne produit
    // aucun fragment, ni couleur ni profondeur, dans toutes les passes qui
    // emploient ce matériau.
    mat.sizeNode = opts.scalaires
        ? select(opts.scalaires.visible(), taillePx, float(0.0))
        : taillePx;
    // `size` n'est plus lu par le rendu, mais il reste la valeur affichable ,
    // les bancs et le panneau la relisent.
    mat.size = taille;
    // ⚠️ PAS `tegulaPoints` : CE NOM EST DÉJÀ PRIS par un marqueur
    // booléen, posé en fin de fabrique. L'écraser par un objet faisait
    // passer la garde `if (u)` de `setPointSize` puis échouer sur
    // `u.uTaille.value` , et comme l'exception tombe dans le chemin de
    // chargement d'une tuile, elle ressortait en « aucune tuile », très
    // loin de sa cause.
    mat.userData.tegulaPointsUniformes = { uTaille, uEchelle, uFacteur, uRapport, uParTuile };

    // ⚠️ PAR NOM, JAMAIS PAR BUFFER : c'est ce qui rend le matériau partageable.
    // ⚠️ `.xyz` ET NON UN TYPE FORCÉ : l'attribut porte QUATRE composantes,
    // la dernière n'étant qu'un remplissage d'alignement , voir
    // `attributInstance`. Forcer `'vec3'` sur un attribut `vec4` fait lire
    // le tampon au mauvais pas, et le nuage part en bruit.
    mat.positionNode = vec3(attribute(ATTR_POSITION).xyz);

    if (estOcclusion) {
        // ⚠️ `outputNode`, COMME LE MATÉRIAU DES MAILLAGES : la valeur sort telle
        // quelle, sans éclairage ni environnement. Disque plein, et l'effacement
        // à zéro de la cible vaut « infiniment loin ».
        mat.outputNode = Fn(() => {
            Discard(uv().sub(vec2(0.5, 0.5)).length().greaterThan(0.5));
            const z = positionView.z.negate().max(0.0);
            return vec4(float(1.0).div(z.add(1.0)), 0.0, 0.0, 1.0);
        })();
        // ⚠️ Sans mélange : la cible n'a pas de canal alpha (voir
        // `layers/ProfondeurOcclusionTSL.js`).
        mat.blending = THREE.NoBlending;
        mat.fog = false;
        mat.lights = false;
        mat.name = 'tegula-occlusion-points';
        mat.userData.tegulaPointsUniformes = { uTaille, uEchelle, uFacteur, uPlancher, uRapport, uParTuile };
        return mat;
    }

    const ombree = creerLaCouleurOmbree(avecCouleur);

    // ⚠️⚠️ LA COULEUR DU NUAGE EST DÉJÀ LINÉAIRE, d'où le troisième argument.
    // `PointsMaterial` porte `toneMapped: false` et échappe donc au rendu tonal
    // sous le moteur classique , mais PAS à `<colorspace_fragment>`, que le
    // shader générique de Three inclut toujours : c'est lui qui encode en sRVB.
    // Sous le moteur unifié, la passe de sortie fait les DEUX ; on ne compense
    // donc que le rendu tonal. Décoder en plus dé-gammerait une seconde fois,
    // ce qui assombrissait le nuage d'un quart , mesuré 124,3 contre 167,6 sur
    // « Arbanats », écart insensible à la taille des points.
    // ── Champ scalaire ──────────────────────────────────────────────────────
    //
    // Quand un champ est affiché, sa couleur remplace celle du point, SANS le
    // Lambert factice et avec une compensation exacte du rendu tonal : la
    // couleur lue doit être celle de la légende. Voir `layers/ScalairesTSL.js`.
    const couleurOrigine = compenserPasseDeSortie(ombree, renderer, true);
    const couleurFinale = opts.scalaires
        ? opts.scalaires.couleur(couleurOrigine, renderer)
        : couleurOrigine;

    mat.userData.tegulaPoints = true;
    if (passe) {
        passe.habiller(mat, { couleur: couleurFinale, tuileActive, tailleEff, uEchelle });
        return mat;
    }

    mat.colorNode = couleurFinale;

    // ── Forme circulaire ────────────────────────────────────────────────────
    //
    // Le GLSL faisait `if (length(gl_PointCoord - 0.5) > 0.5) discard;`. Le
    // pendant exact sur un quad texturé de 0 à 1.
    //
    // ⚠️ `Discard` ET NON UNE OPACITÉ : le matériau est opaque et écrit la
    // profondeur, ce dont l'EDL dépend , elle lit une `DepthTexture`. Une
    // transparence laisserait les coins du quad écrire une profondeur fausse
    // autour de chaque point, et l'ombrage des nuages s'effondrerait.
    //
    // ⚠️⚠️ DANS UN `Fn`, JAMAIS DANS UNE FONCTION FLÉCHÉE APPELÉE TOUT DE
    // SUITE. `Discard` n'écrit pas une valeur, il émet une INSTRUCTION dans le
    // corps du shader en construction : hors d'un `Fn`, il n'y a pas de corps
    // où l'émettre. Écrit ainsi au premier jet, le nuage ne s'affichait pas du
    // tout , écran vide, et AUCUNE erreur en console.
    mat.opacityNode = Fn(() => {
        Discard(uv().sub(vec2(0.5, 0.5)).length().greaterThan(0.5));
        return float(1.0);
    })();
    return mat;
}
