/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  FilesTuiles.js , files de chargement, cache de tuiles et comptage mémoire
 * ============================================================================
 *
 * Rôle : lire et poser les plafonds de travaux des files de la bibliothèque de tuiles, compter les
 * travaux en cours et en attente (`travauxEnCours`, `resteDuTravail`, `enAttente`), isoler les files et le cache d'un modèle, compter les refus et les
 * re-demandes, estimer le poids mémoire d'une tuile.
 *
 * Dépendances : Three.js.
 * ⚠️ `LRUCache.add()` rend `false` quand le cache est plein et personne ne lit ce retour : une tuile
 * est alors refusée sans message. ⚠️ `minSize` est la cible de drainage du cache, pas un plancher.
 *
 * ==========================================================================*/

import * as THREE from 'three';

/**
 * Donne à un `TilesRenderer` ses PROPRES files et son propre cache.
 *
 * ⚠️⚠️ **CE N'EST PAS UN RÉGLAGE DE PERFORMANCE, C'EST UNE CORRECTION DE
 * SÉMANTIQUE.** Depuis `3d-tiles-renderer` 0.5.0, `lruCache`, `downloadQueue`,
 * `parseQueue` et `processNodeQueue` pointent tous, par défaut, sur des
 * SINGLETONS DE MODULE partagés par toutes les instances. En 0.4.27 chacune
 * avait les siennes.
 *
 * Ce qui casse alors n'est pas le débit, c'est **`tiles-load-end`** :
 *
 * ```js
 * const runningTasks = downloadQueue.running || parseQueue.running || processNodeQueue.running;
 * if ( runningTasks === false && this.isLoading === true ) { ... dispatch('tiles-load-end') }
 * ```
 *
 * L'événement d'un moteur dépend donc du travail de TOUS les autres. Or c'est
 * lui qui pose `_tilesLoadEndedAt`, l'une des trois conditions de
 * `readyToShow`. D'où deux symptômes opposés, et intermittents :
 *
 * - **révélation trop tôt**, avant même le raffinement, quand les files se
 *   vident un instant pour une raison qui ne concerne pas ce modèle ;
 * - **blocage à 94 %**, quand quelque chose d'autre y travaille encore , les
 *   restes du modèle précédent, ou le fond de carte, qui ne finit JAMAIS de
 *   charger puisqu'il suit la caméra.
 *
 * Deux moteurs vivent ensemble , le modèle et le fond , et un troisième les
 * suit à chaque changement de modèle, `new Tegula3D` étant refait à chaque fois.
 *
 * ⚠️ **À APPELER AVANT LE PREMIER `update()`** : la bibliothèque refuse le
 * remplacement ensuite, et le dit dans sa documentation.
 *
 * ⚠️ **LES FONCTIONS DE PRIORITÉ SE RECOPIENT DEPUIS CE QUI EST EN PLACE.**
 * Elles ne sont PAS posées par les constructeurs : la bibliothèque les affecte
 * aux seuls singletons, au niveau du module. Une file neuve a
 * `priorityCallback === null` et un cache neuf aucun ordre d'éviction ,
 * `queuedTiles.sort(undefined)` ne lève rien et trie lexicographiquement, si
 * bien que l'éviction deviendrait arbitraire sans qu'aucune erreur ne le
 * signale. On les lit sur l'instance plutôt que d'importer `DEFAULT_*` : ces
 * noms n'existent pas en 0.4.27, donc un repli de version ferait échouer le
 * module ENTIER à l'analyse, avant qu'une ligne s'exécute.
 *
 * @param {object} tiles   le TilesRenderer, fraîchement construit
 * @param {object} classes { LRUCache, PriorityQueue }, importées par l'appelant
 */
