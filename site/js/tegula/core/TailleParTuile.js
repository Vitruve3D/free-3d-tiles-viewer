/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  TailleParTuile.js , la taille des points, tuile par tuile (nuages)
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : donner à chaque tuile de nuage SA taille de point, « rapport × son
 *  propre espacement », et faire prendre à une tuile dont tous les enfants
 *  voulus sont affichés la taille de ses enfants. Voir l'encadré ci-dessous
 *  et `shared/ReglagesNuage.js` (`TAILLE_PAR_TUILE`, `TAILLE_CLIQUET`,
 *  `TAILLE_AUTO`).
 *
 *  Ces fonctions reçoivent le gestionnaire des nuages (`pcm`) et travaillent
 *  sur SON état : rapport de taille, taille imposée ou héritée, caches
 *  d'espacement, mandataires de quads, minuteur, journaux de diagnostic. Cet
 *  état reste sur le gestionnaire parce que le reste de la classe et les
 *  sondes le lisent (`_hausses`, `_journalRegrossit`, `_statsTailleTuile`,
 *  `_kGE`...). `TegulaPointCloudManager` expose `_majUniformesTuile`,
 *  `_majTaillesTuiles`, `_mandatairesDeLaTuile` et `_brancherTailleParTuile`.
 *
 *  Dépendances : shared/ReglagesNuage.js (par shared/Utils.js), le
 *  gestionnaire des nuages.
 * ==========================================================================*/

import { TAILLE_PAR_TUILE, TAILLE_CLIQUET, TAILLE_AUTO } from '../shared/Utils.js';

// =========================================================================
//  LA TAILLE PAR TUILE
// =========================================================================
//
// Une seule taille globale, recalibrée à l'arrêt sur les tuiles FINES,
// rétrécissait aussi les tuiles GROSSIÈRES encore affichées dessous , en
// raffinement ADD elles le restent. La couche grossière s'ouvrait alors
// pendant que la fine arrivait, et l'on voyait le modèle SE DÉGRADER avant
// de se raffiner. Mesuré sur Saint-Émilion : 0,0595 → 0,031 m quatre
// secondes après le silence des files.
//
// Chaque tuile porte donc SA taille, « rapport × son propre espacement »,
// connue dès son arrivée. Et une tuile dont tous les enfants voulus sont
// affichés prend la taille de ses enfants : elle cesse de baver dessous,
// sans s'ouvrir avant que la relève soit là.
//
// ⚠️ LA VALEUR VOYAGE PAR `userData.tegulaEspCible` DU MANDATAIRE, lue par
// un uniforme d'objet (`onObjectUpdate`) : le matériau reste PARTAGÉ, aucun
// pipeline de plus. Voir `PointsTSL.js`.

/** Ce mode est-il en vigueur ? Une taille imposée ou héritée l'emporte. */
function tailleParTuileActive(pcm) {
    return TAILLE_PAR_TUILE && TAILLE_AUTO && !pcm._tailleImposee && pcm._tailleHeritee == null;
}

/** Recopie le rapport et l'état du mode dans les uniformes partagés. */
export function majUniformesTuile(pcm) {
    const actif = tailleParTuileActive(pcm) ? 1 : 0;
    let change = false;
    for (const mat of pcm._tousLesMateriauxPoints()) {
        const u = mat?.userData?.tegulaPointsUniformes;
        if (!u) continue;
        if (u.uRapport && u.uRapport.value !== pcm._rapportTaille) { u.uRapport.value = pcm._rapportTaille; change = true; }
        if (u.uParTuile && u.uParTuile.value !== actif) { u.uParTuile.value = actif; change = true; }
    }
    if (change) { pcm.v?.requestRender?.(); planifierTaillesTuiles(pcm); }
}

/**
 * L'espacement PROPRE d'une tuile, en mètres , 0 s'il n'est pas encore connu.
 *
 * ⚠️ TROIS SOURCES, de la plus sûre à la moins sûre :
 *  - la mesure exacte (`_espacementTuile`, environ 1 ms la tuile) ;
 *  - l'erreur géométrique divisée par un rapport ÉTALONNÉ sur ce modèle
 *    (4,7 sur Saint-Émilion, mais propre au producteur) : gratuit ;
 *  - la moitié de l'espacement du parent, l'espacement étant mesuré divisé
 *    par deux à chaque niveau : gratuit aussi, et NON mémorisé , la mesure
 *    exacte le remplacera dès qu'un budget le permettra.
 */
