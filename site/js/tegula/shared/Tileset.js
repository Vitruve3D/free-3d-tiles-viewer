/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Tileset.js , boîtes, recentrage, profondeur et progression de chargement d'un tileset
 * ============================================================================
 *
 * Rôle : taille et boîte englobante du modèle (`boiteDuModele`, avec ses deux voies), boîte de la
 * tuile racine, recentrage de la caméra, lecture des JSON de tileset par le gestionnaire de chargement,
 * profondeur maximale d'un arbre, progression de chargement monotone.
 *
 * Dépendances : Three.js.
 * ⚠️ `getModelSize` rend `connu: false` tant que la boîte est vide : ne pas confondre ce repli avec un
 * vrai petit objet. ⚠️ `boiteDuModele` a deux usages, `cadrage` (géométrie réelle) et `enveloppe`
 * (volumes des tuiles) : les volumes des tuiles ne servent pas à cadrer la caméra.
 *
 * ==========================================================================*/

import * as THREE from 'three';
import { estUnGlbEntier } from './TuileUnique.js';

/**
 * Retourne la taille, le centre et la dimension max de la bounding box d'un TilesRenderer.
 * @param {object} tilesRenderer
 * @returns {{ size: THREE.Vector3, center: THREE.Vector3, maxSize: number }}
 */
export function getModelSize(tilesRenderer) {
    const box = boiteDuModele(tilesRenderer.group, tilesRenderer);

    if (box.isEmpty()) {
        // ⚠️ `connu: false` , « on ne sait pas », et non « le modele fait 1 m ».
        //
        // Ce repli est indistinguable d'un vrai petit objet, et cela a deja coute
        // deux fois : le placement de camera de « Blasimon », et le calibrage du SSE qui demarrait sur `maxSize=1.0 m`
        // pendant une seconde et demie avant de se corriger a 75,41 m.
        //
        // L'appelant peut desormais ATTENDRE au lieu de decider sur une valeur
        // inventee. Les anciens champs sont conserves : personne n'est oblige de
        // lire `connu`, et rien ne casse.
        return {
            size: new THREE.Vector3(1, 1, 1),
            center: new THREE.Vector3(0, 0, 0),
            maxSize: 1,
            connu: false,
        };
    }

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const maxSize = Math.max(size.x, size.y, size.z);
    return { size, center, maxSize, connu: true };
}

/**
 * Boite de la geometrie de la tuile RACINE seule, ou :
 *   - `null`      la racine porte du contenu qui n'est pas encore charge : il faut attendre ;
 *   - `undefined` la racine n'a pas de contenu : aucune mesure stable, on retombe sur le groupe.
 *
 * Pourquoi : le recentrage d'un modele local/none se fait UNE fois, a la premiere boite
 * non vide. Mesuree sur le groupe entier, cette boite depend des tuiles qui sont deja
 * arrivees a cet instant (racine seule, ou des tuiles fines d'un seul cote), donc le
 * decalage du groupe changeait d'un chargement a l'autre : modele mal centre et POI
 * (poses dans la scene, hors du groupe) decales. La racine, elle, est toujours la meme.
 */
export function boiteDeLaRacine(tilesRenderer) {
    const racine = tilesRenderer?.root;
    if (!racine) return undefined;
    const aContenu = !!(racine.content?.uri || racine.contentUri || racine.content);
    if (!aContenu) return undefined;
    const scene = racine.engineData?.scene;
    if (!scene) return null;
    const groupe = tilesRenderer.group;
    groupe?.updateMatrixWorld(true);
    // La scene de la racine n'est dans le groupe que tant qu'elle est affichee : detachee,
    // sa matrice monde n'inclut pas celle du groupe (annulation du transform racine), et
    // la boite sortait decalee de ce transform un chargement sur deux.
    const b = new THREE.Box3().setFromObject(scene);
    if (groupe && !scene.parent && !b.isEmpty()) b.applyMatrix4(groupe.matrixWorld);
    return b.isEmpty() ? undefined : b;
}

