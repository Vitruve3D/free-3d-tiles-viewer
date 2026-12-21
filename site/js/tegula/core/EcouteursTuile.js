/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  EcouteursTuile.js , ce que le viewer fait quand une tuile arrive, change ou échoue
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : les écouteurs d'événements du `TilesRenderer` qui ne placent ni la
 *  caméra ni le voile (voir `MiseEnPlace.js` et `Revelation.js`) :
 *
 *    - `load-model` : conversion des couleurs, rattrapage de la mise en place,
 *      type du modèle, matériaux, ombres, première tuile ;
 *    - `tiles-load-end` : fin de file, dégel de la carte d'ombre ;
 *    - `load-error` : échec du tileset racine ;
 *    - invalidation du rendu à la demande et comptage des bascules d'ombre ;
 *    - purge des objets de rendu et matériau de mode d'une tuile qui revient.
 *
 *  Chaque `brancher…` pose UN écouteur (ou un petit groupe lié) ; leur ordre
 *  d'appel dans `ModelLoader.load()` est celui de leur déclenchement.
 *
 *  Dépend de : `three`, `shared/Utils.js`, `core/RenderLoop.js`,
 *  `shared/FilesTuiles.js`, `core/DecideursMateriau.js`.
 *
 *  ⚠️ UN ÉCOUTEUR DE TUILE NE DOIT JAMAIS LEVER D'EXCEPTION : la bibliothèque la
 *  rapporte comme « Failed to load tile », et le diagnostic part vers le réseau.
 * ==========================================================================*/

import * as THREE from 'three';
import {
    isPointCloudTile,
    assurerNormales,
    convertirCouleursSRVBenLineaire,
} from '../shared/Utils.js';
import { resteDuTravail } from '../shared/FilesTuiles.js';
import { installerEtalementBascules, differerOmbre, basculeChangeLOmbre } from './RenderLoop.js';
import { materiauDecide, unDecideurEstActif } from './DecideursMateriau.js';

/**
 * Détermine le type global du modèle (BIM, nuage de points, maillage) à la
 * première tuile et l'annonce par `modelTypeDetected`.
 *
 * @param {object}        v      viewer
 * @param {THREE.Object3D} scene  scène de la tuile arrivée
 */
function detecterLeType(v, scene) {
    if (scene && v.ModelType == null) {
        if (v.params.modelType === 'bim') {
            v.ModelType = 'bim';
            console.info('Type detecte : Maquette BIM');
        } else if (v.params.modelType === 'pointCloud') {
            /* ⚠️ LE TYPE ENREGISTRÉ FAIT FOI POUR UN NUAGE. Un `pointCloud`
               en base est un nuage par construction (conversion LAS, E57,
               PLY ou XYZ), alors que la détection géométrique dépend de ce
               que la PREMIÈRE tuile contient à cet instant : une mauvaise
               lecture, et le viewer offre les outils d'un maillage jusqu'au
               prochain rechargement de page , signalé juste après un
               remplacement de géométrie. Seul `mesh` reste à détecter : un
               import direct 3D Tiles est `mesh` en base et peut contenir des
               points. */
            v.ModelType = 'pointCloud';
            console.info('Type : Nuage de points (enregistré)');
        } else {
            let hasPoints = false;
            let hasMeshes = false;
            scene.traverse((child) => {
                if (v.isPointCloudObject(child)) hasPoints = true;
                else if (child.isMesh) hasMeshes = true;
            });
            if (hasPoints)      { v.ModelType = 'pointCloud'; console.info('Type detecte : Nuage de points'); }
            else if (hasMeshes) { v.ModelType = 'mesh';       console.info('Type detecte : Mesh classique'); }
            else                { v.ModelType = 'unknown'; }
        }
        v.emit('modelTypeDetected', { type: v.ModelType });
    }
}