function espacementPropre(pcm, tuile, budget) {
    const connu = pcm._espPropre.get(tuile);
    if (connu !== undefined) return connu;
    const ge = tuile.geometricError;

    // ⚠️ L'ÉTALONNAGE D'ABORD : tant qu'il manque, on mesure, et chaque
    // mesure d'une tuile à erreur non nulle l'alimente.
    if (pcm._kGE && ge > 0) {
        const e = ge / pcm._kGE;
        pcm._espPropre.set(tuile, e);
        return e;
    }
    if (budget.reste() > 0) {
        const exact = pcm._cacheEspacement.get(tuile);
        let e = exact;
        if (e === undefined) {
            const c = pcm._objetDeLaTuile(tuile);
            e = c ? pcm._espacementTuile(c.obj, c.attr) : 0;
            pcm._cacheEspacement.set(tuile, e);
        }
        if (e > 0) {
            pcm._espPropre.set(tuile, e);
            if (!pcm._kGE && ge > 0) {
                pcm._etalonGE.push(ge / e);
                // ⚠️ DOUZE VALEURS ET LA MÉDIANE, puis on fige : un étalon qui
                // bougerait ferait changer la taille de toutes les tuiles
                // déjà estimées, sous les yeux.
                if (pcm._etalonGE.length >= 12) {
                    const s = [...pcm._etalonGE].sort((a, b) => a - b);
                    pcm._kGE = s[s.length >> 1];
                }
            }
            return e;
        }
        // Pas de points mesurables : on ne retentera pas.
        pcm._espPropre.set(tuile, 0);
        return 0;
    }
    // Repli non mémorisé : l'ancêtre connu le plus proche, divisé par deux
    // à chaque niveau , l'espacement mesuré l'est d'un niveau à l'autre.
    // ⚠️ ON NE COMPTE QUE LES NIVEAUX PORTEURS DE POINTS : un sous-tileset
    // externe ajoute un nœud sans contenu, qui ne divise rien.
    let a = tuile.parent, div = tuile.internal?.hasRenderableContent === false ? 1 : 2;
    while (a) {
        const ea = pcm._espPropre.get(a);
        if (ea > 0) return ea / div;
        if (a.internal?.hasRenderableContent) div *= 2;
        a = a.parent;
    }
    return 0;
}

/** Les mandataires de quads d'une tuile (un par primitive de points). */
export function mandatairesDeLaTuile(pcm, tuile) {
    // ⚠️ CLÉ = LA SCÈNE, JAMAIS LA TUILE : une tuile évincée puis rechargée
    // garde son objet mais reçoit une scène neuve, donc des mandataires neufs.
    const sc = tuile?.engineData?.scene;
    if (!sc) return null;
    let l = pcm._mandataires.get(sc);
    if (l) return l;
    l = [];
    sc.traverse(o => {
        const q = o.userData?.quadsProxy;
        if (q && !l.includes(q)) l.push(q);
    });
    if (l.length) pcm._mandataires.set(sc, l);
    return l.length ? l : null;
}

/**
 * Une taille héritée suspend le mode jusqu'à sa conversion en rapport : on
 * la tente ici dès que le modèle est visible.
 * @returns {boolean} true si `_majTaillesTuiles` doit s'arrêter là
 */
function essayerLaTailleHeritee(pcm) {
    // ⚠️⚠️ UNE TAILLE HÉRITÉE SUSPEND LE MODE jusqu'à sa conversion en
    // rapport, et celle-ci n'avait lieu qu'au premier arrêt de caméra : un
    // modèle qui porte `taillePoints` (trois nuages sur sept) s'ouvrait donc
    // en taille globale. On la tente ici dès que le modèle est visible ,
    // `ajusterTailleAuFrustum` se cadence lui-même, et l'espacement vient du
    // cache.
    if (pcm._tailleHeritee != null && pcm.v?._logoHidden === true && !pcm._tailleImposee) {
        // ⚠️ UN BUDGET LARGE, TOUS LES QUARTS DE SECONDE : la conversion
        // exige vingt-quatre tuiles mesurées, et au rythme de l'arrêt de
        // caméra (8 ms toutes les 700 ms) elle prenait huit secondes ,
        // mesuré sur « Arbanats ». On est juste après l'ouverture, où une
        // image un peu longue ne se voit pas.
        const maintenant = performance.now();
        if (maintenant - (pcm._dernierEssaiHeritee ?? 0) >= 250) {
            pcm._dernierEssaiHeritee = maintenant;
            pcm.ajusterTailleAuFrustum({ force: true, budgetMs: 25 });
        }
        if (pcm._tailleHeritee != null) {
            // ⚠️ GARDE-FOU DE 20 s : sur un petit nuage les 24 valeurs
            // exigées peuvent ne jamais être réunies, et l'on reviendrait
            // dix fois par seconde pour toute la session.
            pcm._debutHeritee ??= performance.now();
            if (performance.now() - pcm._debutHeritee < 20000) planifierTaillesTuiles(pcm);
            return true;
        }
    }
    return false;
}

