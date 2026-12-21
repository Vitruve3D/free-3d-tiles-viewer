/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ModelLoader.js , charger un modèle 3D Tiles dans le viewer
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : `TegulaModelLoader.load(modelPath)` orchestre le chargement complet
 *  d'un modèle. Chaque étape vit dans un module d'une seule question ; `load()`
 *  ne fait que les enchaîner, dans l'ordre où leurs écouteurs doivent se
 *  déclencher :
 *
 *    - `SousSystemes.js`    libérer les sous-systèmes du modèle précédent ;
 *    - `ReglagesTuiles.js`  greffons, stratégie, files, cache et chargeur glTF ;
 *    - `MiseEnPlace.js`     placement du groupe et de la caméra, vue enregistrée ;
 *    - `Revelation.js`      levée du voile ;
 *    - `EcouteursTuile.js`  ce qui se passe à l'arrivée, au changement et à la
 *                           disparition d'une tuile ;
 *    - `EnveloppeModele.js` plans de coupe, bornes de distance, cadrage ;
 *
 *  Il reste ici la préparation (état remis à zéro, moteur de tuiles, POI,
 *  panneaux, plafond de profondeur) et le socle de calage, avec la mise
 *  d'aplomb enregistrée qu'il porte (`appliquerAlignement`).
 *
 *  Dépend de : `three`, `3d-tiles-renderer`, et les modules ci-dessus.
 *
 *  ⚠️ L'ORDRE D'ENREGISTREMENT DES ÉCOUTEURS EST CELUI DE LEUR DÉCLENCHEMENT :
 *  ne pas réordonner les appels `brancher…` de `load()`.
 * ==========================================================================*/

import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';

import { TegulaLightsManager } from './LightsManager.js';
import {
    computeMaxDepthFromTilesetWithManager,
    compterLesRefus,
    compterLesRefusDeLaBibliotheque,
    corrigerComptageMemoire,
    compterLesRedemandes,
    seuilRevelation,
    donnerFilesPropres,
} from '../shared/Utils.js';
import { Chrono, chronoDemande } from '../shared/Chrono.js';
import { libererSousSystemes } from './SousSystemes.js';
import { adresseTilesetPourGlb, TilesetDeGlb } from './GlbNu.js';
import { classerGlb } from '../shared/ClassementPbr.js';
import { estCopc } from '../shared/Copc.js';
import { estGlbNu } from '../shared/TuileUnique.js';
import {
    poserLesPlugins,
    poserLaStrategieDeChargement,
    poserLesFiles,
    poserLeCache,
    brancherLeChargeurGltf,
} from './ReglagesTuiles.js';
import { brancherLeTileset, brancherLaFinDeChargement } from './MiseEnPlace.js';
import { installerLaRevelation } from './Revelation.js';
import { RegulateurSSE } from './RegulateurSSE.js';
import {
    brancherLeChargementDesTuiles,
    brancherLeSuiviDeLaFin,
    brancherLeSuiviDesErreurs,
    brancherLeRedessin,
    brancherLesBascules,
    brancherLaPurge,
    brancherLeMateriauDeMode,
} from './EcouteursTuile.js';

/**
 * Remet à zéro l'état du viewer lié au modèle précédent : moteur de tuiles,
 * sous-systèmes, drapeaux de chargement, révision du cadrage, chrono.
 *
 * @param {object} v          viewer
 * @param {string} modelPath  adresse du `tileset.json` à charger
 */