/**
 * Applique les matériaux du viewer aux objets d'une tuile arrivée : nuage de
 * points, normales, ombres, décalage de polygone du niveau 0.
 *
 * @param {object}         v      viewer
 * @param {THREE.Object3D} scene  scène de la tuile arrivée
 * @param {object}         tile   tuile arrivée
 */
function appliquerLesMateriaux(v, scene, tile) {
    if (scene) {
        scene.traverse((child) => {
            if (v.isPointCloudObject(child)) {
                v.updateTileMaterial(child);
                child.castShadow = false;
                child.receiveShadow = false;
                return;
            }
            if (!child.isMesh) return;

            const setFrontSide = (m) => { if (m && m.side == null) m.side = THREE.FrontSide; };
            if (Array.isArray(child.material)) child.material.forEach(setFrontSide);
            else setFrontSide(child.material);

            // ⚠️ ICI VIVAIT UN `onBeforeCompile` DE TRENTE LIGNES, sous
            // `if (v.isLaserScan)`. Supprimé : `isLaserScan`
            // n'était mis à `true` NULLE PART dans tout `site/`, il valait
            // `false` en dur dans les paramètres par défaut. Du code mort,
            // et qui donnait l'illusion d'un portage WebGPU restant à faire
            // , `onBeforeCompile` n'existe pas sur un `NodeMaterial`.
            //
            // Même patron que la boussole jamais construite ou
            // `numActiveJobs`. `git show b9307ba` pour le retrouver.
            v.updateTileMaterial(child);

            // Après le matériau : c'est lui qui dit si des normales sont lues.
            // Le moteur WebGL, lui, les veut dès l'arrivée (voir la fonction).
            assurerNormales(child, { toutDeSuite: !v.moteurUnifie });

            // ⚠️ OMBRE DIFFÉRÉE : pendant un mouvement, une tuile
            // qui arrive ne projette pas encore d'ombre. La passe d'ombre
            // construit un second objet de rendu par tuile et représentait 30 %
            // du fil principal pendant le raffinement (mesuré sur Vésone) ;
            // elle est rendue au repos par `rendreOmbresDifferees`
            // (OmbreCadence.js). `&ombre_diff=0` rétablit l'ancien comportement.
            // Trame du fondu : sur le matériau PROPRE à la tuile, jamais sur celui
            // d'un mode d'affichage, partagé par toutes.
            if (v._fondu) {
                [].concat(child.userData.originalMaterial ?? child.material)
                    .forEach((m) => v.renderer?.__tegulaTrame?.(m));
            }
            child.castShadow    = !differerOmbre(v, child);
            child.receiveShadow = true;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach(m => {
                if (!m) return;
                m.shadowSide = THREE.FrontSide;
                // LOD0 (depth=0) : polygonOffset pour éviter le Z-fighting avec les
                // tuiles fines pendant le fondu TilesFadePlugin (300ms de coexistence).
                if ((tile?.depth ?? -1) === 0) {
                    m.polygonOffset = true;
                    m.polygonOffsetFactor = 2;
                    m.polygonOffsetUnits = 4;
                }
                m.needsUpdate = true;
            });
        });
    }
}

/**
 * Écoute `load-model` : tout ce qui se décide à l'arrivée d'une tuile.
 *
 * @param {object} v  viewer
 */
