/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ReglagesTuiles.js , régler le moteur de tuiles d'un modèle
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : tout ce qu'on pose sur un `TilesRenderer` neuf avant qu'il charge :
 *  greffons, stratégie de chargement, files de téléchargement, cache, et le
 *  chargeur glTF (Draco, KTX2, Meshopt, métadonnées structurelles).
 *
 *  Chaque réglage est une fonction, appelée dans cet ordre par
 *  `ModelLoader.load()`. Les drapeaux d'essai de l'adresse (`&files=`,
 *  `&retention_min=`, `&ancetres=0`…) sont lus ici.
 *
 *  Dépend de : `3d-tiles-renderer`, `three/examples` (GLTFLoader, Meshopt),
 *  `core/SousSystemes.js`, `core/GreffonsGltf.js`, `core/LoadersManager.js`.
 *
 *  ⚠️ UN CACHE PLEIN REFUSE LES TUILES EN SILENCE, et `minSize` n'est pas un
 *  plancher mais la cible de drainage : voir les commentaires de `poserLeCache`.
 * ==========================================================================*/

import { ImplicitTilingPlugin, GLTFExtensionsPlugin, UpdateOnChangePlugin } from '3d-tiles-renderer/plugins';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import { greffonsGltf } from './GreffonsGltf.js';
import { greffonKTX2Direct } from './LoadersManager.js';
import { libererSousSystemes } from './SousSystemes.js';
import { greffonNoeudsVides } from '../shared/NoeudsVides.js';
import { TegulaOcclusion } from '../tools/Occlusion.js';
import { profilTactile } from '../shared/ReglagesEssai.js';
import { poserMaxJobs, lireMaxJobs, plafonnerLaFile } from '../shared/Utils.js';
import { estUnGlbEntier } from '../shared/TuileUnique.js';

/**
 * Enregistre les greffons du moteur de tuiles : progression des gros GLB,
 * tuilage implicite, extensions glTF, occlusion, mise à jour sur changement.
 *
 * @param {object} v  viewer
 */