function reinitialiserLEtat(v, modelPath) {
    // Garantit que la boucle RAF tourne même si le super-low était actif
    // (cas : chargement déclenché par l'API sans interaction DOM préalable)
    if (v._superLowPower) v._exitSuperLowAndWake?.("load");

    v.isPointCloud = null;
    v.isMeshModel = null;

    // Nettoyage ancien modele
    if (v.tilesRenderer) {
        v.tilesRenderer.dispose?.();
        // ⚠️ RETIRER LE SOCLE, pas le groupe : depuis qu'il a un parent,
        // `scene.remove(group)` ne fait plus RIEN et l'ancien modèle
        // resterait dans la scène à chaque changement.
        v.scene.remove(v._socleCalage || v.tilesRenderer.group);
        v._socleCalage = null;
        // Il pose un écouteur et des marqueurs dans la scène : le laisser
        // vivre d'un modèle à l'autre le ferait fuir, exactement comme le
        // POIManager avant son correctif.
        libererSousSystemes(v, ['calageManager']);
    }

    // Fond cartographique de l'ancien modèle : il est calé sur SON repère ENU,
    // donc dépourvu de sens pour le suivant, et il continuerait à télécharger
    // des tuiles pendant tout le chargement. Le libérer ici et pas seulement
    // dans setupBasemap(), qui n'est appelé qu'à modelReady, bien trop tard.
    libererSousSystemes(v, ['basemap']);
    v.emit?.('basemapAvailable', { basemap: null });
    // Sol des ombres : lié à la boîte de l'ancien modèle.
    libererSousSystemes(v, ['solOmbre']);

    v.resetEventManager();
    v.tilesCenter = false;
    v.groundLevelSet = false;
    v.groundLevel = -Infinity;

    if (v._hideLogoRafId) {
        cancelAnimationFrame(v._hideLogoRafId);
        v._hideLogoRafId = null;
    }

    v._logoHidden         = false;
    // ⚠️ Le fondu du voile attend ce drapeau , voir `_lancerFondu`. Remis à
    // faux ici, comme `_logoHidden` : sans cela le second modèle d'une
    // session hériterait du banc d'essai du premier et découvrirait son
    // image longue à voile transparent.
    v._bancFait           = false;
    v._miseEnPlaceFaite   = false;
    v._derniereMiseEnPlace = 0;
    v.ModelType           = null;
    v._tilesLoadEndCount  = 0;
    v._loadProgressHigh   = 0;

    // ⚠️⚠️ CES DEUX-LÀ N'ÉTAIENT REMIS À ZÉRO NULLE PART, seuls de leur
    // voisinage. Sans conséquence tant que seules les deux branches
    // `global` les écrivaient et qu'aucun modèle `local` ne les lisait ;
    // dangereux dès que les quatre branches renseignent le rayon, puisque
    // le second modèle d'une session hériterait du rayon du premier et
    // cadrerait sur une taille qui n'est pas la sienne.
    v._cameraSetByLoadTileset = false;
    v._loadTilesetRadius      = null;
    v._profondeurVue          = 0;
    v._premiereTuileA         = null;
    v._lancerRevelation       = null;
    v._voileForce             = false;
    v._chargementEchoue       = false;

    // Révision du cadrage et des plans de coupe (voir `_reviserEnveloppe`).
    v._derniereRevision   = 0;
    v._diametreRevision   = 0;
    v._revisionsStables   = 0;
    v._poseCamera         = null;
    v._debutChargement    = performance.now();

    // ⏱️ `&chrono=1` , décomposition du temps d'affichage. Créé ICI, au
    // tout début du chargement : le compte à rebours doit partir avant la
    // première requête, sinon la fenêtre réseau est tronquée. L'instance
    // précédente est libérée , son observateur de ressources survivrait au
    // changement de modèle et compterait les tuiles du suivant.
    try {
        v._chrono?.disposer();
        v._chrono = null;
        if (chronoDemande()) v._chrono = new Chrono(v, modelPath);
    } catch (e) {
        console.warn('⏱️ chrono indisponible :', e);
        v._chrono = null;
    }
    // ⚠️ REMIS À ZÉRO À CHAQUE CHARGEMENT : sans cela un modèle en repère
    // local hériterait de la position du modèle précédent, et la
    // simulation d'ensoleillement s'y afficherait à tort.
    v._siteLatLon         = null;
    v._tilesLoadEndedAt   = null;
    v._finalFramePending  = false;
    v._loadProgressBase   = null;
    v._loadProgressBaseLp = 0;
}