export function brancherLeChargementDesTuiles(v) {
    v.tilesRenderer.addEventListener('load-model', ({ scene, tile }) => {

        // ⚠️⚠️ LES COULEURS D'UN `.pnts` SONT EN sRVB, PAS EN LINÉAIRE.
        // py3dtiles y recopie les octets du LAS tels quels, alors que le
        // moteur tient les couleurs de sommet pour linéaires et les encode
        // en sortie : le nuage ressort encodé deux fois, donc trop clair
        // (mesuré +35 %). Voir `convertirCouleursSRVBenLineaire`.
        //
        // ⚠️ POSÉ ICI, DONC AVANT `updateTileMaterial` plus bas dans ce
        //    MÊME gestionnaire : l'ordre n'est pas indifférent, le matériau
        //    est bâti à partir de l'attribut.
        const _uriTuile = tile?.content?.uri || tile?.content?.url || '';
        if (/\.pnts(\?|$)/i.test(_uriTuile)) {
            try { convertirCouleursSRVBenLineaire(scene); }
            catch (e) { console.warn('conversion sRVB → linéaire impossible :', e); }
        }

        // ⚠️ RATTRAPAGE : la mise en place (caméra ET lumières) est
        // suspendue à `tiles-load-end`, un événement qui dit « les files
        // sont vides » , y compris parce que rien n'est encore arrivé. On
        // la retente donc à l'arrivée des tuiles, qui est la seule chose
        // dont elle dépend réellement. Au plus une tentative par 250 ms, et
        // plus aucune une fois qu'elle a réussi.
        if (!v._miseEnPlaceFaite && !v._isDestroyed) {
            const _now = performance.now();
            if (_now - (v._derniereMiseEnPlace || 0) > 250) {
                v._derniereMiseEnPlace = _now;
                try { v._onTilesLoadEnd?.(); } catch (e) {
                    console.warn('mise en place différée impossible :', e);
                }
            }
        }

        // ⏱️ Apparie la tuile avec la fin de son téléchargement : l'écart
        // est le temps de décodage et de remontée GPU, le seul poste que la
        // migration WebGPU peut réduire directement.
        if (v._chrono) {
            // ⚠️ L'URL RÉSOLUE, pas l'URI relative. La bibliothèque la
            // construit ainsi (`TilesRendererBase`, sa ligne 1590), et nos
            // tilesets répètent les mêmes noms de fichier dans chaque
            // sous-répertoire , un appariement par suffixe désigne alors la
            // mauvaise requête et fabrique un délai constant et faux. Voir
            // `Chrono::tuilePosee`.
            v._chrono.profondeurTuile(tile?.internal?.depth);
            const _uri = tile?.content?.uri || tile?.content?.url;
            let _url = null;
            try { _url = new URL(_uri, (tile?.internal?.basePath || '') + '/').toString(); } catch { /* URI absolue ou base absente */ }
            v._chrono.tuilePosee(_uri, _url);
        }

        // Propagation EXT_structural_metadata → meshes (BIM / Mago)
        if (scene?.userData.bimPropertyTables) {
            const tables = scene.userData.bimPropertyTables;
            scene.traverse(child => { if (child.isMesh) child.userData.bimPropertyTables = tables; });
        }
        // Detection du type global (BIM / PointCloud / Mesh)
        detecterLeType(v, scene);

        // Application materiaux
        appliquerLesMateriaux(v, scene, tile);

        // ⚠️ ACCÈS GARDÉ, ET CE N'EST PAS UNE PRÉCAUTION DE STYLE. Une tuile
        // encore en vol quand le viewer est détruit déclenche cet écouteur
        // après coup, `v.renderer` valant alors null. L'exception qui en
        // résultait était rapportée par la bibliothèque comme « Failed to
        // load tile » : le diagnostic partait vers le réseau et les GLB.
        // Pire, elle survenait AVANT la mise en place de `hideLogoWhenReady`
        // ci-dessous, donc le voile ne se levait plus jamais et le
        // chargement restait figé sur l'asymptote de la barre, à 94 %.
        //
        // ⚠️⚠️ UNE TUILE ARRIVÉE NE DÉCIDE PLUS RIEN POUR LA CARTE D'OMBRE.
        // Elle n'est PAS encore affichée à cet instant : elle
        // le sera à la traversée suivante (4 Hz), puis à l'étalement des
        // premières apparitions. C'est la BASCULE DE VISIBILITÉ qui change
        // la scène, et c'est elle qui redessine la carte , dans la même
        // image, voir `_basculesDepuisOmbre` et le bloc de rendu de
        // `RenderLoop.js`.
        //
        // Historique, les deux régimes précédents étaient faux tous deux :
        //   - `shadowMap.needsUpdate = true` à chaque `load-model` (jusqu'au
        // ) : 179 rendus d'ombre en 15 s, la scène soumise
        //     deux fois à une image sur deux , et la carte redessinée AVANT
        //     que la tuile soit visible ;
        // - `lightMoved = true` à chaque `load-model` : la
        //     carte suivait la cadence de `_shadowCtl`, 250 à 800 ms, et
        //     restait PÉRIMÉE pendant que les enfants remplaçaient leur
        //     parent. Mesuré sur « molin-high » : 116 images sur 136 où la
        //     scène affichée change sans rendu d'ombre dans la même image,
        //     carte périmée 138 ms en médiane, 573 ms au pire. Les ombres
        // « clignotaient » au raffinement, signalé.
        //
        // `?ombre_tuile=immediat` rétablit le premier régime, pour l'A/B.
        if (v._ombreTuileImmediate === undefined) {
            try { v._ombreTuileImmediate = new URLSearchParams(location.search).get('ombre_tuile') === 'immediat'; }
            catch (_) { v._ombreTuileImmediate = false; }
        }
        if (v._ombreTuileImmediate && v.renderer) v.renderer.shadowMap.needsUpdate = true;

        if (v.loader) v.loader._lastTilesLoadEnd = performance.now();

        // Une seule boucle, lancée à la première tuile ; `_lancerRevelation`
        // est idempotente. Plus de réarmement à chaque arrivée.
        v._premiereTuileA ??= performance.now();
        v._lancerRevelation?.();
    });
}

