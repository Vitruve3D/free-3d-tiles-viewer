/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  RendererWebGPU.js , le moteur unifié, chargé à la demande
 *  Tegula , (c) 2026
 * ============================================================================
 *
 * ⚠️⚠️ CE MODULE NE DOIT JAMAIS ÊTRE IMPORTÉ STATIQUEMENT. Il ne se rejoint que
 * par `await import('./RendererWebGPU.js')`, et c'est toute sa raison
 * d'être.
 *
 * `three/webgpu` est une SECONDE construction complète de Three.js, de plusieurs
 * centaines de ko. Un `import('three/webgpu')` écrit dans un module chargé
 * d'emblée en hisse une partie dans le paquet principal, et `manualChunks` fait
 * pire en chargeant le tout d'emblée : seul un module dédié, rejoint par
 * `import()`, la garde dans un morceau paresseux.
 *
 * Un visiteur sous WebGL (`?renderer=webgl`, ou repli) ne doit pas payer ce
 * poids. Le `import` statique ci-dessous est donc légitime : c'est la FRONTIÈRE
 * qui est dynamique, pas ce qu'il y a derrière.
 *
 * ⚠️ ET `renderer.init()` EST OBLIGATOIRE AVANT LE PREMIER RENDU : sans lui,
 * `render()` lève `THREE.Renderer: .render() called before the backend is
 * initialized`, et `renderAsync()` est déprécié. La préparation du moteur doit
 * donc précéder `new Tegula3D`, dont le constructeur crée le renderer de façon
 * synchrone.
 */

import { WebGPURenderer, ShadowNode, Line2NodeMaterial, CubeRenderTarget } from 'three/webgpu';
import { vec4 } from 'three/tsl';
// ⚠️ COPIE LOCALE, PAS L'AMONT : le `SkyMesh` de three 0.186 n'a pas d'uniforme
//    `up` et fixe le zénith sur +Y, ce qui met le ciel de travers dans une
//    scène Z-up. Voir l'en-tête du fichier.
import { SkyMesh } from '../vendor/SkyMesh.js';
import { Line2 as Line2TSL } from 'three/examples/jsm/lines/webgpu/Line2.js';
import { chargerLesExtensionsWebGPU } from './ExtensionsWebGPU.js';
import { poserLaTrame } from '../layers/FonduTSL.js';
import { creerFiltreOmbreDouceTSL, majOmbreDouce } from '../layers/OmbreDouceTSL.js';
import { creerMateriauProfondeurOcclusion } from '../layers/ProfondeurOcclusionTSL.js';
import { creerMateriauPointsTSL, geometrieInstancee, libererGeometrieInstancee } from './PointsTSL.js';
import { chronoDemande } from '../shared/Chrono.js';
// ⚠️ LE SENS DE CETTE DÉPENDANCE EST LE BON : `Utils.js` est dans le paquet
// principal, l'importer d'ici ne fait qu'y référencer un module présent.
// L'inverse est interdit , un import de ce fichier-ci depuis le tronc commun
// hisserait `three/webgpu` chez tous les visiteurs.
import { consignerWebGPU, materielWebGPU } from '../shared/Utils.js';
import { preferenceDAlimentation } from '../shared/ChoixMoteur.js';