/**
 * Prépare le fond de l'écran de chargement (logo) et rend le canevas
 * insensible au pointeur tant que le voile est là.
 *
 * @param {object} v  viewer
 */
function preparerLEcranDeChargement(v) {
    const { width, height } = v.container.getBoundingClientRect();

    if (!v.sceneLogo) {
        v.initLogoScene(width, height);
        const c = v.renderer?.domElement;
        // ⚠️ `none` TANT QUE LE LOGO EST AFFICHÉ. `initLogoScene`
        // l'avait posé, et cette ligne le repassait aussitôt à `auto` : un coup
        // de molette pendant le logo déplaçait la caméra, invisiblement (mesuré,
        // 65 m vers 45 m), ce qui coupait la révision du cadrage A5 et faussait
        // le départ de l'intro. Rendu à `auto` à la levée du voile.
        if (c) { c.style.opacity = "1"; c.style.pointerEvents = "none"; }
    }

    v.activeScene = v.sceneLogo || v.loader?.scene;
    v.activeCam = v.cameraLogo || v.loader?._camera;

    const canvas = v.renderer?.domElement;
    if (canvas) {
        canvas.style.opacity = "1";
        canvas.style.pointerEvents = "none";   // voir plus haut : rendu à la levée du voile
        canvas.style.transition = "";
    }
}

/**
 * Crée le moteur de tuiles du modèle et ses compteurs de diagnostic.
 *
 * @param {object} v          viewer
 * @param {string} modelPath  adresse du `tileset.json`
 */
function creerLeMoteurDeTuiles(v, modelPath) {
    v._deferTilesUpdate = true;

    v.tilesRenderer = new TilesRenderer(modelPath);
    // Cache et files propres au modèle (singletons de module en 0.5, voir l'aide).
    donnerFilesPropres(v.tilesRenderer);
    // ⏱️ Le parcours ne peut être chronométré qu'ICI : le chrono naît cent
    // lignes plus haut, avant que ce moteur existe. Voir brancherParcours().
    v._chrono?.brancherParcours();

    // ⚠️ UN CACHE PLEIN REFUSE LES TUILES *EN SILENCE*.
    //
    // `LRUCache.add()` rend `false` quand `isFull()`, et personne ne lit ce
    // retour : la tuile n'est simplement jamais posée. Aucune erreur, aucun
    // avertissement, et le symptôme est un modèle qui reste grossier ou se
    // troue par endroits , exactement ce qu'on impute d'ordinaire au réseau
    // ou au calcul de niveau de détail.
    //
    // Le compteur ne corrige rien, il rend le fait VISIBLE, par paliers
    // (1, 10, 100…) pour ne pas noyer la console. Un seul message suffit à
    // envoyer le diagnostic au bon endroit , `lruCache.maxSize`, posé plus
    // bas d'après la taille du modèle.
    compterLesRefus(v.tilesRenderer.lruCache, 'modele');
    compterLesRefusDeLaBibliotheque(v.tilesRenderer); // stats.refused, 0.5.3+

    // ⚠️⚠️ ET LE COMPTAGE MÉMOIRE EST CORRIGÉ ICI , voir `octetsDeLaTuile`.
    // Depuis la bascule WebGPU, une tuile de nuage porte DEUX géométries qui
    // partagent un seul tampon, et `estimateBytesUsed` de Three déduplique
    // par géométrie : le cache croyait consommer le double. Sans effet tant
    // que `minSize` bornait avant, mais il devient le facteur limitant dès
    // qu'on relève ce plafond , les deux correctifs vont ensemble.
    // ⚠️⚠️ ÉTEINT PAR DÉFAUT, APRÈS MESURE , et ce n'est PAS
    // parce que le comptage serait faux. Il est juste : une tuile de nuage
    // était bien comptée deux fois depuis la bascule WebGPU.
    //
    // C'est précisément ce qui l'a rendu nuisible. Les seuils du cache
    // (`maxBytesSize` 3 Go, `minBytesSize` 2 304 Mo) ont été calibrés SUR LE
    // COMPTE GONFLÉ : les corriger a DOUBLÉ la mémoire réelle que chaque
    // seuil représente, sans toucher aux seuils. Le garde-fou mémoire ne
    // mordait donc plus du tout, et seul `minSize` plafonnait , sur un
    // nombre de tuiles, grandeur qui ne dit rien de leur poids.
    //
    // MESURÉ sur « Saint-Émilion », séance réelle de l'utilisateur :
    //
    //     RSS                8 911 Mo  ->  16 618 Mo   (+87 %)
    //     cadence au REPOS    16,7 ms  ->   247,9 ms   (4 im/s)
    //     doublons au repos       0 %  ->       39 %
    //     trous à l'écran        non   ->       OUI
    //
    // Les trous sont la signature d'une saturation de mémoire GPU : sous
    // WebGPU une allocation de tampon qui échoue ne lève AUCUNE exception,
    // la tuile est décodée et jamais dessinée.
    //
    // ⚠️ LE RALLUMER EXIGE DE RECALIBRER `maxBytesSize` ET `minBytesSize`
    // sur la mémoire RÉELLE , c'est un chantier de mesure à part, et
    // `&budget_mo=<n>` est là pour le mener. `&comptage=1` l'active.
    let _comptageCorrige = false;
    try { _comptageCorrige = new URLSearchParams(location.search).get('comptage') === '1'; }
    catch { /* hors navigateur */ }
    if (_comptageCorrige) corrigerComptageMemoire(v.tilesRenderer, 'modele');

    // ⚠️⚠️ ET LES RETÉLÉCHARGEMENTS SONT COMPTÉS , le point aveugle qui a
    // laissé passer le thrash du cache : `compterLesRefus` surveille
    // `add()`, or quand le cache tourne en rond ce n'est pas `isFull()` qui
    // opère. Mesuré sur douze minutes d'usage réel : ZÉRO refus compté,
    // pendant que 30 % des requêtes retéléchargeaient une tuile déjà reçue.
    compterLesRedemandes(v, 'modele');
    v.tilesRenderer.setCamera(v.camera);
    v.tilesRenderer.setResolutionFromRenderer(v.camera, v.renderer);
    v.tilesRenderer.group.visible = false;
}