export function isolerFilesEtCache(tiles, { LRUCache, PriorityQueue }, libelle = 'tuiles') {
    if (!tiles || !LRUCache || !PriorityQueue) return tiles;

    const propre = (partagee) => {
        const neuve = new PriorityQueue();
        if (partagee) neuve.priorityCallback = partagee.priorityCallback;
        return neuve;
    };

    const cache = new LRUCache();
    if (tiles.lruCache) cache.unloadPriorityCallback = tiles.lruCache.unloadPriorityCallback;

    tiles.downloadQueue    = propre(tiles.downloadQueue);
    tiles.parseQueue       = propre(tiles.parseQueue);
    tiles.processNodeQueue = propre(tiles.processNodeQueue);
    tiles.lruCache         = cache;
    compterLesRefus(cache, libelle);
    return tiles;
}

/**
 * Compte les tuiles que le cache REFUSE, et le dit.
 *
 * ⚠️⚠️ **C'ÉTAIT UN POINT AVEUGLE COMPLET.** Quand le cache est plein,
 * `LRUCache.add()` rend `false` et `requestTileContents` **abandonne la requête
 * sans laisser aucune trace** : ni `stats.queued`, ni `stats.downloading`, ni
 * `loadProgress`. Rien, dans aucun compteur, ne distinguait « le cache est trop
 * petit » de « tout va bien ».
 *
 * C'est ce silence qui a coûté l'essai annulé : en relevant
 * `minSize`, le cache stagnait juste sous `maxSize`, `isFull()` restait vrai, et
 * des tuiles étaient refusées **en boucle** , toujours les mêmes, la liste des
 * candidates étant triée de façon déterministe. Le symptôme visible était « des
 * tuiles bloquées en basse résolution », et la cause est restée non élucidée
 * pendant presque un mois faute de ce compteur.
 *
 * ⚠️ **UN REFUS ISOLÉ EST NORMAL.** Le cache est une ressource bornée, et rater
 * un tour n'a aucune conséquence , la tuile sera redemandée. Ce qui compte est le
 * **flux** : des refus qui s'accumulent signifient que le jeu de tuiles nécessaire
 * à la vue courante ne tient pas dans le cache, donc du téléchargement perdu en
 * boucle.
 *
 * On annonce donc le premier refus, puis les paliers , 10, 100, 1 000… , et
 * jamais entre. Un compteur bavard finirait masqué par un filtre de console, et
 * c'est exactement ce qui rendrait ce point aveugle à nouveau.
 */
export function compterLesRefus(cache, libelle = 'tuiles') {
    if (!cache || typeof cache.add !== 'function' || cache.__refusComptes) return cache;
    cache.__refusComptes = true;
    cache.refus = 0;

    const ajouter = cache.add.bind(cache);
    let prochainPalier = 1;

    cache.add = function (...args) {
        const ok = ajouter(...args);
        if (ok === false) {
            cache.refus++;
            if (cache.refus >= prochainPalier) {
                prochainPalier *= 10;
                const mo = (cache.cachedBytes ?? 0) / 1048576;
                const plafondMo = (cache.maxBytesSize ?? 0) / 1048576;
                console.warn(
                    `⚠️ cache ${libelle} : ${cache.refus} tuile(s) REFUSÉE(S) faute de place`
                    + ` , ${cache.itemSet?.size ?? '?'}/${cache.maxSize} tuiles,`
                    + ` ${mo.toFixed(0)}/${plafondMo.toFixed(0)} Mo.`
                    + (cache.refus >= 100 ? ' Le cache est trop petit pour cette vue.' : ''),
                );
                // ⚠️⚠️ LA CONSOLE NE SUFFIT PAS : elle est RETIRÉE au build,
                // donc ce compteur serait muet en
                // production , exactement là où il sert. Un modèle dont le
                // cache refuse tout reste alors bloqué sur son niveau le plus
                // grossier sans que rien ne le dise, ni à l'utilisateur ni à
                // nous. Mesuré sur « Eglise d'Oradour » : 9 tuiles chargées sur
                // 44, seule la racine affichée.
                //
                // ⚠️ AU CENTIÈME REFUS, PAS AU PREMIER. Un refus isolé est
                // normal , la tuile sera redemandée , et annoncer cela ferait
                // du bruit sur des modèles parfaitement sains. Cent refus
                // signifient que le jeu de tuiles de la vue ne tient pas.
                if (cache.refus >= 100 && !cache.__refusAnnonce) {
                    cache.__refusAnnonce = true;
                    try {
                        document.dispatchEvent(new CustomEvent('tegula:cache-sature', {
                            detail: {
                                refus: cache.refus, tuiles: cache.itemSet?.size ?? 0,
                                mo: Math.round(mo), plafondMo: Math.round(plafondMo),
                            },
                        }));
                    } catch (_) { /* hors navigateur */ }
                }
            }
        }
        return ok;
    };
    return cache;
}