export function poserLesPlugins(v) {
    // Nœuds d'un COPC : lus dans le fichier d'origine (core/SourceCopc.js).
    if (v._copc) v.tilesRenderer.plugins.push(v._copc.greffon());

    // ⚠️ UNE TUILE UNIQUE ET LOURDE (GLB PBR conservé tel quel : 20 à 100 Mo) NE
    //    DONNE AUCUNE PROGRESSION : la barre est fondée sur les passes de la file,
    //    donc elle reste figée tout le téléchargement. On compte les octets du
    //    corps de la réponse, uniquement au-delà de 5 Mo (les petites tuiles
    //    d'un modèle massif n'ont pas à payer un flux enveloppé).
    //    Lu par `computeLoadingProgress` (shared/Tileset.js).
    // ⚠️ RÉSERVÉ AUX GLB ENTIERS (tuile unique, `estUnGlbEntier`) : sur un 3D Tiles ordinaire
    //    le chargement est inchangé au bit près, ni greffon ni flux enveloppé.
    if (estUnGlbEntier(v.params)) v.tilesRenderer.plugins.push({
        name: 'TEGULA_PROGRES_OCTETS',
        fetchData(uri, options) {
            return fetch(uri, options).then((res) => {
                const total = Number(res.headers.get('content-length')) || 0;
                if (!res.ok || !res.body || total < 5e6 || res.headers.get('content-encoding')) return res;
                const lecteur = res.body.getReader();
                let recu = 0;
                const flux = new ReadableStream({
                    async pull(c) {
                        const { done, value } = await lecteur.read();
                        if (done) { v._octetsGros = { recu, total, fini: performance.now() }; c.close(); return; }
                        recu += value.length;
                        v._octetsGros = { recu, total };
                        c.enqueue(value);
                    },
                    cancel(raison) { v._octetsGros = null; return lecteur.cancel(raison); },
                });
                return new Response(flux, { status: res.status, statusText: res.statusText, headers: res.headers });
            });
        },
    });
    v.tilesRenderer.plugins.push(new ImplicitTilingPlugin());
    v.tilesRenderer.plugins.push(new GLTFExtensionsPlugin());

    // ⚠️ Un seul nœud sans contenu ni enfant rend invisible un modèle entier.
    v.tilesRenderer.plugins.push(greffonNoeudsVides);

    // Élagage par occlusion, réglage du panneau Réglages : une tuile entièrement
    // cachée derrière ce qui est déjà affiché n'est ni raffinée ni chargée.
    // Voir l'en-tête de `tools/Occlusion.js`.
    libererSousSystemes(v, ['_occlusion']);
    v._occlusion = TegulaOcclusion.creer(v);

    // ⚡ `&majauchangement=1` , SUPPRIMER LE PARCOURS QUAND RIEN N'A CHANGÉ.
    //
    // `UpdateOnChangePlugin` implémente `doTilesNeedUpdate()`, que
    // `TilesRendererBase.update()` consulte AVANT toute passe : quand ni la
    // caméra ni les tuiles n'ont bougé, les quatre parcours récursifs sont
    // entièrement sautés. Au repos, cela ramène nos quatre parcours par
    // seconde à zéro.
    //
    // ⚠️⚠️ ÉTEINT PAR DÉFAUT, ET LA RAISON N'EST PAS LA PRUDENCE : le
    // greffon ne surveille QUE la caméra et l'arrivée de tuiles. Or
    // `errorTarget` est un **champ nu** (`TilesRendererBase.js:577`, ni
    // accesseur ni événement) que nous écrivons à DOUZE endroits, et la
    // régulation le fait justement descendre quand la caméra s'arrête.
    //
    // Sans réveil, le greffon répondrait « rien n'a changé » à l'instant
    // précis où le raffinement doit commencer : le modèle resterait
    // grossier, à l'arrêt, sans erreur ni trace. C'est la signature exacte
    // des pannes que ce projet paie le plus cher.
    //
    // D'où l'accesseur ci-dessous, qui couvre les douze écrivains d'un seul
    // point. Il ne vit QUE dans ce bloc : sans le drapeau, `errorTarget`
    // reste le champ nu d'origine.
    //
    // Le gain attendu est modeste , il porte sur des images où il ne se
    // passe rien , et le vrai levier est le bridage du parcours dans
    // `RenderLoop.js`. C'est un essai, pas un acquis.
    try {
        if (new URLSearchParams(location.search).get('majauchangement') === '1') {
            const tr = v.tilesRenderer;
            let _et = tr.errorTarget;
            Object.defineProperty(tr, 'errorTarget', {
                configurable: true,
                enumerable: true,
                get() { return _et; },
                set(n) {
                    if (n === _et) return;
                    _et = n;
                    // Réveille le greffon : la sélection de niveau change,
                    // donc l'arbre doit être reparcouru même caméra immobile.
                    try { tr.dispatchEvent({ type: 'needs-update' }); } catch (_) {}
                },
            });
            tr.registerPlugin(new UpdateOnChangePlugin());
            console.info('⚙️ parcours de l\'arbre sauté quand rien ne change (majauchangement=1)');
        }
    } catch (_) {}

    // TilesFadePlugin : DÉSACTIVÉ (régression perf, juin 2026).
    // FadeMaterialManager.setFade() bascule material.defines.FEATURE_FADE à chaque
    // début/fin de fondu et force material.needsUpdate = true → recompilation shader
    // SYNCHRONE par matériau. Pendant un déplacement caméra, les tuiles changent de LOD
    // en continu → fondus permanents → recompilations en rafale sur le thread principal
    // → stutter ("accroche") sur tous les modèles, plus sévère sur les gros modèles
    // (blasimon, tours) qui ont davantage de matériaux distincts.
    // TODO : réactiver si une solution sans recompilation shader est trouvée
    // (ex. pré-compiler les deux variantes du matériau à l'avance).
    // v.tilesRenderer.registerPlugin(new TilesFadePlugin({ fadeDuration: 300 }));

    // BatchedTilesPlugin : DÉSACTIVÉ pour les mesh texturés avec atlas.
    // Le plugin crée un WebGLArrayRenderTarget (TEXTURE_2D_ARRAY) pour batcher les tuiles,
    // mais le shader Three.js généré pour le matériau utilise sampler2D (TEXTURE_2D).
    // → "bindTexture: textures can not be used with multiple targets" +
    //   "Mismatch between texture format and sampler type" → 179 erreurs → contexte WebGL cassé
    //   → LOD fins ne se chargent plus.
    // Sans batching : ~20 draw calls pour un modèle LOD2 (4 zones × 5 tuiles) — acceptable.
    // TODO : réactiver quand BatchedTilesPlugin supporte les atlas TEXTURE_2D avec sampler2DArray.
}