/**
 * Écoute `tiles-load-end` : mémorise la fin de file et dégèle la carte d'ombre.
 *
 * @param {object} v  viewer
 */
export function brancherLeSuiviDeLaFin(v) {
    // ──────────────────────────────────────────────────────
    // Evenement : tiles-load-end (ombres + readyToShow)
    // Placé HORS de load-model : doit être attaché dès le
    // début du chargement pour que _tilesLoadEndedAt soit
    // set même si aucun tile .pnts ne charge (ex. modèle
    // à grande distance avant centerOnRealMesh).
    // ──────────────────────────────────────────────────────
    v.tilesRenderer.addEventListener("tiles-load-end", () => {
        // Un tile encore en vol à la destruction du viewer (échec ou non)
        // peut déclencher cet événement après coup, une fois v.renderer
        // déjà mis à null par destroy() — garde nécessaire.
        if (v._isDestroyed) return;
        v._tilesLoadEndedAt = performance.now();
        if (v.renderer) v.renderer.shadowMap.needsUpdate = true;
        if (v._shadowCtl) {
            v._shadowCtl.frozen = false;
            v._shadowCtl.lastUpdate = performance.now() - (v._shadowCtl.minInterval || 250);
        }
        v.lights?._tightenShadowFrustum?.();
    });
}

/**
 * Écoute `load-error` : signale l'échec du tileset racine.
 *
 * @param {object} v  viewer
 */