/**
 * Refus de cache comptés par la bibliothèque elle-même (3d-tiles-renderer >= 0.5.3).
 *
 * `compterLesRefus` n'enveloppe que `lruCache.add()`, or le chemin dominant
 * abandonne AVANT d'appeler `add` : la boucle de téléchargement s'arrête dès
 * que `isFull()`. `stats.refused` compte, à chaque `update()`, les tuiles voulues
 * mais non mises en file faute de place , exactement le trou de l'ancien compteur.
 *
 * Cumule dans `tr.refusCumul` (0 sous 0.4.27, où `stats.refused` n'existe pas) et
 * émet `tegula:cache-sature` au centième refus, comme l'autre compteur.
 */
export function compterLesRefusDeLaBibliotheque(tr) {
    if (!tr || typeof tr.update !== 'function' || tr.__refusBiblio) return tr;
    tr.__refusBiblio = true;
    tr.refusCumul = 0;
    const majOrigine = tr.update.bind(tr);
    tr.update = function (...args) {
        const r = majOrigine(...args);
        const n = tr.stats?.refused;
        if (n > 0) {
            tr.refusCumul += n;
            const cache = tr.lruCache;
            if (tr.refusCumul >= 100 && !tr.__refusBiblioAnnonce) {
                tr.__refusBiblioAnnonce = true;
                try {
                    document.dispatchEvent(new CustomEvent('tegula:cache-sature', {
                        detail: {
                            refus: tr.refusCumul,
                            tuiles: cache?.itemSet?.size ?? 0,
                            mo: Math.round((cache?.cachedBytes ?? 0) / 1048576),
                            plafondMo: Math.round((cache?.maxBytesSize ?? 0) / 1048576),
                        },
                    }));
                } catch (_) { /* hors navigateur */ }
            }
        }
        return r;
    };
    return tr;
}

/**
 * Compte les octets d'une tuile en dédupliquant par TAMPON, jamais par géométrie.
 *
 * ⚠️⚠️ **CHAQUE TUILE DE NUAGE ÉTAIT COMPTÉE DEUX FOIS**, depuis la bascule
 * WebGPU. Une tuile y porte deux géométries : le `THREE.Points`
 * porteur, éteint par `material.visible` donc toujours dans la scène, et son
 * mandataire `InstancedBufferGeometry` de quads, qui en est l'enfant. Les deux
 * **partagent le même `TypedArray`** , c'est précisément l'optimisation qui a
 * fait tomber le p90 de 35 à 25 ms ce jour-là.
 *
 * Mais `estimateBytesUsed` de Three (`BufferGeometryUtils`) déduplique par
 * **géométrie** :
 *
 * ```js
 * if ( c.geometry && ! dedupeSet.has( c.geometry ) ) { totalBytes += _estimateBytesUsed( c.geometry ); }
 * ```
 *
 * et somme ensuite `count * itemSize * BYTES_PER_ELEMENT` sur tous les
 * attributs, `instancePosition` et `instanceColor` compris. Deux géométries
 * distinctes sur un tampon unique sont donc comptées deux fois, et le cache
 * croit consommer le double de ce qu'il consomme.
 *
 * ⚠️ **SANS EFFET TANT QUE `minSize` BORNE AVANT** , Mais il devient le facteur limitant dès qu'on relève ce
 * plafond, c'est-à-dire exactement en même temps que le correctif du thrash :
 * les deux se posent ensemble ou pas du tout.
 *
 * ⚠️ **ON COMPTE `byteLength` DU TAMPON, pas `count × itemSize`.** C'est plus
 * juste dans les deux sens : un attribut entrelacé partage son tampon avec ses
 * voisins (l'ancien calcul le comptait autant de fois qu'il y a d'attributs), et
 * un tampon partagé entre deux géométries n'occupe la mémoire qu'une fois.
 *
 * ⚠️ **ET LE COMPTE EST MÉMORISÉ PAR TUILE** : la bibliothèque appelle
 * `getBytesUsed` à chaque `setMemoryUsage`, et un parcours de scène par appel
 * coûterait sur le fil principal , c'est ce que fait déjà `_bytesUsed` dans
 * `TilesRenderer.calculateBytesUsed`, qu'on remplace.
 *
 * @param {THREE.Object3D} racine la scène de la tuile
 * @returns {number} octets réellement occupés
 */