/**
 * Pose les panneaux de l'interface. Le gestionnaire des points d'intérêt est
 * créé par son module (modules/poi.js), une fois le modèle lancé.
 *
 * @param {object} v  viewer
 */
function brancherLesPoiEtLesPanneaux(v) {
    // Panneaux UI
    v.ensureToolsPanelExists();
    const _infoUrl = v.params._apiId
        ? `/api/models/${v.params._apiId}/`
        : './conf/catalog_3d.json';
    v.ensureInfoPanelExists(_infoUrl, v.params._apiId ?? v.params.name);
    v.ensureSettingsPanelExists();

    // La case d'affichage des POI est dans le panneau RÉGLAGES, et c'est
    // `ui/reglages/SectionPoi.js` qui la câble, à la construction du
    // panneau. Un bloc ici viserait `v.toolsPanel`, où elle ne se trouve pas :
    // il ne brancherait jamais rien, en silence.
    //
    // Le doublon n'était d'ailleurs pas souhaitable : deux écouteurs de
    // `change` sur la même case appelaient `setPOIVisibility` deux fois, la
    // seconde par le chemin qui ne met pas `v.showPOIs` à jour.
}

/**
 * Pose le plafond de profondeur du tileset, tout de suite, puis le relève si
 * une tuile arrivée s'en approche.
 *
 * @param {object}  v          viewer
 * @param {string}  modelPath  adresse du `tileset.json`
 * @param {symbol}  loadToken  jeton de ce chargement (anti-course)
 */