/**
 * Fabrique la fonction `eff(tuile)` : taille effective d'une tuile, la leur
 * propre ou celle de ses enfants affichés. Mémoïsée dans `memo`.
 */
function tailleEffectiveParTuile(pcm, { vis, fc, budget, memo, src, diag }) {
    const eff = (t) => {
        const m = memo.get(t);
        if (m !== undefined) return m;
        memo.set(t, 0);                                // garde contre un cycle
        const propre = espacementPropre(pcm, t, budget);
        let voulus = 0, affiches = 0, mn = Infinity;
        // ⚠️⚠️ « VOULU » = VISITÉ À CETTE TRAVERSÉE ET DANS LE CHAMP, sans
        // exiger `used`. Un enfant dans le champ que la traversée ne réclame
        // pas ENCORE laisse sa zone couverte par le seul parent : exiger
        // `used` laissait le parent rétrécir sur une zone sans relève, puis
        // regrossir quand la descente de l'erreur réclamait l'enfant ,
        // seconde cause des retours en arrière, mesurée sur Saint-Émilion.
        const voulu = (c) => {
            const tv = c.traversal;
            return !!(tv && tv.lastFrameVisited === fc && tv.inFrustum);
        };
        const visiter = (c) => {
            if (!c) return;
            if (!c.internal?.hasRenderableContent) {   // sous-tileset : on traverse
                // ⚠️⚠️ UN SOUS-TILESET VOULU DONT LA DESCENDANCE N'EST PAS
                // ENCORE VOULUE COMPTE COMME UN ENFANT NON AFFICHÉ. Sinon il
                // comptait pour ZÉRO : le parent rétrécissait avant que la
                // zone soit couverte, puis REGROSSISSAIT quand le
                // sous-tileset se déployait , c'était la première cause des
                // retours en arrière, mesurée sur Saint-Émilion.
                const avant = voulus;
                for (const cc of c.children || []) visiter(cc);
                if (voulus === avant && voulu(c)) voulus++;
                return;
            }
            if (!voulu(c)) return;
            voulus++;
            if (vis.has(c)) {
                affiches++;
                const e = eff(c);
                if (e > 0 && e < mn) mn = e;
            }
        };
        for (const c of t.children || []) visiter(c);
        const parEnfants = voulus > 0 && affiches === voulus && mn < Infinity && (!(propre > 0) || mn < propre);
        const r = parEnfants ? mn : propre;
        memo.set(t, r);
        src.set(t, parEnfants ? 'enfants' : 'propre');
        diag.set(t, { voulus, affiches });
        return r;
    };
    return eff;
}

/**
 * Le cliquet : caméra immobile depuis 400 ms, aucune taille ne remonte.
 * Met à jour la pose mémorisée et la date du dernier mouvement.
 * @returns {boolean} true si le cliquet est actif
 */
function cliquetActif(pcm) {
    // ⚠️⚠️ LE CLIQUET : CAMÉRA IMMOBILE, AUCUNE TAILLE NE REMONTE. C'est la
    // garantie que demande l'utilisateur , « grossier puis fin, sans retour
    // en arrière » , et c'est le comportement d'un maillage, dont un niveau
    // affiché ne redevient jamais plus grossier tant qu'on ne bouge pas.
    // Une hausse n'est légitime que si la VUE a changé : la caméra recule,
    // des enfants sortent du champ. On compare donc la pose à celle de la
    // passe précédente, avec un seuil en fraction de la distance , la
    // gigue d'amortissement (1e-13 m, mesurée) ne doit pas compter.
    const cam = pcm.v?.camera;
    let camBouge = true;
    if (cam) {
        const p = cam.position, qq = cam.quaternion, a = pcm._poseTailles;
        const dist = Math.max(1e-6, p.distanceTo(pcm.v.controls?.target ?? p) || 1);
        if (a) {
            const dp = Math.hypot(p.x - a[0], p.y - a[1], p.z - a[2]) / dist;
            const dq = Math.abs(qq.x * a[3] + qq.y * a[4] + qq.z * a[5] + qq.w * a[6]);
            camBouge = dp > 1e-4 || dq < 1 - 1e-8;
        }
        pcm._poseTailles = [p.x, p.y, p.z, qq.x, qq.y, qq.z, qq.w];
    }
    if (camBouge) pcm._dernierMouvementTailles = performance.now();
    // ⚠️ L'amortissement prolonge un geste après le relâchement : tant que la
    // caméra a bougé dans les 400 dernières ms, on considère qu'elle bouge.
    const cliquet = TAILLE_CLIQUET
        && performance.now() - (pcm._dernierMouvementTailles ?? 0) > 400;
    return cliquet;
}

