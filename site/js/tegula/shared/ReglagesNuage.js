/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  ReglagesNuage.js , constantes de réglage des nuages et de la révélation
 * ============================================================================
 *
 * Rôle : seuils de révélation, taille minimale et maximale des points, rapport de taille, constantes du
 * mode Splat, avec leurs leviers d'adresse d'essai.
 *
 * Dépendances : aucune (surtout pas `three/tsl`).
 * ⚠️ Ces constantes vivent hors du moteur pour ne pas faire entrer le système de nœuds dans le paquet
 * de tous les visiteurs.
 *
 * ==========================================================================*/


/**
 * Erreur à l'écran, en pixels, à partir de laquelle un MAILLAGE est jugé
 * présentable et le voile de chargement peut se lever.
 *
 * ⚠️⚠️ CE N'EST PAS LE PLANCHER DE LA RÉGULATION. `_autoSSE.min` répond à
 * « jusqu'où raffiner ? » ; celui-ci répond à « à partir de quand est-ce
 * montrable ? ». Les deux ont coïncidé tant que le plancher des maillages valait
 * 15, et les confondre a produit deux blocages successifs, dès
 * l'abaissement du plancher à 8 :
 *
 *   1. `readyToShow` exigeait `errorTarget <= _autoSSE.min`, donc le raffinement
 *      complet au niveau le plus fin avant le moindre affichage ;
 *   2. et même le seuil corrigé ne suffisait pas : `refineDone` exige AUSSI des
 *      files vides 300 ms d'affilée, or elles ne se vident pas tant que la
 *      régulation continue de descendre vers le plancher. Le voile attendait donc
 *      toujours la fin du raffinement, par un autre chemin.
 *
 * D'où la règle, qui vaut aux DEUX endroits : tant que le voile n'est pas levé,
 * la régulation ne descend pas sous ce seuil. Les files se vident, le voile se
 * lève, PUIS le raffinement reprend jusqu'au plancher.
 *
 * Symptôme à reconnaître : la barre collée à **94 %**, soit 1 − 0,5^4 = 93,75 %.
 * C'est la valeur de l'asymptote, donc la signature d'une révélation qui n'arrive
 * jamais , jamais celle d'une étape qui échoue.
 *
 * ⚠️ LES NUAGES DE POINTS N'Y SONT PAS SOUMIS, délibérément :
 * `_tuneQueuesForPointCloud` pose leur plancher à 5 pour que les tuiles feuilles
 * fines soient chargées depuis des distances de travail normales (5 à 30 m).
 * Leur appliquer ce plafond les afficherait clairsemés.
 */