function poserLePlafondDeProfondeur(v, modelPath, loadToken) {
    const trRef = v.tilesRenderer;
    const MAX_DEPTH_CEILING  = 60;
    // Repli : 20, soit le double de la plus profonde du catalogue (10).
    // Réglable par `&maxdepth_repli=<n>`.
    let MAX_DEPTH_FALLBACK = 20;
    try {
        const _q = new URLSearchParams(location.search).get('maxdepth_repli');
        const _n = Number(_q);
        if (_q !== null && Number.isFinite(_n) && _n > 0) {
            MAX_DEPTH_FALLBACK = _n;
            console.info(`⚙️ repli de profondeur forcé à ${_n} (défaut 20)`);
        }
    } catch { /* hors navigateur */ }

    const _applyDepth = (depth, origin) => {
        if (v._currentLoadToken !== loadToken) return;
        if (!trRef || trRef !== v.tilesRenderer) return;
        const known = Number.isFinite(depth);
        const applied = known ? Math.min(depth, MAX_DEPTH_CEILING) : MAX_DEPTH_FALLBACK;
        trRef.maxDepth = applied + 1;
        const etMin = v._autoSSE?.min ?? 15;
        (v._autoSSE ||= RegulateurSSE.parDefaut(v)).poserPlancher(etMin);
        // ⚠️ ON POSE LE SEUIL DE PRÉSENTATION, PAS LE PLANCHER. C'est la
        // toute première cible du chargement, et la régulation ne repasse
        // que 250 ms plus tard : écrire le plancher ici lançait une vague de
        // demandes au niveau le plus fin avant même que le modèle soit
        // visible. Même règle que la branche `isLoading` de
        // `RenderLoop.js` et que `etRevelation` plus bas , trois
        // lectures de la même valeur, d'où la constante partagée.
        //
        // ⚠️ `v.params.modelType` EN PLUS DE `v.ModelType` : le type détecté
        // n'est pas encore posé à cet instant sur tous les chemins, et un
        // nuage plafonné à 15 s'afficherait clairsemé.
        const estNuage = v.ModelType === 'pointCloud'
            || v.params?.modelType === 'pointCloud';
        // ⚠️ LE SEUIL VAUT POUR LES DEUX TYPES. Les
        // nuages n'en seraient pas exclus : ils réclameraient le niveau le plus
        // fin dès la première milliseconde , pour une image que personne ne
        // voit encore, et sur des tuiles sept fois plus lourdes que celles
        // d'un maillage (248,7 ko contre 36,2 ko, mesuré sur « zzz » et
        // « molin-high »). Voir `SEUIL_REVELATION_NUAGE`.
        const etDepart = Math.max(etMin, seuilRevelation(estNuage));
        trRef.errorTarget = etDepart;
        if (trRef.group) trRef.group.visible = true;
        console.info(`[DIAG] maxDepth=${trRef.maxDepth} (${origin}), errorTarget=${etDepart} (plancher ${etMin}), group visible=true`);
        // ⚠️ UN PLAFOND TROP HAUT NE COÛTE RIEN, un plafond trop bas
        // TRONQUE. L'asymétrie est totale : au-delà de la profondeur réelle
        // il n'existe plus de nœud à sélectionner, donc `maxDepth` cesse
        // d'avoir le moindre effet. C'est ce qui rend le repli sûr et le
        // pré-parcours inutile , voir le bloc au-dessus.
        v._chrono?.jalon(`maxDepth ${trRef.maxDepth} (${origin})`);
    };

    // ── Le plafond est posé TOUT DE SUITE ────────────────────────────────
    //
    // Plus aucune attente : ni le parcours de l'étage JSON, ni le délai de
    // grâce de 1 500 ms qui le doublait. Le modèle devient visible dès la
    // première image, et la fenêtre pendant laquelle le parcours descendait
    // « cinq niveaux plus bas que nécessaire » disparaît avec elle , c'est
    // elle qui remplissait la file de tuiles dont plus personne ne voulait.
    _applyDepth(NaN, 'repli immédiat');

    // ── Veille auto-corrective ───────────────────────────────────────────
    //
    // La profondeur ne se PRÉ-CALCULE plus, elle se CONSTATE :
    // `tile.internal.depth` est connu pour chaque tuile qui arrive. Si l'une
    // approche le plafond, on relève celui-ci d'un niveau.
    //
    // ⚠️ `d + 2`, et pas `d + 1` : la bibliothèque tronque à
    // `depth + 1 >= maxDepth`, donc pour qu'une tuile de profondeur `d`
    // puisse encore se raffiner il faut `maxDepth >= d + 2`.
    //
    // Sur le catalogue actuel cette veille ne se déclenche JAMAIS , la plus
    // profonde vaut 10 contre un repli de 20. C'est une assurance contre un
    // tileset futur, pas un mécanisme du chemin nominal.
    const _veillerProfondeur = ({ tile }) => {
        if (v._currentLoadToken !== loadToken) return;
        if (!trRef || trRef !== v.tilesRenderer) return;
        const d = tile?.internal?.depth;
        if (!Number.isFinite(d)) return;
        if (d > (v._profondeurVue ?? 0)) v._profondeurVue = d;
        const neuf = Math.min(d + 2, MAX_DEPTH_CEILING + 1);
        if (neuf <= trRef.maxDepth) return;
        trRef.maxDepth = neuf;
        console.info(`[DIAG] maxDepth relevé à ${neuf} , tuile arrivée en profondeur ${d}`);
        v._chrono?.jalon(`maxDepth relevé à ${neuf}`);
    };
    trRef.addEventListener('load-model', _veillerProfondeur);

    // ── `&profondeur=1` : rejouer l'ancien pré-parcours, pour comparer ───
    //
    // Conservé une version, le temps de la campagne de mesure. Il ne fait
    // alors que RESSERRER le plafond déjà posé ci-dessus , il ne retarde
    // plus rien, la révélation ayant déjà eu lieu.
    const _parcourirProfondeur = (() => {
        try { return new URLSearchParams(location.search).get('profondeur') === '1'; }
        catch { return false; }
    })();
    if (_parcourirProfondeur) {
        console.info('⚙️ pré-parcours de profondeur RÉACTIVÉ (comparaison)');
        computeMaxDepthFromTilesetWithManager(trRef?.manager, modelPath)
            .then(depth => _applyDepth(depth, 'profondeur mesurée'))
            .catch(() => console.warn('[DIAG] computeMaxDepth a échoué , repli conservé'));
    }
}