export function octetsDeLaTuile(racine) {
    if (!racine) return 0;
    const tampons = new Set();
    const textures = new Set();
    let total = 0;

    const compterAttribut = (a) => {
        if (!a) return;
        // Un `InterleavedBufferAttribute` ne porte pas `array` : il pointe sur
        // un `InterleavedBuffer` partagé, qui est précisément ce qu'on veut
        // compter une seule fois.
        const arr = a.isInterleavedBufferAttribute ? a.data?.array : a.array;
        const buf = arr?.buffer;
        if (!arr || !buf || tampons.has(buf)) return;
        tampons.add(buf);
        total += arr.byteLength;
    };

    const compterMateriau = (m) => {
        if (!m) return;
        for (const cle in m) {
            const v = m[cle];
            if (v && v.isTexture && !textures.has(v)) {
                textures.add(v);
                total += octetsDeLaTexture(v);
            }
        }
    };

    racine.traverse((o) => {
        const g = o.geometry;
        if (g) {
            for (const nom in g.attributes) compterAttribut(g.getAttribute(nom));
            compterAttribut(g.getIndex());
        }
        const m = o.material;
        if (Array.isArray(m)) m.forEach(compterMateriau);
        else compterMateriau(m);
    });
    return total;
}

/**
 * Octets d'une texture, mipmaps compris.
 *
 * ⚠️ **UNE TEXTURE COMPRESSÉE PORTE SA CHAÎNE DE MIPS** dans `mipmaps`, et c'est
 * la seule source fiable de sa taille , `TextureUtils.getByteLength` ne connaît
 * pas les formats de bloc. C'est la règle que `3d-tiles-renderer` applique déjà
 * dans son propre `getTextureByteLength`, reprise ici pour ne pas dépendre d'un
 * module interne à la bibliothèque.
 */
function octetsDeLaTexture(tex) {
    if (!tex) return 0;
    if (tex.isExternalTexture) return tex.userData?.byteLength ?? 0;
    const { format, type, image, mipmaps } = tex;
    if (tex.isCompressedTexture && Array.isArray(mipmaps) && mipmaps.length) {
        let n = 0;
        for (const mip of mipmaps) {
            if (mip?.data?.byteLength) n += mip.data.byteLength;
            else n += tailleFormat(mip?.width, mip?.height, format, type);
        }
        return n;
    }
    if (!image) return 0;
    let n = tailleFormat(image.width, image.height, format, type);
    if (tex.generateMipmaps) n = n * 4 / 3;
    return n;
}

function tailleFormat(w, h, format, type) {
    try { return THREE.TextureUtils.getByteLength(w, h, format, type); }
    catch { return 0; }
}

/**
 * Remplace le comptage mémoire du `TilesRenderer` par celui d'`octetsDeLaTuile`.
 *
 * ⚠️ **À APPELER APRÈS `isolerFilesEtCache`**, qui remplace l'objet cache : le
 * comptage n'a de sens que si le cache qui le consomme est celui qu'on garde.
 *
 * ⚠️ **`invokeAllPlugins` INCLUT LE `TilesRenderer` LUI-MÊME**, en dernier
 * (`TilesRendererBase.js:758`, `[ ...this.plugins, this ]`). Remplacer sa
 * méthode suffit donc, sans enregistrer de greffon , et surtout sans avoir à
 * rendre une valeur négative pour corriger celle d'un autre, `getBytesUsed`
 * SOMMANT les contributions de tous.
 */
