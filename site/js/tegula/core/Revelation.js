/* SPDX-License-Identifier: MPL-2.0
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
/**
 * ============================================================================
 *  Revelation.js , lever le voile : du logo de chargement au modèle
 *  Tegula , (c) 2026
 * ============================================================================
 *
 *  Rôle : décider à quel moment le modèle est présentable, puis passer de
 *  l'écran de chargement à la scène principale par un fondu.
 *
 *  `installerLaRevelation(v)` définit une boucle (`hideLogoWhenReady`, rejouée
 *  à chaque image par `requestAnimationFrame`) et l'expose sous
 *  `v._lancerRevelation`, que `load-model` appelle à la première tuile. La
 *  boucle attend que la cible d'erreur ait atteint le seuil de révélation, que
 *  les files soient stables et que `tiles-load-end` ait eu lieu, ou qu'un
 *  garde-fou de 12 s soit dépassé ; elle pré-compile les shaders, puis
 *  `leverLeVoile` fait le fondu et active les outils du modèle.
 *
 *  Dépend de : `three`, `shared/Utils.js` (seuil de révélation, files),
 *  `shared/FilesTuiles.js`, et les outils branchés à la révélation : ceux du
 *  cœur (lumière au glissé, navigation lissée) et ceux des modules, par
 *  l'événement `outilsDuModele` (navigation intérieure, fond de carte, sol).
 *
 *  ⚠️ LE SEUIL DE RÉVÉLATION N'EST PAS LE PLANCHER DU SSE : l'un répond à
 *  « jusqu'où raffiner ? », l'autre à « à partir de quand est-ce présentable ? ».
 *  Les confondre bloque le chargement sur l'asymptote de la barre.
 * ==========================================================================*/

import * as THREE from 'three';
import { seuilRevelation, poserMaxJobs } from '../shared/Utils.js';
import { travauxEnCours } from '../shared/FilesTuiles.js';
import { delaiRevelation } from '../shared/ReglagesEssai.js';
import { setupLightDrag } from '../tools/LightDrag.js';
import { brancherNavLisse } from '../tools/NavLisse.js';

/** Lève le drapeau de report du parcours si `&parcours_reactif=1` le demande. */
function leverLeDrapeauDeReport(v) {
    // ⚠️⚠️ LE DRAPEAU DE REPORT SE LÈVE ICI, ET LE PARCOURS RESTE BRIDÉ.
    //
    // `v._deferTilesUpdate` est posé à `true` en tête de `load()` et n'est
    // remis à faux que par `&parcours_reactif=1`. La condition de
    // `RenderLoop.js` se réduit donc, par défaut, à son second terme :
    //
    //     needUpdate = (!defer && (…)) || (defer && pulseDue)
    //                = pulseDue
    //
    // `tilesRenderer.update()` ne tourne alors qu'au pouls de 250 ms, y
    // compris en plein geste, et le bridage du parcours (`enMouvement`,
    // `parcoursDu`, `intervalleParcours`, `INTERVALLE_PARCOURS_MOUVEMENT`,
    // `&parcours=`) n'agit que si le drapeau est levé.
    //
    // ⚠️⚠️ LE LEVER EST PIRE QUE LE LAISSER POSÉ : le parcours passe de 4 à
    // environ 16 fois par seconde en déplacement, la sélection de niveau
    // est plus réactive, mais chaque parcours réévalue la visibilité et
    // fait basculer des tuiles. Or une bascule coûte un `group.add`/`remove`
    // (`Object3D.remove` est un `indexOf` LINÉAIRE sur les enfants), un
    // `updateMatrixWorld(true)` de tout le sous-arbre de la tuile et un
    // événement reçu par nos écouteurs : p90 plus haut, pire image plus
    // haute, zoom moins fluide.
    //
    // Le report est donc le défaut voulu. `&parcours_reactif=1` lève le
    // drapeau pour comparer, ou si la latence de raffinement devient le
    // sujet.
    let _reactif = false;
    try {
        _reactif = new URLSearchParams(location.search).get('parcours_reactif') === '1';
    } catch { /* hors navigateur */ }
    if (_reactif) {
        v._deferTilesUpdate = false;
        console.info('⚙️ parcours RÉACTIF (parcours_reactif=1) , 16 Hz en déplacement,'
            + ' mesuré plus saccadé que le défaut sur un maillage massif');
    }
}