/**
 * ============================================================================
 *  Le garde que Three.js n'a pas : `ShadowNode.shadowMap` peut valoir `null`
 * ============================================================================
 *
 * ⚠️⚠️ `ShadowNode.updateShadow` fait `shadowMap.depthTexture.version`, et
 * `updateBefore` relit `this.shadowMap.depthTexture.version`, SANS tester
 * `this.shadowMap`.
 *
 * Or ce champ vaut `null` à la construction, et après tout `_reset()`. Poser
 * `light.castShadow = false` fait appeler `shadowNode.dispose()` par
 * `AnalyticLightNode.setup()`, donc `_reset()`, donc `shadowMap = null`. Le
 * nœud reste pourtant inscrit dans les `updateBeforeNodes` de l'état déjà bâti ,
 * `ShadowBaseNode` pose `updateBeforeType = NodeUpdateType.RENDER` dans son
 * CONSTRUCTEUR , et cet état survit dans le cache de constructeurs tant qu'un
 * seul objet de rendu le référence. À l'image suivante, le déréférencement lève,
 * et l'interface gèle.
 *
 * ⚠️ C'EST UNE COURSE, difficile à reproduire : `castShadow` entre dans la clé
 * de cache des objets de rendu. Tout objet REDESSINÉ pendant la fenêtre change
 * de clé, est détruit, et l'état empoisonné est purgé. Il faut qu'un objet NON
 * redessiné garde l'entrée vivante, ce qui est la règle sur un gros modèle dont
 * la plupart des tuiles sont hors du tronc de vue.
 *
 * `poserOmbrePortee` supprime la CAUSE connue. Ce garde ferme la CLASSE, y
 * compris les chemins non énumérés.
 *
 * ⚠️ IL SORT, IL NE RECONSTRUIT PAS : reconstruire demanderait un
 * `NodeBuilder`, dont `updateBefore` ne dispose pas. Le modèle perd son ombre
 * portée sur ce pipeline, il ne gèle pas.
 *
 * ⚠️ ET IL PARLE. Un garde muet changerait un gel en perte d'ombre sans cause
 * apparente. Le compteur est aussi l'instrument : il dit si la course a EU LIEU,
 * ce qu'une absence de plantage ne dit pas.
 *
 * ⚠️ `ShadowNode` est un EXPORT NOMMÉ , pas un `constructor.name`, que Vite
 * minifierait. `PointShadowNode` en hérite sans surcharger `updateBefore` : il
 * est couvert par la même greffe.
 */
export const ombresMortes = { vues: 0, noeuds: 0 };

let _gardePosee = false;

function poserGardeNoeudOmbre() {
    if (_gardePosee) return;      // idempotent : deux moteurs, une seule greffe
    _gardePosee = true;

    let actif = true;
    try { actif = new URLSearchParams(location.search).get('gardeombre') !== '0'; } catch { /* hors navigateur */ }
    try { window.__tegulaOmbresMortes = ombresMortes; } catch { /* idem */ }
    // ⚠️ CROCHET DE DIAGNOSTIC, délibéré. `ShadowNode` n'est joignable que
    //    d'ici : le module n'est rejoint que par `import()`, et rien d'autre ne
    //    l'importe. Sans ce crochet, on ne peut pas compter les rendus de carte
    //    d'ombre depuis la console , or c'est la seule mesure qui dise si notre
    //    gel est opérant, `renderer.shadowMap.autoUpdate` n'existant pas sur ce
    //    moteur. Coût nul, et jamais chargé sous WebGL.
    try { window.__ShadowNode = ShadowNode; } catch { /* idem */ }

    if (!actif) {
        console.warn('[ombres] garde du nœud d’ombre DÉSACTIVÉ par ?gardeombre=0');
        return;
    }

    const vus = new WeakSet();
    const origine = ShadowNode.prototype.updateBefore;

    ShadowNode.prototype.updateBefore = function (frame) {
        // `== null` couvre `null` ET `undefined` : `_reset()` pose l'un, le
        // constructeur l'autre avant tout `setup()`.
        if (this.shadowMap == null) {
            ombresMortes.vues++;
            if (!vus.has(this)) { vus.add(this); ombresMortes.noeuds++; }
            if (ombresMortes.vues === 1) {
                console.warn('[ombres] nœud d’ombre sans carte : image passée. '
                    + 'Ce garde remplace un gel de l’interface , voir '
                    + 'RendererWebGPU.js. Compteur : window.__tegulaOmbresMortes');
            }
            return;
        }
        return origine.call(this, frame);
    };
}