export function corrigerComptageMemoire(tiles, libelle = 'tuiles') {
    if (!tiles || typeof tiles.calculateBytesUsed !== 'function') return tiles;
    const memo = new WeakMap();
    tiles.calculateBytesUsed = (tile, scene) => {
        if (!scene) return null;
        if (memo.has(tile)) return memo.get(tile);
        const n = octetsDeLaTuile(scene);
        memo.set(tile, n);
        return n;
    };
    tiles.__comptageCorrige = libelle;
    return tiles;
}

/**
 * Compte les tuiles RETÉLÉCHARGÉES, et le dit.
 *
 * ⚠️⚠️ **C'ÉTAIT LE POINT AVEUGLE QUI A LAISSÉ PASSER LE DÉFAUT DU CACHE.**
 * `compterLesRefus` surveille `lruCache.add()`, or quand le cache tourne en rond
 * ce n'est pas `isFull()` qui opère : c'est `unloadUnusedContent` qui draine vers
 * `minSize`. Mesuré sur douze minutes d'usage réel : **ZÉRO refus** compté,
 * pendant que 30 % des requêtes retéléchargeaient une tuile déjà reçue , et 40 %
 * de celles émises CAMÉRA IMMOBILE.
 *
 * Rien, dans aucun compteur, ne distinguait « le cache est trop petit pour cette
 * vue » de « tout va bien ». Celui-ci le dit.
 *
 * ⚠️ **FENÊTRE GLISSANTE, et ce n'est pas qu'une économie de mémoire.** Garder
 * toutes les URL d'une séance coûterait plusieurs mégaoctets , 48 595 entrées
 * sur la session mesurée , mais surtout cela répondrait à la mauvaise question.
 * Ce qui compte n'est pas « cette tuile a-t-elle déjà été vue un jour », c'est
 * « vient-on de la rejeter pour la redemander aussitôt ». D'où l'oubli
 * périodique.
 *
 * ⚠⚠ **IL NE DIT PLUS RIEN À L'UTILISATEUR, ET C'EST DÉLIBÉRÉ.**
 * Un avis « la fluidité peut se dégrader, passez sur Équilibré » a été posé puis
 * RETIRÉ : il **inquiétait** devant un modèle qui s'affiche correctement. Le rond
 * du cache coûte de la machine, jamais de l'image , contrairement au cache
 * SATURÉ, qui laisse le modèle grossier et dont l'avis subsiste à ce titre.
 *
 * ⚠ **LE COMPTEUR, LUI, RESTE** , c'est l'instrument qui a nommé le défaut du
 * cache, et le seul qui distingue « le cache tourne en rond » de « tout va
 * bien ». Il vit sur `viewer._redem`, que les sondes lisent, et journalise par
 * paliers en développement , la console étant retirée au build, il est muet en
 * production, ce qui est désormais ce qu'on veut.
 *
 * @param {object} viewer  pour y exposer le compteur , les sondes le lisent
 * @param {string} libelle pour le journal
 */