export const SEUIL_REVELATION_MAILLAGE = (() => {
    // ⚠️ RÉGLABLE PAR `&revelation=<n>` LE TEMPS DE LA CAMPAGNE DE MESURE.
    //
    // Le 15 par défaut a été posé sans mesure : c'était la valeur
    // que le plancher du SSE portait avant qu'on l'abaisse à 8, reprise telle
    // quelle comme seuil de présentation. Le chrono montre ce
    // qu'elle coûte réellement : à 15, « moulin high » télécharge **1 024
    // requêtes et 215,9 Mo AVANT la première image**, soit un cinquième du
    // modèle. Le sommet de la pyramide, lui, ne pèse que 3,67 Mo , le moteur
    // ne s'y arrête pas, il descend aussitôt vers les niveaux 3 à 6.
    //
    // Ce nombre est donc le vrai levier sur le temps d'affichage, bien avant le
    // codec ou le poids des tuiles grossières. Ne pas changer le défaut sans un
    // relevé `&chrono=1` à plusieurs valeurs ET un jugement à l'œil : plus haut
    // veut dire montrer plus tôt, mais plus grossier.
    //
    // LE DÉFAUT EST 30, MESURÉ ET VU. Campagne, machine au
    // repos, cache navigateur désactivé, Chrome piloté, sur « moulin high » :
    //
    //     seuil    première image    octets
    //       15         17,06 s       195,5 Mo   (ancien défaut)
    //       20         12,24 s       126,6 Mo
    //       25          9,85 s        76,9 Mo   ← retenu
    //       30          8,02 s        53,1 Mo
    //       40          6,38 s        35,1 Mo
    //
    // La courbe est monotone sur les deux colonnes, et « blasimon » (export
    // Metashape natif) la suit : 8,91 s et 98,3 Mo à 15, 3,76 s et 43,5 Mo à
    // 25. Le gain n'est donc pas propre à nos tuiles lourdes.
    //
    // ⚠️ LA QUALITÉ FINALE EST INCHANGÉE : le plancher du SSE reste à 8, ce
    // seuil ne décide que du MOMENT où l'on montre. L'image de départ est plus
    // grossière, elle s'affine ensuite sous les yeux.
    //
    // 30 a d'abord été retenu, validé à l'œil, puis ramené à 25
    // le même jour : l'image de départ y est jugée trop grossière. C'est un
    // arbitrage de goût, et il n'appartient qu'à celui qui regarde , la mesure
    // ne dit que ce qu'il coûte.
    //
    // ⚠️ ET IL COÛTE PLUS CHER EN PRODUCTION QU'EN DÉVELOPPEMENT : le seuil 30
    // y demande 140 Mo au lieu de 53. Le rapport est d'environ 2,6, parce qu'en
    // HTTP/2 le moteur descend plus profond avant que les files ne se taisent
    // , défaut de la condition de révélation, NON corrigé. Descendre le seuil
    // amplifie donc cet écart.
    try {
        const q = new URLSearchParams(location.search).get('revelation');
        const n = Number(q);
        if (q !== null && Number.isFinite(n) && n > 0) {
            console.info(`⚙️ seuil de révélation des maillages forcé à ${n} (défaut 25)`);
            return n;
        }
    } catch { /* hors navigateur */ }
    return 25;
})();

/**
 * Erreur à l'écran à partir de laquelle un NUAGE DE POINTS est jugé présentable.
 *
 * ⚠️⚠️ IL N'EN EXISTAIT AUCUN, ET C'EST CE QUI RENDAIT LEUR CHARGEMENT SI LONG.
 *
 * La campagne a découplé, pour les maillages, « jusqu'où
 * raffiner ? » (le plancher, 8) de « à partir de quand est-ce montrable ? »
 * (ce seuil, 25). Le gain mesuré alors : 17,06 s → 8,02 s et 195,5 → 53,1 Mo.
 *
 * Les nuages en étaient exclus aux TROIS endroits où la règle s'applique, au
 * motif écrit que « leur plancher de 5 EST leur seuil de révélation ». Le motif
 * portait sur la QUALITÉ de l'image , un nuage affiché trop grossier paraît
 * clairsemé , et jamais sur son coût. Or ce ne sont pas la même question : ce
 * seuil ne décide que du MOMENT où l'on montre, le plancher reste à 5, et le
 * raffinement se poursuit ensuite sous les yeux, exactement comme pour un
 * maillage.
 *
 * L'écart était le pire du viewer : le voile ne se levait qu'une fois le
 * raffinement COMPLET terminé, files vides 300 ms d'affilée comprises. En
 * raffinement `ADD` , vérifié sur le tileset de « zzz », 670 nœuds sur 672 ,
 * rien n'est jamais remplacé : la dernière vague est donc la plus grosse de
 * toutes, et c'est elle qu'on attendait avant d'afficher quoi que ce soit.
 *
 * ⚠️ LE DÉFAUT DE 12 N'EST PAS UN NOMBRE INVENTÉ : c'est `_autoSSE.max` des
 * nuages (`_tuneQueuesForPointCloud`), c'est-à-dire le niveau de détail que le
 * viewer affiche DÉJÀ pendant tout déplacement de caméra, et qui a été jugé
 * acceptable à ce titre. Montrer la première image à cette finesse ne montre
 * donc rien de plus grossier que ce qu'on voit en tournant autour du modèle.
 *
 * ⚠️ CE N'EST PAS UNE MESURE POUR AUTANT. Le seuil des maillages a été calibré
 * par une campagne `&chrono=1` à cinq valeurs, celui-ci ne l'est pas encore :
 * `&revelation_nuage=<n>` est là pour ça, et `&revelation_nuage=5` rétablit
 * EXACTEMENT le comportement d'avant , sans quoi aucun avant/après ne serait
 * possible.
 */