/**
 * ============================================================================
 *  Une passe d'ombre partagée par toutes les tuiles opaques
 * ============================================================================
 *
 * ⚠️⚠️ `Renderer._getShadowNodes` FABRIQUE UN NŒUD PAR MATÉRIAU DÈS QU'IL PORTE
 * UNE `map` : `vec4(0, 0, 0, reference('map', 'texture', material).a)`, pour
 * que l'alpha de la texture découpe l'ombre. Ce nœud entre dans la clé de cache
 * de l'objet de rendu de la passe d'ombre. Or chaque tuile a SA texture : la clé
 * est unique par tuile, et chaque première apparition paie une construction de
 * graphe complète sur le fil principal, dans la passe d'ombre seulement.
 *
 * Pour un matériau OPAQUE, cet alpha ne sert à rien. En three r186, le matériau
 * d'ombre ne recopie de la source QUE `alphaTest`, `alphaMap` et `transparent`
 * (ce dernier valant `transparent || transmission > 0 || transmissionNode ||
 * backdropNode`), et l'alpha n'agit en profondeur que par le test d'alpha.
 * `alphaHash` n'est PAS recopié : il n'agit pas dans la passe d'ombre, avec ou
 * sans cette greffe. On rend donc UN nœud de couleur partagé, celui que porte
 * le matériau d'ombre de Three (`vec4(0, 0, 0, 1)`), et la clé est commune.
 *
 * ⚠️⚠️ LES GLB PBR CONSERVÉS PORTENT DE L'ALPHA : `MASK` pose `alphaTest`,
 * `BLEND` pose `transparent`, `KHR_materials_transmission` pose `transmission`.
 * Les trois passent par le chemin d'origine de Three, sans exception. La
 * condition ci-dessous recopie EXACTEMENT ce que le moteur recopie : toute
 * divergence ferait perdre la découpe d'une ombre feuillue sans rien signaler.
 *
 * ⚠️ LE NŒUD EST RENDU, JAMAIS `null` : le moteur ne repose `colorNode` sur le
 * matériau d'ombre PARTAGÉ que s'il n'est pas nul, il garderait donc celui de la
 * dernière tuile transparente rencontrée, et la clé redeviendrait unique.
 *
 * ⚠️ `depthNode` ET `positionNode` SONT REPRIS À L'IDENTIQUE de Three : un
 * matériau qui déplace ses sommets doit projeter son ombre déplacée.
 *
 * `?ombre_map=1` rend exactement le comportement de Three.
 */
function poserOmbreSansCarte(renderer, vec4) {
    let actif = true;
    try { actif = new URLSearchParams(location.search).get('ombre_map') !== '1'; } catch { /* hors navigateur */ }
    if (!actif || typeof renderer._getShadowNodes !== 'function') return;
    const origine = renderer._getShadowNodes.bind(renderer);
    const couleurPartagee = vec4(0, 0, 0, 1);
    const estNoeud = (n) => !!(n && n.isNode);
    renderer._getShadowNodes = (material) => {
        if (!material || !(material.map && material.map.isTexture)
            || material.alphaTest > 0 || material.alphaMap || material.transparent
            || material.transmission > 0 || estNoeud(material.transmissionNode) || estNoeud(material.backdropNode)
            || estNoeud(material.colorNode) || estNoeud(material.castShadowNode)
            || estNoeud(material.maskShadowNode) || estNoeud(material.maskNode)
            || estNoeud(material.alphaTestNode)) {
            return origine(material);
        }
        const depthNode = estNoeud(material.depthNode) ? material.depthNode : null;
        const positionNode = estNoeud(material.castShadowPositionNode) ? material.castShadowPositionNode
            : estNoeud(material.positionNode) ? material.positionNode : null;
        return { version: material.version, colorNode: couleurPartagee, depthNode, positionNode };
    };
}

/**
 * Dépose sur le moteur les fabriques qui tirent `three/tsl` : elles voyagent
 * sur l'instance pour ne pas entrer dans le paquet principal.
 */