export function compterLesRedemandes(viewer, libelle = 'tuiles') {
    if (typeof PerformanceObserver === 'undefined') return;
    if (viewer && viewer.__redemComptees) return;
    if (viewer) viewer.__redemComptees = true;

    const FENETRE_MS = 120000;   // on oublie au-delà de deux minutes
    let vues = new Set();
    let depuis = performance.now();
    const etat = { requetes: 0, redemandes: 0 };
    if (viewer) viewer._redem = etat;

    let palier = 10;
    const obs = new PerformanceObserver((liste) => {
        const t = performance.now();
        if (t - depuis > FENETRE_MS) { vues = new Set(); depuis = t; }
        for (const e of liste.getEntries()) {
            const u = e.name.split('?')[0];
            if (u.indexOf('/models/') === -1) continue;
            etat.requetes++;
            if (vues.has(u)) {
                etat.redemandes++;
                if (etat.redemandes >= palier) {
                    palier *= 10;
                    const part = 100 * etat.redemandes / Math.max(etat.requetes, 1);
                    console.warn(`⚠️ cache ${libelle} : ${etat.redemandes} tuile(s) RETÉLÉCHARGÉE(S)`
                        + ` sur ${etat.requetes} requêtes (${part.toFixed(0)} %)`
                        + ' , le cache évince ce qu\'il va redemander.');
                }
            } else {
                vues.add(u);
            }
        }
    });
    try { obs.observe({ type: 'resource', buffered: false }); } catch (_) { /* vieux navigateur */ }
    if (viewer) viewer.__redemObs = obs;
}

/**
 * Pose le plafond de requêtes simultanées d'une file de tuiles.
 *
 * ⚠️⚠️ `maxJobs` EST DÉPRÉCIÉ SUR LA FILE DE TÉLÉCHARGEMENT depuis
 * 3d-tiles-renderer 0.5 , et son setter de compatibilité écrit un
 * `console.warn` À CHAQUE AFFECTATION :
 *
 *     DownloadPriorityQueue: "maxJobs" is no longer valid and limits jobs per
 *     server origin. Use "maxJobsPerOrigin", instead.
 *
 * Or la régulation repose ces plafonds à chaque changement de zone de files,
 * soit plusieurs fois par seconde pendant une manipulation. Sans ce helper, la
 * console devient illisible , et une console illisible est une console qu'on
 * cesse de lire, ce qui est exactement ce qui a laissé passer plusieurs
 * défauts silencieux de ce projet.
 *
 * ⚠️ LA SÉMANTIQUE CHANGE, ET ELLE NOUS EST INDIFFÉRENTE : `maxJobs` bornait le
 * TOTAL, `maxJobsPerOrigin` borne par SERVEUR. Nos tuiles viennent toutes d'une
 * seule origine, les deux coïncident donc. Cela cesserait d'être vrai le jour où
 * un modèle servirait ses sous-tilesets depuis un autre hôte.
 *
 * ⚠️ UN PLAFOND POSÉ PAR `plafonnerLaFile` L'EMPORTE : la régulation demande
 * jusqu'à 64 téléchargements, ce qu'un serveur tiers peut refuser.
 */
export function poserMaxJobs(file, n) {
    if (!file) return;
    const permis = Math.min(n, file.tegulaPlafond ?? Infinity);
    if ('maxJobsPerOrigin' in file) file.maxJobsPerOrigin = permis;
    else file.maxJobs = permis;
}

/**
 * Interdit à une file de dépasser `plafond` travaux simultanés, quoi que demande
 * ensuite la régulation. Les travaux en attente restent dans la file, donc triés
 * par priorité et abandonnés s'ils ne servent plus.
 */
export function plafonnerLaFile(file, plafond) {
    if (!file) return;
    file.tegulaPlafond = plafond;
    poserMaxJobs(file, plafond);
}

/** Lit le plafond, quelle que soit la version de la bibliothèque. */
export function lireMaxJobs(file) {
    if (!file) return 0;
    return ('maxJobsPerOrigin' in file) ? file.maxJobsPerOrigin : (file.maxJobs ?? 0);
}

/**
 * Donne à un `TilesRenderer` son PROPRE cache et ses PROPRES files.
 *
 * ⚠️⚠️ Depuis 3d-tiles-renderer 0.5, `lruCache`, `downloadQueue`, `parseQueue` et
 * `processNodeQueue` sont des SINGLETONS DE MODULE, partagés par tous les
 * `TilesRenderer` de la page ET conservés d'un modèle au suivant (`new Tegula3D`
 * est refait à chaque chargement). Sans séparation : nos réglages s'accumulent
 * (le `Math.max` de `PointCloudManager` ne redescend jamais, un petit maillage
 * hérite des 3 Go d'un gros nuage) et les travaux en attente d'un modèle fermé
 * restent dans la file partagée.
 *
 * On clone depuis l'instance en place (`new x.constructor()`) plutôt que
 * d'importer les classes : le chemin d'export a changé entre les versions.
 * Les rappels de priorité se recopient, sinon une file neuve trierait au hasard
 * de l'ordre d'insertion. Neutre en 0.4, où chaque renderer a déjà les siennes.
 *
 * ⚠️ À poser AVANT le premier `update()` : le setter de `downloadQueue` refuse le
 * remplacement ensuite.
 */