export const SEUIL_REVELATION_NUAGE = (() => {
    try {
        const q = new URLSearchParams(location.search).get('revelation_nuage');
        const n = Number(q);
        if (q !== null && Number.isFinite(n) && n > 0) {
            console.info(`⚙️ seuil de révélation des nuages forcé à ${n} (défaut 12)`);
            return n;
        }
    } catch { /* hors navigateur */ }
    return 12;
})();

/**
 * Le seuil de présentation du type de modèle en cours.
 *
 * ⚠️ UN SEUL POINT DE CHOIX, et c'est la raison d'être de cette fonction : la
 * règle est lue à QUATRE endroits , la première cible de `_applyDepth`, la
 * branche `isLoading` de la régulation, `etRevelation` dans `readyToShow`, et
 * le plafond `targetLow` qui empêche la régulation de replonger avant que le
 * voile soit levé. Quatre expressions ternaires recopiées auraient divergé au
 * premier ajustement , c'est déjà ce qui est arrivé avec la liste parallèle de
 * `lockForm` et avec celle des fonctionnalités « qui valent une barre ».
 *
 * @param {boolean} estNuage
 * @returns {number} erreur à l'écran, en pixels
 */
export function seuilRevelation(estNuage) {
    return estNuage ? SEUIL_REVELATION_NUAGE : SEUIL_REVELATION_MAILLAGE;
}