/** Retire du moteur de tuiles toute caméra autre que la principale (celle du logo). */
function retirerLesCamerasDuLogo(v) {
    // ⚠️⚠️ LA CAMERA DU LOGO N'EST PAS RETIREE DU MOTEUR DE TUILES
    // sans cet appel. Pendant le chargement la boucle enregistre
    // `activeCam` aupres du `TilesRenderer` (RenderLoop, bloc
    // « chargement a pleine vitesse pendant le logo ») ; liberer le
    // loader ne la desenregistre pas, et aucun `deleteCamera` n'existait
    // dans le depot. Elle resterait enregistree avec une
    // `OrthographicCamera` de 45 x 30 unites (`cameras.length === 2`)
    // dont le frustum croise une grande part des tuiles utilisees.
    //
    // Une camera orthographique n'a pas de distance : l'erreur d'une
    // tuile vue par elle vaut `geometricError / pixelSize`, quel que soit
    // l'eloignement de la vraie camera. Ces tuiles etaient donc raffinees
    // et retenues pour une vue qui n'existe plus.
    //
    // On retire TOUTE camera autre que la principale, plutot que de
    // viser `cameraLogo` : le loader en porte deux alias (`cameraLogo`
    // et `loader._camera`), et le jour ou une troisieme s'ajoute elle
    // doit disparaitre sans qu'on y pense.
    if (v.tilesRenderer) {
        for (const c of [...v.tilesRenderer.cameras]) {
            if (c !== v.camera) v.tilesRenderer.deleteCamera(c);
        }
    }
}

/**
 * Rapports de chronométrage (`&chrono=1`) : un à la révélation, un à la
 * stabilisation.
 */
function planifierLesRapportsDeChrono(v) {
    // ⏱️ Deux rapports, et les deux comptent : celui-ci mesure
    // le chemin jusqu'à la PREMIÈRE IMAGE, l'autre le
    // chargement complet. Ce sont deux questions distinctes ,
    // le sommet redéplié n'agit que sur la première.
    if (v._chrono) {
        v._chrono.rapport('révélation');
        // ⚠️ Second rapport quand plus rien ne charge, jamais
        // sur un minuteur fixe : un modèle massif raffine
        // pendant des minutes après la révélation.
        const _guetteur = setInterval(() => {
            if (v._isDestroyed || !v._chrono) { clearInterval(_guetteur); return; }
            if (travauxEnCours(v.tilesRenderer) === 0
                && performance.now() - (v._tilesLoadEndedAt || 0) > 3000) {
                clearInterval(_guetteur);
                v._chrono.rapport('stabilisation');
            }
        }, 1000);
    }
}

/** Branche les outils qui vivent avec le modèle, à la révélation. */
function brancherLesOutilsDuModele(v) {
    // ⚠️ EN TÊTE, ET DANS L'ORDRE DE modules/produit.js : les modules qui
    // vivent avec le modèle s'y branchent (navigation intérieure, fond
    // cartographique, sol sous le modèle), avant le pilotage de la lumière.
    v.emit('outilsDuModele');
    setupLightDrag(v);
    // Navigation lissée (zoom, amortissement, pivot), allumée par
    // défaut : `&nav=0` la coupe. Voir tools/NavLisse.js.
    brancherNavLisse(v);
    setTimeout(() => v.poiManager?.updatePOIControlsUI?.(), 100);
}

/**
 * Lance le fondu de l'overlay une fois la première image réelle dessinée, puis
 * libère le loader à la fin de la transition.
 */