export function donnerFilesPropres(tiles) {
    const propre = (o, rappels) => {
        if (!o || typeof o.constructor !== 'function') return o;
        let n;
        try { n = new o.constructor(); } catch { return o; }
        for (const r of rappels) if (o[r]) n[r] = o[r];
        return n;
    };
    try {
        tiles.lruCache = propre(tiles.lruCache, ['unloadPriorityCallback']);
        const dq = propre(tiles.downloadQueue, ['priorityCallback']);
        if (dq !== tiles.downloadQueue) tiles.downloadQueue = dq;
        tiles.parseQueue = propre(tiles.parseQueue, ['priorityCallback']);
        tiles.processNodeQueue = propre(tiles.processNodeQueue, ['priorityCallback']);
    } catch (e) {
        console.warn('[tuiles] files propres impossibles :', e);
    }
}

let _jobsFauxCache;

function _jobsFaux() {
    if (_jobsFauxCache === undefined) {
        try {
            _jobsFauxCache = new URLSearchParams(location.search).get('jobs') === 'faux';
        } catch { _jobsFauxCache = false; }
        if (_jobsFauxCache) {
            console.info('⚙️ compteurs de files RETABLIS A ZERO (jobs=faux, ancien comportement)');
        }
    }
    return _jobsFauxCache;
}

/**
 * ⚠️⚠️ `downloadQueue` A CHANGÉ DE CLASSE EN 3d-tiles-renderer 0.5 , et le
 * lire naïvement rend ZÉRO, sans la moindre erreur.
 *
 * `PriorityQueue` portait `currJobs` et `items`. `DownloadPriorityQueue` ne
 * porte ni l'un ni l'autre : il répartit le travail par ORIGINE, dans une
 * `Map<origine, PriorityQueue>` (`originQueues`), pour respecter la limite de
 * requêtes simultanées par serveur. Les deux compteurs existent donc toujours ,
 * un cran plus bas.
 *
 * Sans cette somme, le téléchargement disparaîtrait de la levée du voile, de la
 * porte de descente du SSE, de `_queuesIdle` et de l'ajustement de taille des
 * points. C'est EXACTEMENT le patron de `numActiveJobs` décrit ci-dessous, sur
 * `travauxEnCours` : un garde mort qui autorise tout.
 *
 * ⚠️ `parseQueue` et `processNodeQueue` restent des `PriorityQueue` : seul le
 * téléchargement est concerné.
 */
const _sommeFile = (f, avecAttente) => {
    if (!f) return 0;
    if (f.originQueues) {                       // 0.5.x , une file par origine
        let n = 0;
        f.originQueues.forEach(q => {
            n += (q.currJobs ?? 0) + (avecAttente ? (q.items?.length ?? 0) : 0);
        });
        return n;
    }
    return (f.currJobs ?? 0) + (avecAttente ? (f.items?.length ?? 0) : 0);
};