/**
 * ============================================================================
 *  ⚠️⚠️ UN POINT N'EST JAMAIS PLUS PETIT QUE `TAILLE_POINT_MIN_PX`
 * ============================================================================
 *
 * La taille des points est fixée EN MÈTRES, donc elle décroît avec la distance
 * comme celle d'un objet réel , c'est ce qu'on veut de près. Mais rien ne la
 * retenait au-dessus du pixel : sur une vue d'ensemble, un point tombe à une
 * FRACTION de pixel, n'est plus couvert que partiellement par l'antialiasing,
 * et le modèle devient un voile à peine perceptible.
 *
 * Constaté à l'usage sur « Église Saint-Hippolyte d'Arbanats » :
 * on distinguait tout juste l'édifice à l'ouverture. Mesuré sur 804 tuiles :
 * espacement médian 36 mm pour une taille de 80 mm , donc un rapport de 2,2,
 * parfaitement correct , mais **0,23 pixel** à l'écran.
 *
 * ⚠️ LE RAPPORT À L'ESPACEMENT ET LA TAILLE EN PIXELS SONT DEUX QUESTIONS.
 * La première dit si la surface se couvre, la seconde si l'on voit quelque
 * chose. Un nuage peut être irréprochable sur l'une et invisible par l'autre,
 * et c'était exactement le cas.
 *
 * ⚠️ Un `PointsMaterial` n'a aucun garde-fou de taille : le plancher et le
 * plafond sont posés par nos shaders.
 *
 * ⚠️ EN PIXELS LOGIQUES. Le facteur d'écran est appliqué ensuite, par chaque
 * moteur : `screenDPR` sous le moteur unifié, et `scale` qui l'inclut déjà
 * sous le moteur classique.
 *
 * ============================================================================
 * ⚠️⚠️ 3,0 px ET NON 1,5 : 1,5 MOUCHETAIT
 * ============================================================================
 *
 * Signalé à l'usage sur « Arbanats », vue intérieure, taille 0,020 m : « quand
 * les bancs du premier plan sont corrects, le fond de l'église est trop
 * clairsemé ». Le rapport taille/espacement disait pourtant que tout allait
 * bien , 2,4 sur toute la profondeur.
 *
 * ⚠️⚠️ CE PLANCHER **EST** LA « TAILLE LIÉE À LA DISTANCE ». C'est le point
 * qu'on oublie en lisant le `clamp` : au-delà de `taille × 267` mètres, la
 * taille perspective passe dessous et le point garde une taille CONSTANTE À
 * L'ÉCRAN. Dans la vue signalée, à 0,020 m, cela commençait dès **5,3 m** :
 * 842 tuiles sur 962 y étaient épinglées, et le curseur « Taille des points »
 * n'avait donc plus aucune prise au-delà du deuxième rang de bancs.
 *
 * A/B mesuré, `outils/sondes/sonde_couverture_zones.mjs`, moucheté en hautes
 * fréquences (écart de chaque pixel à la moyenne de ses voisins), témoin 0,00 :
 *
 *   zone                1,5 px    3 px          5 px
 *   fond et voûtes      21,46     6,53 (−70 %)  3,78
 *   milieu de nef       26,96     8,05 (−70 %)  3,99
 *   bancs                8,91     7,71 (−13 %)  7,16
 *
 * ⚠️⚠️ « RAPPORT 1,5 = COUVERT » EST FAUX, et c'est la vraie leçon de cette
 * campagne. À 1,5 px pour 0,63 px d'espacement le rapport valait déjà **2,4**,
 * et ça mouchetait quand même. Il a fallu **4,8** pour que la surface se
 * referme. Des disques à bord franc sur une trame irrégulière demandent bien
 * plus de marge que le calcul naïf ne le laisse croire , toute sonde qui
 * conclut « couvert » à 1,5 est trop optimiste.
 *
 * ⚠️ L'EDL N'ÉTAIT PAS LA CAUSE, ELLE ÉTAIT LE RÉVÉLATEUR. Mesurée à part :
 * elle **multiplie le moucheté par 2,35 au fond** (21,46 contre 9,12 éteinte)
 * et le réduit au premier plan. Par chaque micro-trou entre deux disques on
 * voit une surface bien plus lointaine, l'EDL y lit une falaise et peint un
 * point sombre , et l'écart de profondeur derrière un trou CROÎT avec la
 * distance, son rayon étant en pixels. Boucher les trous lui retire ce qu'elle
 * soulignait, sans rien lui enlever de son travail sur le relief réel.
 * **Éteindre l'EDL n'est donc pas le correctif** : sur un nuage elle est le
 * seul modelé disponible, un point n'ayant pas de normale.
 *
 * ⚠️⚠️ ET LE PLANCHER À 3 px RENVERSE SON SIGNE , c'est
 * la vérification qui clôt le sujet. Même vue, même sonde, EDL allumée contre
 * éteinte :
 *
 *   zone            plancher 1,5 px          plancher 3 px
 *                   allumée / éteinte        allumée / éteinte
 *   fond            21,46  /   9,12          6,53  /  13,15
 *   milieu          26,96  /  16,49          7,56  /  18,91
 *   bancs            8,91  /  13,90          5,35  /   6,79
 *
 * À 1,5 px l'EDL mouchetait ; à 3 px, **l'éteindre DOUBLE le moucheté**. Elle
 * n'a jamais été le défaut : elle soulignait des trous, et il n'y en a plus.
 * L'état actuel est meilleur que l'ancien AVEC ou SANS elle.
 *
 * ⚠️ LE COMBLEMENT N'Y ÉTAIT POUR RIEN, contrairement à l'intuition « l'EDL
 * grossit les points » , c'est pourtant lui qui dilate, en remplissant les
 * pixels de fond voisins de géométrie. Mesuré à 1,5 px, l'éteindre AUGMENTE le
 * moucheté des bancs de 8,94 à 11,83 : il aidait. Et à 3 px il est devenu
 * INERTE, 0,2 % de pixels , il n'y a plus de trou à combler. Ce qui « grossit »
 * les points est le halo sombre que l'ombrage peint autour de chaque silhouette
 * isolée, et une silhouette n'est isolée que si la couverture est insuffisante.
 *
 * ⚠️ ET LE PLANCHER NE RÈGLE PAS TOUT. Il donne une taille d'écran constante,
 * ce qui est juste tant que le niveau de détail régule l'espacement , mesuré
 * constant à 0,63 px de 3,5 m à 25,7 m. Il ne peut rien quand l'octree n'a
 * plus de niveau plus fin à offrir : de très près, l'espacement à l'écran
 * grandit et c'est le terme EN MÈTRES qui doit prendre le relais. D'où la
 * forme `max(taille_monde, plancher_px)`, qui est structurellement juste.
 */