export function brancherLeSuiviDesErreurs(v) {
    // ⚠️⚠️ `load-error`, ET NON `tile-load-fail`. Ce dernier n'existe dans
    // AUCUNE version de `3d-tiles-renderer` (vérifié sur la 0.4.27 installée :
    // la bibliothèque n'émet que `load-error`), si bien que ce diagnostic
    // était mort depuis son écriture , le patron de `numActiveJobs`, un nom
    // d'événement faux ne lève rien et n'écoute personne.
    //
    // ⚠️⚠️ ET `tile === null` SIGNIFIE : LE TILESET RACINE LUI-MÊME A ÉCHOUÉ
    // (404, 403 d'une session expirée, coupure). Aucune tuile n'arrivera
    // jamais, donc ni `load-model`, ni `hideLogoWhenReady`, ni garde-fou : le
    // logo tournait indéfiniment, la barre simulée montait de 52 à 82 % en
    // vingt secondes, sans un mot. Mesuré avec un 404 simulé.
    // On le DIT, et on laisse l'appelant décider (`modelLoadFailed`).
    //
    // Un échec de tuile ou de sous-tileset (`tile` renseigné) n'est pas
    // fatal : la bibliothèque le marque FAILED et continue.
    v.tilesRenderer.addEventListener('load-error', ({ tile, error, url }) => {
        if (v._isDestroyed) return;
        if (tile) {
            const uri = tile?.content?.uri || tile?.uri || '?';
            console.error('[DIAG] tuile en échec :', uri, error);
            return;
        }
        if (v._chargementEchoue) return;
        v._chargementEchoue = true;
        console.error('[DIAG] tileset racine en échec :', String(url), error);
        v.emit('modelLoadFailed', { url: String(url), error });
    });
}

/**
 * Invalide le rendu à la demande quand une tuile arrive, disparaît ou change de
 * visibilité, en coalesçant les invalidations pendant un chargement.
 *
 * @param {object} v  viewer
 */
export function brancherLeRedessin(v) {
    // Rendu à la demande : les tuiles sont la seule source d'invalidation qui ne
    // passe ni par le pointeur ni par la caméra. Une tuile qui arrive, disparaît
    // ou change de visibilité modifie l'image alors que rien ne bouge à l'écran.
    // Sans ces trois lignes, un raffinement obtenu caméra immobile ne s'afficherait
    // qu'au battement de sécurité suivant, soit jusqu'à 500 ms plus tard.
    //
    // ⚠️⚠️ COALESCÉ À L'ARRÊT PENDANT UN CHARGEMENT. Caméra
    // immobile et tuiles en cours, chaque arrivée invalidait l'image : on
    // redessinait 20 à 40 fois par seconde une vue qui ne bouge pas, et le
    // rendu disputait le fil principal au décodage. On ne redessine plus
    // qu'une fois toutes les 100 ms dans ce cas. Mesuré sur Vésone : files
    // vides à 13,0 s, puis 10,0 s. docs/audits/AUDIT_RAFFINEMENT_CHARGEMENT.md, § 3.4.
    //
    // ⚠️ SEULES LES INVALIDATIONS VENUES DES TUILES sont bridées. Le
    // pointeur, la ligne fantôme de mesure et le survol des POI passent par
    // `requestRender` directement, sans ce détour , sans quoi l'interface
    // paraîtrait lente pendant tout un chargement.
    //
    // ⚠️ ET LA DERNIÈRE TUILE N'EST JAMAIS PERDUE : le minuteur redessine au
    // plus tard 100 ms après la dernière invalidation retenue. En
    // mouvement, ou files vides, rien ne change.
    //
    // `?redessin=0` rétablit l'ancien comportement, `?redessin=<ms>` règle
    // l'intervalle.
    let _coalesceMs = 100;
    try {
        const _r = new URLSearchParams(location.search).get('redessin');
        if (_r !== null && Number.isFinite(Number(_r))) _coalesceMs = Number(_r);
    } catch (_) {}
    let _redessinEnAttente = null;
    const _invalider = () => {
        if (_coalesceMs > 0 && v._filesArret === true && v.tilesRenderer
            && resteDuTravail(v.tilesRenderer) > 0) {
            const du = (v._lastRenderAt || 0) + _coalesceMs - performance.now();
            if (du > 0) {
                if (!_redessinEnAttente) {
                    _redessinEnAttente = setTimeout(() => {
                        _redessinEnAttente = null;
                        if (!v._isDestroyed) v.requestRender?.();
                    }, du);
                }
                return;
            }
        }
        v.requestRender?.();
    };
    v.tilesRenderer.addEventListener('load-model', _invalider);
    v.tilesRenderer.addEventListener('dispose-model', _invalider);
    v.tilesRenderer.addEventListener('tile-visibility-change', _invalider);
}

