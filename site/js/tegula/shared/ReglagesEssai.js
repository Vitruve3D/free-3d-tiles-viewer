/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ReglagesEssai.js , réglages d'essai lus dans l'adresse
 *  Tegula , (c) 2025
 * ============================================================================
 *
 * Rôle : lire les paramètres d'adresse qui règlent la boucle de rendu, avec leur
 * valeur par défaut, et dire si la machine suit le profil tactile
 * (`profilTactile`, lu par la boucle, `ModelLoader` et `PointCloudManager`).
 *
 * Réglages d'adresse, lus ici : `diag`, `montee`, `fps`, `porte`, `files_arret`,
 * `sse`, `parcours`, `mobile`, `geste_leger`, `rattrapage_doux`,
 * `revelation_delai`.
 *
 * Dépendances : `pointeurGrossier` (`Pointeur.js`). Aucune dépendance à Three.js
 * ni à la boucle de rendu.
 *
 * ⚠️ Chaque lecteur a sa propre durée de vie :
 *  - `_DIAG_MESURE` et `_MONTEE_MAILLAGE` sont lus au CHARGEMENT du module, et
 *    la sonde de mesure pose alors ses écouteurs globaux ;
 *  - `plafondCadence`, `_porteActive`, `_arretFilesActif` et `plancherMaillage`
 *    sont mémorisés au premier appel ;
 *  - `intervalleParcours` est mémorisé sur le viewer ;
 *  - `profilTactile` relit l'adresse à chaque appel.
 *
 * Auteur : Olivier Bigot , Tegula
 * Licence : Mozilla Public License 2.0 (MPL-2.0), voir le fichier LICENSE.
 * ============================================================================
 */

import { pointeurGrossier } from './Pointeur.js';

/**
 * La machine suit-elle le profil tactile (moins de finesse, cache borné) ?
 *
 * Oui sur un appareil à pointeur grossier, sauf `?mobile=0`. Le résultat n'est
 * pas mémorisé : chaque appel relit l'adresse.
 *
 * @returns {boolean}
 */
export function profilTactile() {
    return pointeurGrossier() && new URLSearchParams(location.search).get('mobile') !== '0';
}

// Sonde de l'outil de mesure, allumee par `?diag=mesure`. Elle capte aussi ce
// qui serait AVALE : un rejet de promesse non gere ne remonte nulle part.
export const _DIAG_MESURE = (() => {
    try { return new URLSearchParams(location.search).get('diag') === 'mesure'; }
    catch { return false; }
})();
if (_DIAG_MESURE) {
    addEventListener('error', (e) => console.log('[diag mesure] erreur globale :', e.message, e.filename, e.lineno));
    addEventListener('unhandledrejection', (e) => console.log('[diag mesure] promesse rejetee :', e.reason));
}

// ⚠️⚠️ `&montee=1` rétablit la montée du SSE des maillages, pour l'A/B.
//
// Un maillage se raffine en REPLACE : monter `errorTarget` ne fait pas
// qu'attendre, cela RETIRE les tuiles enfants déjà chargées et réaffiche le
// parent. La branche « zoom » excluait déjà les maillages pour cette raison
// exacte (`&& isPC`, avec son commentaire) ; la branche « déplacement » de la
// boucle (`RenderLoop.js`) ne l'avait jamais reçue , et `isZooming` exigeant
// `rotDelta < 0.02`, TOUTE rotation y tombe.
//
// MESURÉ sur « blasimon », rotation de 100 deg en 1,2 s :
// `errorTarget` monte de 8 à 18 pendant le geste puis à **22,92 à 628 ms APRÈS
// l'arrêt** (la moyenne mobile de `moveSpeed` décroît par tick de 250 ms), et
// les triangles affichés tombent de **6 927 325 à 942 187, soit un facteur
// 7,4**, pour ne revenir qu'au bout de plus de huit secondes.
//
// ⚠️ Le modèle d'essai est un export Metashape NATIF : le défaut est dans le
// viewer, pas dans notre tuileur.
export const _MONTEE_MAILLAGE = (() => {
    try { return new URLSearchParams(location.search).get('montee') === '1'; }
    catch { return false; }
})();
if (_MONTEE_MAILLAGE) console.info('⚙️ montée du SSE RÉACTIVÉE pour les maillages (comparaison)');