const _plancherPx = (() => {
    try {
        const q = new URLSearchParams(location.search).get('plancher_px');
        const n = Number(q);
        // ⚠️ `&plancher_px=0` RÉTABLIT EXACTEMENT LE COMPORTEMENT D'AVANT, sans
        // quoi aucun avant/après ne serait possible , et c'est la seule façon
        // de juger à l'œil si le plancher empâte ou non.
        if (q !== null && Number.isFinite(n) && n >= 0 && n <= 16) return { v: n, force: true };
    } catch { /* hors navigateur */ }
    return { v: 3.0, force: false };
})();

export const TAILLE_POINT_MIN_PX = _plancherPx.v;

/**
 * ⚠️⚠️ LE PLANCHER A-T-IL ÉTÉ FORCÉ PAR `?plancher_px=` ?
 *
 * Un mode à plusieurs passes peut avoir son propre plancher, plus HAUT que celui
 * des points (le Splat, 4,0 contre 3,0). Il n'est borné par le plancher des points que si
 * l'utilisateur l'a explicitement forcé : c'est ce qui permet à `?plancher_px=0`
 * de neutraliser les DEUX modes, et c'est le seul interrupteur qui permette de
 * juger ce plancher à l'œil. Sans ce drapeau, un `min` inconditionnel
 * empêcherait le Splat de dépasser les points, et son plancher propre ne
 * changerait rien.
 */
export const PLANCHER_PX_FORCE = _plancherPx.force;

/**
 * Et jamais plus gros que cela, pour qu'une vue très rapprochée ne se résolve
 * pas en pastilles occupant un quart de l'écran.
 */
export const TAILLE_POINT_MAX_PX = 80.0;

/**
 * La taille d'un point, telle qu'on l'AFFICHE.
 *
 * ⚠️⚠️ TROIS DÉCIMALES NE SUFFISENT PAS, et ce n'est pas cosmétique : sur les
 * « Chapiteaux de Coirac » la taille calibrée vaut 0,0037 m, donc `toFixed(3)`
 * rend « 0.004 » et le pas du curseur, 0,0003 m, ne déplace pas le nombre
 * affiché. Le réglage se lit alors comme INERTE alors qu'il agit.
 *
 * ⚠️ ET LES DEUX CURSEURS DOIVENT DIRE LA MÊME CHOSE : « Taille des points »
 * des Réglages et « Taille des splats » du mode règlent la même grandeur et se
 * reflètent l'un l'autre , deux formats donneraient deux nombres pour une seule
 * valeur.
 */
export function formaterTaillePoint(m) {
    if (!(m > 0)) return '0';
    return m < 0.01 ? m.toFixed(4) : m.toFixed(3);
}

/**
 * =============================================================================
 *  ⚠️⚠️ LA TAILLE SE RÈGLE EN RAPPORT À L'ESPACEMENT, PLUS EN MÈTRES
 * =============================================================================
 *
 * « Un disque couvre N espacements » , c'est cette grandeur, et non une
 * longueur, qui décide de la couverture. La longueur s'en déduit à chaque
 * arrêt de caméra, depuis l'espacement des points RÉELLEMENT AFFICHÉS.
 *
 * ⚠️ LE MOTIF EST MESURÉ, pas théorique. Sur « Église d'Arbanats », même
 * modèle et même session, l'espacement des points affichés vaut **0,072 m**
 * depuis la vue extérieure et **0,018 m** depuis la nef , un facteur QUATRE.
 * Une taille en mètres, calibrée une fois à la révélation, est donc quatre fois
 * trop grosse dès qu'on entre. Aucune valeur unique ne peut servir les deux.
 *
 * ⚠️⚠️ ET CELA SUPPRIME LES BORNES MOBILES. Un rapport est SANS DIMENSION,
 * donc sa plage vaut pour tous les nuages. Les bornes en mètres, elles, devaient
 * suivre la taille calibrée , « une plage fixe est INATTEIGNABLE sur un nuage
 * dont l'espacement se compte en millimètres », et il a fallu deux mécanismes
 * distincts pour les recentrer sans les faire dériver.
 *
 * Le plancher de 0,3 laisse voir la structure sans fermer la surface ; le
 * plafond de 8 dépasse le rapport de 4,8 qu'il faut pour couvrir franchement,
 * mesuré.
 */