/**
 * Pose la taille cible de chaque mandataire des tuiles affichées et tient
 * le journal des hausses `J`.
 * @returns {{n:number, sans:number}} cibles écrites, tuiles sans mesure
 */
function appliquerLesTaillesCibles(pcm, { vis, eff, src, diag, fc, cliquet, J }) {
    let n = 0, sans = 0;
    for (const t of vis) {
        const q = mandatairesDeLaTuile(pcm, t);
        if (!q) continue;
        const e = eff(t);
        // ⚠️ Une tuile mesurée SANS points (cache à 0) ne compte pas : sans
        // cela on reviendrait toutes les 100 ms, indéfiniment.
        if (!(e > 0)) { if (pcm._espPropre.get(t) !== 0) sans++; continue; }
        for (const o of q) {
            const ud = o.userData, avant = ud.tegulaEspCible;
            if (cliquet && avant > 0 && e > avant) { J.bloquees = (J.bloquees ?? 0) + 1; continue; }
            if (avant === e) continue;
            if (!(avant > 0)) {
                // Première cible : elle remplace la taille GLOBALE.
                const g = pcm._pointSize / (pcm._rapportTaille || 1);
                if (e > g * 1.02) J.premiere++; else J.premiereBaisse++;
            } else if (e > avant * 1.02) {
                if (ud.tegulaSrc === 'enfants' && src.get(t) === 'propre') {
                    J.regrossit++;
                    const jr = (pcm._journalRegrossit ??= []);
                    if (jr.length < 60) {
                        const d = diag.get(t);
                        const enf = (t.children || []).map(c => ({
                            r: !!c.internal?.hasRenderableContent, used: !!c.traversal?.used,
                            inF: !!c.traversal?.inFrustum, vf: c.traversal?.lastFrameVisited === fc,
                            vis: vis.has(c), ls: c.internal?.loadingState,
                            nc: c.children?.length ?? 0,
                        }));
                        jr.push({ avant: ud.tegulaVoulus, ...d, enf, fc, cliquet,
                            depuisMvt: Math.round(performance.now() - (pcm._dernierMouvementTailles ?? 0)) });
                    }
                } else {
                    J.estimation++;
                    const jr = (pcm._journalRegrossit ??= []);
                    if (jr.length < 60) jr.push({ estimation: true, avant, e, src: src.get(t), fc, cliquet,
                        depuisMvt: Math.round(performance.now() - (pcm._dernierMouvementTailles ?? 0)) });
                }
            } else if (e < avant) J.baisses++;
            ud.tegulaEspCible = e; ud.tegulaSrc = src.get(t); n++;
            ud.tegulaVoulus = diag.get(t);
        }
    }
    return { n, sans };
}

/**
 * Pose la taille cible de chaque tuile affichée.
 *
 * ⚠️⚠️ LA RÈGLE DE FRONTIÈRE : une tuile ne prend la taille de ses enfants
 * que si TOUS ceux que la traversée veut dans le frustum sont AFFICHÉS.
 * « Affiché » se lit sur `visibleTiles`, jamais sur `traversal.visible` : la
 * vidange étalée des premières apparitions et la réconciliation du frustum
 * changent l'affichage entre deux traversées, et un parent qui rétrécirait
 * avant que ses enfants soient à l'écran ouvrirait exactement le trou qu'on
 * veut fermer.
 *
 * ⚠️ LES INDICATEURS DE TRAVERSÉE VALENT JUSQU'À LA SUIVANTE :
 * `lastFrameVisited === frameCount` désigne la dernière traversée, et
 * `frameCount` n'avance qu'avec elle. On peut donc recalculer entre deux.
 */