function poserLesFabriquesSurLeMoteur(renderer) {
    // ⚠️⚠️ `SkyMesh` VOYAGE SUR LE MOTEUR, ET CE N'EST PAS UNE COQUETTERIE.
    //
    // `Sky` est un `ShaderMaterial` : sous le moteur unifié il fait échouer le
    // rendu ENTIER, puisqu'il est dans la scène. `SkyMesh` est sa version TSL,
    // et c'est elle qu'il faut construire ici.
    //
    // Mais `SceneManager` ne doit pas l'importer : son module tire `three/tsl`,
    // donc TOUTE la pile du moteur unifié, qui atterrirait dans le paquet
    // principal, celui que reçoit aussi un visiteur sous WebGL.
    //
    // On la dépose donc SUR L'INSTANCE, que `SceneManager` reçoit dans ses
    // paramètres. Aucun import de son côté, aucun fragment déplacé, et la
    // classe n'existe que si le moteur a réellement été préparé.
    renderer.__tegulaSkyMesh = SkyMesh;
    // Même motif pour la cible cubique du ciel cuit en ambiance (`CielEnvironnement`) :
    // la classe du moteur unifié ne doit pas entrer dans le paquet principal.
    renderer.__tegulaCubeRenderTarget = CubeRenderTarget;

    // ⚠️⚠️ MÊME MOTIF POUR `Line2`.
    //
    // `LineMaterial` des exemples est lui aussi un `ShaderMaterial`, que le
    // moteur unifié n'exécute pas. Or la géométrie d'une ligne large n'est PAS
    // un segment : c'est un quad instancié de 2 × 3 unités, que le shader doit
    // étirer entre les deux extrémités et épaissir à la largeur voulue. Privé
    // de ce shader, le quad se dessine TEL QUEL, à l'origine du monde : un
    // grand plan gris, sans rapport avec les points de mesure.
    //
    // La variante à nœuds, `lines/webgpu/Line2.js`, partage `LineGeometry` et
    // `LineSegmentsGeometry` avec la version WebGL : seul le matériau change.
    // Elle voyage sur l'instance pour la même raison que `SkyMesh` , son module
    // tire `three/webgpu`, et `LignesMesure.js` est dans le paquet principal.
    renderer.__tegulaLine2         = Line2TSL;
    renderer.__tegulaLine2Material = Line2NodeMaterial;

    renderer.__tegulaTrame = poserLaTrame;
    // Ombre a penombre variable (sol sous le modele), meme motif : le module
    // tire `three/tsl`.
    renderer.__tegulaOmbreDouceTSL = { creer: creerFiltreOmbreDouceTSL, maj: majOmbreDouce };
    // Carte de profondeur de l'élagage par occlusion (`tools/Occlusion.js`),
    // même motif : le matériau tire `three/tsl`.
    renderer.__tegulaMateriauProfondeur = creerMateriauProfondeurOcclusion;

    // ⚠️ Les nuages de points.
    //
    // WGSL n'a pas de `gl_PointSize` : sous ce moteur, une primitive point fait
    // UN pixel, et la taille réglée au panneau n'aurait aucun effet. Le pendant
    // à nœuds vit dans `PointsTSL.js`, qui tire `three/tsl` : il ne peut pas
    // être importé par `PointCloudManager.js`, qui est dans le paquet principal.
    renderer.__tegulaPointsTSL = creerMateriauPointsTSL;
    renderer.__tegulaPointsGeom = geometrieInstancee;
    renderer.__tegulaPointsLibere = libererGeometrieInstancee;

    // Les couches à nœuds (Splat, Rayons X, Eye Dome Lighting, occlusion) et le
    // fond de carte sous un relevé enfoui sont déposés par l'extension de leur
    // module (`ExtensionsWebGPU.js`).
}

/**
 * Écoute permanente des erreurs WebGPU et filet de repli sur WebGL.
 * @returns {Function} `replierSurWebGL(raison)`, aussi posée sur `window`
 */