/**
 * Plafond de cadence demandé par l'adresse , `?fps=<n>`.
 *
 * ⚠️⚠️ **`?fps=` EST LE SEUL LEVIER** : aucun champ du viewer ne plafonne la
 * boucle, et il n'existe aucune autre commande pour demander au viewer de
 * travailler moins , l'une des deux causes de la chauffe.
 *
 * ⚠️⚠️ **ET C'EST CE QUI REND LE MODE « COULEUR » PLUS COÛTEUX QUE LE SPLAT**,
 * ce qui paraît absurde et ne l'est pas : il coûte 16,7 ms par image contre 27,2,
 * donc le viewer en produit 56 au lieu de 33 et retombe à fond , 230 % de
 * processeur contre 191. Tant que rien ne borne le NOMBRE d'images, alléger
 * l'image n'allège pas la machine.
 *
 * Mesuré au premier audit : porte de rendu + plafond à 30 donnent **161 % contre
 * 191 %**. Les deux remèdes se répondent ; l'un sans l'autre ne sert qu'à moitié.
 *
 * ⚠️ **POSÉ PAR L'ADRESSE, PAS ENCORE PAR UN RÉGLAGE D'INTERFACE.** En faire une
 * commande suppose de décider ce qu'on promet à l'utilisateur , « fluidité »
 * contre « économie » , et de le mesurer sur plusieurs machines. Le levier existe
 * désormais ; la décision de produit reste à prendre.
 */
let _plafondDemande;
export function plafondCadence() {
    if (_plafondDemande === undefined) {
        _plafondDemande = null;
        try {
            const q = new URLSearchParams(location.search).get('fps');
            const n = Number(q);
            if (q !== null && Number.isFinite(n) && n >= 5 && n <= 240) _plafondDemande = n;
        } catch { /* hors navigateur */ }
    }
    return _plafondDemande;
}

/**
 * La porte de rendu est-elle active ? **Oui par défaut**.
 *
 * ⚠️ `window.__tegulaRenderGate` reste lu, et il l'emporte : les sondes anciennes le posent, et il sert encore à forcer l'un ou l'autre état
 * sans toucher à l'adresse.
 */
let _porteCache;
export function _porteActive() {
    if (_porteCache === undefined) {
        if (typeof window !== 'undefined' && typeof window.__tegulaRenderGate === 'boolean') {
            _porteCache = window.__tegulaRenderGate;
        } else {
            try {
                _porteCache = new URLSearchParams(location.search).get('porte') !== '0';
            } catch { _porteCache = true; }
        }
        if (!_porteCache) console.info('⚙️ porte de rendu DESACTIVEE (porte=0, ancien comportement)');
    }
    return _porteCache;
}

/**
 * ⚠️⚠️ OUVRIR LES FILES DÈS L'ARRÊT, sans attendre la moyenne mobile.
 *
 * Le régime de manipulation borne les files à `{ d: 10, p: 2, n: 2 }`, contre
 * `{ d: 64, p: 16, n: 10 }` au repos , HUIT fois moins de places de décodage.
 * La bascule vers le repos attendait `moveSpeed`, une moyenne mobile qui décroît
 * de 0,8 par tick de 250 ms, PUIS le tick de 500 ms de ce bloc, PUIS un
 * changement de zone. Soit une latence cumulée de l'ordre de 1,5 à 2,5 s.
 *
 * MESURÉ sur « Saint-Émilion », à l'instant d'un arrêt de caméra
 * (`outils/sondes/sonde_convergence.mjs`) :
 *
 *     t=0,5 s   file de décodage : 107 en attente pour 2 places , 5 350 %
 *     t=1,1 s                       83 pour 2
 *     t=1,6 s                        4
 *     t=2,1 s                        0   <- convergé
 *
 * ⚠️ NI LE SEUIL NI LE TRANSPORT N'ÉTAIENT EN CAUSE : `errorTarget` valait déjà
 * son plancher dès l'arrêt, et la file de téléchargement est restée VIDE tout du
 * long. Le seul goulot est le décodage, bridé à deux places pendant qu'une
 * centaine de tuiles déjà reçues attendent leur tour.
 *
 * ⚠️⚠️ L'ARRÊT SE LIT SUR LA POSE, JAMAIS SUR `moveSpeed` , c'est tout l'objet
 * du correctif. Même seuil relatif que la porte de rendu (1e-5 du rayon
 * d'orbite), pour la même raison : une caméra « immobile » ne l'est jamais au
 * bit près, l'amortissement laissant une gigue de l'ordre de 1e-16 en relatif.
 *
 * ⚠️ UN DÉLAI DE CONFIRMATION DE 200 ms, et il n'est pas décoratif : un glissé
 * saccadé comporte des micro-pauses d'une ou deux images, et basculer les files
 * à chaque fois ferait osciller le régime au pire moment. 200 ms est court
 * devant la latence qu'on supprime, et long devant une image.
 *
 * RETOUR ARRIÈRE : `&files_arret=0` rend exactement le comportement d'avant.
 */
