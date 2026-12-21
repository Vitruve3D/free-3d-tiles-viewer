/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TegulaLoadersManager.js – Initialisation des loaders 3D (DRACO, KTX2, MeshOpt)
 *  Tegula – (c) 2025
 * ============================================================================
 *
 *  Rôle :
 *  ------
 *   - Créer et préconfigurer les loaders DRACO, KTX2 et MeshOpt utilisés
 *     pour la décompression des modèles 3D chargés via TilesRenderer / GLTFLoader.
 *   - Effectuer un warm-up anticipé des workers de décodage pour réduire la
 *     latence lors du premier chargement de modèle.
 *
 *  Contenu :
 *  ---------
 *   - class TegulaLoadersManager
 *       • constructor(viewer)
 *       • init()  — crée DRACOLoader, KTX2Loader et déclenche le warm-up GLTF ;
 *                   les loaders sont stockés dans viewer.dracoLoader et
 *                   viewer.ktx2Loader pour être réutilisés par TegulaModelLoader.
 *
 *  Dépendances :
 *  -------------
 *   - Three.js (DRACOLoader, GLTFLoader, KTX2Loader, MeshoptDecoder)
 *
 *  Auteur :
 *   Olivier Bigot – Tegula
 *
 *  Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { estUnGlbEntier } from '../shared/TuileUnique.js';

/* ── Textures ETC1S transcodées en BC1 plutôt qu'en BC7 ─────────
 *
 * `KTX2Loader` classe BC7 (8 bits par texel) avant BC1 (4 bits). Pour une
 * source ETC1S , toutes nos sorties , BC7 ne restitue
 * pas plus de détail que la source n'en contient : 4 couleurs alignées par
 * bloc de 4×4 des deux côtés. Mesuré sur 48 tuiles de Vésone : transcodage
 * 7,9 → 3,4 ms par texture, mémoire GPU des textures 8,9 → 4,4 Mo. C'est la
 * mémoire qui faisait refuser des tuiles au cache sur « Église tuile ».
 * Voir docs/audits/AUDIT_RAFFINEMENT_CHARGEMENT.md, § 4. Validé à l'usage.
 *
 * ⚠️ ETC1S SEULEMENT, JAMAIS UASTC. Un UASTC porte plus que ce que BC1 sait
 * dire, et BC7 le restitue presque sans perte : les modèles convertis avant le
 * sont en UASTC et ne doivent rien perdre. La configuration d'un
 * transcodeur est fixée à l'initialisation de ses workers, donc on ne peut pas
 * choisir texture par texture dans un seul pool : un second chargeur, sans
 * BC7, reçoit les ETC1S. Ses workers et ceux du premier ne démarrent qu'au
 * premier transcodage (`init()` paresseux), donc un modèle tout ETC1S n'en
 * lance qu'un seul pool.
 *
 * ⚠️ Une texture avec transparence passe en BC3 et non en BC1 , c'est la
 * table de la bibliothèque (`transcoderFormat[hasAlpha ? 1 : 0]`).
 *
 * ⚠️ L'AIGUILLAGE SE RÈGLE PAR MODÈLE (`reglerCibleETC1S`), il n'est pas fixé
 * à la création : un GLB entier garde le BC7 (voir `init()`), et les chargeurs
 * peuvent servir plusieurs modèles de suite (`params.chargeursPartages`).
 *
 * `?ktx2=bc7` rétablit exactement le comportement d'avant, pour l'A/B.
 */
/**
 * Nombre de workers de décodage : les cœurs du NAVIGATEUR du visiteur, entre
 * 2 et 8 (voir `init()`).
 */
function limiteDeWorkers() {
    return Math.max(2, Math.min(navigator.hardwareConcurrency || 4, 8));
}

/**
 * Décode Meshopt dans des workers (voir le commentaire de `init()`). Le pool
 * est global au module : le rappeler à chaque modèle ne crée rien de plus.
 *
 * @param {number} limite  nombre de workers
 */
function utiliserLesWorkersMeshopt(limite) {
    try {
        MeshoptDecoder.useWorkers?.(limite);
    } catch (e) {
        console.warn('[TegulaLoadersManager] MeshOpt en workers impossible :', e);
    }
}