/**
 * Compte les bascules de visibilité qui changent l'ombre, et étale les
 * premières apparitions sur plusieurs images.
 *
 * @param {object} v  viewer
 */
export function brancherLesBascules(v) {
    // ⚠️⚠️ LA CARTE D'OMBRE SUIT LA SCÈNE AFFICHÉE, DANS LA MÊME IMAGE.
    //
    // Tout ce qui change ce que le modèle montre passe par cet événement :
    // la traversée de la bibliothèque, `reconcilierVisibilite`, l'étalement
    // des premières apparitions, `disposeTile`. On ne fait que COMPTER ici ;
    // c'est le bloc de rendu qui consomme le compteur et redessine la carte
    // avant le rendu principal , donc jamais une image affichée avec une
    // ombre calculée sur une géométrie qui n'est plus là.
    v._basculesDepuisOmbre = 0;
    v.tilesRenderer.addEventListener('tile-visibility-change', (e) => {
        // ⚠️ Une bascule qui ne peut pas changer l'ombre ne la fait pas redessiner :
        // voir `basculeChangeLOmbre`. Avec `?ombre_seuil=0`, tout est compté.
        if (basculeChangeLOmbre(v, e?.tile)) v._basculesDepuisOmbre++;
    });

    // Premières apparitions étalées sur plusieurs images (WebGPU).
    installerEtalementBascules(v);
}

/**
 * Diffuse `dispose` sur les objets d'une tuile détruite, pour purger leur objet
 * de rendu (moteur unifié).
 *
 * @param {object} v  viewer
 */
export function brancherLaPurge(v) {
    /* ── ⚠️⚠️ PURGER L'OBJET DE RENDU , sans quoi la TUILE ENTIÈRE fuit ──────
     *
     * `RenderObject` (moteur unifié) écoute TROIS événements, et ils ne font
     * pas la même chose :
     *
     *     onMaterialDispose -> this.dispose()      purge l'entrée du cache
     *     onObjectDispose   -> this.dispose()      purge l'entrée du cache
     *     onGeometryDispose -> attributes = null   NE PURGE RIEN
     *
     * ⚠️ Libérer la géométrie ne purge donc PAS l'objet de rendu. Or notre
     * matériau de nuage est PARTAGÉ, donc jamais libéré non plus , et rien ni
     * personne ne diffusait `dispose` sur l'OBJET d'une tuile détruite.
     * L'entrée survivait dans une chaîne de `WeakMap` dont la clé est la
     * SCÈNE, qui vit toute la session : elle retenait l'objet de rendu, donc
     * le mandataire, le porteur, la géométrie et les points.
     *
     * Mesuré en production, cache plafonné et 8 100 tuiles
     * renouvelées : 1,37 géométrie retenue par tuile SANS ces lignes,
     * -0,042 AVEC , le compte descend. Tas 889 Mo contre 278.
     *
     * ⚠️⚠️ ET LE COÛT DE RENDU EST NUL, ce qui n'allait pas de soi : 152
     * gestes, p90 médiane 19,0 ms des deux côtés, q75 20,0 des deux côtés,
     * pire image q90 39 ms des deux côtés. L'autre voie envisagée , un
     * matériau par tuile , divisait bien la mémoire mais faisait passer les
     * gestes à accroche de 1 % à 31 %. Elle a été écartée pour cela.
     *
     * ⚠️ ON NE VISE QUE LES PORTEURS. Un objet de rendu n'existe que pour ce
     * qui se dessine ; diffuser sur toute la descendance touchait 25 000 à
     * 34 000 objets par séance pour le même résultat.
     *
     * ⚠️ SANS CONDITION DE MOTEUR, et c'est sûr : le `WebGLRenderer`
     * classique n'écoute `dispose` que sur la géométrie et le matériau,
     * jamais sur l'objet. Ces lignes n'y font donc rien.
     *
     * ⚠️ C'est vraisemblablement un défaut AMONT , `3d-tiles-renderer`
     * détruit ses tuiles sans l'annoncer à leurs objets, et `three` ne purge
     * pas sur la géométrie. L'un des deux devrait le faire.
     *
     * `?purge_tuiles=0` rétablit exactement le comportement d'avant, pour l'A/B.
     * ------------------------------------------------------------------ */
    if (new URLSearchParams(location.search).get('purge_tuiles') !== '0') {
        v.tilesRenderer.addEventListener('dispose-model', ({ scene }) => {
            scene?.traverse?.(o => {
                if (o.isMesh || o.isPoints) o.dispatchEvent({ type: 'dispose' });
            });
        });
    }
}