/**
 * Règle la stratégie de chargement : fratrie, ancêtres, tuiles hors champ
 * conservées pour leur ombre.
 *
 * @param {object} v  viewer
 */
export function poserLaStrategieDeChargement(v) {
    // Parametres de chargement
    v.tilesRenderer.loadSiblings = false;

    // ⚠️⚠️ `loadSiblings = false` NE FAIT RIEN TANT QUE `loadAncestors` EST
    // VRAI.
    //
    // La bibliothèque teste les deux par un OU : marquer les ancêtres
    // « implicitly enables sibling loading », son propre commentaire le dit
    // (`TilesRendererBase.js`, sa ligne 616). Notre réglage ci-dessus est
    // donc annulé par un défaut que nous ne posions pas.
    //
    // ⚠️ ET LE DÉFAUT AMONT EST INCOHÉRENT AVEC SA PROPRE DOCUMENTATION :
    // le JSDoc annonce `@default false` (ligne 620), le constructeur écrit
    // `this.loadAncestors = true` (ligne 622). C'est le genre d'écart qui
    // fait qu'on croit avoir réglé quelque chose.
    //
    // Conséquence : `usedSet` et le cache retiennent tous les ancêtres et
    // toute la fratrie des tuiles visées, ce qui alimente directement
    // l'éviction et le nombre de bascules de visibilité pendant un geste.
    //
    // ⚠️ ÉTEINT PAR DÉFAUT, PARCE QUE C'EST UN ARBITRAGE, PAS UN GAIN SEC.
    // Ce drapeau existe précisément pour éviter les trous pendant les
    // mouvements rapides : le couper rendra la navigation plus économe et
    // potentiellement plus trouée. Personne ne peut trancher cela par
    // lecture , il faut le voir. `&ancetres=0` permet l'A/B sur le même
    // geste et le même modèle, en relevant `stats.used`, la taille du cache,
    // le nombre d'appels de dessin et la pire image.
    try {
        if (new URLSearchParams(location.search).get('ancetres') === '0') {
            v.tilesRenderer.loadAncestors = false;
            console.info('⚙️ loadAncestors = false , `loadSiblings = false` devient enfin opérant');
        }
    } catch { /* hors navigateur */ }
    // ⚠️ Pas de `stopAtEmptyTiles` ni de `updateMaterials` : ces propriétés
    // n'existent dans AUCUNE version de `3d-tiles-renderer`. Les écrire ne
    // lève rien et ne fait rien, personne ne les lit.
    // ⚠️⚠️ LES TUILES HORS CHAMP DOIVENT RESTER DANS LA SCÈNE POUR PROJETER
    // LEUR OMBRE.
    //
    // Le moteur de tuiles retire de la scène toute tuile hors du champ de la
    // caméra principale. La passe d'ombre ne les voit donc pas : dans une
    // église couverte, dès qu'on regarde à l'horizontale la toiture et la
    // voûte disparaissent, et le soleil traverse le toit. Mesuré sur
    // « Arbanats » : 29,3 % de pixels ombrés dans la nef contre 72,2 %
    // toiture présente.
    //
    // La bibliothèque documente ce cas (`displayActiveTiles`, ticket #79 de
    // 2020 : « support shadows from offscreen tiles »). Elle exige aussi
    // `autoDisableRendererCulling = false` : sans lui, les tuiles hors champ
    // seraient DESSINÉES à l'écran pour rien. Réactivé, Three.js les écarte du
    // rendu principal (test sur le champ de la caméra) mais les garde dans la
    // passe d'ombre (test sur le champ de la LUMIÈRE, vérifié dans
    // `three.webgpu.js`, `_projectObject`).
    //
    // ⚠️ MAILLAGES ET MAQUETTES SEULEMENT : un nuage de points ne projette
    // pas d'ombre, et `PointCloudManager` règle déjà ces deux drapeaux pour
    // lui, pour d'autres raisons (picking en navigation intérieure).
    //
    // `?ombre_hors_champ=0` rétablit le comportement d'avant.
    let horsChamp = v.params?.modelType !== 'pointCloud';
    try { if (new URLSearchParams(location.search).get('ombre_hors_champ') === '0') horsChamp = false; } catch { /* hors navigateur */ }
    v._ombreHorsChamp = horsChamp;
    v.tilesRenderer.displayActiveTiles = horsChamp;
    v.tilesRenderer.autoDisableRendererCulling = !horsChamp;
}