function installerLeFiletDeRepli(renderer, mode, _materiel) {
    // ⚠️⚠️ SANS CETTE ÉCOUTE, UNE ERREUR WEBGPU EST STRICTEMENT INVISIBLE.
    //
    // Une erreur de VALIDATION WebGPU ne lève AUCUNE exception JavaScript :
    // elle part dans `uncapturederror`, et si personne n'écoute, le moteur peut
    // cesser de présenter sans qu'une seule ligne rouge paraisse, pendant que la
    // boucle de rendu continue de tourner. Exemple de message qu'elle seule
    // rapporte :
    //
    //   [Buffer (unlabeled)] used in submit while destroyed.
    //     - While calling [Queue].Submit([[CommandBuffer from CommandEncoder
    //       "renderContext_0"]])
    //
    // Elle est donc PERMANENTE, et non derrière un drapeau : une panne muette
    // ne se débogue pas, et le coût est un écouteur.
    //
    // ----------------------------------------------------------------------
    // ⚠️⚠️ LE FILET , CONDITION DU MOTEUR UNIFIÉ PAR DÉFAUT
    //
    // Le symptôme d'une telle erreur est un ÉCRAN GELÉ. Sans filet, le visiteur
    // reste devant une image figée, sans message et sans recours, en concluant
    // que le site est cassé.
    //
    // ⚠️ ON NE REPLIE PAS SUR UNE ERREUR ISOLÉE. Une seule erreur peut être
    // bénigne et l'image continuer de vivre ; recharger la page pour cela
    // serait pire que le mal , l'utilisateur perdrait sa vue, ses cotes et sa
    // saisie en cours. Il faut une RAFALE, signature d'un pipeline refusé à
    // chaque image.
    //
    // ⚠️ ET UNE GARDE CONTRE LA BOUCLE : si le repli a déjà eu lieu dans cette
    // session, on ne recharge plus , sans quoi une machine dont les deux
    // moteurs échouent rechargerait indéfiniment.
    const _FENETRE_MS = 4000;   // la duree sur laquelle on compte
    const _SEUIL      = 8;      // au-dela, c'est une rafale, plus un incident
    const _MARQUE     = 'tegula.repliWebGL';
    let _horodatages  = [];

    function replierSurWebGL(raison) {
        let deja = false;
        try { deja = sessionStorage.getItem(_MARQUE) === '1'; } catch { /* mode prive */ }
        if (deja) {
            console.error('[webgpu] ' + raison + ' , repli DEJA tente dans cette '
                + 'session, on ne recharge pas.');
            // ⚠️⚠️ CETTE BRANCHE SE CONSIGNE AUSSI : y arriver signifie que le
            // repli a DÉJÀ eu lieu et que WebGL échoue à son tour. Les DEUX
            // moteurs sont en défaut chez ce visiteur.
            consignerWebGPU('repli-inutile', raison, { mode, materiel: _materiel });
            return;
        }
        try { sessionStorage.setItem(_MARQUE, '1'); } catch { /* idem */ }
        console.error('[webgpu] ' + raison + ' , repli sur WebGL et rechargement.');
        // ⚠️⚠️ AVANT `location.replace`, ET C'EST TOUT L'ENJEU. Ce qui suit
        // n'existera plus : la page part, ce module n'est même pas rechargé
        // (l'URL porte désormais `renderer=webgl`, donc l'`import()` dynamique
        // n'a pas lieu). Le dépôt en `sessionStorage` est le seul canal par
        // lequel cette information franchit le rechargement.
        consignerWebGPU('repli', raison, {
            mode, materiel: _materiel, erreurs: _horodatages.length,
        });
        try {
            const u = new URL(location.href);
            u.searchParams.set('renderer', 'webgl');
            location.replace(u.toString());
        } catch (e) {
            // Si l'URL est inexploitable, mieux vaut un message qu'un ecran mort.
            console.error('[webgpu] repli impossible :', e);
        }
    }

    function _compterErreur() {
        const t = Date.now();
        _horodatages.push(t);
        _horodatages = _horodatages.filter(x => t - x < _FENETRE_MS);
        if (_horodatages.length >= _SEUIL) {
            replierSurWebGL(_horodatages.length + ' erreurs de validation en '
                + (_FENETRE_MS / 1000) + ' s');
        }
    }

    try { window.__tegulaReplierSurWebGL = replierSurWebGL; } catch { /* hors navigateur */ }

    try {
        const device = renderer.backend?.device;
        if (device) {
            device.addEventListener?.('uncapturederror', (e) => {
                const msg = e.error?.message || String(e.error);
                console.error('[webgpu] erreur de validation non captee :', msg);
                // ⚠️ ON CONSIGNE CHAQUE ERREUR, PAS SEULEMENT LES RAFALES. Une
                // erreur isolée ne replie pas , à juste titre , mais elle dit
                // que le moteur unifié souffre sur ce matériel, et c'est le
                // signal qui arrive AVANT la panne. Le journal est borné, une
                // rafale ne peut donc pas le faire déborder.
                consignerWebGPU('validation', msg, { mode, materiel: _materiel });
                _compterErreur();
            });
            // ⚠️⚠️ « destroyed » N'EST PAS UNE PANNE, C'EST NOTRE PROPRE
            // DÉMONTAGE. La spécification réserve ce motif au périphérique
            // détruit par `GPUDevice.destroy()` , tout le reste arrive en
            // « unknown ». Or `Tegula3D.destroy()` appelle `renderer.dispose()`,
            // qui détruit le périphérique : la promesse `lost` se résout donc à
            // CHAQUE changement de modèle. Une erreur rouge sur un démontage
            // réussi userait le seul canal qui doit rester digne de foi.
            //
            // ⚠️ ON NE SE CONTENTE PAS DU MOTIF : un périphérique détruit SANS
            // que nous ayons démonté désignerait un tiers qui le détruit dans
            // notre dos , anomalie réelle, qui doit rester visible. D'où le
            // drapeau posé par notre propre `dispose`.
            device.lost?.then?.((info) => {
                if (info.reason === 'destroyed' && renderer.__tegulaDemontage) {
                    console.info('[webgpu] peripherique libere avec le moteur.');
                    return;
                }
                console.error('[webgpu] peripherique perdu :', info.reason, info.message);
                consignerWebGPU('peripherique-perdu', info.message,
                    { raison: info.reason, mode, materiel: _materiel });
                // Un peripherique perdu ne revient pas : rien ne sera plus
                // dessine, il n'y a donc pas de seuil a attendre.
                replierSurWebGL('peripherique perdu , ' + info.reason);
            });
        } else {
            console.warn('[webgpu] peripherique introuvable : les erreurs de '
                + 'validation resteront invisibles.');
        }
    } catch (e) {
        console.warn('[webgpu] ecoute des erreurs impossible :', e);
    }

    return replierSurWebGL;
}