/**
 * Combien de tuiles sont RÉELLEMENT en cours de traitement.
 *
 * ⚠️⚠️ **`numActiveJobs` N'EXISTE DANS AUCUNE VERSION de
 * `3d-tiles-renderer`.** Vérifié à l'exécution : `undefined`. Il
 * était lu à **huit endroits**, toujours en `?? 0`, donc il valait **toujours
 * zéro**.
 *
 * Conséquence, systématique : **le viewer croyait que rien ne chargeait jamais.**
 *
 * | ce qui en dépendait | effet du zéro |
 * |---|---|
 * | `_notRefined` | le minuteur d'inactivité n'était pas repoussé pendant le raffinement |
 * | le « coup de pouce » de raffinement | `idle` toujours vrai, il partait en pleine charge |
 * | **entrée en très basse consommation** | **le rendu se suspendait alors que les tuiles arrivaient** |
 * | `_tilesSettled` et `_queuesIdle` | la porte de descente du SSE restait **toujours ouverte** |
 * | le réveil sur activité de tuiles | il ne réveillait **jamais** |
 *
 * Les vrais noms sont `currJobs` (en cours) et `items.length` (en attente).
 *
 * ⚠️ **LES DEUX COMPTENT ICI.** Une tuile en file d'attente n'est pas encore
 * active, mais elle n'est pas arrivée non plus : pour toutes ces portes, la
 * question est « reste-t-il du travail ? », pas « le processeur est-il occupé ? ».
 *
 * ⚠️⚠️ **CE CORRECTIF CHANGE LE RAFFINEMENT DE TOUS LES MODÈLES**, et c'est
 * attendu : il referme des portes restées grandes ouvertes. Le SSE ayant été
 * calibré empiriquement **avec** ce défaut, `&jobs=faux` rétablit l'ancien
 * comportement à l'identique , sans quoi aucun avant/après n'est possible.
 */
export function travauxEnCours(tr) {
    if (!tr) return 0;
    if (_jobsFaux()) return 0;
    const q = (f) => _sommeFile(f, false);
    return q(tr.downloadQueue) + q(tr.parseQueue) + q(tr.processNodeQueue);
}

/**
 * Reste-t-il du travail , en cours **ou en attente** ?
 *
 * ⚠️⚠️ **LES NEUF PORTES NE POSENT PAS LA MÊME QUESTION**, et les confondre a
 * ralenti le chargement des nuages de points , constaté sur « Anse de Pouldon »
 * (141 M de points).
 *
 * | question | fonction | qui la pose |
 * |---|---|---|
 * | « le fil est-il occupé MAINTENANT ? » | `travauxEnCours` | l'entrée en veille, le coup de pouce, la traversée |
 * | « reste-t-il quelque chose à faire ? » | `resteDuTravail` | la suspension du rendu, `_tilesSettled`, le réveil, le verrou SSE |
 *
 * La distinction n'est pas theorique. Sur un gros nuage la **file d'attente
 * n'est jamais vide** : compter les tuiles en attente dans la première catégorie
 * repousse indéfiniment le minuteur d'inactivité, donc « Low Power » ne s'engage
 * jamais, donc le rendu tourne à plein pendant tout le chargement.
 *
 * Or nous avons mesuré que **« Low Power » AUGMENTE le débit de
 * tuiles** , 39, puis 44, puis 50 par seconde à 7-9 im/s : le rendu et le
 * décodage se disputent le fil principal. Empêcher la veille, c'est donc
 * ralentir le chargement.
 *
 * ⚠️ Et l'inverse est vrai pour la seconde catégorie : suspendre le rendu ou se
 * déclarer « stabilisé » alors que des centaines de tuiles attendent en file
 * serait faux , c'est précisément le défaut que le rebranchement corrigeait.
 */
export function resteDuTravail(tr) {
    if (!tr) return 0;
    if (_jobsFaux()) return 0;
    const q = (f) => _sommeFile(f, true);
    return q(tr.downloadQueue) + q(tr.parseQueue) + q(tr.processNodeQueue);
}

/** Tuiles en ATTENTE seulement , l'ancien `numJobs`, tout aussi inexistant. */
export function enAttente(file) {
    if (_jobsFaux()) return 0;
    // Voir `_sommeFile` : en 0.5.x le telechargement repartit ses items par
    // origine, donc `items` n'existe plus sur la file elle-meme.
    if (file?.originQueues) {
        let n = 0;
        file.originQueues.forEach(q => { n += q.items?.length ?? 0; });
        return n;
    }
    return file?.items?.length ?? 0;
}