/**
 * Règle les files de téléchargement, d'analyse et de nœuds, et mémorise leurs
 * valeurs nominales pour la levée du voile.
 *
 * @param {object} v  viewer
 */
export function poserLesFiles(v) {
    // Pourquoi 24 / 24 / 12 : les octets arrivent bien plus vite qu'on ne les
    // consomme si peu d'analyses (4) suivent dix-huit téléchargements, alors
    // que les décodeurs KTX2 et Draco reçoivent `min(hardwareConcurrency, 8)`
    // workers (LoadersManager.js). Mesuré en production sur un maillage
    // massif, à octets constants :
    //
    //     files        pose médiane   hors boucle
    //     24,24,12         543 ms        1,6 %     <- retenu
    //     32,32,16      12 381 ms       71,4 %
    //
    // ⚠️⚠️ IL Y A UNE FALAISE, ET ELLE EST ENTRE 24 ET 32 ANALYSES. Au-delà,
    // le décodage et la remontée des textures SATURENT LE FIL PRINCIPAL et le
    // navigateur ne draine même plus le réseau : le débit obtenu tombe des
    // deux tiers. C'est le seul régime où le fil principal domine, et il est
    // entièrement auto-infligé. Ne pas monter ces valeurs « pour voir ».
    //
    // ⚠️ NE JAMAIS COMPARER LES SECONDES ENTRE DEUX PASSES : le débit de la
    // ligne varie fortement d'une minute à l'autre. Seuls les octets se
    // répètent, et la pose ne dépend pas du débit (voir `Chrono::tuilePosee`).
    //
    // Réglable par `&files=<dl>,<parse>,<node>`.
    const _filesDefaut = [24, 24, 12];
    let _files = _filesDefaut;
    try {
        const q = new URLSearchParams(location.search).get('files');
        if (q) {
            const t = q.split(',').map(Number);
            if (t.length === 3 && t.every(n => Number.isFinite(n) && n > 0)) {
                _files = t;
                console.info(`⚙️ files forcées : téléchargement ${t[0]}, analyse ${t[1]}, nœuds ${t[2]}`
                           + ` (défaut ${_filesDefaut.join(', ')})`);
            }
        }
    } catch { /* pas d'URL */ }
    // Un COPC est lu chez un tiers, qui limite les requêtes.
    if (v._copc) plafonnerLaFile(v.tilesRenderer.downloadQueue, v._copc.lecturesSimultanees);
    poserMaxJobs(v.tilesRenderer.downloadQueue, _files[0]);
    poserMaxJobs(v.tilesRenderer.parseQueue, _files[1]);
    poserMaxJobs(v.tilesRenderer.processNodeQueue, _files[2]);

    v._savedQueues = {
        d: lireMaxJobs(v.tilesRenderer.downloadQueue),
        p: lireMaxJobs(v.tilesRenderer.parseQueue),
        n: lireMaxJobs(v.tilesRenderer.processNodeQueue),
    };
}