export function centerOnRealMesh(tilesRenderer, camera, controls) {
    const group = tilesRenderer.group;
    const mode = tilesRenderer.georefMode || tilesRenderer?.userData?.georefMode || "none";
    const boiteRacine = mode === "global" ? undefined : boiteDeLaRacine(tilesRenderer);
    const box = (boiteRacine && !boiteRacine.isEmpty()) ? boiteRacine : boiteDuModele(group, tilesRenderer);
    if (box.isEmpty()) return false;

    const centerWorld = new THREE.Vector3();
    const sizeVec = new THREE.Vector3();
    box.getCenter(centerWorld);
    box.getSize(sizeVec);
    const diag = sizeVec.length();

    if (mode === "global") {
        camera.position.copy(centerWorld).add(new THREE.Vector3(0, 0, diag * 2));
        camera.lookAt(centerWorld);
        if (controls) { controls.target.copy(centerWorld); controls.update(); }
        return true;
    }

    const center = new THREE.Vector3();
    box.getCenter(center);
    group.position.sub(center);
    group.updateMatrixWorld(true);
    camera.position.set(0, 0, diag * 2);
    camera.lookAt(0, 0, 0);
    if (controls) { controls.target.set(0, 0, 0); controls.update(); }
    return true;
}

// ──────────────────────────────────────────────────────────────────────────────
// Profondeur max d'un tileset 3D Tiles
// ──────────────────────────────────────────────────────────────────────────────

function _getImplicitExt(tile) {
    const ext = tile?.extensions || {};
    return ext['3DTILES_implicit_tiling'] || ext['3dtiles_implicit_tiling'] || null;
}