/**
 * Contourne la fuite de three r186 (écouteurs de textures) et enveloppe
 * `dispose` : drapeau de démontage, retrait des écouteurs, retrait de la
 * fonction globale de repli.
 */
function contournerLaFuiteDeTextures(renderer, replierSurWebGL) {
    // ⚠️⚠️ FUITE DE three r186, CONTOURNÉE ICI : SANS CE CONTOURNEMENT, CHAQUE
    // RENDERER RESTE EN MÉMOIRE POUR TOUJOURS, AVEC SA SCÈNE ENTIÈRE.
    //
    // `Textures.updateTexture` pose sur chaque texture un écouteur `dispose`
    // qui CAPTURE le gestionnaire de textures (`this`), donc le backend, donc
    // le canevas, dont les écouteurs capturent le viewer. Pour une texture
    // qu'on libère, l'écouteur se retire de lui-même (`_destroyTexture`). Mais
    // `DFG_LUT`, la table PBR, est un objet GLOBAL de module (`let lut` dans
    // `three.webgpu.js`) que personne ne libère : elle cumule un écouteur par
    // renderer ouvert. Et `Textures.dispose()` ne fait que remplacer sa
    // `WeakMap`, il ne retire rien.
    //
    // On suit donc, par `WeakRef`, les textures que CE renderer initialise, et
    // l'on retire son écouteur de celles qui survivent à sa destruction. Un
    // `WeakRef` ne retient pas la texture : les tuiles libérées restent
    // collectables.
    const _suivies = [];
    try {
        const T = renderer._textures;
        if (T && typeof T.updateTexture === 'function') {
            const _majOriginale = T.updateTexture.bind(T);
            T.updateTexture = function (texture, options) {
                const connue = T.has(texture);
                const res = _majOriginale(texture, options);
                if (!connue && T.has(texture)) _suivies.push(new WeakRef(texture));
                return res;
            };
        }
    } catch (e) {
        console.warn('[webgpu] suivi des textures impossible :', e);
    }
    const _retirerEcouteursTextures = () => {
        const T = renderer._textures;
        if (!T) return;
        for (const ref of _suivies) {
            const tex = ref.deref();
            if (!tex || !T.has(tex)) continue;
            try {
                const f = T.get(tex).onDispose;
                if (f) tex.removeEventListener('dispose', f);
            } catch (_) { /* une texture à la fois, jamais tout le démontage */ }
        }
        _suivies.length = 0;
    };

    // Le drapeau `__tegulaDemontage`, lu par l'écoute de `device.lost`, est posé
    // en enveloppant `dispose` : le démontage passe aussi par `RendererManager`,
    // et deux appelants à tenir à jour finiraient par diverger.
    const _disposeOriginal = typeof renderer.dispose === 'function'
        ? renderer.dispose.bind(renderer) : null;
    if (_disposeOriginal) {
        renderer.dispose = function () {
            renderer.__tegulaDemontage = true;
            // AVANT l'original : `Textures.dispose()` vide la `WeakMap` qui
            // porte les écouteurs à retirer.
            try { _retirerEcouteursTextures(); } catch (_) { /* idem */ }
            // ⚠️ La fonction globale capture ce moteur : sans ce retrait elle
            // le garde en vie jusqu'a l'ouverture du modele suivant.
            try {
                if (window.__tegulaReplierSurWebGL === replierSurWebGL) {
                    window.__tegulaReplierSurWebGL = undefined;
                }
            } catch { /* hors navigateur */ }
            return _disposeOriginal();
        };
    }
}