export function majTaillesTuiles(pcm) {
    const tr = pcm.v?.tilesRenderer;
    const vis = tr?.visibleTiles;
    if (essayerLaTailleHeritee(pcm)) return;
    if (!vis || vis.size === 0 || !tailleParTuileActive(pcm)) return;
    if (!pcm.v.renderer?.__tegulaPointsTSL) return;   // chemin WebGL : taille globale

    const t0 = performance.now();
    // ⚠️ LE BUDGET SUIT LE GESTE : pendant un mouvement une image à 20 ms
    // se verrait, à l'arrêt elle ne se voit pas, et derrière le voile rien
    // ne se voit du tout.
    const immobile = (pcm.v?._immobileMs ?? 0) > 300;
    const budgetMs = pcm.v?._logoHidden !== true ? 15 : (immobile ? 10 : 3);
    const budget = { reste: () => budgetMs - (performance.now() - t0) };
    const fc = tr.frameCount;
    const memo = new Map();
    const src = new Map();
    const diag = new Map();

    const eff = tailleEffectiveParTuile(pcm, { vis, fc, budget, memo, src, diag });

    // Journal des HAUSSES de taille, par cause , c'est ce qui se lit comme un
    // retour en arrière. Lu par `sonde_retour_arriere.mjs`.
    const J = pcm._hausses ??= { regrossit: 0, estimation: 0, premiere: 0, premiereBaisse: 0, baisses: 0 };

    const cliquet = cliquetActif(pcm);

    const { n, sans } = appliquerLesTaillesCibles(pcm, { vis, eff, src, diag, fc, cliquet, J });
    pcm._derniereMajTuiles = performance.now();
    pcm._statsTailleTuile = { majs: n, sans, ms: pcm._derniereMajTuiles - t0, k: pcm._kGE };
    if (n) pcm.v?.requestRender?.();
    // ⚠️ TANT QU'UNE TUILE AFFICHÉE N'A PAS DE CIBLE, ON REVIENT : au repos
    // la traversée ne repasse qu'au battement, et la couverture traînait
    // alors des secondes. Elle garde entre-temps la taille globale.
    if (sans > 0) planifierTaillesTuiles(pcm);
}

/** Recalcul cadencé à 100 ms, avec un rattrapage en fin de rafale. */
function planifierTaillesTuiles(pcm) {
    if (pcm._minuteurTuiles) return;
    const d = Math.max(0, 100 - (performance.now() - pcm._derniereMajTuiles));
    pcm._minuteurTuiles = setTimeout(() => {
        pcm._minuteurTuiles = null;
        try { majTaillesTuiles(pcm); } catch (e) { console.warn('[taille par tuile]', e); }
    }, d);
}

/**
 * Branche le recalcul sur la traversée et sur les bascules d'affichage.
 *
 * ⚠️ IDEMPOTENT, comme `_brancherLiberationQuads` : `_tuneQueuesForPointCloud`
 * peut être rappelée, et deux écouteurs doubleraient le travail.
 */
export function brancherTailleParTuile(pcm, tr) {
    if (pcm._tailleTuileBranchee || !tr?.addEventListener) return;
    if (!pcm.v.renderer?.__tegulaPointsTSL) return;
    pcm._tailleTuileBranchee = true;
    // ⚠️ Le moteur réveille le rendu pendant une transition de taille.
    pcm.v.renderer.__tegulaDemanderRendu = () => pcm.v?.requestRender?.();
    const planif = () => planifierTaillesTuiles(pcm);
    tr.addEventListener('update-after', planif);
    tr.addEventListener('tile-visibility-change', planif);
    // ⚠️⚠️ UNE TUILE NEUVE REÇOIT SA TAILLE AVANT D'ÊTRE MONTRÉE. Sinon elle
    // apparaissait à la taille GLOBALE puis changeait au passage suivant ,
    // une dizaine par geste grossissaient ainsi, la troisième cause des
    // retours en arrière. À son arrivée elle n'a aucun enfant affiché, donc
    // sa taille est simplement la sienne.
    tr.addEventListener('load-model', ({ tile }) => {
        try {
            if (tile && tailleParTuileActive(pcm)) {
                const t0 = performance.now();
                const e = espacementPropre(pcm, tile, { reste: () => 3 - (performance.now() - t0) });
                const q = e > 0 ? mandatairesDeLaTuile(pcm, tile) : null;
                if (q) for (const o of q) if (!(o.userData.tegulaEspCible > 0)) {
                    o.userData.tegulaEspCible = e; o.userData.tegulaSrc = 'propre';
                }
            }
        } catch (err) { console.warn('[taille par tuile]', err); }
        planif();
    });
    majUniformesTuile(pcm);
}