/**
 * Règle le cache LRU (nombre de tuiles, octets, rétention) d'après la mémoire
 * de l'appareil.
 *
 * @param {object} v  viewer
 */
export function poserLeCache(v) {
    // Cache LRU élargi (défaut librairie : 400 Mo / 8000 tuiles — insuffisant pour
    // un mesh dense en REPLACE, où parent + enfants coexistent pendant la transition).
    // Sans ce réglage, lruCache.add() retourne false en silence une fois plein :
    // requestTileContents() abandonne la requête sans jamais l'enfiler (aucune trace
    // dans les stats download/parse), certaines tuiles perdent alors définitivement
    // la course pour une place tant que la vue reste statique — symptôme : tuiles qui
    // ne raffinent jamais malgré un chargement "complet". Écrasé par
    // _tuneQueuesForPointCloud() pour les nuages de points (budget encore plus large).
    if (v.tilesRenderer.lruCache) {
        // navigator.deviceMemory est plafonné à 8 par Chrome (anti-fingerprinting,
        // voir spec W3C Device Memory) : un palier « >= 16 » ne serait jamais
        // atteint. Un cache trop petit pour le jeu de tuiles de la vue courante
        // fait thrasher le LRU (évictions puis re-téléchargements en boucle),
        // d'où ces plafonds généreux : un poste capable de faire tourner
        // Metashape a largement la RAM pour quelques Go de cache de tuiles.
        const ramGB = navigator.deviceMemory ?? 4;
        let maxTiles, maxBytesGB;
        if      (ramGB >= 8)  { maxTiles = 20000; maxBytesGB = 3.0; }
        else if (ramGB >= 4)  { maxTiles = 14000; maxBytesGB = 1.5; }
        else                  { maxTiles =  8000; maxBytesGB = 0.8; }
        // ⚠️⚠️ PROFIL TÉLÉPHONE. `deviceMemory` vaut 8 sur un Pixel, donc le
        // palier le plus généreux , 3 Go de tuiles DÉCLARÉES, soit environ le
        // double en mémoire réelle , alors que l'onglet de Chrome Android est
        // tué bien avant. `deviceMemory` mesure la RAM de l'appareil, jamais ce
        // que le système laisse à UN onglet. `&mobile=0` rétablit le palier
        // de bureau.
        if (profilTactile()) {
            maxTiles = 5000; maxBytesGB = 0.6;
        }
        v.tilesRenderer.lruCache.maxSize = maxTiles;
        v.tilesRenderer.lruCache.maxBytesSize = maxBytesGB * 1024 * 1024 * 1024;

        // ── `minSize` : le plancher de rétention EN NOMBRE de tuiles ──────
        //
        // ⚠️⚠️ `minSize` N'EST PAS UN PLANCHER DE RÉTENTION, c'est la CIBLE DE
        // DRAINAGE : `LRUCache.unloadUnusedContent` se déclenche dès que
        // `itemList.length > minSize`, TRIE toute la liste, détruit au moins
        // 300 tuiles par passe et ramène le cache à cette valeur. C'est donc
        // le plafond effectif : laissé au défaut de la bibliothèque (6 000)
        // pendant qu'on accorde 20 000 tuiles et 3 Go, il fait tourner le
        // cache en rond sur les gros nuages (re-demandes, réseau actif à
        // l'arrêt, cadence effondrée).
        //
        // Il vaut 75 % de `maxSize`. ⚠️ On garde un écart avec `maxSize`, il
        // n'est pas décoratif : si la cible de drainage rejoignait le seuil de
        // refus, le cache refuserait des ajouts avant d'avoir fini d'évincer,
        // et un refus est SILENCIEUX. 75 % laisse 5 000 tuiles d'hystérésis.
        //
        // ⚠️ Un maillage de moins de 6 000 tuiles n'est jamais concerné :
        // `minSize` n'y évince rien, c'est `minBytesSize` qui borne.
        // `minBytesSize` reste le garde-fou de MÉMOIRE, grandeur qui a un sens
        // sur la machine là où un nombre de tuiles ne dit rien de leur poids.
        //
        // `&retention_min=<n>` force une valeur, `&retention_min=0` rend le
        // défaut de la bibliothèque, pour l'A/B.
        let _minTuiles = Math.round(maxTiles * 0.75);
        try {
            const q = new URLSearchParams(location.search).get('retention_min');
            const n = Number(q);
            if (q !== null && Number.isFinite(n)) _minTuiles = n;
        } catch { /* hors navigateur */ }
        if (_minTuiles > 0) v.tilesRenderer.lruCache.minSize = _minTuiles;
        // ⚠️⚠️ `minBytesSize` EST LE VRAI BUDGET DE RÉTENTION, pas `maxBytesSize`.
        //
        // `LRUCache.unloadUnusedContent` déclenche sur
        // `cachedBytes > minBytesSize` et draine VERS cette valeur ;
        // `maxBytesSize` ne gouverne que `isFull()`, donc le refus d'ajout.
        // Sans `minBytesSize`, le défaut de la bibliothèque (0,3 Go) ferait
        // la loi : des tuiles encore utiles seraient détruites, puis
        // retéléchargées au retour de la caméra.
        //
        // ⚠️ `minSize` (nombre de tuiles) et `minBytesSize` (octets) sont deux
        // gardes distincts : un cache saturé refuse les ajouts EN SILENCE
        // (`lruCache.add()`), et `compterLesRefus` est là pour le dire.
        //
        // `&retention=0` revient au défaut de la bibliothèque, pour l'A/B.
        let _retention = true;
        try { _retention = new URLSearchParams(location.search).get('retention') !== '0'; }
        catch { /* hors navigateur */ }
        if (_retention) {
            v.tilesRenderer.lruCache.minBytesSize = 0.75 * maxBytesGB * 1024 * 1024 * 1024;
        }
        // ⚠️⚠️ `&budget_mo=<n>` FORCE LA CIBLE DE DRAINAGE EN OCTETS.
        //
        // C'est la SEULE grandeur qui ait un sens sur la machine : un nombre
        // de tuiles ne dit rien de leur poids (62 ko pour un nuage, 290 ko
        // pour un maillage texturé). `octetsDeLaTuile` compte un nuage sous
        // WebGPU une seule fois ; un seuil en octets vaut donc davantage de
        // mémoire réelle que sur un comptage gonflé, et ce drapeau sert à
        // retrouver le seuil juste par la mesure.
        try {
            const q = new URLSearchParams(location.search).get('budget_mo');
            const n = Number(q);
            if (q !== null && Number.isFinite(n) && n > 0) {
                v.tilesRenderer.lruCache.minBytesSize = n * 1024 * 1024;
            }
        } catch { /* hors navigateur */ }
        console.info(`Mesh : LRU cache élargi -> ${maxTiles} tiles / ${maxBytesGB * 1024} Mo (RAM détectée : ${ramGB} Go)`);
    }
}