/**
 * Pose la mise d'aplomb enregistrée sur le socle, ou l'identité s'il n'y en a pas.
 *
 * L'alignement est produit par l'outil de calage et vaut
 * `{ quaternion:[x,y,z,w], translation:[x,y,z], echelle }`, exprimé dans le
 * repère du TILESET. Voir `shared/Calage.js` pour son calcul, et le champ
 * `Model3D.alignment` pour sa forme complète.
 *
 * ⚠️ TOUTE ENTRÉE DOUTEUSE RETOMBE SUR L'IDENTITÉ, jamais sur une matrice
 * partielle. Un quaternion tronqué ou un `NaN` venu de la base produirait une
 * matrice invalide, et le modèle disparaîtrait sans message — le pire des
 * symptômes, puisqu'il ressemble à un échec de chargement. Le serveur valide
 * déjà à l'écriture ; ceci est la seconde barrière, du côté qui affiche.
 */
export function appliquerAlignement(socle, alignement) {
    socle.matrix.identity();

    const q = alignement?.quaternion;
    const t = alignement?.translation;
    if (!Array.isArray(q) || q.length !== 4 || !Array.isArray(t) || t.length !== 3) {
        socle.updateMatrixWorld(true);
        return false;
    }
    const e = Number(alignement.echelle ?? 1);
    const nombres = [...q, ...t, e];
    if (nombres.some(x => !Number.isFinite(Number(x))) || !(e > 0)) {
        console.warn('[calage] alignement illisible, ignoré :', alignement);
        socle.updateMatrixWorld(true);
        return false;
    }

    socle.matrix.compose(
        new THREE.Vector3(Number(t[0]), Number(t[1]), Number(t[2])),
        new THREE.Quaternion(Number(q[0]), Number(q[1]), Number(q[2]), Number(q[3])).normalize(),
        new THREE.Vector3(e, e, e),
    );
    socle.updateMatrixWorld(true);
    return true;
}