function _isTilesetJsonUri(uri) {
    return typeof uri === 'string' && /\.json(\?|#|$)/i.test(uri);
}

function _absUrl(baseUrl, relative) {
    if (!relative) return baseUrl;
    if (/^(https?:)?\/\//i.test(relative) || /^data:/i.test(relative)) return relative;
    const cleanBase = String(baseUrl).replace(/[#?].*$/, '');
    const baseDir = cleanBase.slice(0, cleanBase.lastIndexOf('/') + 1);
    if (relative.startsWith('/')) return baseDir + relative.replace(/^\/+/, '');
    try { return new URL(relative, baseDir).href; }
    catch { return baseDir + relative; }
}

export function loadJSONWithManager(manager, url) {
    return new Promise((resolve, reject) => {
        const loader = new THREE.FileLoader(manager);
        loader.setResponseType('json');
        loader.load(
            url,
            data => resolve(typeof data === 'string' ? JSON.parse(data) : data),
            undefined,
            err => reject(err || new Error('loadJSON failed: ' + url))
        );
    });
}

async function _depthFromTileJsonWithMgr(tile, manager, baseUrl, visited, depth = 0) {
    let max = depth;
    const it = _getImplicitExt(tile);
    if (it && Number.isFinite(it.maximumLevel)) max = Math.max(max, depth + it.maximumLevel);

    // Sous-tilesets externes (content.uri → .json) et enfants inline explorés
    // EN PARALLÈLE (Promise.all), pas séquentiellement : un tileset "split"
    // (tileset_writer.py, pipeline_topdown) peut référencer plusieurs dizaines
    // de fichiers subtiles/<id>/tileset.json en tant que tuiles frères — les
    // attendre un par un ici bloque le modèle entier derrière N allers-retours
    // réseau séquentiels avant même le premier rendu (mesuré : plusieurs
    // dizaines de secondes sur "moulin-low", ). Les tilesets Mago
    // (plats, jamais splittés) n'étaient jamais concernés, d'où le bug
    // invisible jusqu'ici. Le Set `visited` reste sûr en parallèle : l'ajout
    // (has/add) est synchrone, avant tout await, donc pas de double-fetch
    // même en lançant plusieurs branches simultanément.
    const contents = [];
    if (tile?.content) contents.push(tile.content);
    if (Array.isArray(tile?.contents)) contents.push(...tile.contents);

    const contentPromises = [];
    for (const c of contents) {
        const uri = c?.uri || c?.url || c?.href;
        if (!uri) continue;
        if (_isTilesetJsonUri(uri)) {
            const childAbs = _absUrl(baseUrl, uri);
            if (!visited.has(childAbs)) {
                visited.add(childAbs);
                contentPromises.push(computeMaxDepthFromTilesetWithManager(manager, childAbs, visited, depth + 1));
            }
        }
    }

    const kids = tile?.children || [];
    const kidPromises = kids.map(ch => _depthFromTileJsonWithMgr(ch, manager, baseUrl, visited, depth + 1));

    // allSettled et NON Promise.all : un tileset "split"
    // (tileset_writer.py) référence des centaines de sous-tilesets externes
    // (mesuré : 471 pour "moulin high"). Avec Promise.all, UN SEUL échec parmi
    // eux — coupure réseau, 302 vers la landing page si la session a expiré,
    // timeout — rejetait tout le calcul et faisait retomber l'appelant sur son
    // repli, en jetant la profondeur déjà découverte par les centaines de
    // branches qui avaient abouti. On retient désormais le maximum des branches
    // résolues : une profondeur légèrement sous-estimée reste très supérieure à
    // un repli aveugle, et le cas nominal est strictement inchangé.
    const results = await Promise.allSettled([...contentPromises, ...kidPromises]);
    for (const r of results) {
        if (r.status === 'fulfilled' && Number.isFinite(r.value)) max = Math.max(max, r.value);
    }
    return max;
}

export async function computeMaxDepthFromTilesetWithManager(manager, tilesetUrl, visited = new Set(), depthBase = 0) {
    const json = await loadJSONWithManager(manager, tilesetUrl);
    const root = json.root || json.tile || json;
    return _depthFromTileJsonWithMgr(root, manager, tilesetUrl, visited, depthBase);
}

/**
 * Progression de chargement monotone (jamais décroissante).
 *
 * Formule géométrique : chaque batch LOD parcourt la moitié du chemin restant.
 *   batch 0 : 0 → 50%     (base = 0,   contribution = lp/2)
 *   batch 1 : 50 → 75%    (base = 1/2, contribution = lp/4)
 *   batch 2 : 75 → 87.5%  (base = 3/4, contribution = lp/8)
 *   …
 * La valeur approche 100% asymptotiquement ; elle est forcée à 1.0 juste avant
 * la transition dans hideLogoWhenReady (_finalFramePending).
 *
 * Guard : on retourne 0 tant que tilesRenderer.group.visible = false (file vide
 * initiale, loadProgress = 1 avant toute demande de tuile).
 *
 * Dépendances sur le viewer (réinitialisées dans load()) :
 *   v._loadProgressHigh  — watermark, réinitialisé à 0 dans load()
 *   v._tilesLoadEndCount — nombre d'événements tiles-load-end reçus
 *
 * @param {object} v — instance Tegula3D
 * @returns {number} 0.0 → 1.0, jamais décroissant pendant le chargement
 */
export function computeLoadingProgress(v) {
    if (!v?.tilesRenderer) return 0;

    // File vide initiale (group pas encore visible) → loadProgress=1 sans tuile réelle
    if (!v.tilesRenderer.group?.visible) return 0;

    // Le point de référence est capturé par LoaderScreen.updateRealisticMessage()
    // au moment exact où "Chargement du modèle" devient visible (t=600ms).
    // Avant ce point, on retourne 0 pour ne pas pré-remplir la barre.
    if (v._loadProgressBase == null) return 0;

    const lp = v.tilesRenderer.loadProgress ?? 0;
    const completedPasses = v._tilesLoadEndCount || 0;

    // Passes relatives : on ne compte que celles écoulées depuis le début de la phase 2
    const relPasses = Math.max(0, completedPasses - v._loadProgressBase);

    // Pour le premier batch relatif, on rebase lp sur [baseLp, 1] → [0, 1]
    // afin que la barre parte toujours de 0% quelle que soit l'avancée en cours.
    let effectiveLp;
    if (relPasses === 0) {
        const baseLp = v._loadProgressBaseLp ?? 0;
        const remaining = 1 - baseLp;
        effectiveLp = remaining > 0.01
            ? Math.max(0, (lp - baseLp) / remaining)
            : lp;
    } else {
        effectiveLp = lp;
    }

    // Formule géométrique : chaque batch relatif parcourt la moitié du chemin restant
    //   relPasses 0 : 0 → 50%    relPasses 1 : 50 → 75%    relPasses 2 : 75 → 87.5%  …
    const base = 1 - Math.pow(0.5, relPasses);
    const raw = base + effectiveLp * (1 - base) * 0.5;

    // ⚠️ UN GLB ENTIER (tuile unique et lourde, `estUnGlbEntier`) : la formule par passes ne
    //    dit rien , elle saute à 75 % dès le tileset reçu puis stagne pendant tout
    //    le téléchargement. Phases honnêtes : 0-10 % le tileset, 10-85 % les OCTETS
    //    de la tuile, 85-95 % le décodage (asymptotique). Réservé à ce
    //    cas : les 3D Tiles ordinaires gardent la formule d'origine.
    let brut = raw;
    if (estUnGlbEntier(v.params)) {
        const g = v._octetsGros;
        if (!g) brut = Math.min(raw, 0.1);
        else if (!g.fini) brut = 0.1 + 0.75 * Math.min(1, g.recu / g.total);
        else brut = 0.85 + 0.1 * (1 - Math.pow(0.5, (performance.now() - g.fini) / 2000));
    }

    v._loadProgressHigh = Math.max(v._loadProgressHigh || 0, brut);
    return v._loadProgressHigh;
}

/**
 * Boîte englobante du modèle, en espace monde.
 *
 * ⚠️⚠️ **POURQUOI UNE FONCTION PLUTÔT QUE NEUF `Box3().setFromObject(group)`.**
 *
 * Ce calcul était écrit **neuf fois**, à l'identique , `getModelSize`,
 * `centerOnRealMesh`, `ModelLoader` (×2), `LightsManager`, `CalageManager`,
 * `Recenter`, plus trois sites d'une barre d'échelle depuis **supprimée** (voir
 * plus bas). Tous lisent le **graphe de la scène**, donc le `matrixWorld` de
 * chaque objet.
 *
 * Or un greffon a le droit de changer la représentation des tuiles. C'est même
 * le propre des greffons d'optimisation : `BatchedTilesPlugin` fusionne les
 * tuiles en un seul objet **dont le `matrixWorld` est la matrice de la caméra**,
 * la géométrie étant stockée relativement à elle (rendu relatif à la caméra,
 * la technique de Cesium pour la précision du `float32` en ECEF).
 *
 * Résultat, constaté : la boîte se pose **autour de la caméra**, et
 * le modèle sort du cadre , « à l'affichage le modèle n'est pas visible ».
 *
 * ### Les deux voies, et ce qu'elles mesurent
 *
 * | voie | ce qu'elle mesure | tient face à un greffon ? |
 * |---|---|---|
 * | `setFromObject` | la géométrie **réellement chargée** | **non** |
 * | volumes des tuiles | l'emprise **déclarée** des tuiles chargées | **oui** |
 *
 * ⚠️ **CE N'EST PAS LA MÊME GRANDEUR**, et c'est pourquoi la bascule se juge au
 * lieu de se décréter. Un volume déclaré est toujours un peu plus large que la
 * géométrie qu'il contient , beaucoup plus large sur une tuile grossière. Les
 * conséquences ne sont pas les mêmes partout : conservateur et sans gravité pour
 * les plans de coupe ou le tronc d'ombre, mais capable de déplacer le centre pour
 * `centerOnRealMesh`.
 *
 * ⚠️ **ET SURTOUT PAS `getBoundingSphere()` DE LA BIBLIOTHÈQUE**, qui rend le
 * volume de la **racine du tileset**, donc l'emprise totale du modèle , y compris
 * ce qui n'est pas chargé. Huit des neuf appelants veulent l'étendue de ce qui
 * est là, pas de ce qui existe.
 *
 * ### ⚠️⚠️ DEUX USAGES, ET LA VOIE PAR LES TUILES NE VAUT QUE POUR L'UN
 *
 * Essayé d'abord sur les sept sites à la fois. Résultat immédiat :
 * *« le modèle réapparaît dans le frustum mais pas correctement calé »*. C'est la
 * réserve ci-dessus, constatée , un volume déclaré **majore** la géométrie, et
 * une tuile grossière la majore beaucoup. Le centre et la taille changent, donc
 * le cadrage part de travers.
 *
 * | `usage` | appelants | voie |
 * |---|---|---|
 * | **`cadrage`** (défaut) | `getModelSize`, `centerOnRealMesh`, `Recenter` | **toujours** le graphe de la scène |
 * | **`enveloppe`** | plans de coupe, tronc d'ombre, borne de distance du calage, garde « quelque chose est-il arrivé » | les tuiles si `&bbox=tuiles` |
 *
 * La distinction n'est pas de commodité : **cadrer demande le centre exact de ce
 * qu'on voit**, alors qu'une enveloppe n'a qu'à contenir. Majorer est sans
 * conséquence pour un plan de coupe ou un tronc d'ombre , au pire un peu de
 * marge , et fatal pour un cadrage.
 *
 * ⚠️ **CONSÉQUENCE À ASSUMER** : sous un greffon qui change la représentation des
 * tuiles, les trois sites de cadrage se trompent encore. Les corriger demande une
 * autre source pour « le centre de la géométrie affichée », que ni le graphe ni
 * les volumes déclarés ne donnent. Le problème est **posé, pas résolu**.
 *
 * `&bbox=tuiles` bascule les quatre sites d'enveloppe. Par défaut, le
 * comportement est **inchangé partout** : un seul point de vérité, sans
 * changement de sens, est déjà un gain.
 *
 * ⚠️ **LA RÉSERVE SUR LA BARRE D'ÉCHELLE EST SANS OBJET** :
 * il n'existe plus de barre d'échelle (historique : `git show 5499de8`). Le jour où une barre d'échelle reviendra, elle devra recevoir le
 * `tilesRenderer` et passer par ici.
 *
 * @param {THREE.Object3D} objet          le groupe, ou la racine à mesurer
 * @param {object|null}    tilesRenderer  requis pour la voie par les tuiles
 * @returns {THREE.Box3}
 */
export function boiteDuModele(objet, tilesRenderer = null, usage = 'cadrage') {
    if (usage === 'enveloppe' && _voieBoite() === 'tuiles' && tilesRenderer) {
        const b = _boiteDesTuiles(tilesRenderer);
        if (b && !b.isEmpty()) return b;
        // Repli délibéré : mieux vaut l'ancienne mesure qu'une boîte vide, qui
        // ferait retomber `getModelSize` sur son mètre par défaut , exactement
        // le défaut « Blasimon » corrigé la veille.
    }
    const b = new THREE.Box3().setFromObject(objet);
    if (!b.isEmpty()) return b;

    // ⚠️⚠️ REPLI AUTOMATIQUE QUAND LE GRAPHE NE CONTIENT RIEN.
    //
    // Il se déclenche sur le SYMPTÔME , une boîte vide , et non sur un
    // interrupteur. C'est ce qui le rend sûr : dans le cas courant le graphe
    // porte les tuiles, la boîte n'est pas vide, et **rien ne change**.
    //
    // Le cas qui l'appelle : `BatchedTilesPlugin` fusionne les tuiles en un seul
    // objet, et nous le rattachons à la racine de la scène pour neutraliser son
    // double `premultiply( matrixWorld )`. Le groupe des tuiles se retrouve alors
    // **vide**, et tout ce qui le mesure mesure zéro :
    // tronc d'ombre dégénéré donc modèle entièrement noir, et `getModelSize`
    // retombé sur son mètre par défaut donc caméra beaucoup trop loin.
    //
    // ⚠️ Il vaut aussi pour l'usage `cadrage`, contrairement à la voie choisie
    // par `&bbox=tuiles`. La raison est que ce n'est plus un arbitrage entre deux
    // grandeurs : quand le graphe est vide, les volumes de tuiles ne sont pas une
    // approximation, ils sont la **seule** mesure disponible. Une majoration vaut
    // mieux qu'un mètre par défaut.
    if (tilesRenderer) {
        const t = _boiteDesTuiles(tilesRenderer);
        if (t && !t.isEmpty()) return t;
    }
    return b;
}

let _voieBoiteCache;

function _voieBoite() {
    if (_voieBoiteCache === undefined) {
        try {
            _voieBoiteCache = new URLSearchParams(location.search).get('bbox') === 'tuiles'
                ? 'tuiles' : 'scene';
        } catch { _voieBoiteCache = 'scene'; }
        if (_voieBoiteCache === 'tuiles') {
            console.info('⚙️ boite du modele : voie par les VOLUMES DE TUILES (bbox=tuiles)');
        }
    }
    return _voieBoiteCache;
}

const _bdmBox    = new THREE.Box3();

/**
 * Union des volumes englobants des tuiles VISIBLES, en espace monde.
 *
 * Lit des **métadonnées de tuile**, jamais un objet de la scène : c'est ce qui la
 * rend insensible à tout greffon. La transformation du groupe est appliquée à la
 * main, puisqu'on ne passe par aucun `matrixWorld` d'enfant.
 *
 * ⚠️ `visibleTiles` et non `activeTiles` : les actives comprennent les tuiles
 * grossières tenues en attente pendant qu'un enfant charge, dont l'emprise est
 * bien plus large que ce qui s'affiche.
 */
function _boiteDesTuiles(tilesRenderer) {
    const groupe = tilesRenderer?.group;
    const tuiles = tilesRenderer?.visibleTiles;
    if (!groupe || !tuiles || tuiles.size === 0) return null;

    const m = groupe.matrixWorld;
    const total = new THREE.Box3();

    for (const tuile of tuiles) {
        // ⚠️⚠️ `tile.engineData.boundingVolume`, ET SURTOUT PAS
        // `tile.boundingVolume`.
        //
        // Le second est le **JSON brut** du `tileset.json` : `box` y est un
        // tableau de douze nombres, `sphere` un tableau de QUATRE , pas un
        // `THREE.Sphere` , et `region` des radians absolus. Et surtout, ces
        // valeurs sont exprimées dans le repère PROPRE de la tuile.
        //
        // La bibliothèque construit, elle, un `TileBoundingVolume` en appliquant
        // la transformation accumulée de la tuile , `setObbData( data, transform )`
        // et `setSphereData( ..., transform )` , et le range dans `engineData`.
        // `getAABB` rend donc une boîte dans le repère de la RACINE du tileset,
        // qu'il suffit de passer en monde par la matrice du groupe.
        //
        // Première version fausse : elle lisait le JSON brut et
        // n'appliquait que la matrice du groupe. Chaque volume se retrouvait dans
        // le mauvais repère, la boîte totale n'avait aucun sens, et le modèle
        // sortait du cadre , « je ne vois pas le modèle à la fin du chargement,
        // ni en appuyant sur h ».
        const bv = tuile?.engineData?.boundingVolume;
        if (!bv?.getAABB) continue;

        bv.getAABB(_bdmBox);
        if (_bdmBox.isEmpty()) continue;
        _bdmBox.applyMatrix4(m);
        total.union(_bdmBox);
    }
    return total.isEmpty() ? null : total;
}