function lancerLeFondu(v, overlay, loaderToDispose) {
    // Force reflow to commit opacity:1 to CSSOM before starting the CSS transition.
    // Double-rAF ensures the main scene has rendered at least once (frame N+1) before
    // the overlay starts fading (frame N+2). Single rAF was unreliable on large models:
    // the transition could jump directly to opacity:0, causing a logo flash.
    void overlay.getBoundingClientRect();

    // ⚠️⚠️ ON ATTEND DES IMAGES RÉELLEMENT DESSINÉES, PAS DEUX
    // TOURS DE `requestAnimationFrame`.
    //
    // Le double rAF supposait qu'« au bout de deux tours la
    // scène a rendu au moins une fois ». C'est faux dès que la
    // première image réelle est chère : le banc d'essai GPU
    // (voir `_runBenchmark`) fait un rendu complet en plus à
    // `modelReady`, et sur un gros modèle il dure près d'une SECONDE.
    //
    // Pendant ce blocage du fil principal, la transition CSS
    // continue : elle vit sur le fil COMPOSITEUR. Le voile
    // s'efface donc tout seul et découvre une image figée et
    // incomplète , le modèle paraît noir et mal cadré pendant
    // près d'une seconde, puis « se cale » d'un coup quand le
    // fil principal rend la main.
    //
    // `info.render.frame` compte les rendus VRAIMENT exécutés.
    // On en attend deux, et le voile reste opaque pendant ce
    // temps , ce que le commentaire du banc d'essai affirmait
    // déjà, à tort, depuis que la révélation a été avancée.
    //
    // ⚠️ GARDE-FOU À 2 s, même raison que celui de la
    // révélation : un voile qui attend une image qui n'arrive
    // pas serait pire que le défaut qu'on corrige.
    // ⚠️ ON ATTEND LE BANC D'ESSAI, PAS UN COMPTEUR D'IMAGES.
    // Première tentative, écartée le jour même : `info.render.frame`
    // compte TOUS les rendus, écran de chargement compris, donc le
    // seuil de deux images était déjà franchi à l'instant même où
    // on le posait , mesuré, le voile était encore à opacité 0 dès
    // la première image de la sonde. C'est le rendu du banc d'essai
    // qui est long, c'est donc lui qu'il faut attendre.
    const _limite = performance.now() + 2000;
    const _lancerFondu = () => {
        if (!v._bancFait && performance.now() < _limite && !v._isDestroyed) {
            requestAnimationFrame(_lancerFondu);
            return;
        }
        {
            overlay.style.opacity = '0';
            overlay.addEventListener('transitionend', () => {
                overlay.remove();
                if (loaderToDispose) try { loaderToDispose.dispose(); } catch {}
            }, { once: true });
        }
    };
    requestAnimationFrame(_lancerFondu);
}

/**
 * Lève le voile : restaure les files, bascule sur la scène principale, rend la
 * main aux contrôles, émet `modelReady`, branche les outils du modèle, puis
 * lance le fondu de l'overlay.
 *
 * @param {object} v  viewer
 */
function leverLeVoile(v) {
    v._finalFramePending = false;
    v._logoHidden = true;

    leverLeDrapeauDeReport(v);

    // Fondu : overlay couleur fond → opacité 0 sur 450 ms
    const clearCol = '#' + v.renderer.getClearColor(new THREE.Color()).getHexString();
    const overlay = document.createElement('div');
    overlay.className = 'tg-load-overlay';
    overlay.style.cssText = `position:absolute;inset:0;z-index:100;background:${clearCol};opacity:1;transition:opacity 0.45s ease;pointer-events:none;`;
    v.container.appendChild(overlay);

    // Le logo, posé au-dessus du voile, s'efface de son côté
    v.loader?.retirerLogo();

    // Bascule scène/caméra immédiatement sous l'overlay
    v.activeScene = v.scene;
    v.activeCam = v.camera;

    retirerLesCamerasDuLogo(v);

    // Restaure les queues à leur valeur nominale
    if (v._savedQueues && v.tilesRenderer) {
        poserMaxJobs(v.tilesRenderer.downloadQueue, v._savedQueues.d);
        poserMaxJobs(v.tilesRenderer.parseQueue, v._savedQueues.p);
        poserMaxJobs(v.tilesRenderer.processNodeQueue, v._savedQueues.n);
    }

    // Dispose du loader différé dans transitionend : évite la contention
    // GPU (gl.deleteTexture / deleteBuffer) pendant les premiers frames du fade.
    const loaderToDispose = v.loader;
    v.loader = null;

    v.isLoading = false;
    // Le modèle est visible : les contrôles et le pointeur reviennent.
    if (v.controls) v.controls.enabled = true;
    if (v.renderer?.domElement) v.renderer.domElement.style.pointerEvents = 'auto';
    const nowSafe = performance.now();
    v._lastInteraction = nowSafe;
    v._noIdleUntil = nowSafe + 8000;
    // ⚠️ LA VEILLE EST REFUSEE TANT QUE CE MODELE N'A PAS ETE
    // MANIPULE. Sans cela, l'utilisateur qui regarde son modele
    // se charger puis le contemple quinze secondes le trouve
    // endormi au premier geste, et paie le rattrapage de la
    // boucle. `_veilleAutorisee` lit ces deux champs.
    v._modelePretA = nowSafe;
    v._interactionDepuisChargement = false;

    if (v._lowPowerTimerId) { clearTimeout(v._lowPowerTimerId); v._lowPowerTimerId = null; }
    if (v._savedShadowAuto !== undefined && v.renderer) {
        v.renderer.shadowMap.autoUpdate = v._savedShadowAuto;
        v._savedShadowAuto = undefined;
    }

    if (v.tilesRenderer && v._autoSSE) {
        const refCam = v.activeCam || v.camera;
        v._autoSSE.amorcerApresChargement(refCam);
        v._suppressMoveSpeedUntil = performance.now() + 1500;
    }

    // Restart render loop first — main scene starts rendering in frame N+1
    if (v._hideLogoRafId) { cancelAnimationFrame(v._hideLogoRafId); v._hideLogoRafId = null; }
    v.renderManager?._planifier();

    // Les modules s'y abonnent (mouvement d'ouverture des fenêtres
    // intégrées : modules/embarque.js).
    v.emit("modelReady");

    planifierLesRapportsDeChrono(v);

    brancherLesOutilsDuModele(v);

    lancerLeFondu(v, overlay, loaderToDispose);
}

