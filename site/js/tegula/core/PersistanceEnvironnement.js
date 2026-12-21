/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  PersistanceEnvironnement.js , `light_settings.environnement`, écrit et relu
 * ============================================================================
 *
 *  Rôle : pour chaque clé de `light_settings.environnement` (ciel, exposition,
 *  ombres, soleil, HDRI, nuage, et celles que les modules
 *  inscrivent), la lecture de l'état à enregistrer (`lire`) et sa restitution
 *  (`restituer`), côte à côte : ce qui s'écrit se relit au même endroit.
 *  L'ensoleillement fait exception, sa restitution est la fonction
 *  `restituerEnsoleillement`.
 *
 *  Appelants : `ConfigScene.getLightsConfig` (enregistrement) et
 *  `TegulaLightsManager` (chargement d'un modèle).
 *
 *  Dépendances : three, shared/Utils.js, shared/CranTranche.js.
 *
 *  ⚠️ Les noms des clés sont enregistrés en base : aucun ne se renomme.
 *  ⚠️ Une clé ABSENTE à la restitution laisse l'état inchangé.
 * ============================================================================
 */

import * as THREE from 'three';
import { finesseAEnregistrer } from '../shared/CranTranche.js';
import { tailleAEnregistrer } from '../shared/ReglagesNuage.js';

/**
 * Une entrée par clé, dans l'ordre d'écriture.
 * `lire` reçoit `{ sceneManager, edlLayer, renderer, viewer }` ; `restituer`
 * reçoit le gestionnaire des lumières (`m`), l'environnement enregistré
 * (`env`) et le gestionnaire de scène (`sm`) ; `rang` fixe l'ordre de
 * restitution (le plus petit d'abord). Une clé sans `rang` n'est pas restituée
 * par `restituerEnvironnement` (le soleil, voir `restituerEnsoleillement`).
 *
 * Un module inscrit sa propre clé par `inscrireReglage`.
 */
const REGLAGES = {
    ciel: {
        rang: 50,
        lire: ({ sceneManager }) => ({
            actif:           sceneManager.isSkyEnabled(),
            elevation:       sceneManager.SKY_ELEVATION,
            azimut:          sceneManager.SKY_AZIMUTH,
            turbidite:       sceneManager.SKY_TURBIDITY,
            rayleigh:        sceneManager.SKY_RAYLEIGH,
            mieCoefficient:  sceneManager.SKY_MIE_COEFF,
            mieDirectionalG: sceneManager.SKY_MIE_G,
            nuages:          sceneManager.SKY_CLOUDS,
            nuagesCouleur:   `#${new THREE.Color(sceneManager.SKY_CLOUD_COLOR).getHexString()}`,
        }),
        restituer(m, env, sm) {
            if (env.ciel) {
                const c = env.ciel;
                // Les paramètres AVANT la création : `enableSky` les lit au moment
                // de construire le mesh, et un ciel déjà en place se met à jour par
                // `setSkyParams`. Poser les valeurs d'abord couvre les deux cas.
                sm.setSkyParams({
                    elevation: c.elevation, azimuth: c.azimut, clouds: c.nuages,
                    cloudColor: c.nuagesCouleur != null
                        ? parseInt(String(c.nuagesCouleur).replace('#', ''), 16) : undefined,
                    turbidity: c.turbidite, rayleigh: c.rayleigh,
                    mieCoefficient: c.mieCoefficient, mieDirectionalG: c.mieDirectionalG,
                });
                if (c.actif && !sm.isSkyEnabled())      sm.enableSky();
                else if (c.actif === false && sm.isSkyEnabled()) sm.disableSky();
                else if (c.actif) sm.setSkyParams({});   // ré-applique sur le mesh neuf
            }
        },
    },

    exposition: {
        rang: 40,
        // L'exposition fait partie de l'environnement : c'est le levier le plus
        // direct quand une scène entière paraît trop sombre, et le moins coûteux,
        // un simple uniform (voir « Rendu tonal » dans CLAUDE.md).
        lire: ({ renderer }) => renderer ? renderer.toneMappingExposure : null,
        restituer(m, env) {
            if (env.exposition != null && m.renderer) {
                // Uniform pur : à la différence de l'OPÉRATEUR tonal, changer
                // l'exposition ne recompile aucun matériau.
                m.renderer.toneMappingExposure = env.exposition;
                m.panneau.refleterExposition(env.exposition);
            }
        },
    },

    ombres: {
        rang: 90,
        // Ombres portées : finesse de la carte.
        //
        // ⚠️⚠️ ON ENREGISTRE LE CHOIX, JAMAIS LA TAILLE EFFECTIVE.
        // `directionalLight.shadow.mapSize` porte bien la taille, mais elle ne
        // distingue pas « 2048 choisi » de « automatique, qui rend 2048
        // aujourd'hui » : l'écrire figerait l'automatique à sa valeur du jour, et
        // le modèle cesserait de suivre la table si celle-ci changeait.
        // `null` = automatique.
        //
        // ⚠️ Le gestionnaire des lumières se lit sur `viewer.lights`, tiré du
        // contexte `{ sceneManager, edlLayer, renderer, viewer }`. Un champ
        // inexistant rendrait `null` en SILENCE, et la résolution ne serait
        // jamais enregistrée.
        lire: ({ viewer }) => ({ resolution: viewer?.lights?._resolutionOmbre ?? null }),
        restituer(m, env) {
            // ⚠️ `env.ombres` absent = INCHANGÉ, `resolution: null` = AUTOMATIQUE.
            // Les deux se distinguent : une configuration sans la clé n'impose
            // rien ; une clé à `null` dit « automatique », ce qui est une intention.
            if (env.ombres && Object.hasOwn(env.ombres, 'resolution')) {
                // ⚠️ PAR `definirResolutionOmbre`, jamais par `mapSize` en direct :
                // c'est elle qui dégèle la carte (`_shadowCtl.lightMoved`) et qui
                // réveille la boucle, sans quoi la taille restituée ne serait
                // dessinée qu'au prochain mouvement de caméra.
                m.definirResolutionOmbre(env.ombres.resolution);
                // ⚠️ ET LE PANNEAU DOIT SE RESYNCHRONISER. Il est bâti sur un
                // `fetch` de gabarit, cette restitution arrive à `tiles-load-end` :
                // sans cela le cran actif serait faux, et le premier clic partirait
                // d'un état qui n'est pas celui du moteur.
                m.panneau._refleterResolutionOmbre?.();
            }
        },
    },

    soleil: {
        // Ensoleillement : « Lier l'éclairage au soleil », « Ensoleillement
        // réel » (date et heure saisies) et « Ciel comme ambiance ».
        //
        // ⚠️ ON ENREGISTRE L'INTENTION, jamais l'élévation qui en découle : elle
        // est déjà dans `ciel`. `null` si le panneau n'existe pas (licence sans
        // Réglages) : la restitution traite l'absence comme « inchangé ».
        lire: ({ viewer }) => viewer?._soleilUI?.lire?.() ?? null,
    },

    hdri: {
        rang: 30,
        // Éclairage d'environnement par image (HDRI), objets seulement.
        // ⚠️ ON ENREGISTRE LE CHOIX (identifiant, intensité, rotation),
        // jamais la texture ni rien de dérivé. `null` hors objets et sans
        // panneau : la restitution traite l'absence comme « inchangé ».
        lire: ({ viewer }) => viewer?.hdri?.disponible ? viewer.hdri.lire() : null,
        restituer(m, env) {
            // ── Éclairage d'environnement (HDRI) ─────────────────────────────
            //
            // ⚠️ ABSENT = INCHANGÉ. `restituer` BORNE ce qui arrive de la base
            //    (identifiant inconnu = aucun, valeurs hors plage rabattues).
            if (env.hdri && m.v?.hdri) {
                m.v.hdri.restituer(env.hdri);
            }
        },
    },

    nuage: {
        rang: 110,
        // Réglages propres aux nuages de points : leur taille fait partie de
        // l'ASPECT du modèle autant que l'intensité d'une lumière.
        lire: ({ viewer }) => viewer?.pointCloudManager ? {
            // ⚠️⚠️ L'ASPECT EST DÉCRIT PAR LE RAPPORT « un disque vaut
            // N espacements », pas par une longueur : une longueur ne vaut que dans
            // la vue où elle est posée, la densité affichée variant fortement entre
            // l'extérieur et l'intérieur d'un édifice. La longueur est écrite
            // aussi ; à la restitution, `rapportTaille` l'emporte.
            ...tailleAEnregistrer(
                viewer.tailleNuageReglee ? {
                    rapport: viewer.pointCloudManager.getRapportTaille(),
                    taille:  viewer.pointCloudManager.getPointSize(),
                } : null,
                viewer.tailleNuageEnBase),
            // ⚠️ LA FINESSE N'EST ENREGISTRÉE QUE SI UN PRÉRÉGLAGE EST CHOISI. Sans
            // préréglage le SSE est adaptatif et `errorTarget` vaut ce que la
            // régulation impose à l'instant du clic : l'enregistrer figerait une
            // valeur de passage.
            //
            // ⚠️⚠️ « Choisi » se lit sur le drapeau `_autoSSE.preset`, jamais sur
            // `min === max` : un préréglage conserve le plafond, les deux bornes
            // diffèrent donc le plus souvent.
            finesse: finesseAEnregistrer(viewer._autoSSE),
            // ⚠️ L'OMBRAGE DU RELIEF EST ENREGISTRABLE parce qu'il est allumé par
            // défaut : un propriétaire qui n'en veut pas sur son relevé doit
            // pouvoir le garder éteint.
            ombrage: viewer.edlLayer?.ombrageCouleur ?? null,
        } : null,
        restituer(m, env) {
            // Taille des points et finesse de détail.
            const n = env.nuage;
            if (n) {
                // Retenu pour le prochain enregistrement (voir `tailleAEnregistrer`).
                // ⚠️ Seulement quand le bloc est présent : une restitution sans
                // nuage ne change rien, la taille mémorisée comprise.
                m.v.tailleNuageEnBase = n;
                // ⚠️ IL PASSE PAR LE PANNEAU, jamais directement par la couche :
                // c'est lui qui tient le drapeau « l'utilisateur a choisi », sans
                // quoi `appliquerType` reposerait le défaut par-dessus , et l'ordre
                // des deux avis n'est pas garanti.
                if (n.ombrage != null) {
                    const p = m.v?.uiManager?.ssaoPanel ?? m.v?.ssaoPanel;
                    if (p?.appliquerOmbrageEnregistre) p.appliquerOmbrageEnregistre(n.ombrage);
                    else if (m.v?.edlLayer) m.v.edlLayer.ombrageCouleur = n.ombrage;
                }

                // ⚠️⚠️ `{ herite: true }`, ET SURTOUT PAS UN APPEL NU : sans option,
                // `setPointSize` pose `_tailleImposee` et arrête l'adaptation POUR
                // TOUJOURS. Ici la longueur est appliquée telle quelle (l'aspect
                // enregistré est préservé), puis convertie en rapport à la première
                // mesure d'espacement.
                if (n.rapportTaille != null) {
                    m.v?.pointCloudManager?.setRapportTaille?.(n.rapportTaille);
                } else if (n.taillePoints != null) {
                    m.v?.pointCloudManager?.setPointSize(n.taillePoints, { herite: true });
                }
                // ⚠️ POSÉE APRÈS `_tuneQueuesForPointCloud`, et c'est voulu : celle-ci
                // pose le défaut de `_autoSSE` à la détection du type, avant cette
                // restitution déclenchée par `tiles-load-end`. L'ordre inverse
                // effacerait le préréglage enregistré sans rien signaler.
                if (n.finesse != null) {
                    if (m.v?.tilesRenderer) m.v.tilesRenderer.errorTarget = n.finesse;
                    if (m.v?._autoSSE) {
                        // ⚠️⚠️ LE PLAFOND EST RENDU, PAS FIGÉ, même règle que le
                        // panneau : `max = n.finesse` supprimerait la montée pendant les
                        // déplacements par construction, et un préréglage fin rendrait
                        // le modèle saccadé pour tous ses visiteurs.
                        m.v._autoSSE.poserPreset(n.finesse);
                    }
                }
            }
        },
    },
};

/**
 * Inscrit une clé de `light_settings.environnement`. Une clé déjà connue est
 * remplacée à sa place ; une clé neuve s'écrit après les autres.
 *
 * ⚠️ Le nom de la clé est enregistré en base : il ne se renomme jamais.
 *
 * @param {string} cle
 * @param {{ lire: Function, restituer?: Function, rang?: number }} reglage
 */
export function inscrireReglage(cle, reglage) {
    REGLAGES[cle] = reglage;
}

/**
 * Les clés à restituer, dans l'ordre : chaque étape peut lire ce que les
 * précédentes ont posé.
 *
 * @returns {string[]}
 */
function ordreDeRestitution() {
    return Object.entries(REGLAGES)
        .filter(([, reglage]) => typeof reglage.rang === 'number')
        .sort(([, a], [, b]) => a.rang - b.rang)
        .map(([cle]) => cle);
}

/**
 * L'environnement à enregistrer.
 *
 * @param {object} contexte  `{ sceneManager, edlLayer, renderer, viewer }`
 * @returns {object|null} `null` sans gestionnaire de scène.
 */
export function lireEnvironnement(contexte) {
    if (!contexte.sceneManager) return null;
    return Object.fromEntries(
        Object.entries(REGLAGES).map(([cle, reglage]) => [cle, reglage.lire(contexte)]),
    );
}

/**
 * Restitue l'environnement enregistré avec les lumières (hors ensoleillement,
 * voir `restituerEnsoleillement`).
 *
 * Absent d'une configuration, il ne touche à rien : le modèle garde le ciel par
 * défaut de son mode de géoréférencement.
 *
 * @param {object} m    le gestionnaire des lumières
 * @param {object} env  `light_settings.environnement`
 */
export function restituerEnvironnement(m, env) {
    const sm = m.v?.sceneManager;
    if (!env || !sm) return;

    for (const cle of ordreDeRestitution()) REGLAGES[cle].restituer(m, env, sm);

    // ⚠️ LES CURSEURS DU PANNEAU SONT CONSTRUITS AVANT CETTE RESTITUTION.
    // Le panneau est bâti au chargement de la page, sur un `fetch` de
    // gabarit, alors que cette méthode s'exécute à `tiles-load-end`. Il lit
    // donc l'état par défaut de la couche EDL et du nuage, et l'afficherait
    // ensuite indéfiniment : réglages justes à l'écran, curseurs faux, et le
    // premier glissé écraserait le tout. D'où cet avis, que le panneau
    // attend pour se resynchroniser.
    m.v?.emit?.('environnementApplique');
}

/**
 * Restitue l'ensoleillement, APRÈS les lumières.
 *
 * ⚠️ EN DERNIER : la liaison au soleil prend un instantané des lumières comme
 * RÉFÉRENCE « plein soleil » (`_avantLien`), elles doivent donc être déjà
 * restituées. Le ciel, restitué avant, fournit élévation et azimut.
 *
 * PAR LE PANNEAU, qui tient les cases et les curseurs ; s'il n'existe pas encore
 * (gabarit chargé par fetch), le choix est gardé et rejoué à sa construction.
 * Absent = INCHANGÉ.
 *
 * @param {object} m       le gestionnaire des lumières
 * @param {object} soleil  `light_settings.environnement.soleil`, ou rien
 */
export function restituerEnsoleillement(m, soleil) {
    if (soleil && m.v) {
        m.v._soleilEnregistre = soleil;
        m.v._soleilUI?.appliquer?.(soleil);
        // L'ensoleillement réel a déplacé le soleil du ciel : les curseurs de
        // hauteur et d'azimut doivent le suivre.
        m.v.emit?.('environnementApplique');
    }
}