/**
 * Insère le groupe des tuiles dans la scène par un socle intermédiaire.
 * L'outil de calage, qui travaille sur ce socle, est créé par son module
 * (modules/calage.js), une fois le modèle lancé.
 *
 * ⚠️ LE SOCLE DOIT ÊTRE LE PARENT : la mise d'aplomb d'un relevé non calé est
 * posée sur lui, jamais dans `tilesRenderer.group.matrix`, que le placement
 * (`MiseEnPlace.js`) réécrit dans quatre branches. Il est transparent pour le
 * reste du moteur, qui passe par `matrixWorld`.
 *
 * @param {object} v  viewer
 */
function poserLeSocleDeCalage(v) {
    const socle = new THREE.Group();
    socle.name = 'TegulaSocleCalage';
    socle.matrixAutoUpdate = false;
    appliquerAlignement(socle, v.params?.alignement);
    socle.add(v.tilesRenderer.group);
    v._socleCalage = socle;
    v.scene.add(socle);

    // L'outil de mise d'aplomb (modules/calage.js) repose l'alignement par
    // cette fonction ; un éventuel outil d'un modèle précédent est libéré.
    libererSousSystemes(v, ['calageManager']);
    v.appliquerAlignementSocle = appliquerAlignement;
}

/**
 * Ouvre un `.glb` donné directement : lit son en-tête, fabrique le tileset à
 * tuile unique (`core/GlbNu.js`) et recharge par son adresse `blob:`.
 *
 * ⚠️ ASYNCHRONE, ET SEULEMENT POUR CE CAS : un tileset ordinaire se charge
 * toujours de façon synchrone, à l'identique. Un moteur détruit pendant la
 * lecture de l'en-tête ne charge rien, et son adresse est révoquée.
 *
 * @param {TegulaModelLoader} chargeur
 * @param {string} adresse  adresse du `.glb`
 */
async function ouvrirUnGlbNu(chargeur, adresse) {
    const v = chargeur.v;
    let ouvert;
    try {
        ouvert = await adresseTilesetPourGlb(adresse);
    } catch (e) {
        console.error('[GLB nu] ouverture impossible :', e);
        return;
    }
    const tileset = new TilesetDeGlb(ouvert.url);
    if (v._isDestroyed) { tileset.dispose(); return; }
    libererSousSystemes(v, ['_tuileUnique']);
    v._tuileUnique = tileset;
    reconnaitreLePbr(v, ouvert.doc);
    chargeur.load(ouvert.url);
}

/**
 * Un `.glb` nu dont le descripteur ne dit pas s'il est PBR est classé par le
 * cœur, avec la règle de l'import (`shared/ClassementPbr.js`) : PBR si le
 * classement rend `pbr`, comme le drapeau que le serveur pose à la publication.
 * Les défauts d'ouverture d'un modèle PBR (environnement, lumières) le lisent
 * ensuite, à la révélation. L'environnement est préchargé dès maintenant, en
 * parallèle de la tuile.
 *
 * ⚠️ UN DESCRIPTEUR QUI LE DIT L'EMPORTE, y compris « non » : seul `null`
 * (non renseigné) déclenche le classement.
 *
 * @param {object} v    le moteur
 * @param {object} doc  le morceau JSON du GLB
 */
function reconnaitreLePbr(v, doc) {
    if (v.params.pbr != null) return;
    try {
        v.params.pbr = classerGlb(doc).classement === 'pbr';
    } catch (e) {
        console.warn('[GLB nu] classement PBR impossible :', e);
        v.params.pbr = false;
    }
    v.hdri?.prechargerDefautPbr();
}