let _arretFilesCache;
export function _arretFilesActif() {
    if (_arretFilesCache === undefined) {
        try {
            _arretFilesCache = new URLSearchParams(location.search).get('files_arret') !== '0';
        } catch { _arretFilesCache = true; }
        if (!_arretFilesCache) {
            console.info('⚙️ ouverture des files a l arret DESACTIVEE (files_arret=0, ancien comportement)');
        }
    }
    return _arretFilesCache;
}
export const _ARRET_FILES_MS = 200;

/**
 * Intervalle minimal entre deux parcours de l'arbre de tuiles **pendant un
 * déplacement**, en millisecondes.
 *
 * ⚠️⚠️ C'est le poste DOMINANT du coût d'une frame, et il n'a rien à voir avec
 * le rendu. Mesuré sur « Blasimon » : la carte graphique travaille
 * 1 à 2 ms, la soumission du rendu 4 ms, et il reste ~20 ms de JavaScript sur
 * les 25 d'une frame. L'essentiel est ce parcours , 2 452 nœuds, chacun avec son
 * erreur à l'écran et son test de frustum.
 *
 * La condition d'origine le déclenchait à **chaque frame** dès que la caméra
 * bougeait, contre 4 fois par seconde à l'arrêt. D'où le symptôme exact rapporté
 * : fluide à l'arrêt, saccadé au déplacement.
 *
 * 60 ms, soit un parcours toutes les 3 à 4 frames. La sélection de niveau ne
 * change pas en 25 ms : l'écart est indiscernable à l'œil.
 *
 * `&parcours=<ms>` le règle, et `&parcours=0` rend exactement l'ancien
 * comportement , pour pouvoir mesurer ce que ce changement apporte.
 */
const INTERVALLE_PARCOURS_MOUVEMENT = 60;

/**
 * Plancher du SSE pour les MAILLAGES, en pixels d'erreur à l'écran.
 *
 * ⚠️⚠️ CETTE VALEUR NE CONCERNE PAS LES NUAGES DE POINTS. `_tuneQueuesForPointCloud`
 * réécrit `min` et `max` à 5 et 12 après coup , ce bloc ne vaut donc que pour les
 * maillages et le BIM. Le `[5, 12]` que la documentation cite depuis des mois est
 * le réglage des NUAGES, et il n'a jamais concerné les maillages, restés au 15 de
 * `start()`.
 *
 * ⚠️ LA SÉLECTION DE NIVEAU EST DISCRÈTE, niveaux espacés d'un facteur 2. Seul un
 * rapport voisin de 2 change quelque chose : 15 → 8 achète EXACTEMENT un niveau,
 * 15 → 10 n'en achète presque aucun à la plupart des distances. C'est la leçon de
 * l'essai `[7, 12]` sur les nuages, annulé faute d'effet mesurable.
 *
 * ⚠️ ET UN NIVEAU DE PLUS COÛTE DE L'ORDRE DE QUATRE FOIS PLUS DE TUILES. Sur un
 * maillage texturé massif, c'est l'axe déjà saturé : le parcours de l'arbre et les
 * octets. Le plancher ne s'applique qu'au REPOS , `max` gouverne le déplacement ,
 * ce qui est précisément l'asymétrie exploitable : caméra immobile, la fluidité
 * n'est plus en jeu.
 *
 * ⚠️ EFFET DE BORD À SURVEILLER : plus de tuiles retenues, donc plus de pression
 * sur le cache. Un cache plein REFUSE les tuiles en silence ; le compteur posé par
 * `compterLesRefus` le dira en console. Si des refus apparaissent, c'est
 * `lruCache.maxSize` qu'il faut relever, pas le plancher qu'il faut remonter.
 *
 * `&sse=<n>` force la valeur ; `&sse=15` rétablit l'ancienne.
 */
const PLANCHER_SSE_MAILLAGE = 8;
const PLANCHER_SSE_MAILLAGE_TACTILE = 12;
let _plancherSSECache = null;
export function plancherMaillage() {
    if (_plancherSSECache !== null) return _plancherSSECache;
    // Téléphone : un niveau de moins de finesse au repos (12 au lieu de 8), pour
    // charger moins de tuiles et de textures ; l'écran est petit et la mémoire
    // d'un onglet Android bornée. `&mobile=0` rétablit 8.
    let n = profilTactile() ? PLANCHER_SSE_MAILLAGE_TACTILE : PLANCHER_SSE_MAILLAGE;
    try {
        const q = new URLSearchParams(location.search).get('sse');
        if (q !== null && Number.isFinite(Number(q)) && Number(q) > 0) n = Number(q);
    } catch { /* pas d'URL */ }
    _plancherSSECache = n;
    if (n !== PLANCHER_SSE_MAILLAGE && n !== PLANCHER_SSE_MAILLAGE_TACTILE) {
        console.info(`⚙️ plancher SSE des maillages forcé à ${n} (défaut ${PLANCHER_SSE_MAILLAGE})`);
    }
    return n;
}