/**
 * Crée le chargeur glTF du viewer (Draco, KTX2, Meshopt, métadonnées
 * structurelles) et l'enregistre pour les fichiers `.glb` et `.gltf`.
 * `Tegula3D.destroy()` en coupe les fermetures.
 *
 * @param {object} v  viewer
 */
export function brancherLeChargeurGltf(v) {
    // GLTF handler
    const gltfHot = new GLTFLoader(v.tilesRenderer.manager)
        .setDRACOLoader(v.dracoLoader)
        .setKTX2Loader(v.ktx2Loader)
        .setMeshoptDecoder(MeshoptDecoder);

    // Greffons des modules (métadonnées structurelles d'une maquette BIM :
    // modules/bim.js), chacun sans effet sur les tuiles qui n'en portent pas.
    for (const fabrique of greffonsGltf()) gltfHot.register(fabrique);

    // Textures KTX2 embarquées passées directement au transcodeur, sans
    // Blob ni URL objet ni fetch. Voir `greffonKTX2Direct`.
    gltfHot.register(greffonKTX2Direct(v.ktx2Loader));

    // Gardé pour que `Tegula3D.destroy()` puisse couper ses fermetures.
    v._gltfHot = gltfHot;
    // Les regex sont gardees : `removeHandler` compare par IDENTITE.
    v._gltfRegex = [/\.glb$/i, /\.gltf$/i];
    v.tilesRenderer.manager.addHandler(v._gltfRegex[0], gltfHot);
    v.tilesRenderer.manager.addHandler(v._gltfRegex[1], gltfHot);
}