const KTX2_SUPERCOMPRESSION_BASISLZ = 1;   // ETC1S est toujours en BasisLZ dans un KTX2

function estETC1S(buffer) {
    try {
        // En-tête KTX2 : identifiant (12) puis neuf u32, `supercompressionScheme` au 10e.
        return buffer.byteLength >= 48
            && new DataView(buffer).getUint32(44, true) === KTX2_SUPERCOMPRESSION_BASISLZ;
    } catch (_) { return false; }
}

function cibleBC1PourETC1S(principal, workerLimit) {
    const cfg = principal.workerConfig;
    // Rien à changer si BC7 n'est pas proposé, ou si BC1 ne l'est pas.
    if (!cfg?.bptcSupported || !cfg?.dxtSupported) return;
    if (new URLSearchParams(location.search).get('ktx2') === 'bc7') {
        console.info('⚙️ KTX2 : ETC1S transcodé en BC7 (ktx2=bc7)');
        return;
    }

    const etc1s = new KTX2Loader()
        .setTranscoderPath(principal.transcoderPath);
    etc1s.workerConfig = { ...cfg, bptcSupported: false };
    etc1s.setWorkerLimit?.(workerLimit);

    const creer = principal._createTexture.bind(principal);
    principal.__tegulaBC1Actif = true;
    principal._createTexture = (buffer, config) =>
        principal.__tegulaBC1Actif && estETC1S(buffer)
            ? etc1s._createTexture(buffer, config)
            : creer(buffer, config);

    const liberer = principal.dispose.bind(principal);
    principal.dispose = () => { try { etc1s.dispose(); } catch (_) {} return liberer(); };
    principal.__tegulaKtx2ETC1S = etc1s;
}

/**
 * Active ou coupe, pour le modèle à ouvrir, l'envoi des ETC1S vers BC1.
 * Sans effet si l'aiguillage n'a pas été posé (BC7 ou BC1 non proposés,
 * `?ktx2=bc7`).
 *
 * @param {KTX2Loader} ktx2Loader  le chargeur principal
 * @param {boolean}    actif       vrai : ETC1S en BC1 ; faux : en BC7
 */
function reglerCibleETC1S(ktx2Loader, actif) {
    if (ktx2Loader?.__tegulaKtx2ETC1S) ktx2Loader.__tegulaBC1Actif = actif;
}

/* ── Textures KTX2 embarquées : le tampon va DIRECTEMENT au transcodeur ──────
 *
 * Pour une image embarquée, `GLTFLoader.loadImageSource` crée un `Blob`, une
 * URL objet, puis `KTX2Loader.load` relit cette URL par `fetch` : trois copies
 * et trois appels natifs pour un tampon qu'on a déjà en main. Mesuré sur
 * molin-high pendant un raffinement : 15,1 % du fil principal dans ce détour,
 * 2,8 % une fois supprimé. docs/audits/AUDIT_RAFFINEMENT_CHARGEMENT.md, § 3.3.
 *
 * ⚠️⚠️ C'EST LA SEULE CORRECTION QUI S'APPUIE SUR LES INTERNES DE GLTFLoader :
 * `parser.loadImageSource`, `parser.sourceCache`, `parser.getDependency`.
 * À REVÉRIFIER À CHAQUE MONTÉE DE THREE , si l'une disparaît, le greffon
 * retombe sur le chemin d'origine (voir les gardes), il ne casse rien.
 *
 * ⚠️ SEULES LES IMAGES EMBARQUÉES ET DESTINÉES AU KTX2Loader sont prises : une
 * image par URI, ou une PNG/JPEG, garde le chemin d'origine.
 *
 * ⚠️ LE TAMPON EST TRANSFÉRÉ au worker, donc détaché après coup. Il vient de
 * `getDependency('bufferView')`, qui rend une COPIE propre à cette vue : une
 * image glTF ne partage pas sa vue avec autre chose. Le `sourceCache` garde la
 * PROMESSE de texture, pas le tampon, donc une seconde référence à la même
 * image se sert du clone comme le chemin d'origine.
 *
 * `?ktx2_direct=0` rétablit le chemin d'origine, pour l'A/B.
 */