export function intervalleParcours(v) {
    if (v._intervalleParcours === undefined) {
        let ms = INTERVALLE_PARCOURS_MOUVEMENT;
        try {
            const q = new URLSearchParams(location.search).get('parcours');
            if (q !== null && Number.isFinite(Number(q))) ms = Number(q);
        } catch {}
        v._intervalleParcours = ms;
        if (ms !== INTERVALLE_PARCOURS_MOUVEMENT) {
            console.info(`⚙️ parcours de l'arbre en deplacement : ${ms} ms`
                       + (ms === 0 ? ' (chaque frame, ancien comportement)' : ''));
        }
    }
    return v._intervalleParcours;
}

/** Seuil tenu pendant un geste : celui du préréglage « Équilibré ». */
const SEUIL_DE_GESTE = 15;

/**
 * Seuil d'erreur d'un nuage tant que la caméra bouge.
 *
 * `?geste_leger=0` désactive l'allègement (la finesse choisie vaut aussi en
 * mouvement) ; `?geste_leger=<seuil>` impose un autre seuil.
 *
 * @returns {number} le seuil à tenir en mouvement, 0 si l'allègement est coupé.
 */
export function seuilDeGeste() {
    const demande = new URLSearchParams(location.search).get('geste_leger');
    if (demande === null) return SEUIL_DE_GESTE;

    const seuil = Number(demande);
    if (!(seuil > 0)) return 0;
    return seuil === 1 ? SEUIL_DE_GESTE : seuil;
}

/** Plafonds des files (téléchargement, décodage, nœuds) quand la caméra est à l'arrêt. */
const FILES_AU_REPOS = Object.freeze({ d: 64, p: 16, n: 10 });
const FILES_DU_RATTRAPAGE_DOUX = Object.freeze({ d: 10, p: 16, n: 10 });

/**
 * Plafonds des files au repos. Un nuage qu'on vient de manipuler télécharge
 * moins de tuiles à la fois, ce qui évite une salve d'images lentes à chaque
 * arrêt de la caméra. `?rattrapage_doux=0` rouvre les plafonds.
 *
 * ⚠️ Seuls les téléchargements sont bridés : le décodage et la mise en place des
 * nœuds restent ouverts. Brider la file des nœuds multiplie par trois ou quatre
 * la durée du raffinement sans supprimer les images lentes.
 *
 * ⚠️ Le chargement initial garde les plafonds ouverts : tant que personne n'a
 * touché au modèle, il n'y a pas de fluidité à protéger.
 *
 * @param {object} v - le moteur.
 * @returns {{d: number, p: number, n: number}}
 */
export function filesAuRepos(v) {
    if (v._rattrapageDoux === undefined) {
        v._rattrapageDoux = new URLSearchParams(location.search).get('rattrapage_doux') !== '0';
    }
    const doux = v._rattrapageDoux
        && v.ModelType === 'pointCloud'
        && v._interactionDepuisChargement;
    return doux ? FILES_DU_RATTRAPAGE_DOUX : FILES_AU_REPOS;
}

/** Attente minimale du premier modèle d'une fenêtre (ms). */
export const DELAI_REVELATION_PREMIER = 1500;

/** Attente minimale des modèles suivants (ms). */
export const DELAI_REVELATION_SUIVANT = 0;

/**
 * Attente minimale avant la révélation, comptée depuis la première tuile.
 *
 * Le premier modèle d'une fenêtre garde 1,5 s : le logo de chargement reste
 * visible un minimum de temps. Les modèles suivants (`params.modeleSuivant`,
 * posé par `TegulaViewer`) n'attendent que `DELAI_REVELATION_SUIVANT` :
 * l'utilisateur a déjà vu le logo, et les autres gardes de la révélation (seuil
 * de détail atteint, files au repos 300 ms, premier `tiles-load-end`) restent
 * entiers. `?revelation_delai=<ms>` impose la valeur des modèles suivants.
 *
 * @param {object} v  viewer
 * @returns {number} millisecondes
 */
export function delaiRevelation(v) {
    if (!v?.params?.modeleSuivant) return DELAI_REVELATION_PREMIER;
    const brut = new URLSearchParams(location.search).get('revelation_delai');
    const lu = brut === null ? NaN : Number(brut);
    return Number.isFinite(lu) && lu >= 0 ? lu : DELAI_REVELATION_SUIVANT;
}