/**
 * Repose le matériau d'ombrage ou de mode d'affichage sur une tuile qui revient
 * dans le groupe.
 *
 * @param {object} v  viewer
 */
export function brancherLeMateriauDeMode(v) {
    // Le moteur de tuiles RETIRE du groupe les tuiles masquées : l'ombrage posé
    // par `applyCameraHillshade` ne les atteint donc pas, et `load-model` ne se
    // redéclenche pas quand elles reviennent. Cet écouteur comble ce manque.
    // ⚠️ LES MODES D'AFFICHAGE ONT LE MÊME BESOIN : une tuile qui revient dans
    // le groupe porte son matériau d'origine, et sortirait texturée au milieu
    // d'un modèle en normales. La chaîne des décideurs est celle de
    // `updateTileMaterial` (`DecideursMateriau.js`), à ceci près qu'un décideur
    // peut ne pas être consulté ici (`aLaReapparition`).
    v.tilesRenderer.addEventListener('tile-visibility-change', ({ scene, visible }) => {
        if (!visible || !scene) return;
        if (!unDecideurEstActif(v, true)) return;
        scene.traverse(child => {
            if (!child.isMesh) return;
            // ⚠️⚠️ UN MANDATAIRE DE QUADS EST UN `Mesh`, ET CE TEST NE SUFFIT
            // PLUS. Sous le moteur unifié un nuage n'est plus un
            // `THREE.Points` : ses points sont des quads instanciés, donc
            // `isMesh` est VRAI et cet écouteur leur posait le matériau du
            // mode d'affichage.
            //
            // Le symptôme est spectaculaire et n'a rien d'un défaut de
            // matériau : `MeshNormalMaterial` ignore l'échelle de point que
            // porte NOTRE matériau, donc chaque quad ressort à sa taille
            // unité , des rectangles verts d'UN MÈTRE éparpillés sur le
            // relevé. Signalé à l'usage sur « Arbanats », et
            // mesuré : 112 mandataires portaient `MeshNormalMaterial`.
            //
            // ⚠️ ET L'ÉTAT SURVIVAIT À LA SORTIE DU MODE : d'où la plainte
            // « ça arrive quand je reviens en Couleur ». Un matériau posé
            // ici n'est défait par personne.
            //
            // C'est le piège déjà consigné pour `isPointCloudTile` , « après
            // bascule, `isPoints` tombe à faux, et le raycast des maillages
            // se mettrait à accrocher les quads SANS LEVER LA MOINDRE
            // ERREUR ». Il valait pour les filtres de picking ; il vaut
            // aussi pour les échanges de matériau.
            if (isPointCloudTile(child)) return;
            // ⚠️ MATÉRIAU PARTAGÉ, pas un neuf. Cet écouteur se déclenche à
            // chaque tuile qui redevient visible, donc en rafale pendant une
            // manipulation de caméra : en créer un par tuile faisait
            // compiler un pipeline par tuile sous le moteur unifié.
            const materiau = materiauDecide(v, child, true);
            if (!materiau) return;
            child.material = materiau;
            assurerNormales(child);
        });
    });
}