export const RAPPORT_TAILLE_DEFAUT = 1.5;

export const RAPPORT_TAILLE_MIN    = 0.3;

export const RAPPORT_TAILLE_MAX    = 8.0;

/**
 * La taille des points se règle TUILE PAR TUILE, nuages seulement.
 *
 * Chaque tuile prend `rapport × son propre espacement`, et une tuile dont les
 * enfants voulus sont affichés prend celui de ses enfants. Voir l'encadré dans
 * `core/PointsTSL.js` et `core/TailleParTuile.js` (`majTaillesTuiles`).
 *
 * ⚠️ ICI ET NON DANS `PointsTSL.js` : le gestionnaire des nuages le lit
 * aussi, et importer ce module-là ferait entrer `three/tsl` dans le paquet de
 * tous les visiteurs. `?taille_tuile=0` rétablit la taille unique d'avant.
 */
export const TAILLE_PAR_TUILE = (() => {
    try { return new URLSearchParams(location.search).get('taille_tuile') !== '0'; }
    catch { return true; }
})();

/**
 * Le cliquet de la taille par tuile : caméra immobile, aucune taille ne
 * remonte. `?taille_cliquet=0` le lève, pour mesurer ce qu'il retient.
 */
export const TAILLE_CLIQUET = (() => {
    try { return new URLSearchParams(location.search).get('taille_cliquet') !== '0'; }
    catch { return true; }
})();

/**
 * `&taille_auto=0` rétablit la taille fixe de 0,08 m : la taille des points ne
 * se calibre plus sur l'espacement mesuré.
 *
 * ⚠️ IL FAUT POUVOIR REVENIR EN ARRIÈRE : la calibration déplace un réglage que
 * l'utilisateur voit, donc tout avant/après doit rester possible , la règle du
 * dépôt pour `&sse=`, `&revelation=` et les autres. Lu par le gestionnaire des
 * nuages et par `core/TailleParTuile.js`.
 */
export const TAILLE_AUTO = (() => {
    try { return new URLSearchParams(location.search).get('taille_auto') !== '0'; }
    catch { return true; }
})();

/** « 1.5 » , le rapport, tel qu'il s'affiche à côté du curseur. */
export function formaterRapportTaille(r) {
    if (!(r > 0)) return '0';
    return r < 10 ? r.toFixed(2).replace(/0$/, '') : r.toFixed(0);
}

/**
 * La taille des points à écrire dans `light_settings`.
 *
 * ⚠️ UNE TAILLE NON RÉGLÉE À LA MAIN NE S'ENREGISTRE PAS : un seul bouton écrit
 * tout l'environnement, et sauvegarder une lumière figerait sinon la valeur du
 * moment. Ce que le modèle portait déjà est réécrit tel quel, l'enregistrement
 * remplaçant tout `light_settings`.
 *
 * @param {{rapport: number, taille: number}|null} manuel  réglage fait au curseur
 * @param {{rapportTaille?: number, taillePoints?: number}|null|undefined} enBase
 * @returns {{rapportTaille: number|null, taillePoints: number|null}}
 */
export function tailleAEnregistrer(manuel, enBase) {
    if (manuel) {
        return { rapportTaille: manuel.rapport, taillePoints: manuel.taille };
    }
    return {
        rapportTaille: enBase?.rapportTaille ?? null,
        taillePoints:  enBase?.taillePoints ?? null,
    };
}