/**
 * Installe la boucle de révélation du modèle et `v._lancerRevelation`.
 *
 * @param {object} v  viewer
 */
export function installerLaRevelation(v) {
    // ──────────────────────────────────────────────────────
    // Logo → modèle : fondu enchaîné dès que les tuiles sont stables
    // ──────────────────────────────────────────────────────
    //
    // ⚠️⚠️ DÉFINIE UNE SEULE FOIS, ICI, ET PAS DANS `load-model`.
    // Redéfinie à chaque tuile arrivée avec un `startTime` neuf,
    // `MIN_DELAY` et le garde-fou absolu de 12 s se compteraient
    // depuis la DERNIÈRE tuile et non depuis le début du chargement : le
    // voile ne se lèverait qu'après 1,5 s de silence complet.
    //
    // ⚠️ LE DÉCOMPTE PART DE LA PREMIÈRE TUILE (`_premiereTuileA`), pas de
    // `load()` : sur une ligne lente, la première tuile peut arriver après
    // plusieurs secondes, et révéler un groupe vide ou non éclairé serait pire
    // que le logo. Le garde-fou de 12 s garde donc son sens (« douze secondes
    // après qu'il y a quelque chose à montrer »).
    // 1,5 s pour le premier modèle d'une fenêtre, moins pour les suivants.
    const MIN_DELAY = delaiRevelation(v);
    const EPS = 0.05;
    const hideLogoWhenReady = () => {
        if (v._logoHidden || v._isDestroyed || !v.tilesRenderer) return;

        const now = performance.now();
        const errorTarget = v.tilesRenderer?.errorTarget ?? 999;
        const etMin       = v._autoSSE?.min ?? 15;
        const elapsed     = now - (v._premiereTuileA ?? now);

        // ⚠️⚠️ `currJobs`, ET SURTOUT PAS `numActiveJobs`.
        //
        // `numActiveJobs` n'existe dans AUCUNE version de
        // `3d-tiles-renderer` : lu avec `?? 0`, il rendrait toujours zéro,
        // donc `queuesIdle` serait TOUJOURS VRAI.
        //
        // Or c'est le SEUL garde de `readyToShow` qui vérifie que les
        // tuiles sont réellement arrivées : `errorTarget` est une CIBLE,
        // pas un état, l'atteindre ne dit rien de ce qui est en vol.
        //
        // ⚠️⚠️ `travauxEnCours`, ET SURTOUT PAS `resteDuTravail`.
        //
        // La distinction est celle de `shared/FilesTuiles.js` : `currJobs`
        // est ce qui TOURNE, `items.length` ce qui ATTEND. Exiger que TOUT
        // soit fini ferait attendre le voile des minutes sur un maillage
        // massif, dont la file d'attente ne se vide qu'à la toute fin du
        // chargement complet.
        //
        // Ce qu'on veut savoir est « la vague en cours a-t-elle
        // atterri ? », pas « reste-t-il quoi que ce soit à faire ? ».
        // `currJobs === 0` pendant 300 ms répond à la première, et c'est
        // la question juste : `errorTarget` est une cible, et ce garde
        // n'est là que pour vérifier que les tuiles demandées sont
        // effectivement arrivées.
        //
        // `&jobs=faux` neutralise ce garde comme les autres.
        const jobs = travauxEnCours(v.tilesRenderer);
        const queuesIdle = jobs === 0;

        // Stabilité : queues doivent être inactives pendant 300 ms consécutifs
        if (queuesIdle) { v._queuesIdleSince ??= now; }
        else { v._queuesIdleSince = null; }
        const queuesStable = queuesIdle && (now - (v._queuesIdleSince || now)) >= 300;

        // ⚠️ GARDE-FOU ABSOLU : au-delà de ce délai, on révèle quoi
        // qu'il arrive. Un garde de confort ne doit JAMAIS pouvoir
        // retenir un modèle indéfiniment ; c'est précisément ce qui
        // vient de se produire. Le raffinement continue derrière, sous
        // les yeux de l'utilisateur, ce qui est de toute façon le
        // comportement normal après la révélation.
        const PLAFOND_ATTENTE_FILES = 12000;
        const tropAttendu = elapsed > PLAFOND_ATTENTE_FILES;
        if (tropAttendu && !v._voileForce) {
            v._voileForce = true;
            console.warn(
                `⚠️ voile levé au bout de ${(elapsed / 1000).toFixed(1)} s sans que les files se vident `
                + `(en cours : ${jobs}). Le raffinement se poursuit.`
            );
        }

        const tilesLoadEndedOk = !!v._tilesLoadEndedAt;

        // Les deux types attendent errorTarget ≤ etMin + EPS.
        // Pour les nuages de points, etMin est abaissé à 5 par PointCloudManager
        // (_tuneQueuesForPointCloud) afin de charger les tiles feuilles fines
        // depuis des distances de travail normales (5-30 m).
        const isPointCloud = v.ModelType === "pointCloud";

        // ⚠️⚠️ LE SEUIL DE RÉVÉLATION N'EST PAS LE PLANCHER DE LA
        // RÉGULATION, et les confondre bloque le chargement.
        //
        // `_autoSSE.min` répond à « jusqu'où raffiner ? ». La levée du
        // voile répond à « à partir de quand est-ce présentable ? ».
        // Les deux sont deux grandeurs distinctes : si le voile attendait
        // le plancher, il attendrait le raffinement COMPLET au niveau le plus
        // fin, et la barre resterait collée sur son asymptote
        // (1 − 0,5^4 = 93,75 %), signature d'une révélation qui n'arrive
        // jamais, jamais d'une étape qui échoue.
        //
        // ⚠️⚠️ LES NUAGES ONT LEUR PROPRE SEUIL (`SEUIL_REVELATION_NUAGE`).
        // Sans lui le voile attendrait le raffinement COMPLET (files vides
        // 300 ms comprises), or en `ADD` la dernière vague est la plus
        // grosse de toutes. Le plancher reste à 5 et le raffinement se
        // poursuit derrière : seul le MOMENT de la première image change.
        // `&revelation_nuage=5` rend le seuil égal au plancher.
        //
        // Pour un maillage, `max(plancher, 15)` ne change rien quand le
        // plancher vaut 15 ou plus : c'est un découplage, pas un
        // assouplissement.
        const etRevelation = Math.max(etMin, seuilRevelation(isPointCloud));
        if (errorTarget <= (etRevelation + EPS)) v._chrono?.jalon('seuil de révélation atteint');
        const refineDone   = errorTarget <= (etRevelation + EPS) && queuesStable;

        const readyToShow =
            elapsed > MIN_DELAY &&
            ((refineDone && tilesLoadEndedOk) || tropAttendu);

        if (readyToShow) {
            if (!v._finalFramePending) {
                // 1ère détection : barre à 100% + lancement de la pré-compilation
                // des shaders en arrière-plan (compileAsync) pendant que le logo
                // affiche encore 100%. Élimine le freeze de compilation au 1er rendu
                // de la scène principale.
                v._loadProgressHigh = 1.0;
                v._finalFramePending = true;
                v._shadersReady = false;
                if (v.loader) {
                    v.loader.updateProgressBar(100, false);
                    v.loader.updateLoadingText('Chargement du modèle... 100%');
                }
                (v.renderer.compileAsync
                    ? v.renderer.compileAsync(v.scene, v.camera).catch(() => {})
                    : Promise.resolve()
                ).then(() => { v._shadersReady = true; });
                v._hideLogoRafId = requestAnimationFrame(hideLogoWhenReady);
                return;
            }

            // Attente de la fin de compilation des shaders (quelques frames au plus).
            if (!v._shadersReady) {
                v._hideLogoRafId = requestAnimationFrame(hideLogoWhenReady);
                return;
            }

            leverLeVoile(v);
        } else {
            v._finalFramePending = false;
            v._hideLogoRafId = requestAnimationFrame(hideLogoWhenReady);
        }
    };

    v._lancerRevelation = () => {
        if (v._logoHidden || v._isDestroyed || v._hideLogoRafId) return;
        v._hideLogoRafId = requestAnimationFrame(hideLogoWhenReady);
    };
}