export function greffonKTX2Direct(ktx2Loader) {
    let actif = true;
    try { actif = new URLSearchParams(location.search).get('ktx2_direct') !== '0'; } catch (_) {}
    return (parser) => ({
        name: 'TEGULA_ktx2_direct',
        beforeRoot() {
            if (!actif || typeof parser.loadImageSource !== 'function'
                || typeof parser.getDependency !== 'function' || !parser.sourceCache) return null;
            const origine = parser.loadImageSource.bind(parser);
            parser.loadImageSource = (index, loader) => {
                const def = parser.json?.images?.[index];
                if (loader !== ktx2Loader || !def || def.bufferView === undefined) return origine(index, loader);
                if (parser.sourceCache[index] !== undefined) {
                    return parser.sourceCache[index].then((t) => t.clone());
                }
                const promesse = parser.getDependency('bufferView', def.bufferView)
                    .then((vue) => new Promise((ok, ko) => ktx2Loader.parse(vue, ok, ko)))
                    .then((texture) => {
                        if (def.extras && typeof def.extras === 'object') Object.assign(texture.userData, def.extras);
                        texture.userData.mimeType = def.mimeType || 'image/ktx2';
                        return texture;
                    });
                parser.sourceCache[index] = promesse;
                return promesse;
            };
            return null;
        },
    });
}

export class TegulaLoadersManager {
    /**
     * @param {object} viewer - instance Tegula3D
     */
    constructor(viewer) {
        this.v = viewer;
    }