/**
 * Libère le moteur de tuiles d'un modèle : tuiles, géométries et textures.
 *
 * ⚠️ `TilesRenderer.dispose()` appelle d'abord le `dispose()` de chaque
 * greffon, et ceux que `poserLesGreffons` ajoute par `plugins.push` n'ont
 * jamais reçu `init()` : leur champ `tiles` est nul, et le premier
 * (`ImplicitTilingPlugin` ou `GLTFExtensionsPlugin`) lève sur
 * `this.tiles.manager`. L'exception interrompait la libération AVANT les tuiles,
 * qui restaient sur la carte graphique. On retire donc ces greffons sans les
 * appeler : ils n'ont rien posé sur le moteur (leurs chargeurs sont libérés par
 * `Tegula3D`).
 *
 * @param {object|null} tr  le `TilesRenderer` du modèle
 */
export function libererLesTuiles(tr) {
    if (!tr) return;
    tr.plugins = tr.plugins.filter((p) => !('tiles' in p) || p.tiles != null);
    tr.dispose();
    couperLesLiensVersLeViewer(tr);
}

/**
 * Retire d'un moteur de tuiles libéré tout ce qui le relie encore au viewer.
 *
 * ⚠️ UN MOTEUR DE TUILES LIBÉRÉ PEUT SURVIVRE À LA PAGE ENTIÈRE. 3d-tiles-renderer
 * pose sur chaque tuile un accesseur `cached` (compatibilité) dont la fermeture
 * garde le moteur qui l'a créé ; V8 conserve cette forme d'objet pour toute la
 * page, donc le premier moteur de tuiles reste vivant. Nos remplacements de
 * méthodes (`setTileVisible`, `disposeTile` : `core/Visibilite.js`), nos
 * écouteurs et nos greffons capturent le viewer : ils le retenaient avec lui,
 * scène et gestionnaires compris (mesuré par instantané de tas).
 *
 * On retire les propriétés propres qui sont des fonctions (les méthodes de la
 * bibliothèque vivent sur le prototype et restent), les écouteurs et les
 * greffons. Le moteur est déjà libéré : rien ne s'en servira plus.
 *
 * @param {object} tr  moteur de tuiles libéré
 */
function couperLesLiensVersLeViewer(tr) {
    for (const cle of Object.keys(tr)) {
        if (typeof tr[cle] === 'function') {
            try { delete tr[cle]; } catch (_) { /* propriété non configurable */ }
        }
    }
    tr._listeners = undefined;
    tr.plugins = [];
}