/**
 * Construit le moteur unifié et attend son initialisation.
 *
 * ⚠️⚠️ **DEUX BACKENDS, ET LA COMPARAISON ENTRE EUX EST L'INSTRUMENT.** Le
 * moteur unifié tourne au choix sur WebGPU ou sur WebGL 2, ce qui sépare les
 * deux causes d'un écart avec l'ancien `WebGLRenderer` :
 *
 * | | ce qui change | ce qui reste |
 * |---|---|---|
 * | `WebGLRenderer` → unifié `forceWebGL` | la machinerie Three.js (matériaux à nœuds, TSL) | le backend, WebGL 2 |
 * | unifié `forceWebGL` → unifié WebGPU | le backend | la machinerie |
 *
 * ⚠️ `forceWebGL` N'EST PAS UNE ROUE DE SECOURS pour notre code : il refuse
 * `ShaderMaterial` exactement comme le backend WebGPU , « THREE.NodeBuilder:
 * Material "ShaderMaterial" is not compatible ». Les mêmes neutralisations lui
 * sont donc nécessaires. C'est un instrument de mesure, pas un repli.
 *
 * `trackTimestamp` demande au backend des requêtes d'horodatage GPU, que les
 * DEUX backends savent ouvrir : le temps GPU réel est comparable entre eux, là
 * où le temps processeur de soumission ne dit rien du travail de la carte.
 *
 * @param {string} mode 'webgpu' ou 'webgl2'
 * @returns {Promise<object>} le moteur, initialisé et prêt à rendre
 */
export async function creerRendererWebGPU(mode = 'webgpu') {
    // Posée ICI et pas au chargement du module : la greffe ne doit exister que
    // si l'on emprunte réellement le moteur unifié.
    poserGardeNoeudOmbre();
    const renderer = new WebGPURenderer({
        antialias: true,
        ...preferenceDAlimentation(navigator.userAgent),
        forceWebGL: mode === 'webgl2',
        // ⚠️ APPARIÉ À `?chrono=1`, ET CE N'EST PAS UN RÉGLAGE DE CONFORT.
        //
        // `trackTimestamp` fait ouvrir des requêtes d'horodatage GPU à chaque
        // image, et elles doivent être RÉSOLUES. Le seul appel à
        // `resolveTimestampsAsync` vit dans le bloc de rapport de
        // `RenderLoop.js`, qui ne s'exécute que sous `?chrono=1`. Posé
        // inconditionnellement, le réservoir saturerait à chaque session
        // (« Maximum number of queries exceeded »). C'est un instrument de
        // mesure : il s'allume avec celui qui le lit.
        trackTimestamp: chronoDemande(),
    });
    // Les fabriques des modules se chargent PENDANT l'initialisation du moteur,
    // et sont posées avant qu'il soit rendu (core/ExtensionsWebGPU.js).
    const extensions = chargerLesExtensionsWebGPU();
    await renderer.init();
    poserOmbreSansCarte(renderer, vec4);

    // ⚠️⚠️ RELEVÉ ICI, ET UNE SEULE FOIS. L'adaptateur n'existe qu'après
    // `init()`, et un périphérique PERDU ne le rend plus : le lire au moment de
    // l'incident donnerait un objet vide précisément dans le cas qui compte.
    const _materiel = materielWebGPU(renderer);

    poserLesFabriquesSurLeMoteur(renderer);
    Object.assign(renderer, await extensions);
    const replierSurWebGL = installerLeFiletDeRepli(renderer, mode, _materiel);
    contournerLaFuiteDeTextures(renderer, replierSurWebGL);

    return renderer;
}