    /**
     * Crée et pré-charge DRACO, KTX2 et effectue un warm-up GLTF, ou reprend
     * les chargeurs d'un modèle précédent (`params.chargeursPartages`).
     *
     * ⚠️ CHARGEURS PARTAGÉS : la façade (`TegulaViewer`) garde DRACO et KTX2
     * avec le moteur de rendu, auquel KTX2 est calé (`detectSupport`). Ils
     * évitent de relancer les workers et de recompiler les décodeurs à chaque
     * modèle (une cinquantaine de millisecondes sur la première texture,
     * mesuré). Ce viewer ne les libère pas (`_chargeursPartages`) ; seul
     * l'aiguillage ETC1S est réglé pour ce modèle.
     */
    init() {
        const v = this.v;
        const partages = v.params?.chargeursPartages;
        if (partages?.ktx2Loader && partages?.dracoLoader) {
            this._reprendre(partages);
            return;
        }

        v.dracoLoader = new DRACOLoader()
            .setDecoderPath("/libs/draco/");
        v.dracoLoader.preload();

        v.ktx2Loader = new KTX2Loader()
            .setTranscoderPath("/libs/basis/")
            .detectSupport(v.renderer);

        // Limite basée sur les cœurs du NAVIGATEUR du visiteur (navigator.hardwareConcurrency),
        // pas sur le serveur qui sert le site — le décodage DRACO/KTX2 tourne entièrement
        // côté client, donc cette valeur s'adapte déjà à chaque visiteur quel que soit
        // l'hébergement (local ou OVH prod). Plancher 2 (valeur d'origine, machines faibles),
        // plafond 8 (cohérent avec n_workers=min(8, cpu_count()) côté pipeline serveur).
        // plafond à 2 identifié comme goulot d'étranglement du chargement sur
        // les modèles compacts/denses (beaucoup de tuiles simultanément nécessaires dès la
        // première vue, ex. "moulin-low" — ~275 textures à décoder, sérialisées sur 2 workers
        // seulement, indépendamment du poids des tuiles).
        const workerLimit = limiteDeWorkers();
        v.dracoLoader.setWorkerLimit?.(workerLimit);
        v.ktx2Loader.setWorkerLimit?.(workerLimit);
        // ⚠️ UN GLB ENTIER (conservé tel quel, ou nu) GARDE LE BC7 : on y vise le rendu le plus
        //    fidele, et BC1 (4 bits) abime precisement ce qu'il porte , cartes de
        //    normales et de metal-rugosite, ou chaque canal compte. Le prix est
        //    ~2x la memoire GPU des textures (184 Mo contre 92 pour 138 Mpx), pour
        //    UN fichier sans pyramide. Le gain de BC1 a ete mesure sur des maillages
        //    photogrammetriques massifs, ou la texture porte deja son eclairage.
        cibleBC1PourETC1S(v.ktx2Loader, workerLimit);
        reglerCibleETC1S(v.ktx2Loader, !estUnGlbEntier(v.params));

        // ⚠️⚠️ MESHOPT DÉCODE DANS DES WORKERS, pas sur le fil principal.
        //
        // DRACO et KTX2 recevaient leur pool de workers ; MeshOpt, non.
        // `MeshoptDecoder.decodeGltfBuffer` teste `workers.length > 0` et, à
        // zéro, retombe sur un décodage WASM SYNCHRONE enveloppé dans une
        // promesse (`meshopt_decoder.module.js`, sa ligne 182) : le travail
        // s'exécute donc sur le fil principal, dans la tâche qui l'appelle.
        //
        // Ce n'est pas un cas marginal : `EXT_meshopt_compression` est posé sur
        // TOUTES nos sorties compressées (`compress_batch.mjs`), maillages
        // texturés comme nuages de points. Et la file d'analyse est réglée à 24
        // (`_filesDefaut` dans `ModelLoader.js`), donc jusqu'à 24 décodages
        // pouvaient s'entrelacer sur le fil principal, sans préemption.
        //
        // C'est la signature déjà consignée pour la falaise : à
        // parse=32, « 24,6 s de tâches longues sur 34 » et le débit réseau divisé
        // par trois , le fil principal saturé cesse même de drainer le réseau.
        //
        // ⚠️ `useWorkers` EST ASYNCHRONE et rend une promesse : on ne l'attend
        // pas, `decodeGltfBuffer` sait travailler avant que le pool soit prêt,
        // il retombe simplement sur le chemin synchrone entre-temps.
        //
        // ⚠️ MÊME PLAFOND QUE LES DEUX AUTRES : ces trois pools se disputent les
        // mêmes cœurs, en ouvrir un quatrième plus large déplacerait le goulot
        // au lieu de le lever.
        utiliserLesWorkersMeshopt(workerLimit);

        // Warm-up DRACO/KTX2/MeshOpt (charge les workers en avance)
        //
        // ⚠️ IL VIT DANS `/libs/`, AVEC LES DÉCODEURS QU'IL PRÉCHAUFFE, et plus
        // dans `/models/`. Deux raisons, chacune suffisante :
        //
        // - `/models/` est protégé par `auth_request`, et depuis que `authz`
        // décide dossier par dossier, un dossier qu'aucun
        //   enregistrement ne désigne est REFUSÉ À TOUT LE MONDE. `init` en
        //   était un : le préchauffage rendait donc un 403 en console à chaque
        //   chargement de page, pour tout le monde. Avant cela il ne valait
        //   guère mieux pour un anonyme, qui recevait la page d'accueil en HTML
        //   à la place du GLB ;
        // - `models/` est dans `.gitignore` : le fichier n'a jamais été versé,
        //   et une installation neuve n'en aurait aucun. Le voici dans
        //   `site/public/`, que Vite recopie tel quel.
        try {
            const gltfWarm = new GLTFLoader();
            gltfWarm.setDRACOLoader(v.dracoLoader);
            gltfWarm.setKTX2Loader(v.ktx2Loader);
            gltfWarm.setMeshoptDecoder(MeshoptDecoder);
            gltfWarm.load(
                "/libs/warmup.glb",
                (g) => { g.scene?.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); },
                undefined,
                () => {}
            );
        } catch (e) {
            console.warn("[TegulaLoadersManager] Warm-up skipped:", e);
        }
    }

    /**
     * Reprend les chargeurs d'un modèle précédent : ils sont déjà réglés et
     * chauds, il ne reste qu'à choisir la cible des ETC1S pour ce modèle.
     *
     * @param {{dracoLoader: DRACOLoader, ktx2Loader: KTX2Loader}} partages
     */
    _reprendre(partages) {
        const v = this.v;
        v.dracoLoader = partages.dracoLoader;
        v.ktx2Loader = partages.ktx2Loader;
        v._chargeursPartages = true;
        reglerCibleETC1S(v.ktx2Loader, !estUnGlbEntier(v.params));
        utiliserLesWorkersMeshopt(limiteDeWorkers());
    }
}