/**
 * Ouvre un nuage COPC donné directement : lit son index (`core/SourceCopc.js`) et
 * recharge par l'adresse `blob:` du tileset qui en est tiré. Le code de lecture
 * n'est chargé que dans ce cas.
 *
 * ⚠️ La source est rangée sur le moteur AVANT la première lecture : un moteur
 * détruit pendant l'ouverture l'annule.
 *
 * @param {TegulaModelLoader} chargeur
 * @param {string} adresse  adresse du `.copc.laz`
 */
async function ouvrirUnCopc(chargeur, adresse) {
    const v = chargeur.v;
    try {
        const { SourceCopc } = await import('./SourceCopc.js');
        if (v._isDestroyed) return;

        const source = new SourceCopc(new URL(adresse, document.baseURI).href);
        libererSousSystemes(v, ['_copc']);
        v._copc = source;
        await source.ouvrir({ geolocalise: v.params.georefMode === 'global' });

        // Moteur détruit, ou autre modèle demandé entre-temps.
        if (v._copc !== source) return;
        chargeur.load(source.url);
    } catch (e) {
        if (v._isDestroyed) return;
        console.error('[COPC] ouverture impossible :', e);
        v.emit('modelLoadFailed', { url: adresse, error: e });
    }
}

export class TegulaModelLoader {
    /**
     * @param {object} viewer  l'instance `Tegula3D`, rangée dans `this.v`
     */
    constructor(viewer) {
        this.v = viewer;
    }

    /**
     * Charge un modèle : remet l'état à zéro, crée le moteur de tuiles, règle
     * ses greffons et ses files, puis branche les écouteurs dans l'ordre de
     * leur déclenchement.
     *
     * Un `.glb` nu passe d'abord par `ouvrirUnGlbNu`, qui fabrique son
     * tileset à tuile unique puis rappelle `load` avec l'adresse de celui-ci.
     *
     * Un `.copc.laz` passe de même par `ouvrirUnCopc`.
     *
     * @param {string} modelPath  adresse du `tileset.json`, d'un `.glb` ou d'un
     *                            `.copc.laz`
     */
    load(modelPath) {
        const v = this.v;
        if (estGlbNu(modelPath)) {
            ouvrirUnGlbNu(this, modelPath);
            return;
        }
        if (estCopc(modelPath)) {
            ouvrirUnCopc(this, modelPath);
            return;
        }
        // Le COPC d'un modèle précédent n'a plus rien à lire.
        if (v._copc && v._copc.url !== modelPath) libererSousSystemes(v, ['_copc']);

        // 1. État du modèle précédent
        reinitialiserLEtat(v, modelPath);

        // 2. Écran de chargement et moteur de tuiles
        preparerLEcranDeChargement(v);
        creerLeMoteurDeTuiles(v, modelPath);

        // 3. POI, panneaux, jeton anti-course
        brancherLesPoiEtLesPanneaux(v);

        const loadToken = Symbol('load');
        v._currentLoadToken = loadToken;

        // 4. Plafond de profondeur
        poserLePlafondDeProfondeur(v, modelPath, loadToken);

        // 5. Réglages du moteur de tuiles
        poserLesPlugins(v);
        poserLaStrategieDeChargement(v);
        poserLesFiles(v);
        poserLeCache(v);

        v.tilesRenderer.georefMode = v.params.georefMode;

        v.lights = new TegulaLightsManager(v.scene, v.camera, v.tilesRenderer, v);

        brancherLeChargeurGltf(v);

        // 6. Écouteurs, dans l'ordre de leur déclenchement
        brancherLeTileset(v);
        installerLaRevelation(v);
        brancherLeChargementDesTuiles(v);
        brancherLeSuiviDeLaFin(v);
        brancherLaFinDeChargement(v);
        brancherLeSuiviDesErreurs(v);
        brancherLeRedessin(v);
        brancherLesBascules(v);
        brancherLaPurge(v);
        brancherLeMateriauDeMode(v);

        // 7. Socle de calage
        poserLeSocleDeCalage(v);
    }
}
